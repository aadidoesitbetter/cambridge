const {test}=require('node:test');
const assert=require('node:assert/strict');
const {source}=require('./source.cjs');
test('native output starts on a keyframe, skips stale presentation, and fences old peers', t=>{
  const toggle={checked:true},label={};
  const globals={document:{querySelector:()=>toggle,getElementById:()=>label},
    localStorage:{getItem:()=> 'true'},window:{RTCRtpScriptTransform:class{}},
    Worker:class {messages=[]; postMessage(data){this.messages.push(data)} terminate(){this.closed=true}}
  };
  for(const [key,value] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(global,key);
    Object.defineProperty(global,key,{value,configurable:true});
    t.after(()=>old?Object.defineProperty(global,key,old):delete global[key]);
  }
  const {NativeOutput}=source('src/renderer/native-output.ts');
  let busy=false;
  const flags=[];
  const output=new NativeOutput(packet=>{
    if(busy)return false;
    flags.push(new Uint32Array(packet.buffer,0,4)[2]);busy=true;return true;
  });
  t.after(()=>output.attach(null));
  output.attach({getParameters:()=>({codecs:[{mimeType:'video/H264',payloadType:104}]})});
  assert.equal(output.observe(1920,1080,2),false);
  const worker=output.worker;
  const {epoch}=worker.messages.at(-1);
  const send=key=>worker.onmessage({data:{epoch,key,copy:Uint8Array.from([0,0,1,key?101:65,0]).buffer}});
  send(true);send(false);send(false);
  assert.deepEqual(flags,[50]);
  assert.equal(output.observe(1920,1080,2),true);
  output.result(epoch,'GPU'); busy=false; output.flush();
  assert.equal(output.path,'H.264 / D3D11');
  assert.deepEqual(flags,[50,82]);
  output.result(epoch,'SKIP');busy=false;output.flush();
  assert.deepEqual(flags,[50,82,18]);
  output.result(epoch,'RAW');
  assert.equal(output.observe(1920,1080,2),false);
  assert.match(label.textContent,/standard output/);
  busy=false;send(true);
  assert.equal(flags.length,3);
  output.attach(null);
  assert.equal(worker.closed,true);
  output.attach({getParameters:()=>({codecs:[{mimeType:'video/VP8',payloadType:96}]})});
  assert.equal(output.observe(1280,720,0),false);
  assert.match(label.textContent,/H.264 unavailable/);
});

test('encoded worker preserves preview, bounds copies and waits for a key after overflow',async t=>{
  const sent=[],preview=[];
  for(const name of ['onmessage','onrtctransform','postMessage']) {
    const before=Object.getOwnPropertyDescriptor(global,name);
    t.after(()=>before?Object.defineProperty(global,name,before):delete global[name]);
  }
  global.postMessage=data=>sent.push(data);
  source('src/renderer/encoded.ts');
  let feed,requests=0;
  const readable=new ReadableStream({start(controller){feed=controller}});
  const writable=new WritableStream({write(frame){preview.push(frame)}});
  global.onrtctransform({transformer:{readable,writable,sendKeyFrameRequest:async()=>{requests++}}});
  const push=async type=>{
    const frame={type,data:new Uint8Array([0,0,1,101,1]).buffer,getMetadata:()=>({payloadType:104})};
    feed.enqueue(frame);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(preview.at(-1),frame);
  };
  const command=data=>global.onmessage({data});
  command({active:true,epoch:1,types:[104]});
  await push('delta');
  assert.equal(sent.length,0);
  await push('key');
  for(let i=0;i<8;i++)await push('delta');
  assert.equal(sent.length,5);
  command({epoch:0,ack:true});
  for(let i=0;i<5;i++)command({epoch:1,ack:true});
  assert.equal(requests,2);
  await push('delta');
  assert.equal(sent.length,5);
  await push('key');
  assert.equal(sent.length,6);
  for(let burst=0;burst<3;burst++){
    for(let i=0;i<5;i++)await push('delta');
    if(burst<2){
      for(let i=0;i<5;i++)command({epoch:1,ack:true});
      await push('key');
    }
  }
  assert.equal(sent.at(-1).overload,true);
  const beforeStop=sent.length;
  command({active:false,epoch:2});
  await push('key');
  assert.equal(sent.length,beforeStop);
  feed.close();
  await new Promise(resolve=>setImmediate(resolve));
});
