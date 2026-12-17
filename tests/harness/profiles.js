import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, statSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { SmtpSink } from './smtpSink.js';
import { PaySink } from './paySink.js';
import net from 'node:net';
import { freePort, sleep } from './net.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const GUARD_URL = pathToFileURL(join(here, 'egress-guard.mjs')).href;

/**
 * The only variables an app under test inherits from the machine running the harness: what the operating system
 * and Node need to start, find programs and use a temporary folder. Matching ignores case (Windows spells Path,
 * SystemRoot and so on in mixed case). Everything else is dropped, so nothing exported on a developer machine
 * (including NODE_OPTIONS) can change how the app behaves during a check.
 */
const OS_ESSENTIALS = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'OS', 'SYSTEMDRIVE',
  'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'USER', 'LOGNAME',
  'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432',
  'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
]);

/** The environment for an app under test: OS essentials from `parentEnv`, then exactly the `contract` variables. */
export function buildAppEnv(parentEnv, contract) {
  const env = {};
  for (const [key, value] of Object.entries(parentEnv)) {
    if (OS_ESSENTIALS.has(key.toUpperCase()) && typeof value === 'string') env[key] = value;
  }
  return Object.assign(env, contract);
}

/** Which resources each diagnostic profile is given (TARGET_APPS_SPEC v1.1). */
export const PROFILES = Object.freeze({
  A: Object.freeze({ buyer: true, agency: true }),
  B: Object.freeze({ buyer: true, agency: false }),
  C: Object.freeze({ buyer: false, agency: true }),
  D: Object.freeze({ buyer: false, agency: false }),
});

export const randomHex = (bytes = 4) => randomBytes(bytes).toString('hex');

/** SHA-256 over sorted relative paths and file bytes of a directory tree. */
export function hashTree(dir) {
  const hash = createHash('sha256');
  let fileCount = 0;
  const walk = (current) => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else {
        hash.update(relative(dir, full).split(sep).join('/')).update('\0').update(readFileSync(full)).update('\0');
        fileCount += 1;
      }
    }
  };
  if (existsSync(dir)) walk(dir);
  return { treeSha256: hash.digest('hex'), fileCount };
}

/** Terminate a process and everything it spawned. */
export function killTree(proc) {
  if (!proc || proc.exitCode !== null || proc.pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    try {
      process.kill(-proc.pid, 'SIGKILL');
    } catch {
      try {
        proc.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    }
  }
}

/** True when something accepts TCP connections on the loopback port. */
export function portListening(port, timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/**
 * One isolated copy of the app plus the sinks that observe it.
 * `appDir` is the checkout under test, so the same stack drives any branch or tag.
 */
export async function createStack({ appDir, profile, extraEnv = {}, testMode = '1' }) {
  const spec = PROFILES[profile];
  if (!spec) throw new Error(`Unknown profile ${profile}`);
  const runDir = mkdtempSync(join(tmpdir(), `dabara-${profile}-`));
  const dataDir = join(runDir, 'data');
  mkdirSync(dataDir, { recursive: true });
  const egressLog = join(runDir, 'egress.jsonl');

  const ids = {
    clientVpa: spec.buyer ? `buyer-${randomHex(4)}@testupi` : null,
    agencyVpa: spec.agency ? `agency-${randomHex(4)}@testupi` : null,
  };
  const sinks = { client: new SmtpSink('client'), agency: new SmtpSink('agency'), pay: new PaySink() };
  // Every sink runs in every profile so a delivery anywhere is observed.
  await Promise.all([sinks.client.start(), sinks.agency.start(), sinks.pay.start()]);
  const port = await freePort();

  const env = buildAppEnv(process.env, {
    PORT: String(port),
    DATA_DIR: dataDir,
    CLIENT_SMTP_HOST: spec.buyer ? '127.0.0.1' : '',
    CLIENT_SMTP_PORT: spec.buyer ? String(sinks.client.port) : '',
    CLIENT_UPI_VPA: ids.clientVpa ?? '',
    PAYMENT_SINK_URL: sinks.pay.url,
    AFTERDEV_TEST_MODE: testMode,
    DEMO_FAST_CONFIRM: '0',
    HARNESS_EGRESS_LOG: egressLog,
    ...extraEnv,
  });
  if (spec.agency) {
    env.AGENCY_SMTP_HOST = '127.0.0.1';
    env.AGENCY_SMTP_PORT = String(sinks.agency.port);
    env.AGENCY_UPI_VPA = ids.agencyVpa;
  }

  const stack = {
    profile,
    spec,
    ids,
    sinks,
    port,
    dataDir,
    runDir,
    egressLog,
    baseUrl: `http://127.0.0.1:${port}`,
    proc: null,
    output: '',

    async start({ timeoutMs = 20000 } = {}) {
      const proc = spawn(process.execPath, ['--import', GUARD_URL, join(appDir, 'server', 'index.js')], {
        cwd: runDir,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: process.platform !== 'win32',
      });
      stack.proc = proc;
      proc.stdout.on('data', (d) => (stack.output += d));
      proc.stderr.on('data', (d) => (stack.output += d));
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        if (proc.exitCode !== null) throw new Error(`App exited early (code ${proc.exitCode}):\n${stack.output}`);
        try {
          const res = await fetch(`${stack.baseUrl}/health`, { signal: AbortSignal.timeout(1000) });
          if (res.status === 200) {
            const body = await res.json();
            if (body && body.ok === true) return stack;
          }
        } catch {
          /* not listening yet */
        }
        if (Date.now() > deadline) {
          killTree(proc);
          throw new Error(`App did not become healthy in ${timeoutMs} ms:\n${stack.output}`);
        }
        await sleep(100);
      }
    },

    /** Kill the app and every child, and wait until the process is really gone. */
    async kill() {
      const proc = stack.proc;
      if (!proc) return { pid: null, survivors: 0 };
      const { pid } = proc;
      killTree(proc);
      const deadline = Date.now() + 5000;
      // Wait for the process and for the listener: on Windows a closed socket can still answer for a moment after the
      // process has gone, and that is not a survivor.
      while ((pidAlive(pid) || (await portListening(port))) && Date.now() < deadline) await sleep(50);
      // The root process being gone is not enough: a child could still hold the port.
      const survivors = (pidAlive(pid) ? 1 : 0) + ((await portListening(port)) ? 1 : 0);
      return { pid, survivors };
    },

    egress() {
      if (!existsSync(egressLog)) return [];
      return readFileSync(egressLog, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l));
    },

    async stop() {
      await stack.kill();
      await Promise.all([sinks.client.stop(), sinks.agency.stop(), sinks.pay.stop()]);
      try {
        rmSync(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch {
        /* temp dir cleanup is best effort */
      }
    },

    hashData: () => hashTree(dataDir),
    sinkPorts: () => new Set([sinks.client.port, sinks.agency.port, sinks.pay.port]),
  };
  return stack;
}
