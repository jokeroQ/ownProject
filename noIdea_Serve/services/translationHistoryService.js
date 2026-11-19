const { Op } = require('sequelize');
const { sequelize, User, TranslationHistory } = require('../models');
const LIMIT = 50;
const visible = row => ({ id: row.id, original: row.original, translated: row.translated,
  source: row.source, target: row.target, provider: row.provider, createdAt: new Date(row.created_at).toISOString() });
exports.list = async userId => ({ limit: LIMIT, items: (await TranslationHistory.findAll({
  where: { user_id: userId }, order: [['id', 'DESC']], limit: LIMIT,
})).map(visible) });
exports.record = async (userId, input, result, signal) => sequelize.transaction(async transaction => {
  // Serialize the cap with other successful translations and clearing history for this account.
  await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
  signal?.throwIfAborted();
  await TranslationHistory.create({ user_id: userId, original: input.text.replace(/\r\n?/g, '\n'),
    translated: result.text, source: result.source, target: result.target, provider: result.provider }, { transaction });
  const rows = await TranslationHistory.findAll({ where: { user_id: userId }, attributes: ['id'],
    order: [['id', 'DESC']], limit: LIMIT, transaction });
  if (rows.length === LIMIT) await TranslationHistory.destroy({ where: { user_id: userId, id: { [Op.lt]: rows.at(-1).id } }, transaction });
  signal?.throwIfAborted();
});
exports.clear = async userId => sequelize.transaction(async transaction => {
  await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
  await TranslationHistory.destroy({ where: { user_id: userId }, transaction });
  return { items: [], limit: LIMIT };
});
