#include <emmintrin.h>
#include "bridge.h"
#include <mfapi.h>
#include <mfidl.h>
#include <mfvirtualcamera.h>
#include <mfreadwrite.h>
#include <wrl/client.h>
#include <sddl.h>
#include <thread>
#include <mutex>
#include <vector>
#include <cstdio>
#include <io.h>
#include <fcntl.h>
using Microsoft::WRL::ComPtr;
#define CHECK(call) do { HRESULT result=(call); if(FAILED(result)){fprintf(stderr,"%s failed: %08lx\n",#call,result);return 1;} }while(0)

static std::mutex gate;
#include <memory>
using Frame = std::vector<BYTE>;
static std::shared_ptr<Frame> latest;
static std::shared_ptr<Frame> pool[6];

// A single publisher, the last published buffer and at most four readers.
// Do not hold the publication lock while a consumer blocks on a pipe.
std::shared_ptr<Frame> availableFrame() {
    for(auto& slot:pool) {
        if(!slot) slot=std::make_shared<Frame>(frameBytes);
        if(slot.use_count()==1) return slot;
    }
    return {};
}
static ULONGLONG updated;
static bool live;

// Only the newest complete NV12 frame is retained. Letterbox without stretching.
void publish(const BYTE* data, int w, int h, bool nv12, unsigned turns=0, bool mirror=false) {
    auto owner=availableFrame();
    if(!owner) return;
    auto& out=*owner;
    // Full-size landscape capture needs neither resampling nor a coordinate map.
    if (w == 1920 && h == 1080 && !turns && !mirror) {
        constexpr int ySize = 1920*1080;
        memcpy(out.data(), data, nv12 ? frameBytes : ySize);
        if (!nv12) {
            const auto u = data + ySize, v = u + ySize/4;
            auto uv = out.data() + ySize;
            for (int i=0; i<ySize/4; i+=16) {
                auto a = _mm_loadu_si128(reinterpret_cast<const __m128i*>(u+i));
                auto b = _mm_loadu_si128(reinterpret_cast<const __m128i*>(v+i));
                _mm_storeu_si128(reinterpret_cast<__m128i*>(uv+2*i),_mm_unpacklo_epi8(a,b));
                _mm_storeu_si128(reinterpret_cast<__m128i*>(uv+2*i+16),_mm_unpackhi_epi8(a,b));
            }
        }
        std::lock_guard lock(gate);
        latest=std::move(owner); updated=GetTickCount64(); live=true;
        return;
    }
    int rw = turns & 1 ? h : w, rh = turns & 1 ? w : h;
    int dw = min(1920, 1080*rw/rh) & ~1, dh = min(1080, 1920*rh/rw) & ~1;
    int x0 = ((1920-dw)/2)&~1, y0 = ((1080-dh)/2)&~1;
    if (dw != 1920 || dh != 1080) {
        memset(out.data(),16,1920*1080);
        memset(out.data()+1920*1080,128,1920*540);
    }
    // Map output coordinates back into the input. Mirror after clockwise rotation.
    int cols[1920];
    for(int x=0;x<dw;x++) {
        int u=(mirror ? dw-1-x : x)*rw/dw;
        if(turns==1 || turns==2) u=rw-1-u;
        cols[x]=u;
    }
    for(int y=0;y<dh;y++) {
        int v=y*rh/dh;
        if(turns>=2) v=rh-1-v;
        auto dst=out.data()+(y+y0)*1920+x0;
        if(!turns && !mirror && dw==w) memcpy(dst,data+v*w,dw);
        else for(int x=0;x<dw;x++)
            dst[x]=data[(turns&1) ? cols[x]*w+v : v*w+cols[x]];
        if(y&1) continue;
        auto uv=out.data()+1920*1080+(y+y0)/2*1920+x0;
        auto chroma=data+w*h;
        for(int x=0;x<dw;x+=2) {
            int c=(turns&1) ? (cols[x]/2)*(w/2)+v/2 : (v/2)*(w/2)+cols[x]/2;
            uv[x]=chroma[nv12?2*c:c];
            uv[x+1]=chroma[nv12?2*c+1:c+w*h/4];
        }
    }
    std::lock_guard lock(gate);
    latest=std::move(owner); updated=GetTickCount64(); live=true;
}

HANDLE makePipe(bool first) {
    PSECURITY_DESCRIPTOR sd=nullptr;
    if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(
        L"D:P(A;;GA;;;OW)(A;;GRGW;;;LS)(A;;GRGW;;;SY)",SDDL_REVISION_1,&sd,nullptr)) return INVALID_HANDLE_VALUE;
    SECURITY_ATTRIBUTES sa{sizeof(sa),sd,FALSE};
    auto p=CreateNamedPipeW(pipeName, PIPE_ACCESS_DUPLEX | (first?FILE_FLAG_FIRST_PIPE_INSTANCE:0),
        PIPE_TYPE_MESSAGE|PIPE_READMODE_MESSAGE|PIPE_WAIT|PIPE_REJECT_REMOTE_CLIENTS,4,frameBytes,16,100,&sa);
    LocalFree(sd); return p;
}
void serve(HANDLE pipe) {
    BYTE blank=0;
    for(;;) {
        if(ConnectNamedPipe(pipe,nullptr)||GetLastError()==ERROR_PIPE_CONNECTED) {
            BYTE request; DWORD n;
            while(ReadFile(pipe,&request,1,&n,nullptr) && n==1 && request==1) {
                std::shared_ptr<Frame> snapshot;
                {
                    std::lock_guard lock(gate);
                    if(live && GetTickCount64()-updated<750) {
                        snapshot=latest;
                    }
                }
                if(!WriteFile(pipe,snapshot ? snapshot->data() : &blank,snapshot ? frameBytes : 1,&n,nullptr)) break;
            }
        }
        DisconnectNamedPipe(pipe);
    }
}
int startPipes() {
    for(int i=0;i<4;i++) {
        auto pipe=makePipe(i==0);
        if(pipe==INVALID_HANDLE_VALUE) { fprintf(stderr,"Camera pipe unavailable: %lu\n",GetLastError());return 1; }
        std::thread(serve,pipe).detach();
    }
    return 0;
}
#include "decoder.h"
int input() {
    std::unique_ptr<CameraDecoder> decoder;
    unsigned pending=0;
    _setmode(_fileno(stdin),_O_BINARY);
    puts("READY"); fflush(stdout);
    std::vector<BYTE> data;
    DWORD header[3];
    while(fread(header,1,sizeof header,stdin)==sizeof header) {
        auto [w,h,format]=header;
        if(format & 16) {
            DWORD size;
            if(w<2 || h<2 || w>4096 || h>4096 || (w|h)&1 || format>127 ||
                fread(&size,1,4,stdin)!=4 || size<5 || size>4194304) return 2;
            data.resize(size);
            if(fread(data.data(),1,size,stdin)!=size) break;
            HRESULT hr=E_FAIL;
            if ((format&32) && !decoder) {
                pending=0;
                for(bool gpu:{true,false}) {
                    decoder=std::make_unique<CameraDecoder>();
                    hr=decoder->start(w,h,gpu);
                    if(SUCCEEDED(hr)) hr=decoder->push(data,format);
                    if(SUCCEEDED(hr)) break;
                }
            } else if(decoder) hr=decoder->push(data,format);
            if(hr==S_OK) { pending=0; puts(decoder->surface?"GPU":"CPU"); }
            else if(hr==skippedPresentation) { pending=0; puts("SKIP"); }
            else if(hr==S_FALSE && ++pending<4) puts("WAIT");
            else { fprintf(stderr,"Decoder unavailable %08lx\n",hr); decoder.reset(); puts("RAW"); }
            fflush(stdout);
            continue;
        }
        decoder.reset();
        if(!w && !h) { std::lock_guard lock(gate); live=false; }
        else {
            if(w<2 || h<2 || w>4096 || h>4096 || (w|h)&1 || format>15) return 2;
            data.resize(w*h*3/2);
            if(fread(data.data(),1,data.size(),stdin)!=data.size()) break;
            publish(data.data(),w,h,(format&1)!=0,(format>>1)&3,(format&8)!=0);
        }
        puts("ACK"); fflush(stdout);
    }
    return 0;
}
#include "test-source.h"

int run(const wchar_t* mode) {
    if(!wcscmp(mode,L"test")) return startPipes() || testSource();
    if(!wcscmp(mode,L"bridge-test")) return startPipes() || input();
    if(!wcscmp(mode,L"read")) return readCamera();
    if(wcscmp(mode,L"start") && wcscmp(mode,L"remove")) return 2;
    ComPtr<IMFVirtualCamera> camera;
    CHECK(MFCreateVirtualCamera(MFVirtualCameraType_SoftwareCameraSource,
        MFVirtualCameraLifetime_Session,MFVirtualCameraAccess_CurrentUser,cameraName,cameraId,nullptr,0,&camera));
    if(!wcscmp(mode,L"remove")) { CHECK(camera->Remove()); return 0; }
    if(startPipes()) return 1;
    CHECK(camera->Start(nullptr));
    int status=input();
    camera->Stop(); camera->Shutdown();
    return status;
}
int wmain(int argc,wchar_t** argv) {
    if(argc!=2) return 2;
    CHECK(CoInitializeEx(nullptr,COINIT_MULTITHREADED));
    CHECK(MFStartup(MF_VERSION));
    int result=run(argv[1]);
    MFShutdown(); CoUninitialize();
    // Pipe workers are process scoped. End them before static buffers are destroyed.
    fflush(nullptr);
    ExitProcess(result);
}
