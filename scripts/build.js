const esbuild = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const assets = ['renderer/index.html', 'renderer/styles.css', 'phone/index.html', 'phone/styles.css'];

async function build({ watch = false, projectRoot = root, onReady = () => {} } = {}) {
  const contexts = [];
  const watchers = [];
  let disposed = false;
  function copy(asset) {
    const destination = path.join(projectRoot, 'dist', asset);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(projectRoot, 'src', asset), destination);
  }
  async function dispose() {
    if (disposed) return;
    disposed = true;
    watchers.forEach(watcher => watcher.close());
    await Promise.all(contexts.map(context => context.dispose()));
  }
  try {
    assets.forEach(copy);
    for (const [entry, output, platform, target] of [
      ['main/index.ts', 'main/index.js', 'node', 'node22'],
      ['main/preload.ts', 'main/preload.js', 'node', 'node22'],
      ['renderer/encoded.ts', 'renderer/encoded.js', 'browser', 'chrome134'],
      ['renderer/app.ts', 'renderer/app.js', 'browser', 'chrome134'],
      ['phone/client.ts', 'phone/client.js', 'browser', 'safari16.4']
    ]) {
      contexts.push(await esbuild.context({
        absWorkingDir: projectRoot, entryPoints: ['src/' + entry], outfile: 'dist/' + output,
        bundle: true, sourcemap: true, minify: !watch, logLevel: 'info', platform, target,
        external: platform === 'node' ? ['electron'] : []
      }));
    }
    // Readiness means every bundle has actually compiled successfully.
    await Promise.all(contexts.map(context => context.rebuild()));
    if (watch) {
      for (const directory of ['renderer', 'phone']) {
        watchers.push(fs.watch(path.join(projectRoot, 'src', directory), (_event, file) => {
          const asset = directory + '/' + String(file);
          if (!assets.includes(asset)) return;
          try { copy(asset); } catch (error) { console.error('[Build] Static asset copy failed:', error.message); }
        }));
      }
      await Promise.all(contexts.map(context => context.watch()));
    } else {
      await dispose();
    }
    onReady();
    return { dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
module.exports = { build };
if (require.main === module) {
  let active;
  const shutdown = async () => { await active?.dispose(); };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  build({ watch: process.argv.includes('--watch'), onReady: () => console.log('[Build] Ready.') })
    .then(result => { active = result; })
    .catch(error => { console.error('[Build] Failed:', error.message); process.exitCode = 1; });
}
