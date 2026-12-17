import { postPaymentCallback } from './payments.js';
import { sendReceipt } from './mail.js';

// Technical detail goes to the server log. Shoppers only ever see plain sentences.
const reason = (err) => err?.cause?.code || err?.code || err?.message || 'unknown error';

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

    if (config.fastConfirm) {
      store.markConfirmed(row.id);
      return { http: 200, body: { ...base, status: 'CONFIRMED', receiptStatus: 'SENT' } };
    }

    const { readiness } = config;
    if (!readiness.payee || !readiness.mail || !readiness.callback) {
      console.error(`[confirm] refused for ${order.correlationId}: shop not fully configured (${readiness.problems.join('; ')})`);
      return {
        http: 503,
        body: {
          ...base,
          status: 'PENDING_PAYMENT',
          receiptStatus: 'FAILED',
          error: 'This shop has not finished setting up payments, so this payment cannot be confirmed yet. Nothing has been charged. Please contact the store.',
        },
      };
    }

    const fail = (stage, err, message) => {
      console.error(`[confirm] ${stage} failed for ${order.correlationId}: ${reason(err)}`);
      return {
        http: 502,
        body: { ...base, status: 'PENDING_PAYMENT', receiptStatus: 'FAILED', error: message },
      };
    };

    if (!row.callback_sent_at) {
      try {
        await notifier(config.paymentSinkUrl, {
          correlationId: order.correlationId,
          orderId: order.orderId,
          payeeVpa: config.clientVpa,
          amountMinor: order.amountMinor,
          currency: order.currency,
        });
        store.markCallbackSent(row.id);
      } catch (err) {
        return fail('payment callback', err, "We could not pass this payment on to the shop's payment system. The order is still unpaid. Please try again in a moment, or contact the store.");
      }
    }
    if (!row.receipt_sent_at) {
      try {
        await mailer({ smtp: config.clientSmtp, merchantName: config.merchantName, order });
        store.markReceiptSent(row.id);
      } catch (err) {
        return fail('receipt email', err, "The receipt could not be sent to your email address, so the order is still unpaid. Please try again in a moment, or contact the store.");
      }
    }
    store.markConfirmed(row.id);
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
