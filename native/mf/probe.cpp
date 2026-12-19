#include <windows.h>
#include <mfapi.h>
#include <mfvirtualcamera.h>
#include <cstdio>
#include <vector>
#include <algorithm>

int main() {
    HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (FAILED(hr)) return 1;
    hr = MFStartup(MF_VERSION);
    if (FAILED(hr)) { CoUninitialize(); return 2; }
    BOOL available = FALSE;
    hr = MFIsVirtualCameraTypeSupported(MFVirtualCameraType_SoftwareCameraSource, &available);
    printf("Media Foundation software camera: hr=%08lx supported=%d\n", hr, available);
    bool ok = SUCCEEDED(hr) && available;
    for (UINT32 fps : {30u, 60u}) {
        IMFMediaType* type = nullptr;
        hr = MFCreateMediaType(&type);
        if (FAILED(hr)) { ok = false; break; }
        if (SUCCEEDED(hr)) hr = type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
        if (SUCCEEDED(hr)) hr = type->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12);
        if (SUCCEEDED(hr)) hr = MFSetAttributeSize(type, MF_MT_FRAME_SIZE, 1920, 1080);
        if (SUCCEEDED(hr)) hr = MFSetAttributeRatio(type, MF_MT_FRAME_RATE, fps, 1);
        if (SUCCEEDED(hr)) hr = type->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
        UINT32 bytes = 0;
        if (SUCCEEDED(hr)) hr = MFCalculateImageSize(MFVideoFormat_NV12, 1920, 1080, &bytes);
        printf("NV12 1920x1080 @ %u: hr=%08lx bytes=%u\n", fps, hr, bytes);
        ok = ok && SUCCEEDED(hr) && bytes == 3110400;
        type->Release();
    }
    MFShutdown();
    CoUninitialize();
    return ok ? 0 : 3;
}
