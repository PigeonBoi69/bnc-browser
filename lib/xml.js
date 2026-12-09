'use strict';
// Just enough XML reading for WebDAV multistatus replies (namespace prefixes
// differ between servers, so match on the local name).

const decode = s => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, x) => x)
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function blocks(xml, name) {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}
const first = (xml, name) => { const b = blocks(xml, name)[0]; return b === undefined ? '' : decode(b.trim()); };
const has = (xml, name) => new RegExp(`<(?:[\\w-]+:)?${name}[\\s/>]`, 'i').test(xml);
const attrs = (xml, name, attr) => {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}\\s[^>]*?${attr}="([^"]*)"`, 'gi');
  const out = []; let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
};
module.exports = { blocks, first, has, attrs, decode };
