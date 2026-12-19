#pragma once
#include <windows.h>
constexpr wchar_t pipeName[] = LR"(\\.\pipe\Cambridge-398ade10-affe-47ec-b3a6-11778131ca12)";
constexpr DWORD frameBytes = 1920 * 1080 * 3 / 2;
constexpr wchar_t cameraId[] = L"{398ADE10-AFFE-47EC-B3A6-11778131CA12}";
constexpr wchar_t cameraName[] = L"Cambridge Virtual Camera";
