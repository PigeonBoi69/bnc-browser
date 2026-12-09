'use strict';
const fs = require('fs');
const path = require('path');

// A small JSON file with atomic, debounced writes.
class Store {
  constructor(file, defaults) {
    this.file = file;
    this.data = structuredClone(defaults);
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      this.data = Array.isArray(defaults) ? raw : { ...this.data, ...raw };
    } catch {}
    this._t = null;
  }
  save() {
    clearTimeout(this._t);
    this._t = setTimeout(() => this.flush(), 400);
  }
  flush() {
    clearTimeout(this._t);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      const text = JSON.stringify(this.data, null, 1);
      fs.writeFileSync(tmp, text);
      try { fs.renameSync(tmp, this.file); }
      catch { fs.writeFileSync(this.file, text); try { fs.unlinkSync(tmp); } catch {} }
    } catch (e) { console.error('store write failed', this.file, e.message); }
  }
}
module.exports = { Store };
