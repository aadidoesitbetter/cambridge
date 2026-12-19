const {spawn,execFile}=require('node:child_process');
const path=require('node:path');
const exe=path.resolve(__dirname,'../artifacts/mf/CambridgeCamera.exe');
const host=spawn(exe,['start'],{windowsHide:true});
host.stderr.pipe(process.stderr);
let ready=false, passed=false;
const deadline=setTimeout(()=>{console.error('Camera timed out');host.kill();process.exitCode=1;},25000);
host.stdout.on('data',chunk=>{
  if(ready||!chunk.toString().includes('READY'))return;
  ready=true;
  const data=Buffer.alloc(12+640*360*1.5,128);
  data.writeUInt32LE(640);data.writeUInt32LE(360,4);data.writeUInt32LE(1,8);
  data.fill(96,12,12+640*360);
  const pump=setInterval(()=>{if(!host.stdin.writableNeedDrain)host.stdin.write(data)},33);
  execFile(exe,['read'],{timeout:15000,windowsHide:true},(err,out,stderr)=>{
    console.log(out,stderr);
    if(err)console.error(err.message);
    passed=!err;clearInterval(pump);host.stdin.end();
  });
});
host.on('close',code=>{clearTimeout(deadline);process.exitCode=passed&&code===0?0:1;});
