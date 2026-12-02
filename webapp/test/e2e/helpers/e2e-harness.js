'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const config = require('../../../services/configService');
const { loadKey } = require('../../../utils/keyLoader');
const { LIVE_SAVE_DIR, SAVE_FILES } = require('../../helpers/live-save');

// Provides an isolated copy of the REAL live save plus the DB key and a real
// mutation service wired to the actual sqlite3mc/uesave toolchain. Nothing here
// ever writes to the live save directory; the live files are only read once to
// seed a throwaway copy.
async function withE2EContext(t, run) {
  const saveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fw-e2e-save-'));
  const backupRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'fw-e2e-backup-'));
  const previousBackupRoot = process.env.FW_BACKUP_ROOT;

  t.after(async () => {
    if (previousBackupRoot === undefined) delete process.env.FW_BACKUP_ROOT;
    else process.env.FW_BACKUP_ROOT = previousBackupRoot;
    await fs.rm(saveDir, { recursive: true, force: true });
    await fs.rm(backupRoot, { recursive: true, force: true });
  });

  for (const name of SAVE_FILES) {
    await fs.copyFile(path.join(LIVE_SAVE_DIR, name), path.join(saveDir, name));
  }
  process.env.FW_BACKUP_ROOT = backupRoot;
  const key = await loadKey();
  return config.withSaveDir(saveDir, () => run({ saveDir, backupRoot, key }));
}

module.exports = { withE2EContext, SAVE_FILES };
