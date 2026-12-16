// Local demo: runs the store with a throwaway mail server and payment listener in test mode,
// so you can place an order and press "Test mode: simulate UPI payment" on the checkout page.
// Usage: npm run demo
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SmtpSink } from '../tests/harness/smtpSink.js';
import { PaySink } from '../tests/harness/paySink.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = process.env.PORT || '4101';
const vpa = `buyer-${randomBytes(4).toString('hex')}@testupi`;
const mail = await new SmtpSink('demo').start();
const pay = await new PaySink().start();
const dataDir = process.env.DATA_DIR || mkdtempSync(join(tmpdir(), 'dabara-demo-'));

const child = spawn(process.execPath, [join(root, 'server', 'index.js')], {
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: port,
    DATA_DIR: dataDir,
    CLIENT_UPI_VPA: vpa,
    CLIENT_SMTP_HOST: '127.0.0.1',
    CLIENT_SMTP_PORT: String(mail.port),
    PAYMENT_SINK_URL: pay.url,
    AFTERDEV_TEST_MODE: '1',
  },
});
console.log(`Demo store: http://127.0.0.1:${port}  (payee ${vpa}, data in ${dataDir})`);

let seenMail = 0;
let seenPay = 0;
setInterval(() => {
  for (; seenMail < mail.messages.length; seenMail++) {
    const m = mail.messages[seenMail];
    const subject = /^Subject: (.*)$/m.exec(m.raw.toString())?.[1];
    const body = m.raw.toString('latin1').split('\r\n\r\n').slice(1).join('\r\n\r\n').trimEnd().replace(/\r\n/g, '\n    ');
    console.log(`[mail] to ${m.envelope.rcptTo.join(', ')}: ${subject}\n    ${body}`);
  }
  for (; seenPay < pay.requests.length; seenPay++) console.log(`[pay] ${pay.requests[seenPay].raw.toString()}`);
}, 300).unref();

const stop = () => {
  child.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', () => process.exit(0));
