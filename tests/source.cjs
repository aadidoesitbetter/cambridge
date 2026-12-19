const esbuild = require('esbuild');
exports.source = function source(file) {
  const code = esbuild.buildSync({ entryPoints: [file], bundle: true, write: false,
    platform: 'node', format: 'cjs', packages: 'external' }).outputFiles[0].text;
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', code)(require, loaded, loaded.exports);
  return loaded.exports;
};
