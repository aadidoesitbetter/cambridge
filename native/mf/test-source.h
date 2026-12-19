int readCamera() {
    ComPtr<IMFAttributes> attrs;
    CHECK(MFCreateAttributes(&attrs,1));
    CHECK(attrs->SetGUID(MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE,MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID));
    IMFActivate** devices=nullptr; UINT count=0;
    CHECK(MFEnumDeviceSources(attrs.Get(),&devices,&count));
    ComPtr<IMFActivate> found;
    for(UINT i=0;i<count;i++) {
        wchar_t name[512]{};
        devices[i]->GetString(MF_DEVSOURCE_ATTRIBUTE_FRIENDLY_NAME,name,512,nullptr);
        if(wcsstr(name,cameraName)) found=devices[i];
        devices[i]->Release();
    }
    CoTaskMemFree(devices);
    if(!found) { puts("Cambridge not enumerated"); return 1; }
    ComPtr<IMFMediaSource> source;
    CHECK(found->ActivateObject(IID_PPV_ARGS(&source)));
    ComPtr<IMFSourceReader> reader;
    CHECK(MFCreateSourceReaderFromMediaSource(source.Get(),nullptr,&reader));
    DWORD flags=0; LONGLONG stamp=0;
    for(int i=0;i<30;i++) {
        ComPtr<IMFSample> sample;
        CHECK(reader->ReadSample(MF_SOURCE_READER_FIRST_VIDEO_STREAM,0,nullptr,&flags,&stamp,&sample));
        if(sample) {
            DWORD size=0; CHECK(sample->GetTotalLength(&size));
            printf("Cambridge enumerated, read %lu bytes\n",size);
            ComPtr<IMFMediaBuffer> b; CHECK(sample->ConvertToContiguousBuffer(&b));
            BYTE* p; DWORD n;
            CHECK(b->Lock(&p,nullptr,&n));
            int y=n?p[0]:-1;
            b->Unlock();
            printf("First luma: %d\n",y);
            if(y==36) continue;
            source->Shutdown(); return size==frameBytes && y==96?0:1;
        }
    }
    return 1;
}
int testSource() {
    // Verify every chroma pair including the last SIMD block.
    std::vector<BYTE> frame(frameBytes);
    constexpr int plane = 1920*1080;
    for(int i=0;i<frameBytes;i++) frame[i]=BYTE((i*13)^(i>>11));
    publish(frame.data(),1920,1080,true);
    if(*latest!=frame) return 1;
    publish(frame.data(),1920,1080,false);
    if(memcmp(latest->data(),frame.data(),plane)) return 1;
    for(int i=0;i<plane/4;i++)
        if((*latest)[plane+2*i]!=frame[plane+i] || (*latest)[plane+2*i+1]!=frame[plane+plane/4+i]) return 1;
    puts("1080p NV12 and I420 passed");
    // Each pipe may keep an older frame in a blocking write.
    {
        std::shared_ptr<Frame> snapshots[4];
        for(int i=0;i<12;i++){
            frame[0]=BYTE(i);
            publish(frame.data(),1920,1080,true);
            if(i<4) snapshots[i]=latest;
            if((*latest)[0]!=i) return 1;
        }
        for(int i=0;i<4;i++) if((*snapshots[i])[0]!=i) return 1;
        puts("Four simultaneous snapshots stayed immutable");
    }
    // Four distinct corners distinguish all eight orientations.
    const BYTE corners[] = { 30, 60, 90, 120, 128, 128 };
    const int expected[4][2] = {{30,60},{90,30},{120,90},{60,120}};
    for(unsigned turn=0;turn<4;turn++) for(int flip=0;flip<2;flip++){
        publish(corners,2,2,true,turn,flip!=0);
        if((*latest)[420] != expected[turn][flip] || (*latest)[1499] != expected[turn][1-flip]) {
            fprintf(stderr,"Orientation failed: %u %d\n", turn, flip); return 1;
        }
    }
    puts("All eight output orientations passed");
    auto dll=LoadLibraryW(L"CambridgeSource.dll");
    if(!dll) {printf("Cannot load DLL: %lu\n",GetLastError());return 1;}
    auto getFactory=reinterpret_cast<HRESULT(STDAPICALLTYPE*)(REFCLSID,REFIID,void**)>(GetProcAddress(dll,"DllGetClassObject"));
    if(!getFactory) return 1;
    CLSID id; CHECK(CLSIDFromString(cameraId,&id));
    ComPtr<IClassFactory> factory;
    CHECK(getFactory(id,IID_PPV_ARGS(&factory)));
    for(int i=0;i<2;++i) {
        ComPtr<IMFActivate> activate;
        CHECK(factory->CreateInstance(nullptr,IID_PPV_ARGS(&activate)));
        ComPtr<IMFMediaSource> source;
        CHECK(activate->ActivateObject(IID_PPV_ARGS(&source)));
        ComPtr<IMFSampleAllocatorControl> control; CHECK(source.As(&control));
        ComPtr<IMFVideoSampleAllocatorEx> allocator;
        CHECK(MFCreateVideoSampleAllocatorEx(IID_PPV_ARGS(&allocator)));
        CHECK(control->SetDefaultAllocator(0,allocator.Get()));
        ComPtr<IMFPresentationDescriptor> pd;
        CHECK(source->CreatePresentationDescriptor(&pd));
        CHECK(pd->SelectStream(0));
        ComPtr<IMFStreamDescriptor> sd; BOOL selected;
        CHECK(pd->GetStreamDescriptorByIndex(0,&selected,&sd));
        ComPtr<IMFMediaTypeHandler> handler; CHECK(sd->GetMediaTypeHandler(&handler));
        ComPtr<IMFMediaType> type; CHECK(handler->GetMediaTypeByIndex(i,&type));
        CHECK(handler->SetCurrentMediaType(type.Get()));
        PROPVARIANT pos{}; CHECK(source->Start(pd.Get(),nullptr,&pos));
        ComPtr<IMFMediaEvent> event;
        CHECK(source->GetEvent(MF_EVENT_FLAG_NO_WAIT,&event));
        PROPVARIANT value{}; CHECK(event->GetValue(&value));
        if(value.vt!=VT_UNKNOWN) return 1;
        ComPtr<IMFMediaStream> stream;
        CHECK(value.punkVal->QueryInterface(IID_PPV_ARGS(&stream))); PropVariantClear(&value);
        CHECK(stream->GetEvent(MF_EVENT_FLAG_NO_WAIT,event.ReleaseAndGetAddressOf()));
        LONGLONG previous=0;
        for(int j=0;j<6;++j) {
            const bool blank=j==0 || j==4;
            if(blank) { std::lock_guard lock(gate); live=false; }
            else {
                std::vector<BYTE> data(1280*720*3/2,80+j);
                memset(data.data()+1280*720,100,1280*720/4);
                memset(data.data()+1280*720*5/4,170,1280*720/4);
                publish(data.data(),1280,720,false);
            }
            CHECK(stream->RequestSample(nullptr));
            CHECK(stream->GetEvent(MF_EVENT_FLAG_NO_WAIT,event.ReleaseAndGetAddressOf()));
            CHECK(event->GetValue(&value));
            if(value.vt!=VT_UNKNOWN) return 1;
            ComPtr<IMFSample> sample;
            CHECK(value.punkVal->QueryInterface(IID_PPV_ARGS(&sample))); PropVariantClear(&value);
            LONGLONG stamp,duration; CHECK(sample->GetSampleTime(&stamp)); CHECK(sample->GetSampleDuration(&duration));
            if(stamp<=previous || duration!=10000000/(i?60:30)) return 1;
            previous=stamp;
            ComPtr<IMFMediaBuffer> buffer; CHECK(sample->GetBufferByIndex(0,&buffer));
            BYTE* pixels; DWORD size; CHECK(buffer->Lock(&pixels,nullptr,&size));
            bool ok=size==frameBytes && pixels[0]==(blank?36:80+j) &&
                pixels[1920*1080]==(blank?128:100) && pixels[1920*1080+1]==(blank?128:170);
            printf("fps=%d sample=%d bytes=%lu Y=%u\n",i?60:30,j,size,pixels[0]);
            buffer->Unlock(); if(!ok) return 1;
        }
        CHECK(source->Stop()); CHECK(source->Shutdown());
    }
    return 0;
}
