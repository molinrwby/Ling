// Read only. Run after stopping the application, preferably on a copy of data.
import fs from 'node:fs';
import path from 'node:path';

const [directory] = process.argv.slice(2);
if (!directory || process.argv.length !== 3) {
  console.error('用法：node scripts/inspect-interrupted-restore.mjs <书库数据目录>');
  process.exitCode = 2;
} else {
  try {
    const root = path.resolve(directory);
    const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
    const reports = [];
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('.restore-')) continue;
      const stage = path.join(root, entry.name);
      const marker = path.join(stage, 'swap-pending');
      const info = stat(marker);
      if (!info) continue;
      let backupId = null;
      if (info.isFile() && info.size <= 1024) {
        try {
          const id = JSON.parse(fs.readFileSync(marker, 'utf8'))?.safetyBackupId;
          if (typeof id === 'string' && /^bak_[A-Za-z0-9_-]{1,100}$/.test(id)) backupId = id;
        } catch { /* Legacy or unreadable markers still require review. */ }
      }
      const backups = path.join(root, 'backups');
      const candidate = backupId && path.join(backups, `${backupId}.json`);
      reports.push({
        stage: entry.name,
        originalIndexInStage: Boolean(stat(path.join(stage, 'previous'))?.isDirectory() && stat(path.join(stage, 'previous', 'library.json'))?.isFile()),
        safetyBackupId: backupId,
        safetyBackupFilePresent: candidate && stat(backups)?.isDirectory() ? Boolean(stat(candidate)?.isFile()) : false
      });
    }
    console.log(JSON.stringify({ currentLibraryIndexPresent: Boolean(stat(path.join(root, 'library.json'))?.isFile()), pendingRestores: reports }, null, 2));
  } catch (error) {
    console.error(`无法检查书库：${error.message}`);
    process.exitCode = 1;
  }
}
