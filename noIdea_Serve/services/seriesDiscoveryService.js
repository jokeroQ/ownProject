const { validateItem, validateId } = require('./seriesLibraryService');
const { normalizeManifest } = require('./seriesPlaybackService');
const { createProviders, matchCandidate } = require('./seriesDiscoveryProviders');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const empty = () => ({ sources: [], candidates: [], checks: [], checkedAt: null });
const LOOKUP_VERSION = 2;
const publicResult = (id, content) => {
  const { lookupVersion: _version, ...visible } = content;
  return { id, ...visible, candidates: content.candidates.map(({ trustedIdentity: _trusted, ...candidate }) => candidate) };
};

function createDiscoveryService({ providers = createProviders(), store, clock = () => new Date() } = {}) {
  const repository = store || {
    async get(userId, id) { return (await require('../models').UserSeriesPlayback.findOne({ where: { user_id: userId, series_id: id } }))?.content || empty(); },
    async update(userId, item, change) {
      const { User, UserSeriesPlayback, sequelize } = require('../models');
      return sequelize.transaction(async transaction => {
        const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
        if (!user) throw fail('登录已失效', 401);
        const where = { user_id: userId, series_id: item.id };
        const row = await UserSeriesPlayback.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
        if (!row && await UserSeriesPlayback.count({ where: { user_id: userId }, transaction }) >= 1000) throw fail('个人片源库最多保存1000部作品');
        const content = await change(row?.content || empty());
        if (Buffer.byteLength(JSON.stringify(content)) > 2 * 1024 * 1024) throw fail('片源信息超过2MB，请减少候选或分集数量');
        if (row) await row.update({ item, content }, { transaction });
        else await UserSeriesPlayback.create({ ...where, item, content }, { transaction });
        return content;
      });
    },
  };
  const checkedSource = (source, id) => normalizeManifest({ id, sources: [source] }, id, process.env, clock()).sources[0];
  async function saved(userId, id) {
    validateId(id);
    const content = await repository.get(userId, id);
    const sources = content.sources.flatMap(source => {
      try { return [checkedSource(source, id)]; } catch { return []; }
    });
    return publicResult(id, { ...content, sources });
  }
  async function discover(userId, body, signal) {
    if (!body || Array.isArray(body) || Object.keys(body).some(key => !['item', 'refresh'].includes(key)) || (body.refresh !== undefined && typeof body.refresh !== 'boolean')) throw fail('片源检索参数不正确');
    validateId(body.item?.id);
    const item = validateItem(body.item, body.item.id);
    const previous = await repository.get(userId, item.id);
    if (!body.refresh && previous.lookupVersion === LOOKUP_VERSION && previous.checkedAt && clock().getTime() - Date.parse(previous.checkedAt) < 60000) return saved(userId, item.id);
    const aborted = () => { if (signal?.aborted) throw fail('请求已取消', 499); };
    aborted();
    const checks = []; let seed;
    try { seed = await providers.enrich(item, signal, body.refresh); }
    catch { aborted(); seed = { ...item, aliases: [], kind: null }; checks.push({ id: 'metadata', label: '豆瓣作品核对', state: 'unavailable', message: '暂时无法补充原名和年份；仅凭已有信息检索，缺失信息的匹配需要确认。' }); }
    const plans = [{ id: 'douban', label: '豆瓣观看入口', load: () => providers.douban(seed, signal, body.refresh) }, { id: 'apple', label: providers.appleLabel || 'Apple 官方商店', load: () => providers.apple(seed, signal, body.refresh) }, { id: 'catalog', label: '本地平台资料', load: () => providers.local(seed) }];
    if (providers.cms) plans.unshift({ id: 'cms', label: '视频采集源（HLS/MP4）', load: () => providers.cms(seed, signal) });
    const results = await Promise.allSettled(plans.map(plan => plan.load()));
    aborted();
    const candidates = [];
    for (let index = 0; index < plans.length; index++) {
      const plan = plans[index], result = results[index];
      if (result.status === 'rejected') { checks.push({ id: plan.id, label: plan.label, state: 'unavailable', message: '来源暂不可用，可稍后重新查找；已保存的片源保留。' }); continue; }
      const found = Array.isArray(result.value) ? result.value : result.value.items;
      let rejected = 0;
      for (const candidate of found.slice(0, plan.id === 'cms' ? 40 : 20)) {
        const match = candidate.trustedIdentity ? { state: 'save', reason: '来自该豆瓣作品的观看入口' } : matchCandidate(seed, candidate);
        if (match.state === 'reject') { rejected++; continue; }
        if (!candidates.some(value => value.id === candidate.id)) candidates.push({ ...candidate, status: match.state === 'save' ? 'matched' : 'review', reason: match.reason });
      }
      checks.push({ id: plan.id, label: plan.label, state: found.length ? 'ok' : 'empty', message: (found.length ? `返回${found.length}条候选，排除${rejected}条名称、类型、年份或季数不匹配的结果。` : '来源未返回匹配结果。') + (result.value.message || '') });
    }
    const sources = [], matched = candidates.filter(candidate => candidate.status === 'matched').slice(0, 4);
    const resolved = await Promise.allSettled(matched.map(async candidate => checkedSource(await providers.resolve(candidate, signal, body.refresh), item.id)));
    aborted();
    for (let index = 0; index < matched.length; index++) {
      const candidate = matched[index], result = resolved[index];
      if (result.status === 'fulfilled') { sources.push(result.value); candidate.status = 'saved'; }
      else { candidate.status = 'review'; candidate.reason = '作品匹配，但分集或入口暂不可读取，可重试加入。'; }
    }
    // Keep only a small review queue; no open-ended web crawl runs on a page request.
    for (const candidate of candidates) if (candidate.status === 'matched') { candidate.status = 'review'; candidate.reason = '本次自动保存数量已达上限，可确认后加入。'; }
    const content = await repository.update(userId, item, current => {
      aborted();
      const merged = [...new Map([...current.sources, ...sources].map(source => [source.id, source])).values()];
      // A later network refresh cannot discard a source confirmed in another tab.
      const all = [...new Map([...current.candidates.filter(candidate => candidate.status === 'saved'), ...candidates].map(candidate => [candidate.id, candidate])).values()];
      const kept = merged.slice(-10), savedIds = new Set(kept.map(source => source.id));
      return { sources: kept, candidates: all.slice(-30).map(candidate => savedIds.has(`found_${candidate.id}`) ? { ...candidate, status: 'saved' } : { ...candidate, status: 'review' }), checks, checkedAt: clock().toISOString(), lookupVersion: LOOKUP_VERSION };
    });
    return publicResult(item.id, content);
  }
  async function confirm(userId, body, signal) {
    if (!body || Array.isArray(body) || Object.keys(body).some(key => !['item', 'candidateId'].includes(key)) || typeof body.candidateId !== 'string' || !/^[a-f0-9]{24}$/.test(body.candidateId)) throw fail('候选片源参数不正确');
    validateId(body.item?.id);
    const item = validateItem(body.item, body.item.id);
    const current = await repository.get(userId, item.id);
    const candidate = current.candidates.find(candidate => candidate.id === body.candidateId);
    if (!candidate) throw fail('候选已失效，请重新查找片源', 404);
    let source;
    try { source = checkedSource(await providers.resolve(candidate, signal, true), item.id); }
    catch { if (signal?.aborted) throw fail('请求已取消', 499); throw fail('暂时无法读取该候选的分集，请稍后重试', 502); }
    const content = await repository.update(userId, item, latest => {
      if (signal?.aborted) throw fail('请求已取消', 499);
      return { ...latest, sources: [...latest.sources.filter(value => value.id !== source.id), source].slice(-10), candidates: latest.candidates.map(value => value.id === candidate.id ? { ...value, status: 'saved', reason: '已由你确认作品版本' } : value) };
    });
    return publicResult(item.id, content);
  }
  return { saved, discover, confirm };
}
module.exports = { ...createDiscoveryService(), createDiscoveryService };
