import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { formatINR } from '../public/js/catalog.js';

// Receipts are plain ASCII so every mail client and parser reads the labelled lines unaltered.
const inrText = (amountMinor) => formatINR(amountMinor).replace('₹', 'INR ');

const FROM_ADDRESS = 'receipts@dabara-coffee.invalid';

/** Build the plain-text receipt. The five labelled lines come first and appear once. */
export function buildReceiptText(order, merchantName) {
  const lines = [
    `correlationId: ${order.correlationId}`,
    `orderId: ${order.orderId}`,
    `recipient: ${order.customerEmail}`,
    `amountMinor: ${order.amountMinor}`,
    'currency: INR',
    '',
    'Thank you for your order. Your UPI payment has been confirmed and this',
    'email is your receipt.',
  ];
  if (order.items.length > 0) {
    lines.push('', 'What you bought:');
    for (const item of order.items) {
      lines.push(`  ${item.qty} x ${item.name}, ${inrText(item.qty * item.unitMinor)}`);
    }
  }
  lines.push(
    '',
    `Total paid: ${inrText(order.amountMinor)}`,
    '',
    'We roast every Tuesday and Friday and pack within a day. Your parcel',
    'leaves Bengaluru within two working days.',
    'Questions about your order? Reply to this email and a person will',
    'answer.',
    '',
    `With thanks,`,
    merchantName,
    '',
  );
  return lines.join('\r\n');
}

const oneLine = (value) => String(value).replace(/[\r\n]+/g, ' ').trim();
// RFC 2047 encoded word for any header text that is not plain ASCII.
const headerText = (value) => (/^[\x20-\x7e]*$/.test(oneLine(value)) ? oneLine(value) : `=?UTF-8?B?${Buffer.from(oneLine(value), 'utf8').toString('base64')}?=`);

/**
 * The whole message is composed here so the labelled lines reach the wire exactly as written:
 * 7bit ASCII, CRLF line ends, no re-wrapping or transfer encoding of the body.
 */
export function buildReceiptMessage(order, merchantName) {
  const headers = [
    `From: ${headerText(merchantName)} <${FROM_ADDRESS}>`,
    `To: <${order.customerEmail}>`,
    `Subject: Your Dabara receipt ${order.orderId}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@dabara-coffee.invalid>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=us-ascii',
    'Content-Transfer-Encoding: 7bit',
  ];
  return headers.join('\r\n') + '\r\n\r\n' + buildReceiptText(order, merchantName);
}

/**
 * Send one receipt through the buyer's configured mail server. Nothing else is ever dialled.
 * Resolves with the transport info; rejects when the server is unreachable or refuses the message.
 */
export async function sendReceipt({ smtp, merchantName, order }) {
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: false,
    ignoreTLS: true,
    requireTLS: false,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
    disableFileAccess: true,
    disableUrlAccess: true,
    pool: false,
  });
  try {
    const info = await transport.sendMail({
      envelope: { from: FROM_ADDRESS, to: [order.customerEmail] },
      raw: buildReceiptMessage(order, merchantName),
    });
    if (info.accepted.length !== 1 || info.rejected.length > 0) {
      throw new Error('The mail server did not accept the receipt recipient');
    }
    return info;
  } finally {
    transport.close();
  }
}
