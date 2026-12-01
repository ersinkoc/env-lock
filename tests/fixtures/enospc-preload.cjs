// Preloaded with `node --require` by the CLI tests. Emulates the disk filling
// up half-way through writing a *.lock file: the target is opened (and, with
// the default 'w' flag, truncated), half of the data is written, then ENOSPC
// is thrown, which is what fs.writeFileSync does on a full disk.
const fs = require('node:fs');

const original = fs.writeFileSync;
fs.writeFileSync = function writeFileSync(file, data, options) {
  if (typeof file === 'string' && file.includes('.lock')) {
    const opts = options && typeof options === 'object' ? options : {};
    const fd = fs.openSync(file, opts.flag || 'w', opts.mode || 0o666);
    const text = String(data);
    fs.writeSync(fd, text.slice(0, Math.floor(text.length / 2)));
    fs.closeSync(fd);
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  }
  return original.call(this, file, data, options);
};
