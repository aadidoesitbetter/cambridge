const { spawn } = require('node:child_process');
const path = require('node:path');
const { build } = require('./build');

async function run({ buildProject = build, spawnProcess = spawn, electronPath } = {}) {
  const active = await buildProject({ watch: true });
  let child;
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    if (child && child.exitCode === null) child.kill();
    await active.dispose();
  };
  try {
    const env = { ...process.env, ELECTRON_ENABLE_LOGGING: '1' };
    delete env.ELECTRON_RUN_AS_NODE;
    child = spawnProcess(electronPath || require('electron'), ['.'], {
      cwd: path.resolve(__dirname, '..'), stdio: 'inherit', windowsHide: true, env
    });
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => {
        if (!closing && (code !== 0 || signal)) reject(new Error('Electron exited: ' + (signal || code)));
        else resolve();
      });
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
    });
  } finally {
    await shutdown();
    process.removeListener('SIGINT', shutdown);
    process.removeListener('SIGTERM', shutdown);
  }
}
module.exports = { run };
if (require.main === module) run().catch(error => { console.error('[Dev]', error.message); process.exitCode = 1; });
