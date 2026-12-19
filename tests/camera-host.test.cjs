const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {PassThrough}=require('node:stream');
const childProcess=require('node:child_process');
const {source}=require('./source.cjs');

test('camera accepts one validated frame at a time and isolates restarted sessions',async t=>{
  const children=[];
  t.mock.method(childProcess,'spawn',()=>{
    const child=Object.assign(new EventEmitter(),{
      stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),exitCode:0
    });
    children.push(child);
    queueMicrotask(()=>child.stdout.write('READY\n'));
    return child;
  });
  const {CameraHost}=source('src/main/camera-host.ts');
  const camera=new CameraHost();
  const id=await camera.start('mock');
  const frame=Buffer.alloc(18);
  frame.writeUInt32LE(2);frame.writeUInt32LE(2,4);
  for(const bytes of [frame.subarray(0,11),frame.subarray(0,16),Buffer.alloc(13),{},null])
    await assert.rejects(camera.frame(id,bytes));
  frame.writeUInt32LE(32,8);
  await assert.rejects(camera.frame(id,frame));
  frame.writeUInt32LE(1,8);
  const pending=camera.frame(id,frame);
  await assert.rejects(camera.frame(id,frame),/pending/);
  assert.deepEqual(children[0].stdin.read(),frame);
  children[0].stdout.write('ACK\n');
  await pending;
  const encoded=Buffer.alloc(22);
  encoded.writeUInt32LE(1920);encoded.writeUInt32LE(1080,4);
  encoded.writeUInt32LE(48,8);encoded.writeUInt32LE(6,12);
  encoded.set([0,0,0,1,0x65,1],16);
  for(const [offset,bad] of [[0,4098],[4,0],[8,128+16],[12,0],[16,99]]) {
    const malformed=Buffer.from(encoded);
    malformed.writeUInt32LE(bad,offset);
    await assert.rejects(camera.frame(id,malformed));
  }
  for(const status of ['GPU','CPU','WAIT','SKIP','RAW']) {
    const result=camera.frame(id,encoded);
    assert.deepEqual(children[0].stdin.read(),encoded);
    children[0].stdout.write(status+'\n');
    assert.equal(await result,status);
  }
  const second=await camera.start('mock');
  camera.stop(id);
  await assert.rejects(camera.frame(id,frame));
  const blank=camera.frame(second,new Uint8Array(12));
  children[0].emit('close',0);
  children[1].stdout.write('ACK\n');
  await blank;
  camera.stop(second);
  await assert.rejects(camera.frame(second,frame));
});
