#!/usr/bin/env node
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { createApplication } from './application.mjs';

const HELP = `翎 · 本地优先的协作写作工具

用法：
  node src/server.mjs [选项]

选项：
  --port <端口>   监听端口，默认 4317（也可用环境变量 LING_PORT）
  --host <地址>   监听地址，默认 127.0.0.1（只允许本机；局域网协作可设为 0.0.0.0）
  --data <目录>   书稿、账号、备份与插件数据目录，默认 ./data
  --open          启动后自动打开浏览器
  --help          显示这份说明

首次启动后，在浏览器打开页面创建书主账号；之后可在「协作」里生成邀请码。
联网协作用例建议通过 HTTPS 反向代理暴露服务，详见 README。
`;

function parseArgs(argv) {
  const options = { open: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const [name, inlineValue] = arg.includes('=') ? arg.split(/=(.*)/s, 2) : [arg, undefined];
    const takeValue = () => {
      if (inlineValue !== undefined) return inlineValue;
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`选项 ${name} 需要一个值`);
      index += 1;
      return value;
    };
    if (name === '--help' || name === '-h') options.help = true;
    else if (name === '--open') options.open = true;
    else if (name === '--port') options.port = takeValue();
    else if (name === '--host') options.host = takeValue();
    else if (name === '--data') options.data = takeValue();
    else throw new Error(`未知选项：${arg}。使用 --help 查看用法。`);
  }
  return options;
}

function openInBrowser(url) {
  let command;
  let args;
  if (process.platform === 'win32') {
    command = 'cmd';
    args = ['/c', 'start', '', url];
  } else if (process.platform === 'darwin') {
    command = 'open';
    args = [url];
  } else {
    command = 'xdg-open';
    args = [url];
  }
  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    // 打不开浏览器不影响服务本身，地址已经打印在终端里。
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(HELP);
    return;
  }

  const envPort = process.env.LING_PORT ? Number(process.env.LING_PORT) : undefined;
  const preferredPort = options.port !== undefined ? Number(options.port) : (envPort ?? 4317);
  if (!Number.isInteger(preferredPort) || preferredPort < 0 || preferredPort > 65535) {
    throw new Error('端口必须是 0–65535 之间的整数');
  }
  const explicitPort = options.port !== undefined || envPort !== undefined;
  const hostname = options.host || process.env.LING_HOST || '127.0.0.1';
  const dataDir = options.data ? path.resolve(options.data) : undefined;
  const desktop = process.env.LING_DESKTOP === '1';
  if (desktop && (hostname !== '127.0.0.1' || !dataDir)) {
    throw new Error('桌面书库必须监听 127.0.0.1，并显式指定数据目录。');
  }
  // Never downgrade an existing account-based library to anonymous access.
  const marker = desktop && path.join(dataDir, '.desktop-local');
  if (desktop && !fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  if (desktop && !fs.readdirSync(dataDir).length) fs.writeFileSync(marker, '1', { flag: 'wx' });
  const local = desktop && fs.existsSync(marker) && !fs.existsSync(path.join(dataDir, 'auth.json'));
  const app = await createApplication({ dataDir, authMode: local ? 'local' : 'multi', desktopIndex: Boolean(desktop),
    trustLoopbackProxy: !desktop && process.env.LING_TRUST_LOOPBACK_PROXY === '1',
    onDesktopReady: () => console.log('[ling] UI_READY') });

  let address = null;
  // The OS may assign an ephemeral port blocked by Chromium/Fetch (e.g. 10080).
  // Choose from the dynamic/private range for desktop auto-selection and bind
  // directly; a separate availability probe would introduce a race.
  const desktopAutoPort = desktop && preferredPort === 0;
  const attempts = desktopAutoPort ? 20 : explicitPort || preferredPort === 0 ? 1 : 20;
  let lastError = null;
  try {
    for (let offset = 0; offset < attempts; offset += 1) {
      try {
        const port = desktopAutoPort ? randomInt(49152, 65536) : preferredPort + offset;
        address = await app.listen(port, hostname);
        break;
      } catch (error) {
        lastError = error;
        if (error.code !== 'EADDRINUSE') throw error;
      }
    }
    if (!address) throw lastError || new Error('无法找到可用端口');
  } catch (error) {
    try { await app.close(); }
    catch (cleanupError) { console.error('启动失败后清理书库时出错：', cleanupError); }
    throw error;
  }

  console.log('');
  console.log('  翎 · 把故事写下去');
  console.log(`  本地地址：${address.url}`);
  console.log(`  数据目录：${app.dataDir}`);
  if (app.localMode) {
    console.log('  运行模式：本地兼容模式（无需登录）');
  } else if (app.auth.getBootstrap().needsSetup) {
    console.log('  首次使用：请在浏览器打开上面的地址，创建书主账号。');
  } else {
    console.log('  账号与协作：已开启，使用邮箱式用户名与密码登录；书主可在页面生成邀请码。');
  }
  if (hostname === '0.0.0.0' || hostname === '::') {
    console.log('  监听地址：局域网 / 公网可用；请确认防火墙与 HTTPS 反向代理配置。');
  }
  console.log(`  已启用插件：${app.pluginHost.getPlugins().filter((plugin) => plugin.active).map((plugin) => plugin.name).join('、') || '无'}`);
  if (address.port !== preferredPort && !explicitPort) {
    console.log(`  提示：${preferredPort} 端口已被占用，已自动换到 ${address.port}。`);
  }
  console.log('  按 Ctrl+C 退出。');
  console.log('');

  if (options.open) openInBrowser(address.url);

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    try {
      await app.close();
    } catch (error) {
      console.error('退出时清理失败：', error);
      process.exit(1);
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  if (desktop && process.env.LING_PARENT_PIPE === '1') {
    const { createInterface } = await import('node:readline');
    const input = createInterface({ input: process.stdin, terminal: false });
    input.on('line', async line => {
      const match = /^prepare-exit ([a-f0-9]{32})$/.exec(line);
      if (!match || closing) return;
      try {
        await app.collab.flushAll();
        console.log(`[ling] saved ${match[1]}`);
      } catch (error) {
        console.error('退出前保存失败：', error);
        console.log(`[ling] unsaved ${match[1]}`);
      }
    });
    process.stdin.once('end', shutdown);
    process.stdin.resume();
  }
}

main().catch((error) => {
  console.error(`翎启动失败：${error.message || error}`);
  process.exitCode = 1;
});
