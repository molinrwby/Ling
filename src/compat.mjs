/**
 * 翎的版本与兼容性契约。
 *
 * 书稿格式版本独立于应用版本；应用升级时必须先备份，再通过显式迁移提高格式版本。
 * 插件用 apiVersion + compat 声明自己依赖的宿主契约，宿主在激活前校验，不兼容就不加载。
 */
import { readFileSync } from 'node:fs';

export const APP_VERSION = JSON.parse(readFileSync(new URL('./release-version.json', import.meta.url), 'utf8')).version;
export const LIBRARY_VERSION = 2;
export const PLUGIN_API_VERSIONS = Object.freeze([1, 2]);
export const PLUGIN_FORMAT_VERSIONS = Object.freeze([LIBRARY_VERSION]);
export const PLUGIN_FORMAT_VERSION = LIBRARY_VERSION;
export const MIN_PLUGIN_COMPAT_VERSION = '0.0.0';

const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** 解析三段数字版本；插件清单声明不接受范围符或预发布后缀，避免静默误判。 */
export function parseSemver(value) {
  if (typeof value !== 'string') return null;
  const match = SEMVER_PATTERN.exec(value.trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

/** 返回负数/0/正数，语义同 localeCompare 的数字版本比较。 */
export function compareSemver(left, right) {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) throw new TypeError('版本号必须为 x.y.z 三段数字');
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

/**
 * 把插件清单的版本声明规范化为可展示、可校验的兼容信息。
 * 为兼容旧插件：省略 apiVersion 视为 1；省略 compat.minAppVersion 视为无最低要求；
 * 省略 compat.formatVersion 视为面向当前书稿格式。显式写出的不兼容声明一律拒绝加载。
 */
export function normalizePluginCompatibility(raw = {}, host = {}) {
  const appVersion = host.appVersion || APP_VERSION;
  const formatVersion = host.formatVersion || PLUGIN_FORMAT_VERSION;
  const supportedApis = host.pluginApiVersions || PLUGIN_API_VERSIONS;
  const supportedFormats = host.pluginFormatVersions || PLUGIN_FORMAT_VERSIONS;
  const problems = [];
  const apiVersion = raw.apiVersion === undefined ? 1 : raw.apiVersion;
  if (!Number.isInteger(apiVersion) || !supportedApis.includes(apiVersion)) {
    problems.push(`apiVersion 仅支持 ${supportedApis.map((v) => `v${v}`).join('、')}，当前声明为 ${String(apiVersion)}`);
  }

  let declared = {};
  if (raw.compat !== undefined) {
    if (!raw.compat || typeof raw.compat !== 'object' || Array.isArray(raw.compat)) {
      problems.push('compat 必须是包含 minAppVersion、formatVersion 的对象');
    } else {
      declared = raw.compat;
    }
  }

  let minAppVersion = MIN_PLUGIN_COMPAT_VERSION;
  if (declared.minAppVersion !== undefined) {
    const parsed = parseSemver(declared.minAppVersion);
    if (!parsed) {
      problems.push('compat.minAppVersion 必须是 x.y.z 三段数字版本号');
    } else {
      minAppVersion = declared.minAppVersion.trim();
      if (compareSemver(appVersion, minAppVersion) < 0) {
        problems.push(`需要翎 ${minAppVersion} 或更高版本，当前为 ${appVersion}`);
      }
    }
  }

  const declaredFormat = declared.formatVersion === undefined ? formatVersion : declared.formatVersion;
  if (!Number.isInteger(declaredFormat) || declaredFormat < 1) {
    problems.push('compat.formatVersion 必须是正整数');
  } else if (!supportedFormats.includes(declaredFormat)) {
    problems.push(`书稿格式版本不兼容：插件需要 v${declaredFormat}，当前支持 ${supportedFormats.map((v) => `v${v}`).join('、')}`);
  }

  return {
    apiVersion,
    compat: { minAppVersion, formatVersion: declaredFormat },
    problems,
    compatible: problems.length === 0
  };
}
