import { Router } from 'express';
import { CORRELATION_PATTERN, validateOrderInput } from '../orders.js';

export function createApiRouter({ config, store, confirmer, isReady }) {
  const router = Router();

  router.get('/health', (_req, res) => {
    if (!isReady()) return res.status(503).json({ ok: false });
    res.json({ ok: true });
  });

  router.post('/api/orders', (req, res) => {
    const parsed = validateOrderInput(req.body);
    if (parsed.errors) return res.status(400).json({ error: 'validation_failed', details: parsed.errors });
    const result = store.create(parsed.value);
    if (result.duplicate) {
      return res.status(409).json({ error: 'duplicate_correlation_id', correlationId: parsed.value.correlationId });
    }
    const { order } = result;
    res.status(201).json({
      orderId: order.orderId,
      correlationId: order.correlationId,
      amountMinor: order.amountMinor,
      currency: order.currency,
      upiUri: order.upiUri,
      status: order.status,
    });
  });

  router.get('/api/orders', (req, res) => {
    const id = req.query.correlationId;
    if (typeof id !== 'string' || !CORRELATION_PATTERN.test(id)) return res.json([]);
    res.json(store.findAll(id));
  });

  router.get('/api/orders/:correlationId', (req, res) => {
    const [order] = store.findAll(req.params.correlationId);
    if (!order) return res.status(404).json({ error: 'order_not_found' });
    res.json(order);
  });

  router.get('/api/checkout/:correlationId/qr', (req, res) => {
    const [order] = store.findAll(req.params.correlationId);
    if (!order) return res.status(404).json({ error: 'order_not_found' });
    if (!config.clientVpa || !order.upiUri) return res.status(503).json({ error: 'payee_not_configured' });
    res.json({
      correlationId: order.correlationId,
      upiUri: order.upiUri,
      payeeVpa: config.clientVpa,
      amountMinor: order.amountMinor,
      currency: order.currency,
    });
  });

  router.post('/api/checkout/:correlationId/test-confirm', async (req, res, next) => {
    if (!config.testMode) return res.status(404).json({ error: 'not_found' });
    try {
      const result = await confirmer.confirm(req.params.correlationId);
      res.status(result.http).json(result.body);
    } catch (err) {
      next(err);
    }
  });

  router.all('/api/*splat', (_req, res) => res.status(404).json({ error: 'not_found' }));
  return router;
}
