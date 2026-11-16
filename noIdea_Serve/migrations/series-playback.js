const { sequelize, UserSeriesPlayback } = require('../models');
async function migrate() { await sequelize.authenticate(); await UserSeriesPlayback.sync(); }
if (require.main === module) migrate()
  .then(() => console.log('个人片源库已就绪，保留已有作品、片单和用户数据。'))
  .catch(error => { console.error('个人片源库迁移失败：', error.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
module.exports = migrate;
