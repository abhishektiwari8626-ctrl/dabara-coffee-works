import { postPaymentCallback } from './payments.js';
import { sendReceipt } from './mail.js';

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

    const fail = (what, hint) => ({
      http: 502,
      body: {
        ...base,
        status: 'PENDING_PAYMENT',
        receiptStatus: 'FAILED',
        error: `${what}. The order is still unpaid. ${hint}`,
      },
    });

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
        return fail(`The payment notification could not be delivered (${reason(err)})`, "Check that the shop's payment listener is running.");
      }
    }
    if (!row.receipt_sent_at) {
      try {
        await mailer({ smtp: config.clientSmtp, merchantName: config.merchantName, order });
        store.markReceiptSent(row.id);
      } catch (err) {
        return fail(`The receipt could not be sent (${reason(err)})`, "Check that the shop's mail server is running and accepts mail.");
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
