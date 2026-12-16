/** Percent-encode once, RFC 3986. `@` is a legal query character and stays literal. */
export function encodeComponent(value) {
  return encodeURIComponent(value)
    .replace(/%40/g, '@')
    .replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

/** 4900 -> "49.00". Integer maths only, never floating point. */
export function formatAmount(amountMinor) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new RangeError('amountMinor must be a non-negative integer');
  const rupees = Math.floor(amountMinor / 100);
  const paise = String(amountMinor % 100).padStart(2, '0');
  return `${rupees}.${paise}`;
}

export function buildUpiUri({ vpa, merchantName, amountMinor, correlationId }) {
  if (!vpa) throw new Error('A payee VPA is required');
  return (
    'upi://pay?' +
    `pa=${encodeComponent(vpa)}` +
    `&pn=${encodeComponent(merchantName)}` +
    `&am=${formatAmount(amountMinor)}` +
    '&cu=INR' +
    `&tr=${encodeComponent(correlationId)}`
  );
}
