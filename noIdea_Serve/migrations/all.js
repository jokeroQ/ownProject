const { sequelize } = require('../models');

const steps = [
  'workspace-features',
  'flowcharts',
  'chat',
  'visual-map',
  'todos',
  'reports',
  'signatures',
  'questions',
  'translation',
  'series',
  'books',
];

async function migrateAll() {
  // Workspace features initialize permissions, the bookmark template and themes.
  // The series migration also upgrades the catalog, library and playback tables.
  for (const step of steps) {
    try {
      await require(`./${step}`)();
    } catch (error) {
      throw new Error(`执行 ${step} 迁移失败。${error.message}`, { cause: error });
    }
  }
}

if (require.main === module) {
  migrateAll()
    .then(() => console.log('数据库与各功能入口已升级。'))
    .catch(error => { console.error(error.message); process.exitCode = 1; })
    .finally(() => sequelize.close());
}

module.exports = migrateAll;
