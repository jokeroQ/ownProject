const router = require('express').Router();
const service = require('../services/translationService');
const history = require('../services/translationHistoryService');
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.get('/languages', (req, res) => res.json({ status: 200, data: { languages: service.LANGUAGES, maxLength: 1000, provider: 'MyMemory' } }));
router.get('/history', async (req, res, next) => {
  try { res.json({ status: 200, data: await history.list(req.userId) }); } catch (error) { next(error); }
});
router.delete('/history', async (req, res, next) => {
  try { res.json({ status: 200, data: await history.clear(req.userId) }); } catch (error) { next(error); }
});
router.post('/', async (req, res, next) => {
  const controller = new AbortController();
  const abort = () => { if (!res.writableEnded) controller.abort(); };
  res.on('close', abort);
  try {
    const data = await service.translate(req.userId, req.body, controller.signal);
    controller.signal.throwIfAborted();
    let historySaved = true;
    try { await history.record(req.userId, req.body, data, controller.signal); }
    catch (error) {
      if (controller.signal.aborted) return;
      historySaved = false;
      console.error('翻译历史保存失败：', error.name);
    }
    if (!controller.signal.aborted) res.json({ status: 200, data: { ...data, historySaved } });
  }
  catch (error) {
    if (controller.signal.aborted) return;
    if (error.public) return res.status(error.status).json({ status: error.status, message: error.message });
    next(error);
  } finally { res.off('close', abort); }
});
module.exports = router;
