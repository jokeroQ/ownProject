const router = require('express').Router();
const service = require('../services/memoService');

const respond = (operation, status = 200) => async (req, res, next) => {
  try {
    const data = await operation(req);
    res.set('Cache-Control', 'private, no-store').status(status).json({ status, data });
  } catch (error) { next(error); }
};

router.get('/', respond(req => service.list(req.userId)));
router.post('/', respond(req => service.create(req.userId, req.body), 201));
router.put('/default', respond(req => service.chooseDefault(req.userId, req.body?.id)));
router.put('/:id', respond(req => service.update(req.userId, req.params.id, req.body)));
router.delete('/:id', respond(req => service.remove(req.userId, req.params.id)));

module.exports = router;
