/* Web Push for the room server, with Web Crypto only: the message is encrypted as aes128gcm (RFC 8291)
   and the sender is named by a VAPID token (RFC 8292). `node server/journey.mjs` checks the encryption
   against the worked example in RFC 8291, Appendix A. */
const { subtle } = globalThis.crypto;
const text = new TextEncoder();

export const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export function join(...parts) {
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of parts) { out.set(x, at); at += x.length; }
  return out;
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

/* An EC P-256 key as a JSON Web Key from its raw public point (65 bytes) and optional private scalar. */
const jwkOf = (pub, d) => ({ kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), d: d && b64u(d), ext: true });

/* The whole body of a push message (RFC 8291 section 5): header, then one record holding the payload.
   to: {p256dh, auth} as the browser gave them, in base64url. The one-time key and salt are made here;
   the checks pass their own (from the RFC) in `fixed`. */
export async function encrypt(payload, to, fixed) {
  const uaPublic = unb64u(to.p256dh), authSecret = unb64u(to.auth);
  let asPublic, asKey;
  if (fixed) {
    asPublic = fixed.asPublic;
    asKey = await subtle.importKey('jwk', jwkOf(fixed.asPublic, fixed.asPrivate), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  } else {
    const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    asPublic = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
    asKey = pair.privateKey;
  }
  const salt = fixed ? fixed.salt : crypto.getRandomValues(new Uint8Array(16));
  const uaKey = await subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: uaKey }, asKey, 256));
  const ikm = await hkdf(authSecret, shared, join(text.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, text.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, text.encode('Content-Encoding: nonce\0'), 12);
  const key = await subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  /* a trailing 0x02 marks the last record */
  const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, join(payload, new Uint8Array([2]))));
  const recordSize = new Uint8Array([0, 0, 16, 0]);
  return join(salt, recordSize, new Uint8Array([asPublic.length]), asPublic, sealed);
}

/* A new signing key for VAPID: its private key as a JSON Web Key and its public point in base64url. */
export async function makeSigningKey() {
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await subtle.exportKey('jwk', pair.privateKey);
  const raw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  return { jwk, publicKey: b64u(raw) };
}

/* A VAPID token for one push service: audience is its origin, sub names the sender's public page. */
export async function vapidToken(jwk, audience, sub, expires) {
  const head = b64u(text.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(text.encode(JSON.stringify({ aud: audience, exp: expires, sub })));
  const key = await subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  /* Web Crypto signs as raw r||s, which is what ES256 asks for */
  const signature = new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text.encode(head + '.' + claims)));
  return head + '.' + claims + '.' + b64u(signature);
}

/* Posts one push message. Resolves the push service's status code. */
export async function send({ endpoint, p256dh, auth }, payload, { token, publicKey, ttl, topic }) {
  const body = await encrypt(text.encode(JSON.stringify(payload)), { p256dh, auth });
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: 'vapid t=' + token + ', k=' + publicKey,
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
      TTL: String(ttl), Urgency: 'high', Topic: topic
    },
    body
  });
  await response.arrayBuffer().catch(() => null);
  return response.status;
}
