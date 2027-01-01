// 把 office3d 源码打成单文件 IIFE，输出到 actnow/office3d.js
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(dir, '../office3d.js');
const res = await build({
  entryPoints: [path.join(dir, 'main.js')],
  bundle: true, format: 'iife', target: ['es2020'], minify: true, legalComments: 'none', write: false, logLevel: 'info',
});
const js = res.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
fs.writeFileSync(out, js);
console.log('built office3d.js', (Buffer.byteLength(js) / 1024).toFixed(0), 'KB');
