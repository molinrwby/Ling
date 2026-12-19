import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError } from './errors.mjs';

export function nowIso() { return new Date().toISOString(); }
export function clone(value) { return value === undefined ? undefined : structuredClone(value); }

export function atomicWrite(filePath, text, encoding = 'utf8') {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(tempPath, text, encoding);
  fs.renameSync(tempPath, filePath);
}

export function atomicWriteJson(filePath, value) {
  atomicWrite(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

export function readJson(filePath, label, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new Error(`${label}数据文件无法解析，已停止写入以保护原文件：${filePath}（${error.message}）`);
  }
}

export function resolveInside(baseDir, relativePath) {
  if (typeof relativePath !== 'string' || !relativePath || path.isAbsolute(relativePath)) return null;
  const base = path.resolve(baseDir);
  const resolved = path.resolve(base, relativePath);
  const relative = path.relative(base, resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return resolved;
}

export function copyIfExists(source, target) {
  if (!fs.existsSync(source)) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true, force: true });
}

export function safeUnlink(target) {
  try { fs.rmSync(target, { force: true }); } catch { /* 清理失败不阻断主流程 */ }
}

export function safeId(value, pattern) {
  return typeof value === 'string' && pattern.test(value);
}

export function booleanField(value, label) {
  if (typeof value !== 'boolean') throw new AppError('VALIDATION_ERROR', `${label}必须是布尔值`, { status: 400 });
  return value;
}
