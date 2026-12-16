import net from 'node:net';
import { freePort } from './net.js';

/**
 * A minimal real SMTP server. It speaks EHLO / MAIL / RCPT / DATA / RSET / NOOP / QUIT,
 * accepts everything by default, and records exactly what arrived: the raw DATA bytes, the envelope,
 * and a monotonic arrival time taken before any parsing.
 *
 * `mode` lets a test make the server misbehave on purpose:
 *   'accept'       normal
 *   'refuse-rcpt'  550 on RCPT TO (the recipient is refused)
 *   'refuse-data'  554 after the message body (the message is refused; kept in `refused`, not `messages`)
 */
export class SmtpSink {
  constructor(name) {
    this.name = name;
    this.messages = [];
    this.refused = [];
    this.mode = 'accept';
    this.connections = 0;
    this.port = null;
    this.server = null;
    this.sockets = new Set();
  }

  async start(port) {
    this.port = port ?? (await freePort());
    this.server = net.createServer((socket) => this.#handle(socket));
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, '127.0.0.1', resolve);
    });
    return this;
  }

  async stop() {
    for (const s of this.sockets) s.destroy();
    await new Promise((resolve) => this.server.close(resolve));
  }

  #handle(socket) {
    this.connections += 1;
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => {});
    const peer = `${socket.remoteAddress}:${socket.remotePort}`;
    let buffer = Buffer.alloc(0);
    let inData = false;
    let envelope = { mailFrom: null, rcptTo: [] };
    let dataChunks = [];
    let arrival = null;
    const reply = (line) => socket.write(line + '\r\n');
    reply('220 sink.test ESMTP ready');

    socket.on('data', (chunk) => {
      if (inData && arrival === null) arrival = process.hrtime.bigint();
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          const startsWithDot = buffer.subarray(0, 3).toString('latin1') === '.\r\n' && dataChunks.length === 0;
          if (end === -1 && !startsWithDot) return;
          const raw = startsWithDot ? Buffer.alloc(0) : buffer.subarray(0, end + 2);
          buffer = buffer.subarray(startsWithDot ? 3 : end + 5);
          const message = {
            sink: this.name,
            peer,
            envelope: { mailFrom: envelope.mailFrom, rcptTo: [...envelope.rcptTo] },
            raw: Buffer.concat([...dataChunks, raw]),
            tArrivalNs: arrival ?? process.hrtime.bigint(),
          };
          dataChunks = [];
          arrival = null;
          inData = false;
          envelope = { mailFrom: null, rcptTo: [] };
          if (this.mode === 'refuse-data') {
            this.refused.push(message);
            reply('554 5.6.0 message refused');
          } else {
            this.messages.push(message);
            reply('250 2.0.0 queued');
          }
          continue;
        }
        const eol = buffer.indexOf('\r\n');
        if (eol === -1) return;
        const line = buffer.subarray(0, eol).toString('latin1');
        buffer = buffer.subarray(eol + 2);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO') {
          socket.write('250-sink.test greets you\r\n250-8BITMIME\r\n250 SIZE 10485760\r\n');
        } else if (verb === 'HELO') reply('250 sink.test');
        else if (verb === 'MAIL') {
          envelope.mailFrom = (/<([^>]*)>/.exec(line) || [])[1] ?? null;
          reply('250 2.1.0 ok');
        } else if (verb === 'RCPT') {
          if (this.mode === 'refuse-rcpt') {
            reply('550 5.1.1 mailbox unavailable');
            continue;
          }
          envelope.rcptTo.push((/<([^>]*)>/.exec(line) || [])[1] ?? '');
          reply('250 2.1.5 ok');
        } else if (verb === 'DATA') {
          inData = true;
          arrival = null;
          reply('354 end with <CRLF>.<CRLF>');
        } else if (verb === 'RSET') {
          envelope = { mailFrom: null, rcptTo: [] };
          reply('250 2.0.0 reset');
        } else if (verb === 'NOOP') reply('250 2.0.0 ok');
        else if (verb === 'QUIT') {
          reply('221 2.0.0 bye');
          socket.end();
          return;
        } else reply('502 5.5.2 command not recognised');
      }
    });
  }
}
