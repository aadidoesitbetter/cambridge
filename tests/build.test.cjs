const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { build } = require('../scripts/build');
const { run } = require('../scripts/dev');

test('watch builds all entries and copies subsequent static changes', async t => {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.build-test-'));
  fs.cpSync('src', path.join(root, 'src'), { recursive: true });
  let active;
  t.after(async () => {
    await active?.dispose();
    assert.equal(path.dirname(root), process.cwd());
    fs.rmSync(root, { recursive: true, force: true });
  });
  let ready = false;
  active = await build({ projectRoot: root, watch: true, onReady: () => { ready = true; } });
  assert.equal(ready, true);
  for (const entry of ['main/index.js', 'main/preload.js', 'renderer/app.js', 'renderer/encoded.js', 'phone/client.js']) {
    assert.ok(fs.statSync(path.join(root, 'dist', entry)).size > 0);
  }
  const marker = '\n/* watch regression marker */\n';
  fs.appendFileSync(path.join(root, 'src/phone/styles.css'), marker);
  await new Promise((resolve, reject) => {
    const deadline = Date.now() + 5000;
    const timer = setInterval(() => {
      if (fs.readFileSync(path.join(root, 'dist/phone/styles.css'), 'utf8').includes(marker)) {
        clearInterval(timer); resolve();
      } else if (Date.now() > deadline) {
        clearInterval(timer); reject(new Error('Static asset did not update'));
      }
    }, 50);
  });
});

test('dev never launches Electron before build success and cleans up on exit', async () => {
  let release;
  let spawned = false;
  let disposed = false;
  const child = new EventEmitter();
  child.exitCode = null;
  child.kill = () => {};
  const running = run({
    buildProject: () => new Promise(resolve => { release = () => resolve({ dispose: async () => { disposed = true; } }); }),
    electronPath: 'test-electron',
    spawnProcess: () => { spawned = true; return child; }
  });
  assert.equal(spawned, false);
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(spawned, true);
  child.exitCode = 0;
  child.emit('exit', 0, null);
  await running;
  assert.equal(disposed, true);
  await assert.rejects(run({
    buildProject: async () => { throw new Error('compile failure'); },
    spawnProcess: () => { throw new Error('must not launch'); }
  }), /compile failure/);
});
