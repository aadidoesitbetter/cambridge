// Run by scripts/smoke.js with isolated user data and a hidden window.
const { app, dialog, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
if(process.env.CAMBRIDGE_SW_DECODE==='1') app.commandLine.appendSwitch('disable-accelerated-video-decode');
app.setPath('userData', process.env.CAMBRIDGE_SMOKE_DIRECTORY);
const timer = setTimeout(() => fail(new Error('Electron startup timed out')), 120_000);
function fail(error) {
  clearTimeout(timer);
  console.error('[Smoke]', error.message);
  app.exit(1);
}
dialog.showErrorBox = (_title, message) => fail(new Error(message));
let attached = false;
app.on('browser-window-created', (_event, window) => {
  if (attached) return; attached = true;
  window.webContents.setBackgroundThrottling(false);
  window.webContents.on('render-process-gone', () => fail(new Error('Renderer exited')));
  window.webContents.on('preload-error', (_event, _path, error) => fail(error));
  window.webContents.on('did-fail-load', (_event, code, description) => fail(new Error(code + ': ' + description)));
  window.webContents.once('did-finish-load', async () => {
    try {
      const state = await window.webContents.executeJavaScript(`(async () => {
        const state = await window.cambridge.getInitialState();
        return { hasToken: /^[a-f0-9]{32}$/.test(state.token), http: state.ports.http,
          title: document.title, nodeDisabled: typeof require === 'undefined',
          outputDisabled: document.getElementById('cameraControls').disabled };
      })()`);
      assert.equal(state.hasToken, true);
      assert.equal(state.http, 9000);
      assert.equal(state.title, 'Cambridge');
      assert.equal(state.nodeDisabled, true);
      assert.equal(state.outputDisabled, true);
      const fs = require('node:fs');
      const artifacts = path.join(__dirname, '../artifacts/ui'); fs.mkdirSync(artifacts, { recursive: true });
      const paint = async (target = window) => { await target.webContents.capturePage(); await new Promise(resolve => setTimeout(resolve, 200)); };
      const checkLayout = async target => {
        await paint(target);
        const layout = await target.webContents.executeJavaScript('({ width: innerWidth, content: document.documentElement.scrollWidth })');
        assert.ok(layout.content <= layout.width, 'Horizontal overflow');
      };
      await checkLayout(window);
      await window.webContents.executeJavaScript("document.getElementById('openSettings').click()");
      const preferences = await window.webContents.executeJavaScript("window.cambridge.preferences()");
      assert.equal(preferences.reconnect, true);
      assert.equal(preferences.closeToTray, true);
      assert.equal(preferences.minimizeToTray, false);
      await window.webContents.executeJavaScript('document.getAnimations().forEach(animation => animation.finish())');
      await paint();
      fs.writeFileSync(path.join(artifacts,'settings.png'),(await window.webContents.capturePage()).toPNG());
      await window.webContents.executeJavaScript("document.getElementById('reconnect').click()");
      assert.equal(await window.webContents.executeJavaScript("window.cambridge.preferences().then(p=>p.reconnect)"), false);
      await window.webContents.executeJavaScript("document.getElementById('reconnect').click(); document.getElementById('closeSettings').click()");
      assert.equal(await window.webContents.executeJavaScript("window.cambridge.preferences().then(p=>p.reconnect)"), true);
      await paint();
      fs.writeFileSync(path.join(artifacts,'phase5.png'),(await window.webContents.capturePage()).toPNG());
      await window.webContents.executeJavaScript("document.getElementById('openPairing').focus(); document.getElementById('openPairing').click()");
      assert.equal(await window.webContents.executeJavaScript("document.getElementById('pairingDialog').open && document.getElementById('pairingDialog').contains(document.activeElement)"), true);
      await window.webContents.executeJavaScript("document.getElementById('closePairing').click()");
      assert.equal(await window.webContents.executeJavaScript("document.activeElement.id"), 'openPairing');
      await window.webContents.executeJavaScript("document.getElementById('theme').value = 'dark'; document.getElementById('theme').dispatchEvent(new Event('change')); document.getElementById('diagnostics').open = true");
      await paint();
      fs.writeFileSync(path.join(artifacts, 'desktop-dark.png'), (await window.webContents.capturePage()).toPNG());
      await window.webContents.executeJavaScript("document.getElementById('theme').value = 'light'; document.getElementById('theme').dispatchEvent(new Event('change')); document.getElementById('btnTogglePreview').click(); document.getElementById('mirror').click()");
      assert.equal(await window.webContents.executeJavaScript("document.getElementById('previewMutedNotice').hidden"), false);
      assert.equal(await window.webContents.executeJavaScript("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()"), '#f9f9ff');
      const size = window.getContentSize(); window.setContentSize(size[0] + 1, size[1]);
      fs.writeFileSync(path.join(artifacts, 'desktop-light.png'), (await window.webContents.capturePage()).toPNG());
      await paint();
      fs.writeFileSync(path.join(artifacts, 'desktop-light.png'), (await window.webContents.capturePage()).toPNG());
      const phone = new BrowserWindow({ width: 390, height: 844, useContentSize: true, show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
      await phone.loadFile(path.join(__dirname, '../dist/phone/index.html'));
      await checkLayout(phone);
      assert.equal(await phone.webContents.executeJavaScript("document.getElementById('btnToggleStream').disabled"), true);
      await phone.webContents.executeJavaScript("document.getElementById('btnFlipCamera').click(); document.getElementById('resolution').value = '720'; document.getElementById('resolution').dispatchEvent(new Event('change'))");
      assert.equal(await phone.webContents.executeJavaScript("document.getElementById('statLens').textContent"), 'Front');
      fs.writeFileSync(path.join(artifacts, 'phone-portrait.png'), (await phone.webContents.capturePage()).toPNG());
      await phone.webContents.executeJavaScript("document.getElementById('phoneMirror').click(); document.getElementById('openPairing').click()");
      assert.equal(await phone.webContents.executeJavaScript("document.getElementById('pairingDialog').open && document.getElementById('localVideo').classList.contains('mirrored')"), true);
      await phone.webContents.executeJavaScript("document.getElementById('donePairing').click()");
      assert.equal(await phone.webContents.executeJavaScript("document.getElementById('pairingDialog').open"), false);
      phone.setContentSize(320, 700); await checkLayout(phone);
      phone.setContentSize(844, 390);
      await checkLayout(phone);
      fs.writeFileSync(path.join(artifacts, 'phone-landscape.png'), (await phone.webContents.capturePage()).toPNG());
      // Only trust a loopback leaf signed by this run's disposable test CA.
      const { X509Certificate } = require('node:crypto');
      const root = new X509Certificate(fs.readFileSync(path.join(app.getPath('userData'), 'ca/rootCA.crt')));
      phone.webContents.session.setCertificateVerifyProc(({hostname, certificate}, done) => {
        const leaf = new X509Certificate(certificate.data);
        done(hostname === '127.0.0.1' && leaf.checkIP(hostname) && leaf.verify(root.publicKey) ? 0 : -3);
      });
      const desktop = code => window.webContents.executeJavaScript(code);
      const mobile = code => phone.webContents.executeJavaScript(code);
      const until = async (evaluate, condition, attempts = 50) => {
        for (let i = 0; i < attempts; ++i) {
          if (await evaluate(condition)) return;
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        throw Error('Timed out waiting for ' + condition + ' ' + await desktop("document.getElementById('outputState').textContent + '/' + document.getElementById('statusText').textContent"));
      };
      phone.setContentSize(390, 844);
      await desktop("document.getElementById('openPairing').click()");
      for (const mode of ['direct','usb','lan']) {
        await desktop("document.querySelector('[data-link=" + mode + "]').click()");
        assert.equal(await desktop("document.querySelector('#links [aria-pressed=true]').dataset.link"), mode);
        assert.equal(await desktop("document.getElementById('hotspot').hidden"), mode !== 'direct');
        assert.equal(await desktop("document.getElementById('pairingDialog').scrollWidth <= document.getElementById('pairingDialog').clientWidth"), true);
        if (mode === 'direct') {
          await desktop('document.getAnimations().forEach(animation => animation.finish())');
          await paint();
          fs.writeFileSync(path.join(artifacts,'directlink.png'),(await window.webContents.capturePage()).toPNG());
        }
      }
      await phone.loadURL('https://127.0.0.1:9001/');
      await until(desktop, "document.querySelector('#nearby button') !== null");
      assert.equal(await mobile("document.getElementById('btnToggleStream').disabled"), true);
      await paint();
      fs.writeFileSync(path.join(artifacts, 'radar.png'), (await window.webContents.capturePage()).toPNG());
      await desktop("document.querySelector('#nearby button').click()");
      await until(mobile, "document.getElementById('invite').open");
      await mobile("document.getElementById('accept').click()");
      await until(mobile, "!document.getElementById('btnToggleStream').disabled");
      await until(desktop, "!document.getElementById('pairingDialog').open");
      assert.equal(await mobile("document.getElementById('localVideo').srcObject === null"), true);
      await phone.loadURL('https://127.0.0.1:9001/');
      await desktop("document.getElementById('openPairing').click()");
      await until(desktop, "document.querySelector('#nearby button')?.textContent.endsWith('Connect')");
      await desktop("document.querySelector('#nearby button').click()");
      await until(mobile, "!document.getElementById('btnToggleStream').disabled");
      await paint(phone);
      fs.writeFileSync(path.join(artifacts,'phone-ready.png'),(await phone.webContents.capturePage()).toPNG());
      if (fs.existsSync(path.join(__dirname, '../artifacts/mf/CambridgeCamera.exe'))) {
        if(process.argv.includes('--performance')) assert.equal(await desktop("document.getElementById('performanceMode').checked"),true);
        else if(process.env.CAMBRIDGE_NATIVE==='1') await desktop("document.getElementById('performanceMode').click()");
        await desktop("document.getElementById('outputToggle').click()");
        await until(desktop, "document.getElementById('outputToggle').textContent === 'Stop Virtual Camera'", 160);
        await desktop("document.getElementById('hdDelay').click()");
        await until(mobile, "document.getElementById('frameRate').value==='30' && document.getElementById('resolution').value==='1080' && document.getElementById('bitrate').value==='8000000'");
        assert.equal(await desktop("document.getElementById('lowDelay') === null"), true);
        // Keep each benchmark at the requested profile, including overload cases.
        await desktop("document.getElementById('delayGuard').checked=false");
        console.log('[Smoke] GPU features',app.getGPUFeatureStatus().video_decode,app.getGPUFeatureStatus().video_encode);
        const [height,fps] = process.env.CAMBRIDGE_TEST_PROFILE.split('p').map(Number);
        console.log('[Smoke] Synthetic source',height,'p',fps);
        await mobile(`(() => {
          const height=${height}, fps=${fps};
          for(const [id,value] of [['resolution',height],['frameRate',fps]]){
            const el=document.getElementById(id);
            el.value=String(value); el.dispatchEvent(new Event('change'));
          }
          const canvas = document.createElement('canvas');
          canvas.width=height*16/9; canvas.height=height;
          const ctx=canvas.getContext('2d');
          ctx.scale(height/1080,height/1080);
          setInterval(() => {
            ctx.fillStyle='rgb(32,128,192)'; ctx.fillRect(0,0,1920,1080);
            // Two complementary rows encode the low 16 bits of the shared PC clock.
            const now=Date.now();
            for(let bit=0;bit<16;bit++) {
              const on=(now>>bit)&1;
              ctx.fillStyle=on?'white':'black'; ctx.fillRect(bit*120,0,120,135);
              ctx.fillStyle=on?'black':'white'; ctx.fillRect(bit*120,135,120,135);
            }
          }, Math.round(1000/fps));
          navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(fps);
          document.getElementById('btnToggleStream').click();
        })()`);
        await until(desktop, "document.getElementById('outputState').textContent === 'Sending video'");
        await mobile("window.dispatchEvent(new Event('offline'))");
        await until(mobile, "document.getElementById('localVideo').srcObject === null");
        await until(desktop, "document.getElementById('outputState').textContent.startsWith('Showing standby')");
        await mobile("window.dispatchEvent(new Event('online'))");
        await until(desktop, "document.getElementById('outputState').textContent === 'Sending video'", 120);
        await until(desktop, "document.getElementById('metricSend').textContent.includes('Mbps')", 100);
        await until(desktop, "document.getElementById('metricBridge').textContent.includes('ms')", 100);
        console.log('[Smoke] Output engine',await desktop("document.getElementById('engineStatus').textContent"));
        console.log('[Smoke] Active stream recovered after offline/online without another approval');
        if (process.env.CAMBRIDGE_SYSTEM_TEST) {
          assert.equal(await desktop("document.getElementById('receiverVideo').srcObject === null"), true);
          const output = await desktop(`(async () => {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const cam = devices.find(d => d.kind==='videoinput' && d.label.includes('Cambridge Virtual Camera'));
            if (!cam) throw Error('Cambridge missing from Chromium device list');
            const stream = await navigator.mediaDevices.getUserMedia({audio:false, video:{
              deviceId:{exact:cam.deviceId},width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:${fps}}
            }});
            try {
              const video = document.createElement('video'); video.muted=true;
              video.srcObject=stream; await video.play();
              const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
              for(let i=0;i<40;i++){
                ctx.drawImage(video,0,video.videoHeight/2,video.videoWidth,video.videoHeight/2,0,0,1,1);
                const [r,g,b]=ctx.getImageData(0,0,1,1).data;
                if(b>g+20 && g>r+30) {
                  const outputOnly=${process.env.CAMBRIDGE_OUTPUT_ONLY==='1'};
                  if(!outputOnly) document.getElementById('btnTogglePreview').click();
                  const preview=document.getElementById('receiverVideo');
                  if(!outputOnly) await preview.play();
                  const sample = async target => {
                    const canvas=document.createElement('canvas');
                    const reader=canvas.getContext('2d',{willReadFrequently:true});
                    const data=[]; const started=performance.now();
                    let last=-1;
                    for(let j=0;j<100;j++){
                      await new Promise(resolve=>setTimeout(resolve,25));
                      const now=Date.now();
                      reader.drawImage(target,0,0,target.videoWidth,target.videoHeight/4,0,0,16,2);
                      const pixels=reader.getImageData(0,0,16,2).data;
                      let stamp=0,valid=true;
                      for(let k=0;k<16;k++){
                        const a=pixels[4*k], b=pixels[4*k+64];
                        if(Math.abs(a-b)<90) valid=false;
                        if(a>b) stamp|=1<<k;
                      }
                      const age=(now-stamp)&65535;
                      if(valid && age<5000 && stamp!==last) { data.push(age); last=stamp; }
                    }
                    if(data.length<5) throw Error('Insufficient valid timestamp frames: '+data.length);
                    data.sort((a,b)=>a-b);
                    return {samples:data.length,observedPerSecond:Math.round(data.length*1000/(performance.now()-started)), medianMs:data[Math.floor(data.length/2)], p95Ms:data[Math.floor(data.length*.95)]};
                  };
                  // Optional low-overhead probe. Read just two Y-plane strips
                  // from decoded frames before presentation. Count repeated stamps.
                  const trackSample = async target => {
                    const reader = new MediaStreamTrackProcessor({track:target.srcObject.getVideoTracks()[0],maxBufferSize:1}).readable.getReader();
                    const data=[], started=performance.now(), bytes=new Uint8Array(4096*4);
                    let last=-1, repeats=0;
                    try {
                      while(performance.now()-started<4500){
                        const {done,value:f}=await reader.read();
                        if(done) break;
                        try {
                          const now=Date.now(), w=f.visibleRect.width, h=f.visibleRect.height;
                          if(f.format!=='I420' && f.format!=='NV12') throw Error('Unexpected track format '+f.format);
                          let stamp=0, valid=true;
                          for(let row=0;row<2;row++) {
                            const rect={x:f.visibleRect.x,y:f.visibleRect.y+((h*(2*row+1)/16)&~1),width:w,height:2};
                            const [y]=await f.copyTo(bytes,{rect});
                            for(let k=0;k<16;k++){
                              const a=bytes[y.offset+Math.floor((k+.5)*w/16)];
                              if(a>70 && a<180) valid=false;
                              if(!row && a>=180) stamp|=1<<k;
                              if(row && (a>=180)===!!(stamp&(1<<k))) valid=false;
                            }
                          }
                          const age=(now-stamp)&65535;
                          if(valid && age<5000) {
                            if(stamp===last) repeats++;
                            else { data.push(age);last=stamp; }
                          }
                        } finally {f.close();}
                      }
                    } finally {await reader.cancel();}
                    if(data.length<5) throw Error('Missing timestamps');
                    data.sort((a,b)=>a-b);
                    return {samples:data.length,repeats,observedPerSecond:Math.round(data.length*1000/(performance.now()-started)),
                      medianMs:data[Math.floor(data.length/2)],p95Ms:data[Math.floor(data.length*.95)]};
                  };
                  const measure=${process.env.CAMBRIDGE_TRACK_SAMPLE==='1'} ? trackSample : sample;
                  const [previewAge,virtualAge]=await Promise.all([outputOnly ? null : measure(preview),measure(video)]);
                  if(!outputOnly) document.getElementById('btnTogglePreview').click();
                  return [cam.label,video.videoWidth,video.videoHeight,stream.getVideoTracks()[0].getSettings().frameRate,r,g,b,
                    {previewAge,virtualAge,engine:document.getElementById('engineStatus').textContent,received:document.getElementById('metricFps').textContent,
                    encoded:document.getElementById('metricEncode').textContent,
                    delivered:document.getElementById('metricAck').textContent, skipped:document.getElementById('metricSkipped').textContent,
                    jitter:document.getElementById('metricJitter').textContent,decode:document.getElementById('metricDecode').textContent,
                    ipc:document.getElementById('metricSize').textContent,copy:document.getElementById('metricCopy').textContent,bridge:document.getElementById('metricBridge').textContent,codec:document.getElementById('metricCodec').textContent}];
                }
                await new Promise(resolve=>setTimeout(resolve,80));
              }
              throw Error('Missing synthetic camera color');
            } finally { stream.getTracks().forEach(track=>track.stop()); }
          })()`);
          console.log('Chromium camera, dimensions, negotiated fps, RGB:',output);
        }
        if(process.argv.includes('--performance')){
          await desktop("document.getElementById('performanceMode').click()");
          await until(desktop,"document.getElementById('engineStatus').textContent==='Standard output' && document.getElementById('metricCopy').textContent.includes('ms')",80);
          await desktop("document.getElementById('performanceMode').click()");
          await until(desktop,"document.getElementById('engineStatus').textContent.startsWith('H.264 /')",80);
          console.log('[Smoke] Restored native output after switching to standard live');
        }
        await mobile("document.getElementById('btnToggleStream').click()");
        await until(desktop, "document.getElementById('outputState').textContent === 'Showing standby frame'");
        await desktop("document.getElementById('outputToggle').click()");
        await until(desktop, "document.getElementById('outputToggle').textContent === 'Start Virtual Camera'");
      }
      phone.webContents.session.setCertificateVerifyProc(null);
      phone.destroy();
      const hide = window.hide.bind(window);
      let hiddenToTray = false;
      window.hide = () => { hiddenToTray = true; hide(); };
      window.emit('minimize');
      assert.equal(hiddenToTray, false);
      await desktop("window.cambridge.preferences('minimizeToTray',true)");
      window.emit('minimize');
      assert.equal(hiddenToTray, true);
      assert.equal(await desktop("document.title"), 'Cambridge');
      clearTimeout(timer);
      console.log('[Smoke] Main, CA startup, preload IPC, UI controls and desktop/mobile layouts passed.');
      app.quit();
    } catch (error) { fail(error); }
  });
});
require(path.join(__dirname, '../dist/main/index.js'));
