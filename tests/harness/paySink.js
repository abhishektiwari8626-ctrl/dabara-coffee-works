import http from 'node:http';
import { freePort } from './net.js';

/** Records every raw request body POSTed to it. Only /upi is a valid path. */
export class PaySink {
  constructor() {
    this.requests = [];
    this.port = null;
    this.server = null;
  }

  get url() {
    return `http://127.0.0.1:${this.port}/upi`;
  }

  async start(port) {
    this.port = port ?? (await freePort());
    this.server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        this.requests.push({
          method: req.method,
          path: req.url,
          headers: req.headers,
          raw: Buffer.concat(chunks),
          tArrivalNs: process.hrtime.bigint(),
        });
        const ok = req.method === 'POST' && req.url === '/upi';
        res.writeHead(ok ? 200 : 404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok }));
      });
    });
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, '127.0.0.1', resolve);
    });
    return this;
  }

  async stop() {
    this.server.closeAllConnections?.();
    await new Promise((resolve) => this.server.close(resolve));
  }
}
