#pragma once
#include <mferror.h>
#include <mftransform.h>
#include <codecapi.h>
#include <wmcodecdsp.h>
#include <d3d11.h>
#include <d3d10.h>
#pragma comment(lib,"wmcodecdspuuid.lib")
#pragma comment(lib,"d3d11.lib")
#define TRY_MF(x) do { HRESULT hr_=(x); if (FAILED(hr_)) return hr_; } while(0)

constexpr HRESULT skippedPresentation = MAKE_HRESULT(SEVERITY_SUCCESS,FACILITY_ITF,0x201);

// One decoder per contiguous H.264 sequence. System-memory NV12 remains
// the consumer contract, even on machines with a D3D11 decoder.
class CameraDecoder {
    ComPtr<IMFTransform> decoder;
    ComPtr<IMFDXGIDeviceManager> manager;
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> context;
    ComPtr<ID3D11Texture2D> staging;
    ComPtr<IMFSample> supplied;
    UINT width=0, height=0, stride=0;
    bool provides=false;
    ULONGLONG lastPresentation=0;
    LONGLONG startTime=MFGetSystemTime();
    std::vector<BYTE> packed;

    HRESULT enableGpu() {
        TRY_MF(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,
            D3D11_CREATE_DEVICE_VIDEO_SUPPORT,nullptr,0,D3D11_SDK_VERSION,&device,nullptr,&context));
        ComPtr<ID3D10Multithread> multi;
        TRY_MF(device.As(&multi));
        multi->SetMultithreadProtected(TRUE);
        UINT token;
        TRY_MF(MFCreateDXGIDeviceManager(&token,&manager));
        TRY_MF(manager->ResetDevice(device.Get(),token));
        return decoder->ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER,reinterpret_cast<ULONG_PTR>(manager.Get()));
    }
    HRESULT outputType() {
        ComPtr<IMFMediaType> type;
        for (DWORD i=0;;i++) {
            TRY_MF(decoder->GetOutputAvailableType(0,i,type.ReleaseAndGetAddressOf()));
            GUID sub;
            TRY_MF(type->GetGUID(MF_MT_SUBTYPE,&sub));
            if (sub==MFVideoFormat_NV12) break;
        }
        TRY_MF(MFGetAttributeSize(type.Get(),MF_MT_FRAME_SIZE,&width,&height));
        if (!width || !height || width>4096 || height>4096 || ((width|height)&1)) return MF_E_INVALIDMEDIATYPE;
        stride=MFGetAttributeUINT32(type.Get(),MF_MT_DEFAULT_STRIDE,width);
        TRY_MF(decoder->SetOutputType(0,type.Get(),0));
        MFT_OUTPUT_STREAM_INFO info{};
        TRY_MF(decoder->GetOutputStreamInfo(0,&info));
        provides=(info.dwFlags & (MFT_OUTPUT_STREAM_PROVIDES_SAMPLES|MFT_OUTPUT_STREAM_CAN_PROVIDE_SAMPLES))!=0;
        supplied.Reset();
        if (!provides) {
            if(info.cbSize>64*1024*1024) return E_INVALIDARG;
            ComPtr<IMFMediaBuffer> buf;
            TRY_MF(MFCreateMemoryBuffer(max(info.cbSize,width*height*3/2),&buf));
            TRY_MF(MFCreateSample(&supplied));
            TRY_MF(supplied->AddBuffer(buf.Get()));
        }
        return S_OK;
    }
    HRESULT present(const BYTE* p, UINT pitch, UINT rows, DWORD flags) {
        if(!p || pitch<width || rows<height) return E_INVALIDARG;
        if(width==1920 && height==1080 && !(flags&14) && (pitch!=width || rows!=height)) {
            auto target=availableFrame();
            if(!target) return E_FAIL;
            for(UINT i=0;i<height;i++) memcpy(target->data()+i*width,p+i*pitch,width);
            for(UINT i=0;i<height/2;i++) memcpy(target->data()+(height+i)*width,p+(rows+i)*pitch,width);
            std::lock_guard lock(gate);
            latest=std::move(target); updated=GetTickCount64(); live=true;
            return S_OK;
        }
        if(pitch!=width || rows!=height) {
            packed.resize(width*height*3/2);
            for(UINT i=0;i<height;i++) memcpy(packed.data()+i*width,p+i*pitch,width);
            for(UINT i=0;i<height/2;i++) memcpy(packed.data()+(height+i)*width,p+(rows+i)*pitch,width);
            p=packed.data();
        }
        publish(p,width,height,true,(flags>>1)&3,(flags&8)!=0);
        return S_OK;
    }
    HRESULT display(IMFSample* sample,DWORD flags) {
        ComPtr<IMFMediaBuffer> buf;
        TRY_MF(sample->GetBufferByIndex(0,&buf));
        ComPtr<IMFDXGIBuffer> gpu;
        if (device && SUCCEEDED(buf.As(&gpu))) {
            ComPtr<ID3D11Texture2D> texture;
            TRY_MF(gpu->GetResource(IID_PPV_ARGS(&texture)));
            UINT index; TRY_MF(gpu->GetSubresourceIndex(&index));
            D3D11_TEXTURE2D_DESC desc; texture->GetDesc(&desc);
            if(desc.Format!=DXGI_FORMAT_NV12 || desc.Width<width || desc.Height<height) return E_INVALIDARG;
            if(!staging) {
                desc.Usage=D3D11_USAGE_STAGING; desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
                desc.ArraySize=1; desc.BindFlags=desc.MiscFlags=0;
                TRY_MF(device->CreateTexture2D(&desc,nullptr,&staging));
            }
            D3D11_TEXTURE2D_DESC mappedDesc; staging->GetDesc(&mappedDesc);
            if (mappedDesc.Width!=desc.Width || mappedDesc.Height!=desc.Height) return E_INVALIDARG;
            context->CopySubresourceRegion(staging.Get(),0,0,0,0,texture.Get(),index,nullptr);
            D3D11_MAPPED_SUBRESOURCE mapped{};
            TRY_MF(context->Map(staging.Get(),0,D3D11_MAP_READ,0,&mapped));
            HRESULT hr=present(static_cast<BYTE*>(mapped.pData),mapped.RowPitch,desc.Height,flags);
            context->Unmap(staging.Get(),0);
            surface=true;
            return hr;
        }
        BYTE* bytes; DWORD size;
        TRY_MF(buf->Lock(&bytes,nullptr,&size));
        HRESULT hr=UINT64(stride)*height*3/2<=size ? present(bytes,stride,height,flags) : E_INVALIDARG;
        buf->Unlock();
        return hr;
    }
public:
    bool surface=false;
    HRESULT start(UINT w,UINT h,bool gpu) {
        TRY_MF(CoCreateInstance(CLSID_CMSH264DecoderMFT,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&decoder)));
        ComPtr<ICodecAPI> codec;
        TRY_MF(decoder.As(&codec));
        VARIANT low{}; low.vt=VT_UI4; low.ulVal=1;
        TRY_MF(codec->SetValue(&CODECAPI_AVLowLatencyMode,&low));
        if(gpu) TRY_MF(enableGpu());
        ComPtr<IMFMediaType> in;
        TRY_MF(MFCreateMediaType(&in));
        TRY_MF(in->SetGUID(MF_MT_MAJOR_TYPE,MFMediaType_Video));
        TRY_MF(in->SetGUID(MF_MT_SUBTYPE,MFVideoFormat_H264));
        TRY_MF(in->SetUINT32(MF_MT_INTERLACE_MODE,MFVideoInterlace_Progressive));
        TRY_MF(MFSetAttributeSize(in.Get(),MF_MT_FRAME_SIZE,w,h));
        TRY_MF(decoder->SetInputType(0,in.Get(),0));
        TRY_MF(outputType());
        TRY_MF(decoder->ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING,0));
        return decoder->ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM,0);
    }
    HRESULT push(const std::vector<BYTE>& packet, DWORD flags) {
        ComPtr<IMFSample> sample;
        ComPtr<IMFMediaBuffer> buffer;
        TRY_MF(MFCreateSample(&sample));
        TRY_MF(MFCreateMemoryBuffer(DWORD(packet.size()),&buffer));
        BYTE* bytes;
        TRY_MF(buffer->Lock(&bytes,nullptr,nullptr));
        memcpy(bytes,packet.data(),packet.size());
        buffer->Unlock();
        TRY_MF(buffer->SetCurrentLength(DWORD(packet.size())));
        TRY_MF(sample->AddBuffer(buffer.Get()));
        TRY_MF(sample->SetSampleTime(MFGetSystemTime()-startTime));
        if(flags&32) sample->SetUINT32(MFSampleExtension_CleanPoint,TRUE);
        TRY_MF(decoder->ProcessInput(0,sample.Get(),0));
        for(int i=0;i<3;i++) {
            DWORD status=0;
            MFT_OUTPUT_DATA_BUFFER out{};
            out.pSample=supplied.Get();
            HRESULT hr=decoder->ProcessOutput(0,1,&out,&status);
            if(out.pEvents) out.pEvents->Release();
            ComPtr<IMFSample> owned;
            if(provides) owned.Attach(out.pSample);
            if(hr==MF_E_TRANSFORM_STREAM_CHANGE) { staging.Reset(); TRY_MF(outputType()); continue; }
            if(hr==MF_E_TRANSFORM_NEED_MORE_INPUT) return S_FALSE;
            TRY_MF(hr);
            // Consume reference frames in order, but present only fresh output.
            if ((flags&64) && out.pSample && GetTickCount64()-lastPresentation<33) return skippedPresentation;
            lastPresentation=GetTickCount64();
            return out.pSample ? display(out.pSample,flags) : E_FAIL;
        }
        return E_FAIL;
    }
};
#undef TRY_MF
