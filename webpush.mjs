// Notifications Web Push, sans dépendance : chiffrement aes128gcm (RFC 8291) et signature VAPID (RFC 8292).
// Les clés VAPID sont créées une fois et rangées dans le stockage du site (jamais envoyées au navigateur, sauf la publique).
import crypto from 'node:crypto';

const b64u = (b) => Buffer.from(b).toString('base64url');
const unb64u = (s) => Buffer.from(String(s || ''), 'base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
const hkdf = (salt, ikm, info, len) => hmac(hmac(salt, ikm), Buffer.concat([info, Buffer.from([1])])).subarray(0, len);

export const SUB_PREFIX = 'push/';
export const CATS = ['dates', 'rappel', 'idees', 'reperes', 'grilles'];

export async function vapidKeys(store) {
  let k = await store.get('vapid-v1', { type: 'json' });
  if (k && k.pub && k.priv) return k;
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  await store.setJSON('vapid-v1', { pub: b64u(ecdh.getPublicKey()), priv: b64u(ecdh.getPrivateKey()) }, { onlyIfNew: true });
  return store.get('vapid-v1', { type: 'json' });
}

export function vapidAuth(endpoint, keys, subject) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const pub = unb64u(keys.pub);
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: keys.priv, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${keys.pub}`;
}

// Chiffre le contenu pour un abonné. opts (sel et clé imposés) ne sert qu'aux tests.
export function encrypt(payload, p256dh, auth, opts = {}) {
  const ua = unb64u(p256dh);
  const ecdh = crypto.createECDH('prime256v1');
  if (opts.asPriv) ecdh.setPrivateKey(unb64u(opts.asPriv)); else ecdh.generateKeys();
  const as = ecdh.getPublicKey();
  const ikm = hkdf(unb64u(auth), ecdh.computeSecret(ua), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32);
  const salt = opts.salt ? unb64u(opts.salt) : crypto.randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([as.length]), as, ct]);
}

const okEndpoint = (u) => { try { const x = new URL(u); return x.protocol === 'https:' || x.hostname === 'localhost'; } catch { return false; } };

export async function sendOne(sub, data, keys, subject) {
  if (!sub || !okEndpoint(sub.endpoint) || !sub.keys) return 0;
  const body = encrypt(JSON.stringify(data), sub.keys.p256dh, sub.keys.auth);
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal', Authorization: vapidAuth(sub.endpoint, keys, subject) },
    body,
    signal: AbortSignal.timeout(6000),
  });
  return r.status;
}

export async function listSubs(store) {
  const { blobs } = await store.list({ prefix: SUB_PREFIX });
  const subs = await Promise.all(blobs.map(async (b) => ({ key: b.key, sub: await store.get(b.key, { type: 'json' }) })));
  return subs.filter((x) => x.sub && x.sub.endpoint);
}

// Envoie chaque message aux abonnés concernés (pas à l'auteur, et seulement les catégories qu'ils ont gardées).
export async function notify(store, items, subject) {
  if (!items.length) return;
  const subs = await listSubs(store);
  if (!subs.length) return;
  const keys = await vapidKeys(store);
  await Promise.all(subs.map(async ({ key, sub }) => {
    const mine = items.filter((it) => (!it.by || sub.member !== it.by) && (sub.prefs || {})[it.cat] !== false).slice(0, 3);
    for (const it of mine) {
      try {
        const st = await sendOne(sub, it.data, keys, subject);
        if (st === 404 || st === 410) { await store.delete(key); return; }
      } catch {}
    }
  }));
}
