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

  return router;
}
