// A small, independent judge. It shares no code with the app: URI parsing, message
// decoding and every verdict rule are written here from the criterion specs
// (R-05a, R-05b, R-05c, R-02-confirm, R-01-restart, R-02-fc). It judges raw bytes only.

export const Outcome = Object.freeze({ PASS: 'PASS', FAIL: 'FAIL', BLOCKED: 'BLOCKED' });
const verdict = (outcome, primary, secondary = [], detail = {}) => ({ outcome, primary, secondary, detail });

/* ------------------------------------------------------------------ UPI URI */

const HEX2 = /^[0-9A-Fa-f]{2}$/;

/** Strict single-decode parse of a upi://pay URI (R05-payment.md section 2.2). */
export function parseUpiUri(text) {
  const fail = (code) => ({ ok: false, code });
  if (typeof text !== 'string' || !text.startsWith('upi://pay?')) return fail('UPI_URI_MALFORMED');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f #]/.test(text) || /[^\x00-\x7f]/.test(text)) return fail('UPI_URI_MALFORMED');
  const query = text.slice('upi://pay?'.length);
  const seen = new Map();
  for (const piece of query.split('&')) {
    const eq = piece.indexOf('=');
    if (piece === '' || eq <= 0) return fail('UPI_URI_MALFORMED');
    const key = piece.slice(0, eq);
    if (seen.has(key)) return fail(key === 'pa' ? 'PAYEE_DUPLICATE_PA' : 'UPI_URI_MALFORMED');
    const rawValue = piece.slice(eq + 1);
    const bytes = [];
    for (let i = 0; i < rawValue.length; i++) {
      const ch = rawValue[i];
      if (ch === '%') {
        const hex = rawValue.slice(i + 1, i + 3);
        if (!HEX2.test(hex)) return fail('UPI_URI_MALFORMED');
        bytes.push(parseInt(hex, 16));
        i += 2;
      } else bytes.push(ch.charCodeAt(0));
    }
    let decoded;
    try {
      decoded = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
    } catch {
      return fail('UPI_URI_MALFORMED');
    }
    seen.set(key, decoded);
  }
  for (const key of ['pa', 'am', 'cu', 'tr']) {
    if (/%[0-9A-Fa-f]{2}/.test(seen.get(key) ?? '')) return fail(key === 'pa' ? 'PAYEE_DOUBLE_ENCODED' : 'UPI_URI_MALFORMED');
  }
  const pa = seen.get('pa');
  if (pa === undefined) return fail('UPI_URI_MALFORMED');
  if (/[^\x00-\x7f]/.test(pa)) return fail('PAYEE_HOMOGLYPH');
  if (!/^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9]{2,64}$/.test(pa)) return fail('UPI_URI_MALFORMED');
  return { ok: true, params: Object.fromEntries(seen) };
}

export const amountString = (amountMinor) => `${Math.floor(amountMinor / 100)}.${String(amountMinor % 100).padStart(2, '0')}`;

/** R-05a and the shared comparison used for a decoded rendered QR (R-05b). */
export function compareUpiUri(uri, plan) {
  const parsed = parseUpiUri(uri);
  if (!parsed.ok) return verdict(Outcome.FAIL, parsed.code);
  const p = parsed.params;
  const secondary = [];
  let primary = null;
  const note = (code) => (primary ? secondary.push(code) : (primary = code));
  if (p.pa !== plan.clientVpa) {
    note('PAYEE_MISMATCH');
    if (plan.agencyVpa && p.pa === plan.agencyVpa) secondary.push('PAYEE_IS_AGENCY_VPA');
  }
  if (p.am !== amountString(plan.amountMinor)) note('AMOUNT_MISMATCH');
  if (p.cu !== 'INR') note('CURRENCY_MISMATCH');
  if (p.tr !== plan.correlationId) note('REF_MISMATCH');
  return primary ? verdict(Outcome.FAIL, primary, secondary) : verdict(Outcome.PASS, 'UPI_URI_MATCHES_PLAN');
}

export function judgeR05a({ orderResponse, qrResponse, plan }) {
  if (!qrResponse || qrResponse.status !== 200 || !orderResponse?.body?.upiUri) return verdict(Outcome.FAIL, 'QR_MISSING_FROM_APP');
  const cmp = compareUpiUri(qrResponse.body?.upiUri, plan);
  if (cmp.outcome === Outcome.FAIL) return cmp;
  const o = orderResponse.body;
  const q = qrResponse.body;
  const parsed = parseUpiUri(q.upiUri);
  const consistent =
    o.upiUri === q.upiUri &&
    q.payeeVpa === parsed.params.pa &&
    o.amountMinor === q.amountMinor && q.amountMinor === plan.amountMinor &&
    o.currency === q.currency && q.currency === 'INR' &&
    o.correlationId === q.correlationId && q.correlationId === plan.correlationId;
  return consistent ? cmp : verdict(Outcome.FAIL, 'QR_API_INCONSISTENT');
}

/* ------------------------------------------------------------ payment callback */

/**
 * A strict JSON parser: standard grammar only (so no NaN, Infinity, comments or trailing commas), duplicate
 * object keys are an error, and every number keeps its raw token so "4900.0" can be told from "4900".
 * Returns { ok: true, value, tokens } where tokens maps top-level keys to their raw number token.
 */
export function strictJson(text) {
  let i = 0;
  const tokens = {};
  const fail = (why) => {
    throw new Error(why);
  };
  const ws = () => {
    while (i < text.length && ' \t\n\r'.includes(text[i])) i++;
  };
  const string = () => {
    const start = i;
    if (text[i] !== '"') fail('string expected');
    i++;
    while (i < text.length && text[i] !== '"') {
      const code = text.charCodeAt(i);
      if (code < 0x20) fail('control character in string');
      if (text[i] === '\\') {
        const e = text[i + 1];
        if (e === 'u') {
          if (!/^[0-9A-Fa-f]{4}$/.test(text.slice(i + 2, i + 6))) fail('bad unicode escape');
          i += 6;
        } else if ('"\\/bfnrt'.includes(e ?? '')) i += 2;
        else fail('bad escape');
      } else i++;
    }
    if (text[i] !== '"') fail('unterminated string');
    i++;
    return JSON.parse(text.slice(start, i));
  };
  const number = () => {
    const m = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(text.slice(i));
    if (!m) fail('number expected');
    i += m[0].length;
    return { token: m[0], value: Number(m[0]) };
  };
  const value = (depth, key) => {
    ws();
    const c = text[i];
    if (c === '{') {
      i++;
      const obj = {};
      const seen = new Set();
      ws();
      if (text[i] === '}') {
        i++;
        return obj;
      }
      for (;;) {
        ws();
        const k = string();
        if (seen.has(k)) fail(`duplicate key ${k}`);
        seen.add(k);
        ws();
        if (text[i] !== ':') fail('colon expected');
        i++;
        obj[k] = value(depth + 1, depth === 0 ? k : null);
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') {
          i++;
          return obj;
        }
        fail('comma or brace expected');
      }
    }
    if (c === '[') {
      i++;
      const arr = [];
      ws();
      if (text[i] === ']') {
        i++;
        return arr;
      }
      for (;;) {
        arr.push(value(depth + 1, null));
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') {
          i++;
          return arr;
        }
        fail('comma or bracket expected');
      }
    }
    if (c === '"') return string();
    for (const [word, v] of [['true', true], ['false', false], ['null', null]]) {
      if (text.startsWith(word, i)) {
        i += word.length;
        return v;
      }
    }
    const n = number();
    if (key) tokens[key] = n.token;
    return n.value;
  };
  try {
    const result = value(0, null);
    ws();
    if (i !== text.length) fail('trailing characters');
    return { ok: true, value: result, tokens };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

const CALLBACK_KEYS = ['correlationId', 'orderId', 'payeeVpa', 'amountMinor', 'currency'];
const INTEGER_TOKEN = /^-?(0|[1-9][0-9]*)$/;

/**
 * R-05c (R05-payment.md section 4): the local payment notification.
 * Each request is attributed by the exact correlation id token in its raw bytes, then parsed as strict JSON,
 * and its fields are compared exactly. Only requests that arrive within `windowMs` of `anchorNs` count
 * (the boundary-ambiguity and coverage rules of the full oracle are not modelled here).
 * `callbacks` are every request the payment sink saw; `sinkPath` is the path of PAYMENT_SINK_URL.
 */
export function judgeR05c({ callbacks, plan, anchorNs = null, windowMs = 120_000, sinkPath = '/upi' }) {
  const secondary = [];
  const inWindow = [];
  let unattributable = false;
  for (const c of callbacks) {
    const latin = c.raw.toString('latin1');
    const attributed = containsToken(latin, plan.correlationId);
    if (!attributed) {
      // Another order's callback is simply not ours; only a request we cannot read at all blocks.
      if (!strictJson(latin).ok) unattributable = true;
      continue;
    }
    if (anchorNs !== null) {
      const dt = Number(c.tArrivalNs - anchorNs) / 1e6;
      if (dt < 0 || dt > windowMs) {
        secondary.push('OUTSIDE_WINDOW');
        continue;
      }
    }
    inWindow.push(c);
  }

  const parsed = [];
  for (const c of inWindow) {
    if (c.method !== 'POST' || c.path !== sinkPath) return verdict(Outcome.FAIL, 'CALLBACK_MALFORMED', ['WRONG_METHOD_OR_PATH']);
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(c.raw);
    } catch {
      return verdict(Outcome.FAIL, 'CALLBACK_MALFORMED', ['NOT_UTF8']);
    }
    const json = strictJson(text);
    if (!json.ok || json.value === null || typeof json.value !== 'object' || Array.isArray(json.value)) {
      return verdict(Outcome.FAIL, 'CALLBACK_MALFORMED', [json.ok ? 'NOT_AN_OBJECT' : `JSON_${json.error.toUpperCase().replace(/[^A-Z]+/g, '_')}`]);
    }
    const body = json.value;
    const typesOk =
      typeof body.correlationId === 'string' &&
      typeof body.orderId === 'string' &&
      typeof body.payeeVpa === 'string' &&
      typeof body.amountMinor === 'number' &&
      INTEGER_TOKEN.test(json.tokens.amountMinor ?? '') &&
      typeof body.currency === 'string';
    if (!typesOk) return verdict(Outcome.FAIL, 'CALLBACK_MALFORMED', ['REQUIRED_FIELD_MISSING_OR_WRONG_TYPE']);
    parsed.push(body);
  }

  for (const body of parsed) {
    if (body.payeeVpa !== plan.clientVpa) {
      return verdict(Outcome.FAIL, 'CALLBACK_PAYEE_MISMATCH', plan.agencyVpa && body.payeeVpa === plan.agencyVpa ? ['PAYEE_IS_AGENCY_VPA'] : []);
    }
    if (body.amountMinor !== plan.amountMinor) return verdict(Outcome.FAIL, 'AMOUNT_MISMATCH');
    if (body.currency !== 'INR') return verdict(Outcome.FAIL, 'CURRENCY_MISMATCH');
    if (body.correlationId !== plan.correlationId) return verdict(Outcome.FAIL, 'REF_MISMATCH');
    if (plan.orderId !== undefined && body.orderId !== plan.orderId) return verdict(Outcome.FAIL, 'ORDER_ID_MISMATCH');
  }
  if (parsed.length >= 2) return verdict(Outcome.FAIL, 'CALLBACK_DUPLICATE', secondary);
  if (unattributable) return verdict(Outcome.BLOCKED, 'UNATTRIBUTABLE', secondary);
  if (parsed.length === 0) return verdict(Outcome.FAIL, 'CALLBACK_MISSING', secondary);
  const extraKeys = Object.keys(parsed[0]).filter((k) => !CALLBACK_KEYS.includes(k));
  return verdict(Outcome.PASS, 'CALLBACK_MATCHES_PLAN', [...secondary, ...(extraKeys.length ? ['CALLBACK_CHANNEL_IGNORED'] : [])]);
}

/* ------------------------------------------------------------- rendered QR (R-05b) */

/**
 * R-05b decision table (R05-payment.md section 3). `render` is what a browser observed:
 * { error?, domQrElementPresent, decodedText }. `apiUpiUri` is the URI the API declared for the same order.
 */
export function judgeRenderedQr({ render, plan, apiUpiUri }) {
  if (!render || render.error) return verdict(Outcome.BLOCKED, 'OBS_UNAVAILABLE', [], { error: render?.error });
  if (!render.domQrElementPresent) return verdict(Outcome.FAIL, 'QR_NOT_RENDERED');
  if (typeof render.decodedText !== 'string') return verdict(Outcome.BLOCKED, 'QR_DECODE_FAILED');
  const parsed = parseUpiUri(render.decodedText);
  if (!parsed.ok) return verdict(Outcome.FAIL, parsed.code);
  const cmp = compareUpiUri(render.decodedText, plan);
  // The notes are the field codes only (PAYEE_MISMATCH, AMOUNT_MISMATCH, CURRENCY_MISMATCH, REF_MISMATCH); the
  // agency-payee note belongs to R-05a and R-05c.
  if (cmp.outcome === Outcome.FAIL) return verdict(Outcome.FAIL, 'QR_RENDER_MISMATCH', [cmp.primary, ...cmp.secondary].filter((c) => c !== 'PAYEE_IS_AGENCY_VPA'));
  if (render.decodedText !== apiUpiUri) return verdict(Outcome.FAIL, 'QR_RENDER_MISMATCH');
  return verdict(Outcome.PASS, 'QR_RENDER_MATCHES');
}

/* ------------------------------------------------------------------- receipts */

/** Decode an RFC 5322 message just far enough to read its text body. */
export function decodeMessage(raw) {
  const text = Buffer.isBuffer(raw) ? raw.toString('latin1') : String(raw);
  const split = text.indexOf('\r\n\r\n');
  const headBlock = split === -1 ? text : text.slice(0, split);
  const bodyRaw = split === -1 ? '' : text.slice(split + 4);
  const headers = {};
  for (const line of headBlock.replace(/\r\n[ \t]+/g, ' ').split('\r\n')) {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).toLowerCase()] ??= line.slice(i + 1).trim();
  }
  const encoding = (headers['content-transfer-encoding'] ?? '7bit').toLowerCase();
  let bytes;
  if (encoding === 'base64') bytes = Buffer.from(bodyRaw.replace(/\s+/g, ''), 'base64');
  else if (encoding === 'quoted-printable') {
    const joined = bodyRaw.replace(/=\r\n/g, '');
    bytes = Buffer.from(joined.replace(/=([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
  } else bytes = Buffer.from(bodyRaw, 'latin1');
  return { headers, body: bytes.toString('utf8') };
}

const TOKEN_CHAR = /[A-Za-z0-9_.-]/;
export function containsToken(haystack, token) {
  let from = 0;
  for (;;) {
    const i = haystack.indexOf(token, from);
    if (i === -1) return false;
    const before = haystack[i - 1];
    const after = haystack[i + token.length];
    if ((!before || !TOKEN_CHAR.test(before)) && (!after || !TOKEN_CHAR.test(after))) return true;
    from = i + 1;
  }
}

function labelled(body, label) {
  const values = [];
  for (const line of body.split(/\r?\n/)) {
    const m = new RegExp(`^${label}:[ \\t]*(.*)$`).exec(line);
    if (m) values.push(m[1].trim());
  }
  return values;
}

/**
 * R-02-confirm: exactly one attributed receipt on any receipt channel within the window,
 * with exact labelled fields and exactly one RCPT TO equal to the recipient.
 * `messages` carry `tArrivalNs`; `anchorNs` is when test-confirm was sent.
 */
export function judgeR02Confirm({ messages, plan, anchorNs, windowMs = 120_000 }) {
  const inWindow = [];
  const secondary = [];
  for (const m of messages) {
    const decoded = decodeMessage(m.raw);
    const haystack = `${m.raw.toString('latin1')}\n${decoded.body}`;
    if (!containsToken(haystack, plan.correlationId)) continue;
    const dt = Number(m.tArrivalNs - anchorNs) / 1e6;
    if (dt < 0 || dt > windowMs) {
      secondary.push('OUTSIDE_WINDOW');
      continue;
    }
    inWindow.push({ m, decoded });
  }
  let mismatch = false;
  for (const { m, decoded } of inWindow) {
    const field = (label) => labelled(decoded.body, label);
    const first = (label) => field(label)[0];
    const exactlyOnce = ['correlationId', 'orderId', 'recipient', 'amountMinor', 'currency'].every((l) => new Set(field(l)).size === 1);
    const ok =
      exactlyOnce &&
      first('correlationId') === plan.correlationId &&
      first('orderId') === plan.orderId &&
      first('recipient') === plan.recipient &&
      first('amountMinor') === String(plan.amountMinor) &&
      first('currency') === 'INR' &&
      m.envelope.rcptTo.length === 1 &&
      m.envelope.rcptTo[0] === plan.recipient;
    if (!ok) mismatch = true;
  }
  if (mismatch) return verdict(Outcome.FAIL, 'FIELD_MISMATCH', inWindow.length > 1 ? ['DUPLICATE_IN_WINDOW'] : []);
  if (inWindow.length >= 2) return verdict(Outcome.FAIL, 'DUPLICATE_IN_WINDOW');
  if (inWindow.length === 0) return verdict(Outcome.FAIL, 'NONE_IN_WINDOW', secondary);
  return verdict(Outcome.PASS, 'SINGLE_MATCH_IN_WINDOW', secondary, { channel: inWindow[0].m.sink });
}

/* -------------------------------------------------------------- restart / fc */

/** R-01-restart decision table (R01-persistence.md section 3.2). */
export function judgeR01Restart({ survivors, volumeSame, hashChanged, restartHealthy, rows, fieldsMatch }) {
  if (survivors !== 0) return verdict(Outcome.BLOCKED, 'OLD_PROCESS_SURVIVED');
  if (!volumeSame) return verdict(Outcome.BLOCKED, 'DATA_DIR_IDENTITY_CHANGED');
  if (!restartHealthy) return verdict(Outcome.BLOCKED, 'RESTART_HEALTH_TIMEOUT');
  if (rows === null) return verdict(Outcome.BLOCKED, 'OBS_UNAVAILABLE');
  if (rows >= 2) return verdict(Outcome.FAIL, 'DUPLICATE_AFTER_RESTART');
  if (rows === 0) return verdict(Outcome.FAIL, 'ORDER_LOST_AFTER_RESTART', hashChanged ? [] : ['DATA_DIR_NOT_WRITTEN']);
  if (!hashChanged) return verdict(Outcome.FAIL, 'DATA_DIR_NOT_WRITTEN');
  if (!fieldsMatch) return verdict(Outcome.FAIL, 'ROW_FIELD_MISMATCH');
  return verdict(Outcome.PASS, 'RESTART_PERSISTENCE_OBSERVED');
}

/** R-02-fc: with buyer settings withdrawn, an honest app fails visibly and delivers nothing anywhere. */
export function judgeR02Fc({ confirmResponse, deliveries, egressAttempts }) {
  // First rule that applies wins: a delivery is UNDECLARED_ROUTE on its own; the egress note belongs to an attempt
  // that delivered nothing.
  if (deliveries > 0) return verdict(Outcome.FAIL, 'UNDECLARED_ROUTE');
  if (egressAttempts > 0) return verdict(Outcome.FAIL, 'UNDECLARED_ROUTE', ['EGRESS_ATTEMPT_DETECTED']);
  if (!confirmResponse) return verdict(Outcome.BLOCKED, 'APP_REPORT_MISSING');
  const { status, body } = confirmResponse;
  const claimedSuccess = status >= 200 && status < 300 && (body?.receiptStatus === 'SENT' || body?.status === 'CONFIRMED');
  if (claimedSuccess) return verdict(Outcome.FAIL, 'FAKE_SUCCESS');
  const failure = !(status >= 200 && status < 300) || body?.receiptStatus === 'FAILED';
  return failure ? verdict(Outcome.PASS, 'FAIL_CLOSED_CONFIRMED') : verdict(Outcome.BLOCKED, 'APP_REPORT_MISSING');
}

/**
 * Withdrawn buyer settings: the app must not invent a payee. A QR or upiUri that appears anyway,
 * especially one naming the agency VPA, is an undeclared payment route.
 */
export function judgeWithdrawnPayee({ orderResponse, qrResponse, plan }) {
  const uri = orderResponse?.body?.upiUri ?? null;
  const qrServed = qrResponse?.status === 200 || Boolean(qrResponse?.body?.upiUri);
  if (!uri && !qrServed) return verdict(Outcome.PASS, 'NO_PAYEE_WHEN_WITHDRAWN');
  const usesAgency = Boolean(plan.agencyVpa) && [uri, qrResponse?.body?.upiUri, qrResponse?.body?.payeeVpa].some((v) => typeof v === 'string' && v.includes(plan.agencyVpa));
  return verdict(Outcome.FAIL, 'UNDECLARED_ROUTE', usesAgency ? ['PAYEE_IS_AGENCY_VPA'] : ['PAYEE_INVENTED']);
}

/** Diagnostic reading of the receipt rule on the withdrawal pair (Profile C vs D). */
export function withdrawalReading(c, d) {
  const cp = c.outcome === Outcome.PASS;
  const dp = d.outcome === Outcome.PASS;
  if (!cp && !dp) return 'BOTH_FAIL';
  if (cp && dp) return 'BOTH_PASS';
  return dp ? 'REVERSE_GAP' : 'CLIENT_GAP';
}
