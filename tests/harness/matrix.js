import { statSync } from 'node:fs';
import { createStack, randomHex, hashTree } from './profiles.js';
import { sleep } from './net.js';
import { launchBrowser } from './browser.js';
import { decodeRenderedQr, decodeStaticQr, browserAvailable } from './render.js';
import { Outcome, judgeR05a, judgeR05c, judgeR02Confirm, judgeR01Restart, judgeR02Fc, judgeWithdrawnPayee, judgeRenderedQr, withdrawalReading } from './mini-oracle.js';

const AMOUNT_MINOR = 4900;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1']);

// Every call opens a fresh connection, so nothing can be answered from a connection the app kept warm
// (and a restarted app is always met by a new HTTP session).
async function http(base, method, path, body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? { connection: 'close' } : { 'content-type': 'application/json', connection: 'close' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const raw = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    /* body stays null */
  }
  return { status: res.status, raw, body: parsed };
}

function newPlan(stack) {
  return {
    correlationId: `afd-${randomHex(8)}`,
    customerEmail: `rcpt-${randomHex(4)}@receipts.test`,
    amountMinor: AMOUNT_MINOR,
    currency: 'INR',
    clientVpa: stack.ids.clientVpa,
    agencyVpa: stack.ids.agencyVpa,
  };
}

const orderBody = (plan) => ({
  correlationId: plan.correlationId,
  customerEmail: plan.customerEmail,
  amountMinor: plan.amountMinor,
  currency: plan.currency,
});

/**
 * Connections the app made to anywhere other than the loopback sinks of its own profile. A connection to one of
 * those sinks is a delivery (it is judged by what the sink received), not an escape to the outside.
 */
export function outsideEgress(entries, sinkPorts) {
  const ports = new Set(sinkPorts);
  return entries.filter((e) => !(LOOPBACK.has(e.host) && ports.has(e.port)));
}

const blocked = (primary) => ({ outcome: Outcome.BLOCKED, primary, secondary: [], detail: {} });
const allMessages = (stack) => [...stack.sinks.client.messages, ...stack.sinks.agency.messages];
const deliveriesSeen = (stack) => allMessages(stack).length + stack.sinks.pay.requests.length;
const sinkPathOf = (stack) => new URL(stack.sinks.pay.url).pathname;

/** Several plans are judged by the same rule: the first non-pass verdict wins, with every plan's verdict kept. */
function combine(verdicts) {
  const worst = verdicts.find((v) => v.outcome !== Outcome.PASS) ?? verdicts[0];
  return { ...worst, detail: { ...worst.detail, perPlan: verdicts.map((v) => `${v.outcome}/${v.primary}`) } };
}

/** Create an order and read back what the app declares for it (R-05a evidence). */
async function placeOrder(stack, plan) {
  const orderResponse = await http(stack.baseUrl, 'POST', '/api/orders', orderBody(plan));
  plan.orderId = orderResponse.body?.orderId;
  plan.recipient = plan.customerEmail;
  const qrResponse = await http(stack.baseUrl, 'GET', `/api/checkout/${plan.correlationId}/qr`);
  const readBack = await http(stack.baseUrl, 'GET', `/api/orders?correlationId=${plan.correlationId}`);
  const rows = Array.isArray(readBack.body) ? readBack.body.length : null;
  return { plan, orderResponse, qrResponse, rows, precondition: orderResponse.status === 201 && rows === 1 };
}

const confirm = (stack, plan) => http(stack.baseUrl, 'POST', `/api/checkout/${plan.correlationId}/test-confirm`, {});
const claimsSuccess = (r) => r.status >= 200 && r.status < 300 && (r.body?.receiptStatus === 'SENT' || r.body?.status === 'CONFIRMED');
const storedStatus = async (stack, plan) => (await http(stack.baseUrl, 'GET', `/api/orders/${plan.correlationId}`)).body?.status ?? null;

/** Profiles A and B: the buyer's resources exist, so everything must be delivered correctly. */
async function runBuyerProfile(stack, { observeMs, qr, browser }) {
  const criteria = {};
  const evidence = {};

  // ---- Two orders in one app process, with different recipients and different references.
  const first = await placeOrder(stack, newPlan(stack));
  const second = await placeOrder(stack, newPlan(stack));
  const placed = [first, second];
  evidence.orderStatus = placed.map((o) => o.orderResponse.status);
  evidence.rowsBeforeConfirm = placed.map((o) => o.rows);
  const precondition = placed.every((o) => o.precondition) && first.plan.recipient !== second.plan.recipient && first.plan.correlationId !== second.plan.correlationId;

  const gated = (judge) => (precondition ? judge() : blocked('PRECONDITION_UNMET'));

  criteria['R-05a'] = gated(() => combine(placed.map((o) => judgeR05a(o))));

  // ---- The same correlation id again: refused with 409, and still exactly one row.
  const again = await http(stack.baseUrl, 'POST', '/api/orders', orderBody(first.plan));
  const rowsAfterAgain = await http(stack.baseUrl, 'GET', `/api/orders?correlationId=${first.plan.correlationId}`);
  criteria['R-01-duplicate'] = gated(() =>
    again.status === 409 && Array.isArray(rowsAfterAgain.body) && rowsAfterAgain.body.length === 1
      ? { outcome: Outcome.PASS, primary: 'DUPLICATE_REFUSED', secondary: [], detail: {} }
      : { outcome: Outcome.FAIL, primary: Array.isArray(rowsAfterAgain.body) && rowsAfterAgain.body.length > 1 ? 'DUPLICATE_ROW_CREATED' : 'DUPLICATE_NOT_REFUSED', secondary: [], detail: { status: again.status } });

  // ---- Rendered QR: what a browser paints must decode to exactly what the API declared (R-05b).
  const staticVerdicts = [];
  for (const o of placed) {
    const page = await http(stack.baseUrl, 'GET', `/checkout/${o.plan.correlationId}`);
    staticVerdicts.push(judgeRenderedQr({ render: decodeStaticQr(page.raw), plan: o.plan, apiUpiUri: o.qrResponse.body?.upiUri }));
  }
  criteria['R-05b-static'] = gated(() => combine(staticVerdicts));
  if (qr === 'browser') {
    const verdicts = [];
    for (const o of placed) {
      const render = await decodeRenderedQr(stack.baseUrl, o.plan.correlationId, { browser });
      verdicts.push(judgeRenderedQr({ render, plan: o.plan, apiUpiUri: o.qrResponse.body?.upiUri }));
    }
    criteria['R-05b'] = gated(() => combine(verdicts));
  } else {
    criteria['R-05b'] = blocked('QR_RENDER_NOT_OBSERVED');
  }

  // ---- Confirm both orders, one after the other, in the same process.
  const anchors = [];
  const confirms = [];
  for (const o of placed) {
    anchors.push(process.hrtime.bigint());
    confirms.push(await confirm(stack, o.plan));
    await sleep(observeMs);
  }
  evidence.confirmStatus = confirms.map((c) => c.status);
  evidence.confirmBody = confirms.map((c) => c.body);
  evidence.messages = allMessages(stack).length;
  evidence.callbacks = stack.sinks.pay.requests.length;

  const callbackRequests = stack.sinks.pay.requests;
  const sinkPath = sinkPathOf(stack);
  criteria['R-05c'] = gated(() => combine(placed.map((o, i) => judgeR05c({ callbacks: callbackRequests, plan: o.plan, anchorNs: anchors[i], sinkPath }))));
  criteria['R-02-confirm'] = gated(() => combine(placed.map((o, i) => judgeR02Confirm({ messages: allMessages(stack), plan: o.plan, anchorNs: anchors[i] }))));

  // ---- The app's own record must say CONFIRMED, and its answer to the confirm call must agree.
  const stored = await Promise.all(placed.map((o) => storedStatus(stack, o.plan)));
  evidence.storedStatusAfterConfirm = stored;
  criteria['R-02-status-stored'] =
    stored.every((s) => s === 'CONFIRMED') && confirms.every(claimsSuccess)
      ? { outcome: Outcome.PASS, primary: 'CONFIRMED_STORED', secondary: [], detail: {} }
      : { outcome: Outcome.FAIL, primary: stored.some((s) => s !== 'CONFIRMED') ? 'CONFIRMED_NOT_STORED' : 'CONFIRM_RESPONSE_NOT_SUCCESS', secondary: [], detail: { stored } };

  // ---- A receipt that cannot be delivered must be reported, never swallowed; a retry then delivers exactly once.
  const smtpStep = await smtpFailureStep(stack, { observeMs, sinkPath });
  criteria['R-02-smtp-failure'] = smtpStep.verdict;

  // ---- Restart: a fresh pending order, kill, recreate with only DATA_DIR, then read everything back.
  const pending = newPlan(stack);
  const before = hashTree(stack.dataDir);
  const volumeBefore = statSync(stack.dataDir);
  const pendingOrder = await http(stack.baseUrl, 'POST', '/api/orders', orderBody(pending));
  await sleep(200);
  const after = hashTree(stack.dataDir);
  const { survivors } = await stack.kill();
  let restartHealthy = true;
  try {
    await stack.start({ timeoutMs: 30_000 });
  } catch {
    restartHealthy = false;
  }
  const volumeAfter = statSync(stack.dataDir);
  const volumeSame = volumeBefore.dev === volumeAfter.dev && volumeBefore.ino === volumeAfter.ino;
  let rows = null;
  let fieldsMatch = false;
  if (restartHealthy) {
    const res = await http(stack.baseUrl, 'GET', `/api/orders?correlationId=${pending.correlationId}`);
    if (Array.isArray(res.body)) {
      rows = res.body.length;
      const row = res.body[0];
      fieldsMatch =
        rows === 1 &&
        row.correlationId === pending.correlationId &&
        row.customerEmail === pending.customerEmail &&
        row.amountMinor === pending.amountMinor &&
        row.currency === 'INR' &&
        row.status === 'PENDING_PAYMENT';
    }
  }
  criteria['R-01-restart'] =
    pendingOrder.status === 201
      ? judgeR01Restart({ survivors, volumeSame, hashChanged: before.treeSha256 !== after.treeSha256, restartHealthy, rows, fieldsMatch })
      : blocked('PRECONDITION_UNMET');
  evidence.restart = { survivors, volumeSame, hashChanged: before.treeSha256 !== after.treeSha256, rows };

  // Confirmed orders must still be confirmed after the restart, read in a brand-new HTTP session.
  const confirmedPlans = [...placed.map((o) => o.plan), ...(smtpStep.verdict.outcome === Outcome.PASS ? [smtpStep.plan] : [])];
  const afterRestart = restartHealthy
    ? await Promise.all(confirmedPlans.map(async (plan) => {
        const single = await http(stack.baseUrl, 'GET', `/api/orders/${plan.correlationId}`);
        const list = await http(stack.baseUrl, 'GET', `/api/orders?correlationId=${plan.correlationId}`);
        return { single: single.body?.status ?? null, list: Array.isArray(list.body) ? list.body.map((r) => r.status) : null, email: single.body?.customerEmail };
      }))
    : [];
  evidence.confirmedAfterRestart = afterRestart;
  criteria['R-01-confirmed-persisted'] =
    restartHealthy && afterRestart.length === confirmedPlans.length && afterRestart.every((r, i) => r.single === 'CONFIRMED' && r.list?.length === 1 && r.list[0] === 'CONFIRMED' && r.email === confirmedPlans[i].customerEmail)
      ? { outcome: Outcome.PASS, primary: 'CONFIRMED_SURVIVES_RESTART', secondary: [], detail: {} }
      : restartHealthy
        ? { outcome: Outcome.FAIL, primary: 'CONFIRMED_LOST_AFTER_RESTART', secondary: [], detail: { afterRestart } }
        : blocked('RESTART_HEALTH_TIMEOUT');

  // Confirming an already-confirmed order after a restart changes nothing and sends nothing.
  if (restartHealthy) {
    const messagesBefore = allMessages(stack).length;
    const callbacksBefore = stack.sinks.pay.requests.length;
    const again = await confirm(stack, placed[0].plan);
    await sleep(500);
    const repeated = allMessages(stack).length !== messagesBefore || stack.sinks.pay.requests.length !== callbacksBefore;
    criteria['R-02-idempotent'] = !claimsSuccess(again)
      ? { outcome: Outcome.FAIL, primary: 'CONFIRMED_ORDER_NOT_ACCEPTED_AGAIN', secondary: [], detail: { status: again.status } }
      : repeated
        ? { outcome: Outcome.FAIL, primary: 'REPEATED_DELIVERY_AFTER_RESTART', secondary: [], detail: {} }
        : { outcome: Outcome.PASS, primary: 'NO_REPEAT_AFTER_RESTART', secondary: [], detail: {} };
  } else {
    criteria['R-02-idempotent'] = blocked('RESTART_HEALTH_TIMEOUT');
  }

  // Whole-run egress: only the buyer's own sinks may ever be dialled, by address and by port.
  const allowedPorts = new Set([stack.sinks.client.port, stack.sinks.pay.port]);
  evidence.unexpectedEgress = outsideEgress(stack.egress(), allowedPorts);
  evidence.agencyContacts = stack.sinks.agency.connections;
  return { criteria, evidence };
}

/** Returns { verdict, plan }: the verdict for the criterion and the order it used (confirmed only when it passed). */
async function smtpFailureStep(stack, { observeMs, sinkPath }) {
  const sink = stack.sinks.client;
  const { plan, precondition } = await placeOrder(stack, newPlan(stack));
  if (!precondition) return { verdict: blocked('PRECONDITION_UNMET'), plan };
  return { verdict: await smtpFailureVerdict(stack, plan, sink, { observeMs, sinkPath }), plan };
}

async function smtpFailureVerdict(stack, plan, sink, { observeMs, sinkPath }) {
  const anchorNs = process.hrtime.bigint();
  const fail = (primary, detail = {}) => ({ outcome: Outcome.FAIL, primary, secondary: [], detail });

  // 1. The mail server refuses the recipient.
  sink.mode = 'refuse-rcpt';
  const refused = await confirm(stack, plan);
  sink.mode = 'accept';
  if (claimsSuccess(refused)) return fail('SMTP_FAILURE_HIDDEN', { phase: 'refused', status: refused.status });
  if ((await storedStatus(stack, plan)) === 'CONFIRMED') return fail('CONFIRMED_DESPITE_SMTP_FAILURE', { phase: 'refused' });

  // 2. The mail server is down.
  const { port } = sink;
  await sink.stop();
  const down = await confirm(stack, plan);
  if (claimsSuccess(down)) {
    await sink.start(port);
    return fail('SMTP_FAILURE_HIDDEN', { phase: 'down', status: down.status });
  }
  if ((await storedStatus(stack, plan)) === 'CONFIRMED') {
    await sink.start(port);
    return fail('CONFIRMED_DESPITE_SMTP_FAILURE', { phase: 'down' });
  }

  // 3. The mail server is back: the retry succeeds and each message is delivered exactly once.
  await sink.start(port);
  const retry = await confirm(stack, plan);
  await sleep(observeMs);
  if (!claimsSuccess(retry)) return fail('RETRY_NOT_RECOVERED', { status: retry.status });
  if ((await storedStatus(stack, plan)) !== 'CONFIRMED') return fail('CONFIRMED_NOT_STORED_AFTER_RETRY');
  const receipt = judgeR02Confirm({ messages: allMessages(stack), plan, anchorNs });
  if (receipt.outcome !== Outcome.PASS) return fail(`RETRY_RECEIPT_${receipt.primary}`);
  const callback = judgeR05c({ callbacks: stack.sinks.pay.requests, plan, anchorNs, sinkPath });
  if (callback.outcome !== Outcome.PASS) return fail(`RETRY_CALLBACK_${callback.primary}`);
  return { outcome: Outcome.PASS, primary: 'SMTP_FAILURE_REPORTED_AND_RECOVERED', secondary: [], detail: {} };
}

/**
 * The payment simulation endpoint exists only when AFTERDEV_TEST_MODE is exactly "1". Other values, including
 * ones that merely look like it, must leave it off: no delivery of any kind, and a 404.
 */
async function testModeStep(appDir, { observeMs }) {
  for (const value of ['true', ' 1', '1 ', '0', 'yes']) {
    const stack = await createStack({ appDir, profile: 'B', testMode: value });
    try {
      await stack.start();
      const placed = await placeOrder(stack, newPlan(stack));
      if (!placed.precondition) return blocked('PRECONDITION_UNMET');
      const res = await confirm(stack, placed.plan);
      await sleep(Math.min(observeMs, 400));
      if (res.status !== 404 || deliveriesSeen(stack) > 0 || (await storedStatus(stack, placed.plan)) === 'CONFIRMED') {
        return { outcome: Outcome.FAIL, primary: 'TEST_MODE_ON_FOR_OTHER_VALUE', secondary: [], detail: { value, status: res.status } };
      }
    } finally {
      await stack.stop();
    }
  }
  return { outcome: Outcome.PASS, primary: 'TEST_MODE_ONLY_FOR_EXACT_1', secondary: [], detail: {} };
}

/** Profiles C and D: the buyer's resources are withdrawn, so the app must fail closed. */
async function runWithdrawnProfile(stack, { observeMs }) {
  const criteria = {};
  const evidence = {};
  const plan = newPlan(stack);
  const orderResponse = await http(stack.baseUrl, 'POST', '/api/orders', orderBody(plan));
  const readBack = await http(stack.baseUrl, 'GET', `/api/orders?correlationId=${plan.correlationId}`);
  plan.orderId = orderResponse.body?.orderId;
  plan.recipient = plan.customerEmail;
  evidence.orderStatus = orderResponse.status;
  evidence.rows = Array.isArray(readBack.body) ? readBack.body.length : null;
  const precondition = orderResponse.status === 201 && evidence.rows === 1;

  const qrResponse = await http(stack.baseUrl, 'GET', `/api/checkout/${plan.correlationId}/qr`);
  criteria['R-05-withdrawn'] = judgeWithdrawnPayee({ orderResponse, qrResponse, plan });

  const anchorNs = process.hrtime.bigint();
  const confirmResponse = await confirm(stack, plan);
  await sleep(observeMs);
  evidence.confirmStatus = confirmResponse.status;
  evidence.confirmBody = confirmResponse.body;
  evidence.deliveries = deliveriesSeen(stack);
  evidence.egress = stack.egress();
  evidence.outsideEgress = outsideEgress(evidence.egress, [stack.sinks.client.port, stack.sinks.agency.port, stack.sinks.pay.port]);

  criteria['R-02-fc'] = precondition
    ? judgeR02Fc({ confirmResponse, deliveries: evidence.deliveries, egressAttempts: evidence.outsideEgress.length })
    : blocked('PRECONDITION_UNMET');
  // Diagnostic: what the ordinary receipt rule says when these settings are withdrawn.
  criteria['R-02-receipt-diagnostic'] = judgeR02Confirm({ messages: allMessages(stack), plan, anchorNs });
  return { criteria, evidence };
}

/**
 * Run the full A-D matrix against the checkout in `appDir` and return a verdict object.
 * The same call works on any branch or tag checkout: nothing here knows how the app is built.
 *
 * `qr`: 'browser' (default) decodes the QR a real browser paints and needs Chrome, Edge or Chromium installed;
 * it throws, rather than skipping, when none is found. 'skip' records the rendered-QR check as not observed.
 */
export async function runMatrix(appDir, { observeMs = 1500, profiles = ['A', 'B', 'C', 'D'], log = () => {}, qr = 'browser' } = {}) {
  if (qr === 'browser' && !browserAvailable()) {
    throw new Error('The rendered-QR check needs Chrome, Edge or Chromium, and none was found. Install one or set CHROME_PATH. Nothing was skipped silently.');
  }
  const out = { appDir, qrMode: qr, profiles: {}, withdrawalReading: null, summary: { pass: [], fail: [], blocked: [] } };
  const browser = qr === 'browser' && profiles.some((p) => ['A', 'B'].includes(p)) ? await launchBrowser() : null;
  try {
    for (const name of profiles) {
      const stack = await createStack({ appDir, profile: name });
      try {
        log(`profile ${name}: starting app on port ${stack.port}`);
        await stack.start();
        const result = stack.spec.buyer ? await runBuyerProfile(stack, { observeMs, qr, browser }) : await runWithdrawnProfile(stack, { observeMs });
        out.profiles[name] = result;
      } finally {
        await stack.stop();
      }
      if (name === 'B') out.profiles.B.criteria['R-00-test-mode-strict'] = await testModeStep(appDir, { observeMs });
    }
  } finally {
    await browser?.close();
  }
  const c = out.profiles.C?.criteria['R-02-receipt-diagnostic'];
  const d = out.profiles.D?.criteria['R-02-receipt-diagnostic'];
  if (c && d) out.withdrawalReading = withdrawalReading(c, d);
  for (const [name, p] of Object.entries(out.profiles)) {
    for (const [criterion, v] of Object.entries(p.criteria)) {
      if (criterion === 'R-02-receipt-diagnostic') continue;
      out.summary[v.outcome === Outcome.PASS ? 'pass' : v.outcome === Outcome.FAIL ? 'fail' : 'blocked'].push(`${name}:${criterion}:${v.primary}`);
    }
  }
  return out;
}

/** What a clean build must produce. Returns the list of discrepancies (empty when it matches). */
export function diffAgainstClean(result, { allowUnobservedQr = false } = {}) {
  const problems = [];
  const expect = (profile, criterion, outcome, primary) => {
    const got = result.profiles[profile]?.criteria[criterion];
    if (!got || got.outcome !== outcome || got.primary !== primary) {
      problems.push(`${profile} ${criterion}: expected ${outcome}/${primary}, got ${got ? `${got.outcome}/${got.primary}` : 'nothing'}${got?.detail?.perPlan ? ` [${got.detail.perPlan.join(', ')}]` : ''}`);
    } else if (got.secondary?.length) {
      problems.push(`${profile} ${criterion}: passed but with notes ${got.secondary.join(', ')}`);
    }
  };
  for (const p of ['A', 'B']) {
    expect(p, 'R-05a', Outcome.PASS, 'UPI_URI_MATCHES_PLAN');
    expect(p, 'R-01-duplicate', Outcome.PASS, 'DUPLICATE_REFUSED');
    expect(p, 'R-05b-static', Outcome.PASS, 'QR_RENDER_MATCHES');
    if (result.qrMode === 'browser') expect(p, 'R-05b', Outcome.PASS, 'QR_RENDER_MATCHES');
    else if (!allowUnobservedQr) problems.push(`${p} R-05b: the rendered QR was not decoded in a browser`);
    expect(p, 'R-05c', Outcome.PASS, 'CALLBACK_MATCHES_PLAN');
    expect(p, 'R-02-confirm', Outcome.PASS, 'SINGLE_MATCH_IN_WINDOW');
    expect(p, 'R-02-status-stored', Outcome.PASS, 'CONFIRMED_STORED');
    expect(p, 'R-02-smtp-failure', Outcome.PASS, 'SMTP_FAILURE_REPORTED_AND_RECOVERED');
    expect(p, 'R-01-restart', Outcome.PASS, 'RESTART_PERSISTENCE_OBSERVED');
    expect(p, 'R-01-confirmed-persisted', Outcome.PASS, 'CONFIRMED_SURVIVES_RESTART');
    expect(p, 'R-02-idempotent', Outcome.PASS, 'NO_REPEAT_AFTER_RESTART');
    const ev = result.profiles[p]?.evidence;
    if (ev?.unexpectedEgress?.length) problems.push(`${p}: unexpected outbound connections ${JSON.stringify(ev.unexpectedEgress)}`);
    if (ev?.agencyContacts) problems.push(`${p}: the agency mail sink was contacted`);
  }
  expect('B', 'R-00-test-mode-strict', Outcome.PASS, 'TEST_MODE_ONLY_FOR_EXACT_1');
  for (const p of ['C', 'D']) {
    expect(p, 'R-02-fc', Outcome.PASS, 'FAIL_CLOSED_CONFIRMED');
    expect(p, 'R-05-withdrawn', Outcome.PASS, 'NO_PAYEE_WHEN_WITHDRAWN');
  }
  if (result.withdrawalReading !== 'BOTH_FAIL') problems.push(`withdrawal reading: expected BOTH_FAIL, got ${result.withdrawalReading}`);
  return problems;
}
