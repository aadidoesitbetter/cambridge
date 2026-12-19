const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const temporary = fs.mkdtempSync(path.join(root, '.smoke-test-'));
const env = { ...process.env, CAMBRIDGE_SMOKE_DIRECTORY: temporary };
delete env.ELECTRON_RUN_AS_NODE;
env.CAMBRIDGE_NATIVE = process.argv.includes('--native') ? '1' : '0';
env.CAMBRIDGE_SW_DECODE = process.argv.includes('--software-decode') ? '1' : '0';
env.CAMBRIDGE_OUTPUT_ONLY = process.argv.includes('--output-only') ? '1' : '0';
env.CAMBRIDGE_TRACK_SAMPLE = process.argv.includes('--track') ? '1' : '0';
env.CAMBRIDGE_TEST_PROFILE = process.argv.find(a => /^--(720|1080)p(30|60)$/.test(a))?.slice(2) || '720p30';
if (process.argv.includes('--system-camera')) env.CAMBRIDGE_SYSTEM_TEST = '1';
else delete env.CAMBRIDGE_SYSTEM_TEST;
function cleanup() {
  if (path.dirname(temporary) !== root) throw new Error('Unexpected smoke-test path');
  fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
try {
  const child = spawn(require('electron'), [path.join(root, 'tests/electron-smoke.cjs'), '--hidden', ...(process.argv.includes('--performance') ? ['--performance'] : [])], {
    cwd: root, env, stdio: 'inherit', windowsHide: true
  });
  child.once('error', error => { console.error(error.message); process.exitCode = 1; });
  child.once('close', code => { process.exitCode = code ?? 1; cleanup(); });
} catch (error) {
  console.error('[Smoke] Cannot launch Electron:', error.message);
  process.exitCode = 1;
  cleanup();
}
