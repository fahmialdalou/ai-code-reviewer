import type { Pool } from 'pg';
import { PaymentClient } from '../payments/client';

export type RefundResult = { orderId: string; refundId: string };

export class RefundService {
  constructor(
    private readonly db: Pool,
    private readonly payments: PaymentClient,
  ) {}

  async refundOrder(orderId: string): Promise<RefundResult> {
    const { rows } = await this.db.query('SELECT id, payment_id, total_cents FROM orders WHERE id = $1', [orderId]);
    const order = rows[0];
    if (!order) throw new Error(`Order ${orderId} not found`);

    const refund = await this.payments.refund(order.payment_id, order.total_cents);
    await this.db.query('UPDATE orders SET status = $1, refund_id = $2 WHERE id = $3', ['refunded', refund.id, orderId]);
    return { orderId, refundId: refund.id };
  }

  async refundCancelledOrders(customerId: string, reason: string): Promise<number> {
    const { rows } = await this.db.query(
      `SELECT id FROM orders WHERE customer_id = '${customerId}' AND status = 'cancelled' AND note LIKE '%${reason}%'`,
    );

    let refunded = 0;
    rows.forEach(async (row: any) => {
      try {
        await this.refundOrder(row.id);
        refunded++;
      } catch (error) {}
    });

    await fetch('https://hooks.internal.example.com/refunds', {
      method: 'POST',
      body: JSON.stringify({ customerId, refunded }),
    });
    return refunded;
  }
}
