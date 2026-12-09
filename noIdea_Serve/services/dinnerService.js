const { randomUUID } = require('node:crypto');
const { sequelize, User, UserPreference } = require('../models');

const defaults = ['火锅', '牛肉面', '饺子', '炒饭', '麻辣烫', '烤肉', '轻食沙拉', '家常菜'];
const defaultPlanId = 'default';
const maxPlans = 20;
const maxOptions = 99;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

function validateOptions(values) {
  if (!Array.isArray(values) || values.length < 2 || values.length > maxOptions || values.some(value => typeof value !== 'string' || !value.trim() || Array.from(value.trim()).length > 12)) {
    fail(400, `请设置2–${maxOptions}个选项，每项1–12个字`);
  }
  const options = values.map(value => value.trim());
  if (new Set(options).size !== options.length) fail(400, '选项名称不能重复');
  return options;
}

function validatePlan(input) {
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (!name || Array.from(name).length > 24) fail(400, '方案名称需要1–24个字');
  const entries = Array.isArray(input?.options) ? input.options : [];
  const labels = validateOptions(entries.map(entry => entry?.label));
  const options = labels.map((label, index) => {
    const value = entries[index].category ?? '';
    if (typeof value !== 'string' || Array.from(value.trim()).length > 12) {
      fail(400, '选项类型最多12个字');
    }
    return { label, category: value.trim() };
  });
  return { name, options };
}

function readSettings(content) {
  if (content?.plans?.length) {
    const { plans, activePlanId } = content;
    return { plans, activePlanId: plans.some(plan => plan.id === activePlanId) ? activePlanId : plans[0].id };
  }
  return {
    activePlanId: defaultPlanId,
    plans: [{
      id: defaultPlanId,
      name: '默认方案',
      options: (content?.options || defaults).map(label => ({ label, category: '' })),
    }],
  };
}

function planById(settings, id) {
  if (typeof id !== 'string' || !id) fail(400, '请选择一个晚餐方案');
  const plan = settings.plans.find(candidate => candidate.id === id);
  if (!plan) fail(404, '晚餐方案不存在，请刷新后重试');
  return plan;
}

function response(settings) {
  return {
    ...settings,
    options: planById(settings, settings.activePlanId).options.map(option => option.label),
  };
}

const dinnerPreference = userId => ({ user_id: userId, tool: 'dinner' });
async function changeSettings(userId, change) {
  return sequelize.transaction(async transaction => {
    // The user row also serializes updates before the first preference exists.
    const user = await User.findByPk(userId, { attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE });
    if (!user) fail(404, '账号不存在');
    const where = dinnerPreference(userId);
    const preference = await UserPreference.findOne({ where, transaction });
    const settings = readSettings(preference?.content);
    change(settings);
    await UserPreference.upsert({ ...where, content: settings }, { transaction });
    return response(settings);
  });
}

exports.validateOptions = validateOptions;
exports.get = async userId => {
  const preference = await UserPreference.findOne({ where: dinnerPreference(userId) });
  return response(readSettings(preference?.content));
};
exports.save = async (userId, values) => {
  const labels = validateOptions(values);
  return changeSettings(userId, settings => {
    const plan = planById(settings, settings.activePlanId);
    const categories = new Map(plan.options.map(option => [option.label, option.category]));
    plan.options = labels.map(label => ({ label, category: categories.get(label) || '' }));
  });
};

exports.savePlan = async (userId, id, input) => {
  const draft = validatePlan(input);
  return changeSettings(userId, settings => {
    const plan = id === null ? null : planById(settings, id);
    if (!plan && settings.plans.length >= maxPlans) fail(409, `最多保存${maxPlans}个晚餐方案`);
    if (settings.plans.some(candidate => candidate.id !== id && candidate.name === draft.name)) {
      fail(409, '已有同名晚餐方案');
    }
    if (plan) Object.assign(plan, draft);
    else {
      const planId = randomUUID();
      settings.plans.push({ id: planId, ...draft });
      settings.activePlanId = planId;
    }
  });
};

exports.choosePlan = async (userId, id) => changeSettings(userId, settings => {
  settings.activePlanId = planById(settings, id).id;
});

exports.deletePlan = async (userId, id) => changeSettings(userId, settings => {
  planById(settings, id);
  if (settings.plans.length === 1) fail(409, '请至少保留一个晚餐方案');
  settings.plans = settings.plans.filter(plan => plan.id !== id);
  if (settings.activePlanId === id) settings.activePlanId = settings.plans[0].id;
});
