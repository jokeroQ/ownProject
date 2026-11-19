const router = require('express').Router();
const service = require('../services/seriesSearchService');
const library = require('../services/seriesLibraryService');
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use('/books', require('./bookRoutes'));
router.post('/playback', async (req, res, next) => {
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const [base, stored] = await Promise.allSettled([
      require('../services/seriesPlaybackService').load(req.body, controller.signal),
      require('../services/seriesDiscoveryService').saved(req.userId, req.body?.id),
    ]);
    if (controller.signal.aborted) return;
    if (base.status === 'rejected' && (base.reason.status < 500 || stored.status === 'rejected' || !stored.value.sources.length)) throw base.reason;
    const data = base.status === 'fulfilled' ? base.value : { id: req.body.id, sources: [], notices: [], fetchedAt: new Date().toISOString() };
    const sources = [...new Map([...data.sources, ...(stored.status === 'fulfilled' ? stored.value.sources : [])].map(source => [source.id, source])).values()];
    sources.sort((a, b) => Number(b.episodes.some(episode => ['hls', 'mp4'].includes(episode.type))) - Number(a.episodes.some(episode => ['hls', 'mp4'].includes(episode.type))) || b.episodes.length - a.episodes.length);
    const notices = sources.length ? [] : [...data.notices];
    if (base.status === 'rejected') notices.push('在线片源暂不可读取，当前展示个人片源库已保存的入口。');
    if (stored.status === 'rejected') notices.push('个人片源库暂不可读取，当前展示其余片源。');
    res.json({ status: 200, data: { ...data, sources, notices } });
  } catch (error) {
    if (controller.signal.aborted) return;
    if (!error.status) return next(error);
    res.status(error.status).json({ status: error.status, message: error.message });
  }
});
router.get('/playback/saved/:id', async (req, res, next) => {
  try { res.json({ status: 200, data: await require('../services/seriesDiscoveryService').saved(req.userId, req.params.id) }); }
  catch (error) { next(error); }
});
for (const action of ['discover', 'confirm']) router.post(`/playback/${action}`, async (req, res, next) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 40000);
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const data = await require('../services/seriesDiscoveryService')[action](req.userId, req.body, controller.signal);
    if (!controller.signal.aborted) res.json({ status: 200, data });
    else if (!res.destroyed) res.status(504).json({ status: 504, message: '查找片源超时，请稍后重试' });
  } catch (error) {
    if (res.destroyed) return;
    if (controller.signal.aborted) return res.status(504).json({ status: 504, message: '查找片源超时，请稍后重试' });
    if (!error.status) return next(error);
    res.status(error.status).json({ status: error.status, message: error.message });
  } finally { clearTimeout(timer); }
});
router.get('/library/status', async (req, res, next) => {
  try { res.json({ status: 200, data: await library.status(req.userId) }); } catch (error) { next(error); }
});
router.get('/catalog/status', async (req, res, next) => {
  try { res.json({ status: 200, data: await require('../services/seriesCatalogService').status() }); } catch (error) { next(error); }
});
router.get('/library', async (req, res, next) => {
  try { res.json({ status: 200, data: await library.list(req.userId, req.query) }); } catch (error) { next(error); }
});
router.patch('/library/:id', async (req, res, next) => {
  try { res.json({ status: 200, data: await library.save(req.userId, req.params.id, req.body) }); } catch (error) { next(error); }
});
router.delete('/library/:id', async (req, res, next) => {
  try { res.json({ status: 200, data: await library.remove(req.userId, req.params.id) }); } catch (error) { next(error); }
});
router.get('/', async (req, res, next) => {
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  try { const data = await service.search(req.query, controller.signal); if (!controller.signal.aborted) res.json({ status: 200, data }); }
  catch (error) { if (!controller.signal.aborted) next(error); }
});
router.get('/poster', async (req, res, next) => {
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const image = await require('../services/seriesPosterService').get(req.query.url, controller.signal);
    if (controller.signal.aborted) return;
    res.set({ 'Content-Type': image.type, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
    res.send(image.body);
  } catch (error) {
    if (controller.signal.aborted || res.destroyed) return;
    const status = error.status || 502;
    res.status(status).json({ status, message: status === 400 ? error.message : '海报暂时无法读取' });
  }
});
router.get('/douban/:id', async (req, res, next) => {
  try { res.json({ status: 200, data: await service.detail(req.params.id) }); }
  catch (error) { if (!error.status) { error.status = 502; error.message = '暂时无法读取作品详情，可前往来源查看'; } next(error); }
});
module.exports = router;
