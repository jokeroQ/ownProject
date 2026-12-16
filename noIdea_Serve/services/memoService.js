const { randomUUID } = require('node:crypto');
const { sequelize, User, UserPreference } = require('../models');

const maxMemos = 100;
const memoKey = userId => ({ user_id: userId, tool: 'memos' });
const emptyMemos = () => ({ items: [], defaultId: null });

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function validateMemo(input) {
  const title = typeof input?.title === 'string' ? input.title.trim() : '';
  if (!title || title.length > 80) fail(400, '备忘标题需要 1–80 个字符');
  if (typeof input.content !== 'string' || input.content.length > 8000) fail(400, '备忘正文最多 8000 个字符');
  return { title, content: input.content };
}

function memoById(state, id) {
  const memo = state.items.find(item => item.id === id);
  if (!memo) fail(404, '备忘不存在，请刷新后重试');
  return memo;
}

async function changeMemos(userId, change) {
  return sequelize.transaction(async transaction => {
    // Serialize edits even before this account has created its first memo.
    const user = await User.findByPk(userId, { attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE });
    if (!user) fail(404, '账号不存在');
    const where = memoKey(userId);
    const stored = await UserPreference.findOne({ where, transaction });
    const state = stored?.content ?? emptyMemos();
    change(state);
    await UserPreference.upsert({ ...where, content: state }, { transaction });
    return state;
  });
}

exports.list = async userId => (await UserPreference.findOne({ where: memoKey(userId) }))?.content ?? emptyMemos();

exports.create = (userId, input) => {
  const draft = validateMemo(input);
  return changeMemos(userId, state => {
    if (state.items.length >= maxMemos) fail(409, `最多保存 ${maxMemos} 条备忘`);
    const id = randomUUID();
    state.items.unshift({ id, ...draft });
    state.defaultId ??= id;
  });
};

exports.update = (userId, id, input) => {
  const draft = validateMemo(input);
  return changeMemos(userId, state => Object.assign(memoById(state, id), draft));
};

exports.chooseDefault = (userId, id) => changeMemos(userId, state => {
  state.defaultId = memoById(state, id).id;
});

exports.remove = (userId, id) => changeMemos(userId, state => {
  memoById(state, id);
  state.items = state.items.filter(item => item.id !== id);
  if (state.defaultId === id) state.defaultId = state.items[0]?.id ?? null;
});
