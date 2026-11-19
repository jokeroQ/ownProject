const { createHash } = require('node:crypto');
const { Op, fn, col, where } = require('sequelize');
const { User, QuestionCategory, UserQuestion, sequelize } = require('../models');
const { parseImport, validateQuestion, text } = require('./questionImports');
const MAX_CATEGORIES = 100;
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
function id(value) {
  if (!['number', 'string'].includes(typeof value) || !/^[1-9]\d{0,9}$/.test(String(value)) || +value > 2147483647) fail('题目或分类标识不正确');
  return Number(value);
}
const fingerprint = value => createHash('sha256').update(value).digest('hex');
const questionDTO = row => ({ id: row.id, categoryId: row.category_id, question: row.question, answer: row.answer, updatedAt: row.updated_at });
const withUser = (userId, action) => sequelize.transaction(async transaction => {
  if (!await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE })) fail('账号不存在', 401);
  try { return await action(transaction); }
  catch (error) { if (error.name === 'SequelizeUniqueConstraintError') fail('同一分类下题目不能重复，分类名称也不能重复', 409); throw error; }
});
async function ownedCategory(userId, value, transaction) {
  const row = await QuestionCategory.findOne({ where: { id: id(value), user_id: userId }, transaction });
  if (!row) fail('分类不存在或已被删除', 404);
  return row;
}
async function capacity(userId, added, transaction) {
  if (await UserQuestion.count({ where: { user_id: userId }, transaction }) + added > 5000) fail('每个账号最多保存5000道题目，请先整理题库', 409);
}
exports.categories = async userId => {
  const [rows, counts] = await Promise.all([
    QuestionCategory.findAll({ where: { user_id: userId }, order: [['id', 'ASC']] }),
    UserQuestion.findAll({ where: { user_id: userId }, attributes: ['category_id', [fn('COUNT', col('id')), 'count']], group: ['category_id'], raw: true }),
  ]);
  return rows.map(row => ({ id: row.id, name: row.name, count: Number(counts.find(item => item.category_id === row.id)?.count || 0) }));
};
function categoryInput(body) {
  if (!body || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'name')) fail('分类信息格式不正确');
  return text(body.name, '分类名称', 40, true);
}
exports.createCategory = async (userId, body) => {
  const name = categoryInput(body);
  return withUser(userId, async transaction => {
    if (await QuestionCategory.count({ where: { user_id: userId }, transaction }) >= MAX_CATEGORIES) fail('每个账号最多创建100个分类', 409);
    const row = await QuestionCategory.create({ user_id: userId, name }, { transaction });
    return { id: row.id, name: row.name, count: 0 };
  });
};
exports.renameCategory = async (userId, value, body) => {
  const name = categoryInput(body);
  return withUser(userId, async transaction => {
    const row = await ownedCategory(userId, value, transaction);
    await row.update({ name }, { transaction });
    return { id: row.id, name: row.name };
  });
};
exports.deleteCategory = (userId, value) => withUser(userId, async transaction => {
  const row = await ownedCategory(userId, value, transaction);
  await row.destroy({ transaction });
  return { id: row.id };
});
async function resolveCategoryIds(userId, { categoryId, categoryIds }) {
  let ids;
  if (categoryIds === undefined) {
    if (categoryId === undefined || categoryId === 'all') return [];
    ids = [id(categoryId)];
  } else {
    if (categoryId !== undefined || typeof categoryIds !== 'string' || categoryIds.length > MAX_CATEGORIES * 11 - 1) {
      fail('题目范围参数不正确');
    }
    const values = categoryIds.split(',');
    if (values.length > MAX_CATEGORIES) fail('分类数量超过上限');
    ids = [...new Set(values.map(id))];
  }
  const count = await QuestionCategory.count({ where: { id: { [Op.in]: ids }, user_id: userId } });
  if (count !== ids.length) fail('分类不存在或已被删除', 404);
  return ids;
}
function filters(userId, categoryIds, search) {
  const rules = [{ user_id: userId }];
  if (categoryIds.length) rules.push({ category_id: { [Op.in]: categoryIds } });
  if (search !== undefined) {
    const keyword = text(search, '搜索关键词', 120);
    if (keyword) rules.push(where(fn('LOCATE', keyword, col('question')), { [Op.gt]: 0 }));
  }
  return { [Op.and]: rules };
}
exports.list = async (userId, input = {}) => {
  const page = input.page ?? '1';
  if (typeof page !== 'string' || !/^[1-9]\d{0,3}$/.test(page) || +page > 1000) fail('页码不正确');
  const categoryIds = await resolveCategoryIds(userId, input);
  const result = await UserQuestion.findAndCountAll({ where: filters(userId, categoryIds, input.keyword), order: [['id', 'DESC']], limit: 20, offset: (+page - 1) * 20 });
  return { items: result.rows.map(questionDTO), total: result.count, page: +page, pageSize: 20 };
};
exports.get = async (userId, value) => {
  const row = await UserQuestion.findOne({ where: { id: id(value), user_id: userId } });
  if (!row) fail('题目不存在或已被删除', 404);
  return questionDTO(row);
};
exports.create = async (userId, body) => {
  const values = validateQuestion(body), categoryId = id(body.categoryId);
  return withUser(userId, async transaction => {
    await ownedCategory(userId, categoryId, transaction); await capacity(userId, 1, transaction);
    return questionDTO(await UserQuestion.create({ user_id: userId, category_id: categoryId, ...values, fingerprint: fingerprint(values.question) }, { transaction }));
  });
};
exports.update = async (userId, value, body) => {
  const values = validateQuestion(body), categoryId = id(body.categoryId), questionId = id(value);
  return withUser(userId, async transaction => {
    const row = await UserQuestion.findOne({ where: { id: questionId, user_id: userId }, transaction });
    if (!row) fail('题目不存在或已被删除', 404);
    await ownedCategory(userId, categoryId, transaction);
    return questionDTO(await row.update({ category_id: categoryId, ...values, fingerprint: fingerprint(values.question) }, { transaction }));
  });
};
exports.remove = (userId, value) => withUser(userId, async transaction => {
  const questionId = id(value);
  if (!await UserQuestion.destroy({ where: { id: questionId, user_id: userId }, transaction })) fail('题目不存在或已被删除', 404);
  return { id: questionId };
});
exports.importQuestions = async (userId, category, buffer, format) => {
  // Validate ownership before reading the file, then recheck inside the writing transaction.
  await ownedCategory(userId, category);
  const items = await parseImport(buffer, format);
  return withUser(userId, async transaction => {
    const target = await ownedCategory(userId, category, transaction);
    const existing = await UserQuestion.findAll({ where: { user_id: userId, category_id: target.id }, attributes: ['fingerprint'], transaction });
    const hashes = new Set(existing.map(row => row.fingerprint)), rows = [];
    for (const item of items) {
      const hash = fingerprint(item.question);
      if (hashes.has(hash)) continue;
      hashes.add(hash); rows.push({ user_id: userId, category_id: target.id, ...item, fingerprint: hash });
    }
    await capacity(userId, rows.length, transaction);
    if (rows.length) await UserQuestion.bulkCreate(rows, { transaction });
    return { imported: rows.length, skipped: items.length - rows.length };
  });
};
exports.practice = async (userId, input = {}) => {
  const categoryIds = await resolveCategoryIds(userId, input);
  const rows = await UserQuestion.findAll({ where: filters(userId, categoryIds), attributes: ['id'], order: [['id', 'ASC']], limit: 5000 });
  return { ids: rows.map(row => row.id) };
};
