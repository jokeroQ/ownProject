const router = require('express').Router();
const service = require('../services/dinnerService');

function respond(operation, status = 200) {
  return async (req, res, next) => {
    try {
      const data = await operation(req);
      res.set('Cache-Control', 'private, no-store').status(status).json({ status, data });
    } catch (error) { next(error); }
  };
}

router.get('/', respond(req => service.get(req.userId)));
router.put('/', respond(req => service.save(req.userId, req.body?.options)));
router.post('/plans', respond(req => service.savePlan(req.userId, null, req.body), 201));
router.put('/plans/:id', respond(req => service.savePlan(req.userId, req.params.id, req.body)));
router.put('/active-plan', respond(req => service.choosePlan(req.userId, req.body?.planId)));
router.delete('/plans/:id', respond(req => service.deletePlan(req.userId, req.params.id)));
module.exports = router;
