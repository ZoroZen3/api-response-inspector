// A real local HTTP(S) server for exercising the HTTP engine end to end.

import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';

const FIXTURES = fileURLToPath(new URL('../fixtures/tls/', import.meta.url));

export interface TestServer {
  url: string;
  port: number;
  close(): Promise<void>;
  /** Requests received, for assertions on headers/bodies. */
  received: Array<{ method: string; url: string; headers: http.IncomingHttpHeaders; body: string }>;
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

export function handler(received: TestServer['received']) {
  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const body = await readBody(req);
    received.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
    const url = new URL(req.url ?? '/', 'http://localhost');
    const p = url.pathname;

    if (p === '/json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 1, name: 'Ada', tags: ['a', 'b'], active: true, profile: { age: 36 } }));
    } else if (p === '/echo') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body }));
    } else if (p.startsWith('/status/')) {
      const code = Number(p.slice('/status/'.length));
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `status ${code}` }));
    } else if (p === '/slow') {
      const ms = Number(url.searchParams.get('ms') ?? '2000');
      const timer = setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('finally');
      }, ms);
      req.on('close', () => clearTimeout(timer));
      res.on('close', () => clearTimeout(timer));
    } else if (p === '/gzip') {
      const data = zlib.gzipSync(JSON.stringify({ compressed: true, items: Array.from({ length: 50 }, (_, i) => i) }));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
      res.end(data);
    } else if (p === '/br') {
      const data = zlib.brotliCompressSync('brotli text body');
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Encoding': 'br' });
      res.end(data);
    } else if (p === '/deflate-raw') {
      const data = zlib.deflateRawSync('raw deflate body');
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Encoding': 'deflate' });
      res.end(data);
    } else if (p === '/invalid-json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"a": 1,, }');
    } else if (p === '/empty') {
      res.writeHead(204);
      res.end();
    } else if (p === '/large') {
      const size = Number(url.searchParams.get('bytes') ?? String(3 * 1024 * 1024));
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      const chunk = Buffer.alloc(64 * 1024, 'x');
      let sent = 0;
      const write = () => {
        while (sent < size) {
          const n = Math.min(chunk.length, size - sent);
          sent += n;
          if (!res.write(chunk.subarray(0, n))) {
            res.once('drain', write);
            return;
          }
        }
        res.end();
      };
      write();
    } else if (p === '/redirect') {
      const to = url.searchParams.get('to') ?? '/json';
      const code = Number(url.searchParams.get('code') ?? '302');
      res.writeHead(code, { Location: to });
      res.end();
    } else if (p === '/loop') {
      res.writeHead(302, { Location: '/loop' });
      res.end();
    } else if (p === '/cookies') {
      res.writeHead(200, {
        'Content-Type': 'text/plain',
        'Set-Cookie': ['session=abc123; Path=/; HttpOnly; Secure; SameSite=Lax', 'theme=dark; Max-Age=3600'],
      });
      res.end('ok');
    } else if (p === '/png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]));
    } else if (p === '/html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!DOCTYPE html><html><body><h1>Hello</h1></body></html>');
    } else if (p === '/latin1') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=iso-8859-1' });
      res.end(Buffer.from([0x63, 0x61, 0x66, 0xe9]));
    } else if (p === '/reset') {
      req.socket.destroy();
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
    }
  };
}

export async function startHttpServer(): Promise<TestServer> {
  const received: TestServer['received'] = [];
  const server = http.createServer(handler(received));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    received,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export async function startHttpsServer(): Promise<TestServer> {
  const dir = FIXTURES;
  const received: TestServer['received'] = [];
  const server = https.createServer(
    { key: readFileSync(path.join(dir, 'test-key.pem')), cert: readFileSync(path.join(dir, 'test-cert.pem')) },
    handler(received),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `https://127.0.0.1:${port}`,
    port,
    received,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export function testCertificate(): string {
  return readFileSync(path.join(FIXTURES, 'test-cert.pem'), 'utf8');
}

/** A raw TCP server that replies with exactly the given bytes. */
export async function startRawServer(response: string): Promise<{ url: string; close(): Promise<void> }> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.once('data', () => {
      socket.end(response);
    });
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}
