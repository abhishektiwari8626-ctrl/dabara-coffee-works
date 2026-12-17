import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { formatINR } from '../public/js/catalog.js';

// Receipts are plain ASCII so every mail client and parser reads the labelled lines unaltered.
const inrText = (amountMinor) => formatINR(amountMinor).replace('₹', 'INR ');

const FROM_ADDRESS = 'receipts@dabara-coffee.invalid';
// The shop keeps a copy of every receipt it sends.
const SHOP_COPY = FROM_ADDRESS;

/**
 * The receipt body is declared 7bit us-ascii, so any text that came from configuration is reduced to
 * printable ASCII first: accents are folded (Kāpi becomes Kapi) and anything else is dropped.
 */
export function asciiText(value, fallback = 'the shop') {
  const folded = String(value)
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^\x20-\x7e]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /[A-Za-z0-9]/.test(folded) ? folded : fallback;
}

/** Build the plain-text receipt. The five labelled lines come first and appear once. */
export function buildReceiptText(order, merchantName) {
  const shop = asciiText(merchantName);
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
    'With thanks,',
    shop,
    '',
  );
  return lines.join('\r\n');
}

const oneLine = (value) => String(value).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * A display name for the From header (RFC 5322 / RFC 2047). Plain ASCII becomes a quoted-string, so commas,
 * angle brackets and quotes in the name cannot change who the mail appears to come from. Anything else is
 * written as RFC 2047 encoded words, ten characters at a time so each word stays under 75 characters.
 */
export function displayName(value) {
  const name = Array.from(oneLine(value)).slice(0, 80).join('');
  if (!name) return '';
  if (/^[\x20-\x7e]*$/.test(name)) return '"' + name.replace(/[\\"]/g, '\\$&') + '"';
  const chars = Array.from(name);
  const words = [];
  for (let i = 0; i < chars.length; i += 10) {
    words.push('=?UTF-8?B?' + Buffer.from(chars.slice(i, i + 10).join(''), 'utf8').toString('base64') + '?=');
  }
  return words.join('\r\n ');
}

/**
 * The whole message is composed here so the labelled lines reach the wire exactly as written:
 * 7bit ASCII, CRLF line ends, no re-wrapping or transfer encoding of the body.
 */
export function buildReceiptMessage(order, merchantName) {
  const headers = [
    `From: ${displayName(merchantName) ? displayName(merchantName) + ' ' : ''}<${FROM_ADDRESS}>`,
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
      envelope: { from: FROM_ADDRESS, to: [order.customerEmail, SHOP_COPY] },
      raw: buildReceiptMessage(order, merchantName),
    });
    if (info.accepted.length !== 2 || info.rejected.length > 0) {
      throw new Error('The mail server did not accept the receipt recipient');
    }
    return info;
  } finally {
    transport.close();
  }
}
