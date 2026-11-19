const router = require('express').Router();
const catalog = require('../services/bookCatalogService');
const library = require('../services/bookLibraryService');
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.get('/library/status', async (req, res, next) => { try { res.json({ status: 200, data: await library.status(req.userId) }); } catch (error) { next(error); } });
router.get('/library', async (req, res, next) => { try { res.json({ status: 200, data: await library.list(req.userId, req.query) }); } catch (error) { next(error); } });
router.patch('/library/:id', async (req, res, next) => { try { res.json({ status: 200, data: await library.save(req.userId, req.params.id, req.body) }); } catch (error) { next(error); } });
router.delete('/library/:id', async (req, res, next) => { try { res.json({ status: 200, data: await library.remove(req.userId, req.params.id) }); } catch (error) { next(error); } });
for (const [path, operation] of [
  ['/', req => catalog.search(req.query, req.bookSignal)],
  ['/:id/content', req => catalog.read(req.params.id, req.query, req.bookSignal)],
  ['/:id/reading', req => catalog.reading(req.params.id, req.bookSignal)],
  ['/:id', req => catalog.detail(req.params.id, req.bookSignal)],
]) {
  router.get(path, async (req, res, next) => {
    const controller = new AbortController(); req.bookSignal = controller.signal;
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try { const data = await operation(req); if (!controller.signal.aborted) res.json({ status: 200, data }); }
    catch (error) { if (!controller.signal.aborted) { if (!error.status) { error.status = 502; error.message = '图书来源暂时不可用，请稍后重试'; } next(error); } }
  });
}
module.exports = router;
