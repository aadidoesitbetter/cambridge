#ifndef CAMBRIDGE_SHARED_H
#define CAMBRIDGE_SHARED_H

#include <stdint.h>

#define CAMBRIDGE_MAGIC 0x43414D42 // "CAMB"
#define CAMBRIDGE_SHARED_MEM_NAME L"Local\\CamBridge_SharedMemory"
#define CAMBRIDGE_MUTEX_NAME L"Local\\CamBridge_Mutex"

#define CAMBRIDGE_FORMAT_BGR24 1
#define CAMBRIDGE_FORMAT_BGR32 2

#pragma pack(push, 1)
struct CamBridgeSharedHeader {
    uint32_t magic;         // 0x43414D42
    uint32_t version;       // 1
    uint32_t width;         // 1920
    uint32_t height;        // 1080
    uint32_t fps;           // 30 or 60
    uint32_t format;        // CAMBRIDGE_FORMAT_BGR24
    uint32_t frameNumber;   // Incremented on every new frame
    uint64_t timestampNs;   // Capture/write timestamp
    uint32_t dataSize;      // width * height * 3
};
#pragma pack(pop)

#endif // CAMBRIDGE_SHARED_H

