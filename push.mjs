// Abonnements aux notifications : clé publique, inscription d'un appareil, réglages, désinscription, test.
import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';
import { vapidKeys, sendOne, SUB_PREFIX, CATS } from '../lib/webpush.mjs';
import { MEMBERS } from '../../public/shared.mjs';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const idOf = (endpoint) => SUB_PREFIX + crypto.createHash('sha256').update(String(endpoint)).digest('hex').slice(0, 32);
const cleanPrefs = (p) => Object.fromEntries(CATS.map((c) => [c, !(p && p[c] === false)]));
const okEndpoint = (u) => { try { const x = new URL(u); return x.protocol === 'https:' || x.hostname === 'localhost'; } catch { return false; } };

export default async (req) => {
  const store = getStore({ name: 'hysteria', consistency: 'strong' });
  if (req.method === 'GET') {
    const k = await vapidKeys(store);
    return json({ key: k.pub });
  }
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  let b;
  try { b = await req.json(); } catch { return json({ error: 'json' }, 400); }
  const endpoint = b && (b.endpoint || (b.sub && b.sub.endpoint));
  if (!endpoint || !okEndpoint(endpoint) || String(endpoint).length > 1000) return json({ error: 'endpoint' }, 400);
  const key = idOf(endpoint);
  const member = MEMBERS.some((m) => m.id === b.member) ? b.member : '';

  if (b.action === 'subscribe') {
    const s = b.sub || {};
    if (!s.keys || typeof s.keys.p256dh !== 'string' || typeof s.keys.auth !== 'string') return json({ error: 'keys' }, 400);
    await store.setJSON(key, { endpoint, keys: { p256dh: s.keys.p256dh.slice(0, 200), auth: s.keys.auth.slice(0, 100) }, member, prefs: cleanPrefs(b.prefs), ts: Date.now() });
    return json({ ok: true });
  }
  if (b.action === 'prefs') {
    const cur = await store.get(key, { type: 'json' });
    if (!cur) return json({ error: 'inconnu' }, 404);
    await store.setJSON(key, { ...cur, member: member || cur.member, prefs: cleanPrefs(b.prefs) });
    return json({ ok: true });
  }
  if (b.action === 'unsubscribe') {
    await store.delete(key);
    return json({ ok: true });
  }
  if (b.action === 'test') {
    const cur = await store.get(key, { type: 'json' });
    if (!cur) return json({ error: 'inconnu' }, 404);
    const st = await sendOne(cur, { title: 'Hysteria', body: 'Les notifications marchent sur cet appareil.', tag: 'test', url: '/' }, await vapidKeys(store), new URL(req.url).origin).catch(() => 0);
    if (st === 404 || st === 410) await store.delete(key);
    return json({ ok: st >= 200 && st < 300, status: st });
  }
  return json({ error: 'action' }, 400);
};

export const config = { path: '/api/push' };
