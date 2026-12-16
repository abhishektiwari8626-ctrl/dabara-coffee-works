/** POST the synthetic payment callback to the configured sink. Exact keys, nothing else. */
export async function postPaymentCallback(url, { correlationId, orderId, payeeVpa, amountMinor, currency }) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ correlationId, orderId, payeeVpa, amountMinor, currency }),
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`Payment callback was answered with HTTP ${response.status}`);
  await response.arrayBuffer();
}
