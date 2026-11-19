const { sequelize, UserBook } = require('../models');
async function migrateBooks() { await sequelize.authenticate(); await UserBook.sync(); }
if (require.main === module) migrateBooks()
  .then(() => console.log('个人书架表已就绪，保留已有记录。'))
  .catch(error => { console.error('图书迁移失败：', error.message); process.exitCode = 1; })
  .finally(() => sequelize.close());
module.exports = migrateBooks;
