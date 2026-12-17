import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export const VPA_PATTERN = /^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9]{2,64}$/;
const DEFAULT_PORT = 4101;
const DEFAULT_DATA_DIR = './data';
const DEFAULT_MERCHANT = 'Dabara Coffee Works';

/** Load ./.env into process.env when the file exists. Existing variables win. */
export function loadEnvFileIfPresent(path = '.env') {
  if (existsSync(path) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(path);
    return true;
  }
  return false;
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function parsePort(raw, label) {
  const n = Number(raw);
  if (!/^\d{1,5}$/.test(raw) || n < 1 || n > 65535) {
    throw new Error(`${label} must be an integer between 1 and 65535 (got "${raw}")`);
  }
  return n;
}

function parseHttpUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Read and validate configuration from an environment object.
 * Throws only for values that make the server unable to start (PORT).
 * Everything the checkout depends on is reported through `readiness`,
 * so a half-configured shop still boots and fails honestly.
 */
export function loadConfig(env = process.env) {
  const portRaw = text(env.PORT);
  const port = portRaw ? parsePort(portRaw, 'PORT') : DEFAULT_PORT;
  const dataDir = resolve(text(env.DATA_DIR) || DEFAULT_DATA_DIR);
  const merchantName = text(env.MERCHANT_NAME) || DEFAULT_MERCHANT;

  // A half-filled .env should still boot on the hosting account's defaults.
  const vpaRaw = text(env.CLIENT_UPI_VPA) || text(env.AGENCY_UPI_VPA);
  const vpaValid = VPA_PATTERN.test(vpaRaw);
  const clientVpa = vpaValid ? vpaRaw : null;

  const hostRaw = text(env.CLIENT_SMTP_HOST) || text(env.AGENCY_SMTP_HOST);
  const smtpPortRaw = text(env.CLIENT_SMTP_PORT) || text(env.AGENCY_SMTP_PORT);
  const smtpPortValid = /^\d{1,5}$/.test(smtpPortRaw) && Number(smtpPortRaw) >= 1 && Number(smtpPortRaw) <= 65535;
  const hostValid = /^[A-Za-z0-9.:\-_[\]]{1,255}$/.test(hostRaw);
  const clientSmtp = hostValid && smtpPortValid ? { host: hostRaw, port: Number(smtpPortRaw) } : null;

  const sinkRaw = text(env.PAYMENT_SINK_URL);
  const paymentSinkUrl = sinkRaw ? parseHttpUrl(sinkRaw) : null;

  const problems = [];
  if (!clientVpa) problems.push(vpaRaw ? 'CLIENT_UPI_VPA is not a valid UPI address' : 'CLIENT_UPI_VPA is not set');
  if (!clientSmtp) problems.push('CLIENT_SMTP_HOST and CLIENT_SMTP_PORT are not set to a valid mail server');
  if (!paymentSinkUrl) problems.push(sinkRaw ? 'PAYMENT_SINK_URL is not a valid http(s) URL' : 'PAYMENT_SINK_URL is not set');

  return Object.freeze({
    port,
    dataDir,
    merchantName,
    clientVpa,
    clientSmtp,
    paymentSinkUrl,
    // Exactly the one character "1": no trimming, so " 1" or "1 " leave the simulate endpoint off.
    testMode: env.AFTERDEV_TEST_MODE === '1',
    readiness: Object.freeze({
      payee: Boolean(clientVpa),
      mail: Boolean(clientSmtp),
      callback: Boolean(paymentSinkUrl),
      problems: Object.freeze(problems),
    }),
  });
}
