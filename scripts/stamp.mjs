// Marks every file address with the version being published, so a browser can never mix old and new files.
// Usage: node scripts/stamp.mjs <site folder> <version>
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const [dir, version] = process.argv.slice(2);
if (!dir || !/^[\w-]+$/.test(version ?? '')) throw new Error('Usage: stamp.mjs <site folder> <version>');
const edit = (file, changes) => {
  let s = readFileSync(`${dir}/${file}`, 'utf8');
  for (const [find, to] of changes) { if (!s.match(find)) throw new Error(`${file}: nothing matches ${find}`); s = s.replace(find, to); }
  writeFileSync(`${dir}/${file}`, s);
};
edit('index.html', [[/(href|src)="((?:css|js|data)\/[^"?]+|vendor\/leaflet[^"?]+|icon\.svg|manifest\.webmanifest)"/g, `$1="$2?v=${version}"`], [/<meta name="version" content="[^"]*">/, `<meta name="version" content="${version}">`]]);
for (const f of readdirSync(`${dir}/js`)) if (/from '\.\//.test(readFileSync(`${dir}/js/${f}`, 'utf8'))) edit(`js/${f}`, [[/from '(\.\/[\w-]+\.js)'/g, `from '$1?v=${version}'`]]);
edit('js/app.js', [[/const BUILD = ''/, `const BUILD = '${version}'`]]);
writeFileSync(`${dir}/version.txt`, version);
// The copy kept for use without internet: every file under the address the page asks for it by.
const list = (d) => readdirSync(`${dir}/${d}`, { withFileTypes: true }).flatMap((f) => f.isDirectory() ? list(`${d}/${f.name}`) : `${d}/${f.name}`);
const files = ['icon.svg', 'manifest.webmanifest', ...['css', 'js', 'data', 'vendor'].flatMap(list)].filter((f) => !/LICENSE/.test(f)).map((f) => f.startsWith('vendor/fonts/') ? f : `${f}?v=${version}`);
edit('sw.js', [[/const VERSION = '', FILES = \[\];/, `const VERSION = '${version}', FILES = ${JSON.stringify(files)};`]]);
