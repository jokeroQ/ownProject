const { sequelize, UserSignature } = require('../models');

async function migrateSignatures() {
  await sequelize.authenticate();
  await UserSignature.sync();
}

if (require.main === module) {
  migrateSignatures()
    .then(() => console.log('签名历史表已就绪，保留已有记录。'))
    .catch(error => {
      console.error('签名历史迁移失败', error.message);
      process.exitCode = 1;
    })
    .finally(() => sequelize.close());
}

module.exports = migrateSignatures;
