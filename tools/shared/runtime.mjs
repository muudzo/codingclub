import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { PublishError } from '../composer/errors.mjs';

const require = createRequire(import.meta.url);

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function equalSecret(a, b) {
  return typeof a === 'string'
    && typeof b === 'string'
    && Buffer.byteLength(a) === Buffer.byteLength(b)
    && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function slugify(text, fallback = 'item', maxLength = 60) {
  return String(text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, maxLength) || fallback;
}

export function resolveAstroSharp() {
  return require(require.resolve('sharp', { paths: [require.resolve('astro/package.json')] }));
}

export function resolveAstroBin() {
  const astroPackagePath = require.resolve('astro/package.json');
  const astroPackage = require(astroPackagePath);
  return join(dirname(astroPackagePath), astroPackage.bin.astro);
}

export function applyEditorSecurityHeaders(res, { includeManifest = false, noindex = false } = {}) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (noindex) {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  const manifestDirective = includeManifest ? " manifest-src 'self';" : '';
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; connect-src 'self';${manifestDirective} frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
  );
}

export function sendJson(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(value));
}

export function clientIp(req) {
  const forwarded = req.headers['cf-connecting-ip'];
  return typeof forwarded === 'string' && isIP(forwarded) ? forwarded : req.socket.remoteAddress;
}

export async function readJsonBody(req, readBody, maxBytes, { typeError, parseError = 'Invalid JSON request.' } = {}) {
  if (typeError && !req.headers['content-type']?.startsWith('application/json')) {
    throw new PublishError(typeError);
  }
  const raw = await readBody(req, maxBytes);
  try {
    return JSON.parse(raw.toString());
  } catch {
    throw new PublishError(parseError);
  }
}

export function listenLoopback(server, port, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
}
