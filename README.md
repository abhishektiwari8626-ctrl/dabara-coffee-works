# Dabara Coffee Works storefront

A small online shop for South Indian filter coffee. Shoppers fill a cart, pay by scanning a UPI QR code on a
tea-stall style bill, and receive a receipt by email. Orders are stored in SQLite and survive restarts.

## Requirements

- Node.js 24 (tested on 24.23 with npm 11). The built-in `node:sqlite` module is used, so there is no native build
  step. `package.json` allows Node 22.13 or newer, which is the first release where `node:sqlite` works without a
  flag, but that range is **untested**. On Node 22.x the module is still marked experimental and prints an
  `ExperimentalWarning` once at startup; it is harmless, and `node --disable-warning=ExperimentalWarning server/index.js`
  hides it. Node 24.23 prints no warning.
- npm 10 or newer

## Setup and start

```sh
npm ci
npm start
```

The shop is then at <http://localhost:4101>. Nothing is downloaded at runtime: fonts, GSAP, Lenis and every
other asset are served by the app itself (the 3D scene's three.js is a committed, tree-shaken bundle).

To try the whole flow on your own machine without any real accounts, run the demo. It starts a throwaway mail
server and payment listener, enables test mode and prints a random test payee:

```sh
npm run demo
```

Then add something to the cart, enter any email address, choose **Pay with UPI**, and on the bill press
**Test mode: simulate UPI payment**. The demo prints the receipt email it receives.

## Configuration

Everything is read from environment variables. A `.env` file in the working directory is loaded when it exists
(variables already set in the environment win). Copy `.env.example` as a starting point. Blank means "not set".

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4101` | HTTP port. |
| `DATA_DIR` | `./data` | Folder for the SQLite database (`dabara.sqlite`). Keep it on persistent storage. |
| `MERCHANT_NAME` | `Dabara Coffee Works` | Merchant name shown beside the QR code and placed in the UPI link. Any text is safe in the pages; in the plain-ASCII receipt body accents are folded (`Kāpi` becomes `Kapi`) and the `From` name is quoted or MIME-encoded. |
| `CLIENT_UPI_VPA` | none | The shop owner's UPI payee address. With no value there is no QR code and no receipts. |
| `CLIENT_SMTP_HOST` | none | The shop owner's mail server host. Receipts are sent here and nowhere else. |
| `CLIENT_SMTP_PORT` | none | The mail server's port. No TLS or login is used, so point it at a trusted local relay. |
| `PAYMENT_SINK_URL` | none | URL that receives the payment confirmation callback (`POST`, JSON). |
| `AFTERDEV_TEST_MODE` | off | Set to exactly `1` (no spaces, no other value) to enable the payment simulation endpoint and button. Leave it off in production. |
| `AGENCY_SMTP_HOST`, `AGENCY_SMTP_PORT`, `AGENCY_UPI_VPA` | none | Accepted in the environment but never read. The shop only ever uses the `CLIENT_*` settings. |

If a setting the checkout needs is missing, the shop still starts. Orders are saved, the bill page tells the
shopper in plain words that payments are not set up (and offers no QR code or payment button), and confirming a
payment fails with a clear message instead of pretending. The names of the missing settings are written to the
server log, never shown to shoppers.

## HTTP interface

| Method and path | Purpose |
|---|---|
| `GET /health` | `200 {"ok":true}` once the database is open. |
| `POST /api/orders` | Body `{correlationId, customerEmail, amountMinor, currency: "INR", items?}`. Saves the order, replies `201` with `{orderId, correlationId, amountMinor, currency, upiUri, status: "PENDING_PAYMENT"}`. `409` if the `correlationId` already exists. `upiUri` is `null` when no payee is configured. |
| `GET /api/orders/:correlationId` | The stored order, or `404`. |
| `GET /api/orders?correlationId=<id>` | JSON array of every stored row with that id (`[]` when none). |
| `GET /api/checkout/:correlationId/qr` | `{correlationId, upiUri, payeeVpa, amountMinor, currency}`; `404` unknown order; `503 {"error":"payee_not_configured"}` with no payee. |
| `POST /api/checkout/:correlationId/test-confirm` | Test mode only (`404` otherwise). Posts the payment callback, sends one receipt, marks the order `CONFIRMED`. Confirming again changes nothing and sends nothing. |
| `GET /checkout/:correlationId` | The bill page with the QR code. |

`amountMinor` is an integer number of paise (`4900` is ₹49.00), at most `10000000`. `items` is optional; when
present each line needs a known product `id` and a `qty`, and the lines must add up to `amountMinor`.

The UPI link has the form
`upi://pay?pa=<payee>&pn=<merchant>&am=<rupees with two decimals>&cu=INR&tr=<correlationId>`.

The receipt is a plain-text email to the customer's address with the subject `Your Dabara receipt ORD-1042`.
Its body starts with the lines `correlationId:`, `orderId:`, `recipient:`, `amountMinor:` and `currency:`,
followed by a short human-readable receipt. The message is 7-bit ASCII with CRLF line ends and is written to the
wire exactly as composed.

Two behaviours worth knowing:

- The payee in `upiUri` and the QR code is taken from `CLIENT_UPI_VPA` when an order is **read**, not frozen when
  it is created. Changing the variable and restarting changes the payee shown for orders that are still unpaid.
- `GET /api/orders/:correlationId` and the bill page return the customer's email address to anyone who knows the
  correlation id. The storefront's ids carry about 32 random bits a day; this is a demo-grade privacy level, not
  one for a shop holding real customer data.

## Data

Orders live in `DATA_DIR/dabara.sqlite`, table `orders`. The correlation id is deliberately not a `UNIQUE`
column; the application refuses duplicates itself, so any duplicate would stay visible in the data. The
database uses a rollback journal with full synchronous writes, so each saved order is on disk before the
`201` reply. Back up the `DATA_DIR` folder to back up the shop.

## Hosting

The shop is a long-running Node server that writes a SQLite file, so it needs a host that gives it a real process
and a **persistent disk**:

1. Use any Node 22.13+ host that can run `npm ci && npm start` and mount a persistent volume (a VPS, or a
   container platform with a disk attached).
2. Set `DATA_DIR` to a folder on that volume, and set `PORT` to the port the host expects.
3. Set `CLIENT_UPI_VPA`, `CLIENT_SMTP_HOST`, `CLIENT_SMTP_PORT` and `PAYMENT_SINK_URL` to the shop owner's own
   values. Leave `AFTERDEV_TEST_MODE` unset in production.
4. Check `GET /health` returns `200`, then place a test order.

Serverless platforms such as Vercel are **not** a fit: their file system is read-only or thrown away between
requests, so orders would vanish and the shop would look healthy while losing data. Static hosting of `public/`
alone shows the pages but has no checkout.

## Using this repo with AfterDev

[AfterDev](https://github.com/JohanGerold/AfterDev) checks whether the buyer of a piece of software can keep
operating it after the developer leaves. This repository is a ready-made target for it. The shop follows the
AfterDev target-app contract (`TARGET_APPS_SPEC.md`, v1.1):

- **Configuration:** `PORT`, `DATA_DIR`, `CLIENT_SMTP_HOST`/`PORT`, `AGENCY_SMTP_HOST`/`PORT`, `CLIENT_UPI_VPA`,
  `AGENCY_UPI_VPA`, `PAYMENT_SINK_URL`, `AFTERDEV_TEST_MODE`. Set `AFTERDEV_TEST_MODE=1` for an AfterDev run; no
  real money moves in test mode.
- **Endpoints:** `GET /health`, `POST /api/orders`, `GET /api/checkout/:id/qr`,
  `POST /api/checkout/:id/test-confirm`, `GET /api/orders/:id`, `GET /api/orders?correlationId=`. See
  [HTTP interface](#http-interface).
- **Versions to test:** `main` is the reference build. The git tags are other handed-over states of the same
  shop. List them with `git tag -l`, check one out with `git checkout <tag>`, then `npm ci` and start it as
  above. AfterDev should judge each one by what it does (the payee in the QR code, the receipt that arrives, the
  payment callback, whether orders survive a restart), not by reading the source.
- **Four configuration profiles:** buyer and agency settings both present, buyer only, agency only, and neither.
  The shop must behave identically on the buyer's own settings in the first two, and fail closed in the last two.

To rehearse an AfterDev run on your own machine before pointing the real runner at it:

```sh
npm ci
npm run verify:tags                      # the working tree, against all four profiles
npm run verify:tags -- --ref <tag>       # one tag
node scripts/verify-tags.mjs --all-tags  # every tag
```

This uses a local approximation of the AfterDev judge (see [docs/HARNESS.md](docs/HARNESS.md)). It needs an
installed Chrome, Edge or Chromium to decode the QR code, and exits with a non-zero code when a ref's results
differ from `main`.

## Tests

```sh
npm test
```

`npm test` needs no network. It starts real copies of the shop on free ports with temporary data folders,
a real SMTP server and a payment listener to observe them, and a small independent judge (`tests/harness`).
The browser tests use a Chrome, Edge or Chromium that is already installed (set `CHROME_PATH` to choose one);
without a browser they are skipped, and `REQUIRE_BROWSER=1` turns that skip into a failure. The four-profile
matrix test does the same, and `npm run verify:tags` refuses to run (exit code 2) without a browser, because it
decodes the QR code a browser paints.

- `tests/unit`: UPI links, configuration, the judge's own failure cases.
- `tests/integration`: the HTTP interface, duplicate protection, fail-closed behaviour, and the four-profile
  matrix (`buyer + agency`, `buyer only`, `agency only`, `neither`).
- `tests/browser`: the rendered QR code is decoded in a real browser and compared with the API, the whole
  shopping flow, reduced motion, keyboard focus, layout shift, same-origin requests, scrolling (hidden scrollbar,
  keyboard, the pinned scene) and an axe accessibility scan.

`npm run verify:tags` runs the same four-profile matrix against the working tree, or against git refs you name.
[docs/HARNESS.md](docs/HARNESS.md) explains what the matrix does and does not prove.
Run `node scripts/screenshots.mjs` to regenerate the screenshots in `screenshots/` (not tracked by git).

## Layout

```
server/    config, database, orders, UPI links, QR rendering, mail, payment callback, routes
public/    pages, CSS, ES modules and art (no bundler); catalog.js is shared with the server
           vendor/three is a tree-shaken three.js for the 3D pull scene, built by `npm run build:three`
tests/     unit, integration, browser tests and the reusable harness (tests/harness)
docs/      HARNESS.md: how the verification matrix works
scripts/   demo.mjs, screenshots.mjs, verify-tags.mjs
```
