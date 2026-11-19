const { User, UserBook, sequelize } = require('../models');
const { validateId, normalize } = require('./bookCatalogService');
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const own = (value, key) => Object.hasOwn(value, key);
const statuses = ['want', 'reading', 'read'];
function validatePatch(id, body) {
  validateId(id);
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['item', 'readStatus', 'progress'].includes(key)) || (!own(body, 'readStatus') && !own(body, 'progress'))) fail('请指定阅读状态或进度');
  if (own(body, 'readStatus') && !statuses.includes(body.readStatus)) fail('阅读状态不正确');
  const patch = {};
  if (own(body, 'readStatus')) patch.read_status = body.readStatus;
  if (own(body, 'item')) {
    if (body.item?.id !== id) fail('图书信息与标识不匹配');
    patch.item = normalize(body.item);
  }
  if (own(body, 'progress')) {
    const value = body.progress;
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['chapter', 'page', 'editionId'].includes(key)) || typeof value.chapter !== 'string' || value.chapter.length > 180 || /[\u0000-\u001f]/.test(value.chapter) || !Number.isSafeInteger(value.page) || value.page < 1 || value.page > 2000) fail('阅读进度不正确');
    const hasEdition = own(value, 'editionId');
    if (hasEdition && (typeof value.editionId !== 'string' || !/^wikisource:\d{1,12}$/.test(value.editionId))) fail('公开阅读版本不正确');
    if (!hasEdition && !id.startsWith('wikisource:')) fail('阅读进度缺少公开版本');
    patch.progress = { chapter: value.chapter, page: value.page };
    if (hasEdition) patch.progress.editionId = value.editionId;
  }
  return patch;
}
const state = row => ({ id: row.book_id, readStatus: row.read_status, progress: row.progress });
exports.status = async userId => {
  const rows = await UserBook.findAll({ where: { user_id: userId }, attributes: ['book_id', 'read_status', 'progress'] });
  return { entries: rows.map(state), counts: Object.fromEntries(['all', ...statuses].map(key => [key, key === 'all' ? rows.length : rows.filter(row => row.read_status === key).length])) };
};
exports.list = async (userId, query = {}) => {
  const list = query.list ?? 'all', keyword = query.keyword ?? '', page = Number(query.page ?? 1);
  if (!['all', ...statuses].includes(list) || typeof keyword !== 'string' || keyword.length > 80 || (query.page !== undefined && typeof query.page !== 'string') || !Number.isSafeInteger(page) || page < 1 || page > 1000) fail('书架筛选参数不正确');
  const rows = await UserBook.findAll({ where: { user_id: userId, ...(list === 'all' ? {} : { read_status: list }) }, order: [['updated_at', 'DESC'], ['book_id', 'ASC']] });
  const needle = keyword.trim().toLocaleLowerCase();
  const matches = rows.filter(row => !needle || [row.item.title, ...row.item.authors].some(value => value.toLocaleLowerCase().includes(needle)));
  const pageSize = 24, offset = (page - 1) * pageSize;
  return { items: matches.slice(offset, offset + pageSize).map(row => ({ ...row.item, ...state(row) })), page, pageSize, total: matches.length, hasMore: offset + pageSize < matches.length };
};
exports.save = async (userId, id, body) => {
  const patch = validatePatch(id, body);
  return sequelize.transaction(async transaction => {
    if (!await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE })) fail('账号不存在', 401);
    let row = await UserBook.findOne({ where: { user_id: userId, book_id: id }, transaction, lock: transaction.LOCK.UPDATE });
    if (patch.progress && !own(patch, 'read_status') && (!row || row.read_status === 'want')) {
      patch.read_status = 'reading';
    }
    if (row) row = await row.update(patch, { transaction });
    else {
      if (!patch.item) fail('首次加入书架需要完整的图书信息');
      if (await UserBook.count({ where: { user_id: userId }, transaction }) >= 1000) fail('个人书架最多保存1000本图书', 409);
      row = await UserBook.create({ user_id: userId, book_id: id, ...patch }, { transaction });
    }
    return state(row);
  });
};
exports.remove = async (userId, id) => {
  validateId(id);
  await sequelize.transaction(async transaction => {
    if (!await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE })) fail('账号不存在', 401);
    await UserBook.destroy({ where: { user_id: userId, book_id: id }, transaction });
  });
  return { id, readStatus: null, progress: null };
};
exports.validatePatch = validatePatch;
