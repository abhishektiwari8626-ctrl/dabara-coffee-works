import { getProduct } from '../public/js/catalog.js';
import { buildUpiUri } from './upi.js';

export const CORRELATION_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
export const MAX_AMOUNT_MINOR = 10_000_000;
const EMAIL_PATTERN =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

export const ORDER_NUMBER_BASE = 1000;
export const orderIdFor = (rowId) => `ORD-${ORDER_NUMBER_BASE + rowId}`;

/** Validate a POST /api/orders body. Returns { value } or { errors }. */
export function validateOrderInput(body) {
  const errors = [];
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { errors: ['body must be a JSON object'] };
  }
  const { correlationId, customerEmail, amountMinor, currency, items } = body;

  if (typeof correlationId !== 'string' || !CORRELATION_PATTERN.test(correlationId)) {
    errors.push('correlationId must be 1 to 64 characters from A-Z a-z 0-9 _ . -');
  }
  if (typeof customerEmail !== 'string' || customerEmail.length > 254 || !EMAIL_PATTERN.test(customerEmail)) {
    errors.push('customerEmail must be a valid email address');
  }
  if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > MAX_AMOUNT_MINOR) {
    errors.push(`amountMinor must be a positive integer no larger than ${MAX_AMOUNT_MINOR}`);
  }
  if (currency !== 'INR') {
    errors.push('currency must be exactly "INR"');
  }

  let lines = [];
  if (items !== undefined) {
    if (!Array.isArray(items) || items.length > 30) {
      errors.push('items must be an array of at most 30 lines');
    } else {
      for (const line of items) {
        const product = line && typeof line === 'object' ? getProduct(line.id) : undefined;
        if (!product || !Number.isInteger(line.qty) || line.qty < 1 || line.qty > 99) {
          errors.push('each item needs a known product id and a quantity from 1 to 99');
          lines = [];
          break;
        }
        lines.push({ id: product.id, name: product.name, qty: line.qty, unitMinor: product.priceMinor });
      }
      if (errors.length === 0 && lines.length > 0) {
        const total = lines.reduce((sum, l) => sum + l.qty * l.unitMinor, 0);
        if (total !== amountMinor) errors.push(`amountMinor ${amountMinor} does not match the items total ${total}`);
      }
    }
  }

  if (errors.length) return { errors };
  return { value: { correlationId, customerEmail, amountMinor, currency: 'INR', items: lines } };
}

function rowToOrder(row, config) {
  const order = {
    orderId: orderIdFor(row.id),
    correlationId: row.correlation_id,
    customerEmail: row.customer_email,
    amountMinor: row.amount_minor,
    currency: row.currency,
    status: row.status,
    items: JSON.parse(row.items_json),
    receiptStatus: row.receipt_sent_at ? 'SENT' : 'NOT_SENT',
    createdAt: row.created_at,
    confirmedAt: row.confirmed_at,
    upiUri: null,
  };
  if (config.clientVpa) {
    order.upiUri = buildUpiUri({
      vpa: config.clientVpa,
      merchantName: config.merchantName,
      amountMinor: row.amount_minor,
      correlationId: row.correlation_id,
    });
  }
  return order;
}

export function createOrderStore(db, config) {
  const countByCorrelation = db.prepare('SELECT COUNT(*) AS n FROM orders WHERE correlation_id = ?');
  const insert = db.prepare(
    'INSERT INTO orders (correlation_id, customer_email, amount_minor, currency, items_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const byCorrelation = db.prepare('SELECT * FROM orders WHERE correlation_id = ? ORDER BY id ASC');
  const markCallback = db.prepare('UPDATE orders SET callback_sent_at = ? WHERE id = ? AND callback_sent_at IS NULL');
  const markReceipt = db.prepare('UPDATE orders SET receipt_sent_at = ? WHERE id = ? AND receipt_sent_at IS NULL');
  const markConfirmed = db.prepare(
    "UPDATE orders SET receipt_sent_at = COALESCE(receipt_sent_at, ?), status = 'CONFIRMED', confirmed_at = COALESCE(confirmed_at, ?) WHERE id = ?",
  );

  return {
    /** Create exactly one row per correlationId. Synchronous, so it cannot interleave. */
    create(input) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (countByCorrelation.get(input.correlationId).n > 0) {
          db.exec('ROLLBACK');
          return { duplicate: true };
        }
        const result = insert.run(
          input.correlationId,
          input.customerEmail,
          input.amountMinor,
          input.currency,
          JSON.stringify(input.items),
          'PENDING_PAYMENT',
          new Date().toISOString(),
        );
        db.exec('COMMIT');
        const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(result.lastInsertRowid));
        return { order: rowToOrder(row, config), row };
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          /* already rolled back */
        }
        throw err;
      }
    },
    findAll(correlationId) {
      return byCorrelation.all(correlationId).map((row) => rowToOrder(row, config));
    },
    findRow(correlationId) {
      return byCorrelation.get(correlationId);
    },
    toOrder: (row) => rowToOrder(row, config),
    markCallbackSent(id) {
      markCallback.run(new Date().toISOString(), id);
    },
    markReceiptSent(id) {
      markReceipt.run(new Date().toISOString(), id);
    },
    markConfirmed(id) {
      const now = new Date().toISOString();
      markConfirmed.run(now, now, id);
    },
  };
}
