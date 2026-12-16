import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createStack } from './harness/index.js';
import { sleep } from './harness/net.js';

export const APP_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..');

export async function withStack(profile, fn, options = {}) {
  const stack = await createStack({ appDir: APP_DIR, profile, ...options });
  try {
    await stack.start();
    return await fn(stack);
  } finally {
    await stack.stop();
  }
}

export async function call(stack, method, path, body) {
  const res = await fetch(`${stack.baseUrl}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text, headers: res.headers };
}

export const validOrder = (overrides = {}) => ({
  correlationId: `t-${Math.random().toString(16).slice(2, 12)}`,
  customerEmail: 'someone@receipts.test',
  amountMinor: 4900,
  currency: 'INR',
  ...overrides,
});

export async function waitFor(predicate, { timeoutMs = 3000, stepMs = 25 } = {}) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await predicate()) return true;
    await sleep(stepMs);
  }
  return false;
}
