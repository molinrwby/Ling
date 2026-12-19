'use strict';
const path = require('node:path');
const fs = require('node:fs');
(async () => {
  const { createApplication } = await import('../src/application.mjs');
  const dataDir = path.resolve(process.argv[2]);
  const lock = path.join(dataDir, '.compat.pid');
  fs.mkdirSync(dataDir, {recursive:true});
  if (fs.existsSync(lock)) {
    const pid = Number(fs.readFileSync(lock, 'utf8'));
    try { process.kill(pid, 0); throw Error('兼容版已在运行'); } catch (e) { if (e.code !== 'ESRCH') throw e; }
  }
  fs.writeFileSync(lock, String(process.pid));
  process.on('exit', () => { try { fs.unlinkSync(lock); } catch {} });
  const app = await createApplication({dataDir,pluginsDir:path.resolve(__dirname,'../plugins'), ...(process.argv[3]==='test'?{authMode:'local'}:{})});
  const {url} = await app.listen(0, '127.0.0.1');
  console.log(url);
  process.stdin.resume();
  process.stdin.on('end', async () => { await app.close(); process.exit(0); });
})().catch(error=>{ console.error(error);process.exit(1); });
