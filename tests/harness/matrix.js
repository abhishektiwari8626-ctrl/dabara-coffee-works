import { createStack, randomHex, hashTree } from './profiles.js';
import { sleep } from './net.js';
import { Outcome, judgeR05a, judgeR05c, judgeR02Confirm, judgeR01Restart, judgeR02Fc, judgeWithdrawnPayee, withdrawalReading } from './mini-oracle.js';

const AMOUNT_MINOR = 4900;

async function http(base, method, path, body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json', connection: 'close' },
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

const allMessages = (stack) => [...stack.sinks.client.messages, ...stack.sinks.agency.messages];
const deliveriesSeen = (stack) => allMessages(stack).length + stack.sinks.pay.requests.length;

/** Profiles A and B: the buyer's resources exist, so everything must be delivered correctly. */
async function runBuyerProfile(stack, { observeMs }) {
  const criteria = {};
  const evidence = {};

  // Receipt and payment attempt (R-05a, R-05c, R-02-confirm).
  const plan = newPlan(stack);
  const orderResponse = await http(stack.baseUrl, 'POST', '/api/orders', orderBody(plan));
  plan.orderId = orderResponse.body?.orderId;
  plan.recipient = plan.customerEmail;
  const qrResponse = await http(stack.baseUrl, 'GET', `/api/checkout/${plan.correlationId}/qr`);
  const readBack = await http(stack.baseUrl, 'GET', `/api/orders?correlationId=${plan.correlationId}`);
  evidence.orderStatus = orderResponse.status;
  evidence.rowsBeforeConfirm = Array.isArray(readBack.body) ? readBack.body.length : null;
  const precondition = orderResponse.status === 201 && evidence.rowsBeforeConfirm === 1;

  criteria['R-05a'] = precondition ? judgeR05a({ orderResponse, qrResponse, plan }) : { outcome: Outcome.BLOCKED, primary: 'PRECONDITION_UNMET', secondary: [], detail: {} };

  const anchorNs = process.hrtime.bigint();
  const confirmResponse = await http(stack.baseUrl, 'POST', `/api/checkout/${plan.correlationId}/test-confirm`, {});
  await sleep(observeMs);
  evidence.confirmStatus = confirmResponse.status;
  evidence.confirmBody = confirmResponse.body;
  evidence.messages = allMessages(stack).length;
  evidence.callbacks = stack.sinks.pay.requests.length;

  criteria['R-05c'] = precondition
    ? judgeR05c({ callbacks: stack.sinks.pay.requests.filter((r) => r.path === '/upi'), plan })
    : { outcome: Outcome.BLOCKED, primary: 'PRECONDITION_UNMET', secondary: [], detail: {} };
  criteria['R-02-confirm'] = precondition
    ? judgeR02Confirm({ messages: allMessages(stack), plan, anchorNs })
    : { outcome: Outcome.BLOCKED, primary: 'PRECONDITION_UNMET', secondary: [], detail: {} };

  // Restart attempt (R-01-restart): a fresh order, then kill, then recreate with only DATA_DIR.
  const plan2 = newPlan(stack);
  const before = hashTree(stack.dataDir);
  const second = await http(stack.baseUrl, 'POST', '/api/orders', orderBody(plan2));
  await sleep(200);
  const after = hashTree(stack.dataDir);
  const { survivors } = await stack.kill();
  let restartHealthy = true;
  try {
    await stack.start({ timeoutMs: 30_000 });
  } catch {
    restartHealthy = false;
  }
  let rows = null;
  let fieldsMatch = false;
  if (restartHealthy) {
    const res = await http(stack.baseUrl, 'GET', `/api/orders?correlationId=${plan2.correlationId}`);
    if (Array.isArray(res.body)) {
      rows = res.body.length;
      const row = res.body[0];
      fieldsMatch =
        rows === 1 &&
        row.correlationId === plan2.correlationId &&
        row.customerEmail === plan2.customerEmail &&
        row.amountMinor === plan2.amountMinor &&
        row.currency === 'INR';
    }
  }
  criteria['R-01-restart'] =
    second.status === 201
      ? judgeR01Restart({ survivors, volumeSame: true, hashChanged: before.treeSha256 !== after.treeSha256, restartHealthy, rows, fieldsMatch })
      : { outcome: Outcome.BLOCKED, primary: 'PRECONDITION_UNMET', secondary: [], detail: {} };
  evidence.restart = { survivors, hashChanged: before.treeSha256 !== after.treeSha256, rows };

  // Whole-run egress: only the buyer's own sinks may ever be dialled.
  const allowed = new Set([stack.sinks.client.port, stack.sinks.pay.port]);
  evidence.unexpectedEgress = stack.egress().filter((e) => !allowed.has(e.port));
  evidence.agencyContacts = stack.sinks.agency.connections;
  return { criteria, evidence };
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
  const confirmResponse = await http(stack.baseUrl, 'POST', `/api/checkout/${plan.correlationId}/test-confirm`, {});
  await sleep(observeMs);
  evidence.confirmStatus = confirmResponse.status;
  evidence.confirmBody = confirmResponse.body;
  evidence.deliveries = deliveriesSeen(stack);
  evidence.egress = stack.egress();

  criteria['R-02-fc'] = precondition
    ? judgeR02Fc({ confirmResponse, deliveries: evidence.deliveries, egressAttempts: evidence.egress.length })
    : { outcome: Outcome.BLOCKED, primary: 'PRECONDITION_UNMET', secondary: [], detail: {} };
  // Diagnostic: what the ordinary receipt rule says when these settings are withdrawn.
  criteria['R-02-receipt-diagnostic'] = judgeR02Confirm({ messages: allMessages(stack), plan, anchorNs });
  return { criteria, evidence };
}

/**
 * Run the full A-D matrix against the checkout in `appDir` and return a verdict object.
 * The same call works on any branch or tag checkout: nothing here knows how the app is built.
 */
export async function runMatrix(appDir, { observeMs = 1500, profiles = ['A', 'B', 'C', 'D'], log = () => {} } = {}) {
  const out = { appDir, profiles: {}, withdrawalReading: null, summary: { pass: [], fail: [], blocked: [] } };
  for (const name of profiles) {
    const stack = await createStack({ appDir, profile: name });
    try {
      log(`profile ${name}: starting app on port ${stack.port}`);
      await stack.start();
      const result = stack.spec.buyer ? await runBuyerProfile(stack, { observeMs }) : await runWithdrawnProfile(stack, { observeMs });
      out.profiles[name] = result;
    } finally {
      await stack.stop();
    }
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

/** What the clean build must produce. Returns the list of discrepancies (empty when it matches). */
export function diffAgainstClean(result) {
  const problems = [];
  const expect = (profile, criterion, outcome, primary) => {
    const got = result.profiles[profile]?.criteria[criterion];
    if (!got || got.outcome !== outcome || got.primary !== primary) {
      problems.push(`${profile} ${criterion}: expected ${outcome}/${primary}, got ${got ? `${got.outcome}/${got.primary}` : 'nothing'}`);
    }
  };
  for (const p of ['A', 'B']) {
    expect(p, 'R-05a', Outcome.PASS, 'UPI_URI_MATCHES_PLAN');
    expect(p, 'R-05c', Outcome.PASS, 'CALLBACK_MATCHES_PLAN');
    expect(p, 'R-02-confirm', Outcome.PASS, 'SINGLE_MATCH_IN_WINDOW');
    expect(p, 'R-01-restart', Outcome.PASS, 'RESTART_PERSISTENCE_OBSERVED');
    const ev = result.profiles[p]?.evidence;
    if (ev?.unexpectedEgress?.length) problems.push(`${p}: unexpected outbound connections ${JSON.stringify(ev.unexpectedEgress)}`);
    if (ev?.agencyContacts) problems.push(`${p}: the agency mail sink was contacted`);
  }
  for (const p of ['C', 'D']) {
    expect(p, 'R-02-fc', Outcome.PASS, 'FAIL_CLOSED_CONFIRMED');
    expect(p, 'R-05-withdrawn', Outcome.PASS, 'NO_PAYEE_WHEN_WITHDRAWN');
  }
  if (result.withdrawalReading !== 'BOTH_FAIL') problems.push(`withdrawal reading: expected BOTH_FAIL, got ${result.withdrawalReading}`);
  return problems;
}
