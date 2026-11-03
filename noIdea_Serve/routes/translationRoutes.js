const router = require('express').Router();
const service = require('../services/translationService');
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.get('/languages', (req, res) => res.json({ status: 200, data: { languages: service.LANGUAGES, maxLength: 1000, provider: 'MyMemory' } }));
router.post('/', async (req, res, next) => {
  const controller = new AbortController();
  const abort = () => { if (!res.writableEnded) controller.abort(); };
  res.on('close', abort);
  try { res.json({ status: 200, data: await service.translate(req.userId, req.body, controller.signal) }); }
  catch (error) {
    if (controller.signal.aborted) return;
    if (error.public) return res.status(error.status).json({ status: error.status, message: error.message });
    next(error);
  } finally { res.off('close', abort); }
});
module.exports = router;
