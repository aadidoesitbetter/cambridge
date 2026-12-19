// Stage a standalone development build from the pinned local Electron runtime.
// Only compiled bundles and the camera binaries are allowed into the app.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const pkg = require('../package.json');
const electron = path.dirname(require('electron'));
const runtime = fs.readFileSync(path.join(electron,'version'),'utf8').trim();
if (runtime !== pkg.devDependencies.electron || process.platform !== 'win32' || process.arch !== 'x64')
  throw Error('Expected the pinned Windows x64 Electron runtime');
fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});
const output = fs.mkdtempSync(path.join(root,'artifacts','Cambridge-win-x64-'));
const app = path.join(output,'resources','app');
fs.cpSync(electron, output, {recursive:true, filter: file => path.basename(file) !== 'default_app.asar'});
fs.renameSync(path.join(output,'electron.exe'),path.join(output,'Cambridge.exe'));
fs.mkdirSync(app,{recursive:true});
fs.writeFileSync(path.join(app,'package.json'),JSON.stringify({name:pkg.name,version:pkg.version,main:pkg.main}));
for (const item of ['main/index.js','main/preload.js','phone/index.html','phone/client.js',
  'phone/styles.css','renderer/index.html','renderer/styles.css','renderer/encoded.js','renderer/app.js'].map(x=>'dist/'+x)
  .concat('artifacts/mf/CambridgeCamera.exe','artifacts/mf/CambridgeSource.dll','scripts/camera-setup.ps1')) {
  const dest = path.join(app,item);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.copyFileSync(path.join(root,item),dest);
}
fs.writeFileSync(path.join(output,'Performance mode.cmd'),'@echo off\r\nstart "" "%~dp0Cambridge.exe" --performance\r\n');
fs.writeFileSync(path.join(output,'Start here.txt'),[
  'Cambridge for Windows 11 x64 - unsigned local test build',
  'Keep this directory intact. Quit any other Cambridge copy from the tray.',
  'Run Cambridge.exe. No Node or compiler installation is needed.',
  'For native H.264 output and software preview decoding, quit and run Performance mode.cmd.',
  'Use HD low delay for 1080p30. Select 720p manually if output stalls.',
  'If the Cambridge camera source is already installed, no registration is needed.',
  'For a new PC, review resources/app/scripts/camera-setup.ps1 before running it',
  'with administrator privileges to register the virtual camera. Use -Remove to unregister.',
  'Firewall and certificate trust settings are unchanged by this build.'
].join('\r\n'));
console.log(output);
