// Writes <file>.sha256 next to each exe in release/. Upload them with the release: the in-app
// updater refuses an installer that has no published checksum.
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const dir = path.join(__dirname, '..', 'release');
for (const f of fs.readdirSync(dir).filter(n => /\.exe$/i.test(n) && !/^Uninstall/i.test(n))) {
  const sum = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex');
  fs.writeFileSync(path.join(dir, f + '.sha256'), `${sum}  ${f}\n`);
  console.log(f, sum);
}
