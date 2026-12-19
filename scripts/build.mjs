#!/usr/bin/env node
/**
 * 翎 · 前端构建
 * 把 public/src/app.js（连同编辑器与 npm 依赖）打包成浏览器可加载的 ESM，
 * 并把新版界面样式复制到 public/dist/app.css。后端与插件客户端不需要构建。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'public', 'dist');
await fs.mkdir(outDir, { recursive: true });

const shared = {
  absWorkingDir: root,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome110', 'edge110', 'firefox110', 'safari16'],
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'info',
  metafile: true
};
// 编辑器共享运行时独立输出，应用主包不包含它；内置编辑器插件按需动态加载。
await build({ ...shared, entryPoints: ['public/src/editor-engines.js'], outfile: 'public/dist/editor-engines.js' });
const result = await build({ ...shared, entryPoints: ['public/src/app.js'], outfile: 'public/dist/app.js' });

await fs.copyFile(path.join(root, 'public', 'styles', 'app.css'), path.join(outDir, 'app.css'));
const outputs = Object.entries(result.metafile.outputs);
for (const [file, info] of outputs) {
  console.log(`built ${file} — ${(info.bytes / 1024).toFixed(1)} KB`);
}
