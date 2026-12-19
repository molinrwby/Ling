import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// 插件快照只保存普通文件；忽略符号链接与 .git，绝不跟随到插件目录之外。
// 这些快照用于版本回滚和卸载后的恢复，不替代插件数据目录的备份。
function collectPackageFiles(root, rel = '', out = []) {
  for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (entry.name === '.git') continue;
      collectPackageFiles(root, relative, out);
    } else if (entry.isFile()) {
      const absolute = path.join(root, relative);
      const stat = fs.statSync(absolute);
      out.push({ relative, absolute, size: stat.size, mode: stat.mode & 0o777 });
    }
  }
  return out;
}

/** 计算插件目录的内容指纹，并返回文件/字节统计。 */
export function inspectPluginPackage(root) {
  const files = collectPackageFiles(root);
  const hash = createHash('sha256');
  let bytes = 0;
  for (const file of files) {
    const content = fs.readFileSync(file.absolute);
    hash.update(file.relative.split(path.sep).join('/'));
    hash.update('\0');
    hash.update(content);
    hash.update('\0');
    bytes += content.length;
  }
  return { hash: hash.digest('hex'), files: files.length, bytes };
}

/** 把插件源码复制到指定目标目录（目标必须尚未存在或为空目录）。 */
export function copyPluginPackage(root, target) {
  const files = collectPackageFiles(root);
  fs.mkdirSync(target, { recursive: true });
  for (const file of files) {
    const destination = path.join(target, ...file.relative.split('/'));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(file.absolute, destination);
    try { fs.chmodSync(destination, file.mode); } catch { /* Windows 上忽略不可设置的位 */ }
  }
  return { files: files.length };
}

export function isSnapshotHash(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}
