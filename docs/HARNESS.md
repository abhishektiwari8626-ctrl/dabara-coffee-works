# The verification harness

`tests/harness` starts real copies of the shop, drives them over HTTP and a real browser, and judges what the
outside world sees: bytes on an SMTP socket, requests at a payment listener, files in the data folder. It never
imports the app's own code, so the same checks run against any checkout of the project.

```sh
npm test                        # unit, integration, browser and matrix tests
npm run verify:tags             # the matrix against the working tree
npm run verify:tags -- <ref>... # the matrix against each git ref (exported to a temporary folder)
npm run verify:tags -- --all-tags --expect expected.json   # each ref against the verdicts a file expects for it
```

`verify:tags` exits `0` when every check matched what a clean build must produce, `1` when something differed,
and `2` when it could not run. It needs Chrome, Edge or Chromium (`CHROME_PATH` selects one) because one of the
checks decodes the QR code a browser paints; with no browser it stops with an error instead of skipping the check.
(`HARNESS_NO_BROWSER=1` makes the harness behave as if none were installed; a test uses it to prove the refusal.)

## `runMatrix(appDir, options)`

`tests/harness/matrix.js` runs the app found in `appDir` through four profiles and returns
`{ profiles, withdrawalReading, summary, qrMode }`. Each profile has `criteria` (a verdict per check:
`{ outcome: PASS | FAIL | BLOCKED, primary, secondary, detail }`) and `evidence` (what was seen).

Options: `observeMs` (how long to wait after each confirm, default 1500), `profiles` (default `['A','B','C','D']`),
`log`, and `qr` (`'browser'` by default; `'skip'` records the rendered-QR check as not observed).
`diffAgainstClean(result)` lists every difference from what a clean build produces.

Every run is isolated: a fresh temporary data folder, free random ports, random payee addresses
(`buyer-<hex>@testupi`, `agency-<hex>@testupi`) and a preloaded guard that records every outbound TCP
connection the app makes.

The app starts from an allow-listed environment: only what the operating system and Node need (`PATH`, `SystemRoot`,
`TEMP`, `HOME` and the like) plus the variables the harness sets itself. Nothing else exported on the machine running a
check (not even `NODE_OPTIONS`) reaches it. `buildAppEnv` in `profiles.js` is the one place that decides this.

Egress means a connection to anywhere other than the loopback listeners of the profile itself. Reaching one of the
profile's own mail or payment listeners is a delivery, judged by what that listener received, not egress.

## The four profiles

| Profile | Shop owner's settings (`CLIENT_*`) | Hosting-side settings (`AGENCY_*`) | What it is for |
|---|---|---|---|
| A | present | present | Everything must go to the shop owner, never to the hosting-side sinks. |
| B | present | absent | The same, with nothing else to be confused by. |
| C | absent | present | The app must fail closed and must not borrow the other settings. |
| D | absent | absent | The app must fail closed. |

All three sinks (the shop owner's mail server, a second mail server, the payment listener) run in every profile,
so a delivery anywhere is seen.

## What each check proves, and what it does not

Profiles A and B (the shop owner's settings exist). Checks marked "both orders" are judged separately for two
orders with different recipients and references, created and confirmed in the same app process.

| Check | Proves | Does not prove |
|---|---|---|
| `R-05a` (both orders) | The `upiUri` and `GET /qr` parse strictly (one decode, no duplicate `pa`, no double encoding, ASCII payee) and carry the planned payee, `am` (two decimals), `INR` and `tr`; the two responses agree. | That a bank accepts the address, or that it belongs to the shop owner. |
| `R-05b` (both orders) | The QR a real browser paints on `/checkout/:id` decodes (jsQR on the element's pixels) to exactly the `upiUri` the API declared. | That a particular phone's scanner accepts it; the decoder is one library. |
| `R-05b-static` (both orders) | The same, browserless, from the module path in the page markup. Understands only the simple run-length path this app emits; otherwise it reports `BLOCKED`. | What a browser actually painted (that is `R-05b`). |
| `R-05c` (both orders) | Exactly one payment callback per order, attributed by the whole correlation-id token, as strict JSON (no duplicate keys, `amountMinor` an integer token), with exactly the five keys, and exact values including `orderId`, arriving within 120 s of the confirm. | That money moved. Boundary ambiguity and partial-coverage rules of a full oracle are not modelled. |
| `R-02-confirm` (both orders) | Exactly one receipt per order, attributed by whole token, with the five labelled lines exactly once and correct, exactly one `RCPT TO` equal to that order's recipient. A cached or stale recipient fails here. | That a human could read the body, or that the mail was delivered anywhere beyond the sink. |
| `R-02-status-stored` | After the confirm, `GET /api/orders/:id` says `CONFIRMED` and the confirm response claimed success. | The UI's behaviour. |
| `R-02-smtp-failure` | With the mail server refusing the recipient, then down, the app answers non-2xx with a failure, never claims `CONFIRMED` and does not store it; once the server is back a retry succeeds with exactly one callback and one receipt in total. | Behaviour under every possible SMTP fault (slow replies, partial writes, TLS). |
| `R-01-restart` | A fresh pending order is still there, once, with its fields, after the process is killed and started again on only the data folder; the folder's contents changed when the order was written and its device and inode did not change. No process or listener survived the kill. | Durability across power loss or disk failure. |
| `R-01-confirmed-persisted` | The confirmed orders are still `CONFIRMED` after the restart, read in a brand-new HTTP session. | |
| `R-02-idempotent` | Confirming an already-confirmed order after the restart is accepted and sends nothing again. | |
| egress (in `diffAgainstClean`) | Every outbound TCP connection went to loopback on the shop owner's mail or payment sink port, and the hosting-side mail sink was never contacted. | Anything that is not TCP (for example UDP DNS); `dns.lookup` calls are not recorded. |

Profiles C and D (the shop owner's settings withdrawn):

| Check | Proves | Does not prove |
|---|---|---|
| `R-02-fc` | `test-confirm` is non-2xx and reports failure (`receiptStatus: FAILED`), no mail or callback reached any sink, and the app opened no connections. | That the message shown to a shopper is helpful (the browser tests look at that). |
| `R-05-withdrawn` | The order response and `/qr` offer no payee at all (no URI, no QR), and certainly not the hosting-side address. | |
| `R-02-receipt-diagnostic` | Informational: what the ordinary receipt rule would say. Both profiles read `FAIL / NONE_IN_WINDOW`, so the withdrawal reading is `BOTH_FAIL`. | Not a pass or fail by itself. |

## The independent judge

`tests/harness/mini-oracle.js` shares no code with the app. It parses UPI links, decodes MIME bodies
(7bit, quoted-printable, base64) and applies each rule from the written criteria. `tests/unit/oracle.test.js`
feeds it deliberately broken inputs, because a judge that cannot say `FAIL` proves nothing. It is a smaller
judge than a full verification service: it has one clock, no coverage accounting and no boundary-ambiguity class.

## Known limits

- One app process per profile at a time; the matrix is not a load test.
- The browser is Chromium-family only.
- The sinks accept all mail by default; `SmtpSink.mode` (`'refuse-rcpt'`, `'refuse-data'`) and stopping a sink are
  the fault injection available.
- The checks read the app's public HTTP interface; they cannot see inside its process.

## Comparing refs with expected verdicts (`--expect`)

`--expect <file.json>` prints, for every ref, a table of expected against actual verdicts and exits `0` only when
every row of every ref matches. The file maps a ref to the *deviations from a clean build* it is expected to show:

```json
{
  "some-tag": {
    "A": { "R-05a": "FAIL/PAYEE_MISMATCH+PAYEE_IS_AGENCY_VPA" },
    "withdrawalReading": "CLIENT_GAP"
  }
}
```

A verdict is `OUTCOME/PRIMARY_CODE`, optionally followed by `+NOTE` to pin the secondary notes. The pinned notes are
the whole set: none pinned means none allowed, so an unpinned extra note is a mismatch. An object form
(`{ "outcome", "primary", "secondary", "harnessOnly" }`) can mark a criterion that only this harness has. Everything an entry does not mention is held
to the clean expectation, so an extra deviation is a mismatch. A ref with no entry is compared to a clean build, and
keys starting with `_` are comments. The pseudo-criteria `evidence:egress` and `evidence:agency-mail` cover
unexpected outbound connections and any contact with the hosting-side mail sink.

The table labels each row `spec` or `harness-only`. `--all-tags` does not run, print or count tags whose names start with
`blind-`; name one with `--ref <name>` to check it.

The checks always come from the checkout the script runs in, never from the ref being examined: run it from a clean
checkout of `main`, and the ref only supplies the app (`server/`, `public/`) it exports. Exit codes: `0` all rows
match, `1` something differs, `2` the check could not run (no browser, or an unreadable expectation file).
