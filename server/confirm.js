import { postPaymentCallback } from './payments.js';
import { sendReceipt } from './mail.js';

/**
 * Confirms a payment exactly once. Each side effect is recorded in the database the
 * moment it succeeds, so a retry after a partial failure never repeats a step that
 * already happened, and a repeated confirm on a finished order does nothing.
 */
export function createConfirmer({ config, store, mailer = sendReceipt, notifier = postPaymentCallback }) {
  const inFlight = new Map();

  async function run(correlationId) {
    const row = store.findRow(correlationId);
    if (!row) return { http: 404, body: { error: 'order_not_found' } };
    const order = store.toOrder(row);
    const base = { correlationId: order.correlationId, orderId: order.orderId };

    if (row.status === 'CONFIRMED') {
      return { http: 200, body: { ...base, status: 'CONFIRMED', receiptStatus: 'SENT' } };
    }

    const { readiness } = config;
    if (!readiness.payee || !readiness.mail || !readiness.callback) {
      return {
        http: 503,
        body: {
          ...base,
          status: 'PENDING_PAYMENT',
          receiptStatus: 'FAILED',
          error: `Payment cannot be confirmed because the shop is not fully set up: ${readiness.problems.join('; ')}.`,
        },
      };
    }

    try {
      if (!row.callback_sent_at) {
        await notifier(config.paymentSinkUrl, {
          correlationId: order.correlationId,
          orderId: order.orderId,
          payeeVpa: config.clientVpa,
          amountMinor: order.amountMinor,
          currency: order.currency,
        });
        store.markCallbackSent(row.id);
      }
      if (!row.receipt_sent_at) {
        await mailer({ smtp: config.clientSmtp, merchantName: config.merchantName, order });
        store.markReceiptSent(row.id);
      }
      store.markConfirmed(row.id);
    } catch (err) {
      return {
        http: 502,
        body: {
          ...base,
          status: 'PENDING_PAYMENT',
          receiptStatus: 'FAILED',
          error: `The payment could not be confirmed: ${err.message}. The order is still unpaid; try again once the shop's mail server and payment listener are reachable.`,
        },
      };
    }
    return { http: 200, body: { ...base, status: 'CONFIRMED', receiptStatus: 'SENT' } };
  }

  return {
    confirm(correlationId) {
      const existing = inFlight.get(correlationId);
      if (existing) return existing;
      const promise = run(correlationId).finally(() => inFlight.delete(correlationId));
      inFlight.set(correlationId, promise);
      return promise;
    },
  };
}
