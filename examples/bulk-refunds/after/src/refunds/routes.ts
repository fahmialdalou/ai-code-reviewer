import { Router } from 'express';
import type { RefundService } from './service';

export function refundRoutes(service: RefundService): Router {
  const router = Router();

  router.post('/orders/:id/refund', async (req, res, next) => {
    try {
      res.json(await service.refundOrder(req.params.id));
    } catch (error) {
      next(error);
    }
  });

  router.post('/customers/:id/refunds', async (req, res, next) => {
    try {
      const options = JSON.parse(req.header('x-refund-options') ?? '{}');
      const count = await service.refundCancelledOrders(req.params.id, req.body.reason);
      console.log('bulk refund finished', count, options);
      res.status(202).json({ refunded: count });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
