// Preloaded into the app under test (node --import). Records the destination of every
// outbound TCP connection so tests can prove nothing talks to anything but the sinks.
// It changes no behaviour: connections still proceed normally.
import net from 'node:net';
import { appendFileSync } from 'node:fs';

const log = process.env.HARNESS_EGRESS_LOG;
if (log) {
  const original = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function patched(...args) {
    // net.connect() hands over an already-normalised [options, callback] pair.
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    let host;
    let port;
    if (first && typeof first === 'object') {
      host = first.host ?? first.path ?? 'localhost';
      port = first.port ?? null;
    } else if (typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))) {
      port = Number(first);
      host = typeof args[1] === 'string' ? args[1] : 'localhost';
    } else {
      host = String(first);
      port = null;
    }
    try {
      appendFileSync(log, JSON.stringify({ host, port: port === null ? null : Number(port) }) + '\n');
    } catch {
      /* logging must never break the app */
    }
    return original.apply(this, args);
  };
}
