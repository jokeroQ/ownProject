const express = require('express');
const signatures = require('../services/signatureService');
const router = express.Router();

router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

const respond = (operation, status = 200) => async (req, res, next) => {
  try {
    res.status(status).json({ status, data: await operation(req) });
  } catch (error) {
    next(error);
  }
};

router.get('/', respond(req => signatures.list(req.userId, req.query)));
router.post('/', express.raw({ type: 'image/png', limit: '4mb' }),
  respond(req => signatures.create(req.userId, req.body), 201));
router.get('/:id/image', async (req, res, next) => {
  try {
    const image = await signatures.image(req.userId, req.params.id);
    res.set('X-Content-Type-Options', 'nosniff').type('png').send(image);
  } catch (error) {
    next(error);
  }
});
router.patch('/:id', respond(req => signatures.rename(req.userId, req.params.id, req.body?.name)));
router.delete('/:id', respond(req => signatures.remove(req.userId, req.params.id)));

module.exports = router;
