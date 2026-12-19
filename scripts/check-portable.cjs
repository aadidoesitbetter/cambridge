const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {setTimeout: wait} = require('node:timers/promises');
const assert = require('node:assert/strict');
const artifacts = path.resolve(__dirname, '../artifacts');
const dir = fs.readdirSync(artifacts).filter(f=>/^Cambridge-win-x64-[a-z0-9]+$/i.test(f))
  .map(f=>path.join(artifacts,f)).sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs)[0];
if (!dir) throw Error('Build a portable folder first');
const profile = fs.mkdtempSync(path.join(artifacts,'.portable-test-'));
const env = {...process.env};
delete env.ELECTRON_RUN_AS_NODE;
const app=spawn(path.join(dir,'Cambridge.exe'),['--hidden','--user-data-dir='+profile],
  {cwd:dir,windowsHide:true,env,stdio:'inherit'});
const exit=once(app,'exit');
async function test(){
  const cert=path.join(profile,'ca','rootCA.crt');
  try {
    for(let attempt=0; attempt<160; attempt++) {
      if(app.exitCode!==null) throw Error('Packaged app exited early');
      await wait(250);
      if(!fs.existsSync(cert)) continue;
      try {
        const page=await new Promise((resolve,reject)=>{
          const req=https.get('https://127.0.0.1:9001/',{ca:fs.readFileSync(cert),timeout:2000},res=>{
            let text=''; res.on('data',d=>text+=d);res.on('end',()=>resolve(text));
          });
          req.on('timeout',()=>req.destroy(new Error('Timed out'))); req.on('error',reject);
        });
        assert.match(page,/btnToggleStream/);
        console.log('Standalone Cambridge served the phone page with a verified temporary CA');
        return;
      }catch(e){if(e.code!=='ECONNREFUSED')throw e;}
    }
    throw Error('Packaged app startup timed out');
  }finally{
    if(app.exitCode===null)app.kill();
    await exit;
    if(path.dirname(profile)===artifacts)fs.rmSync(profile,{recursive:true,force:true,maxRetries:8,retryDelay:250});
  }
}
test().catch(error=>{console.error(error);process.exitCode=1;});
