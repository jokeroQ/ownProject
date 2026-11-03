const express = require('express');
const router = express.Router();
const service = require('../services/questionService');
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
const handle = (action, status = 200) => async (req, res, next) => {
  try { res.status(status).json({ status, data: await action(req) }); } catch (error) { next(error); }
};
router.get('/categories', handle(req => service.categories(req.userId)));
router.post('/categories', handle(req => service.createCategory(req.userId, req.body), 201));
router.put('/categories/:id', handle(req => service.renameCategory(req.userId, req.params.id, req.body)));
router.delete('/categories/:id', handle(req => service.deleteCategory(req.userId, req.params.id)));
router.get('/practice', handle(req => service.practice(req.userId, req.query)));
router.post('/import', express.raw({ type: 'application/octet-stream', limit: '2mb' }), handle(req => service.importQuestions(req.userId, req.query.categoryId, req.body, req.query.format), 201));
router.get('/', handle(req => service.list(req.userId, req.query)));
router.post('/', handle(req => service.create(req.userId, req.body), 201));
router.get('/:id', handle(req => service.get(req.userId, req.params.id)));
router.put('/:id', handle(req => service.update(req.userId, req.params.id, req.body)));
router.delete('/:id', handle(req => service.remove(req.userId, req.params.id)));
module.exports = router;
