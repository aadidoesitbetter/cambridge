#pragma once
#include "../bridge.h"
#include <vector>
#include <thread>
#include <chrono>

struct FrameGenerator {
    UINT rate = 30;
    LONGLONG next = 0;
    wil::unique_hfile pipe;
    std::vector<BYTE> pixels;
    ULONGLONG retry = 0;

    bool receive() {
        if (!pipe) {
            if (GetTickCount64() < retry) return false;
            retry = GetTickCount64() + 500;
            pipe.reset(CreateFileW(pipeName, GENERIC_READ | GENERIC_WRITE, 0, nullptr,
                OPEN_EXISTING, FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_ANONYMOUS, nullptr));
            if (!pipe) return false;
            DWORD mode = PIPE_READMODE_MESSAGE;
            if (!SetNamedPipeHandleState(pipe.get(), &mode, nullptr, nullptr)) { pipe.reset(); return false; }
        }
        OVERLAPPED ov{};
        DWORD n = 0;
        BYTE request = 1;
        BOOL ok = TransactNamedPipe(pipe.get(), &request, 1, pixels.data(), frameBytes, &n, &ov);
        if (!ok && GetLastError() == ERROR_IO_PENDING) {
            if (WaitForSingleObject(pipe.get(), 70) != WAIT_OBJECT_0) CancelIoEx(pipe.get(), &ov);
            ok = GetOverlappedResult(pipe.get(), &ov, &n, TRUE);
        }
        if (!ok) pipe.reset();
        return ok && n == frameBytes;
    }

    HRESULT Generate(IMFSample* sample) noexcept {
        try {
            if (pixels.empty()) pixels.resize(frameBytes);
            const LONGLONG interval = 10000000 / rate;
            auto now = MFGetSystemTime();
            if (next > now && next - now <= interval)
                std::this_thread::sleep_for(std::chrono::nanoseconds((next - now) * 100));
            now = MFGetSystemTime();
            if (!next || now > next + interval || next > now + interval) next = now;
            RETURN_IF_FAILED(sample->SetSampleTime(next));
            RETURN_IF_FAILED(sample->SetSampleDuration(interval));
            next += interval;
            if (!receive()) {
                memset(pixels.data(), 36, 1920 * 1080);
                memset(pixels.data() + 1920 * 1080, 128, 1920 * 540);
                for (int y = 480; y < 600; ++y) {
                    auto row = pixels.data() + y * 1920 + 870;
                    memset(row, 164, 180);
                    if (y >= 487 && y < 593) memset(row + 7, 36, 166);
                    memset(row + (y - 480) * 13 / 10, 164, 10);
                }
            }
            wil::com_ptr_nothrow<IMFMediaBuffer> buffer;
            RETURN_IF_FAILED(sample->GetBufferByIndex(0, &buffer));
            wil::com_ptr_nothrow<IMF2DBuffer> surface;
            if (SUCCEEDED(buffer->QueryInterface(IID_PPV_ARGS(&surface))))
                return surface->ContiguousCopyFrom(pixels.data(), frameBytes);
            BYTE* dest = nullptr; DWORD size = 0;
            RETURN_IF_FAILED(buffer->Lock(&dest, &size, nullptr));
            if (size >= frameBytes) memcpy(dest, pixels.data(), frameBytes);
            RETURN_IF_FAILED(buffer->Unlock());
            if (size < frameBytes) return MF_E_BUFFERTOOSMALL;
            return buffer->SetCurrentLength(frameBytes);
        } catch (...) { return E_OUTOFMEMORY; }
    }
};
