import { getStore } from '@netlify/blobs';
import { applyOps, seedState, MEMBERS } from '../../public/shared.mjs';
import { notify } from '../lib/webpush.mjs';

const KEY = 'state-v1';
const LIVE = 'live-v1'; // morceau en cours en mode scène, pour que les téléphones se suivent
const BACKUP = 'backup/'; // une copie par jour, gardée 30 jours
const KEEP = 30;
const MAX_OPS = 200;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
let backedUp = '';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function etagFromList(store) {
  const { blobs } = await store.list({ prefix: KEY });
  const b = blobs.find((x) => x.key === KEY);
  return b ? b.etag : undefined;
}

async function getEntry(store) {
  const e = await store.getWithMetadata(KEY, { type: 'json' });
  if (!e || e.etag) return e;
  // Repli si la lecture ne renvoie pas d'ETag : on le lit via list(), avant et après.
  for (let i = 0; i < 5; i++) {
    const a = await etagFromList(store);
    const data = await store.get(KEY, { type: 'json' });
    const b = await etagFromList(store);
    if (a && a === b && data) return { data, etag: a };
  }
  return e;
}

async function readState(store) {
  let entry = await getEntry(store);
  if (!entry) {
    await store.setJSON(KEY, seedState(), { onlyIfNew: true });
    entry = await getEntry(store);
  }
  return entry;
}

// Copie du jour : l'état tel qu'il était avant la première modification de la journée.
async function dailyBackup(store, data) {
  const day = today();
  if (backedUp === day) return;
  try {
    await store.setJSON(BACKUP + day, data, { onlyIfNew: true });
    backedUp = day;
    const { blobs } = await store.list({ prefix: BACKUP });
    const old = blobs.map((b) => b.key).sort().reverse().slice(KEEP);
    for (const k of old) await store.delete(k);
  } catch {}
}

/* ----- Historique des grilles : chaque version enregistrée, gardée à part (25 par morceau) ----- */
const VERS = 'versions/';
const SAFE = /^[A-Za-z0-9_-]{1,64}$/;
async function keepVersions(store, ops, before, by) {
  const ids = new Set(ops.filter((o) => o && Array.isArray(o.path) && o.path[0] === 'songs' && o.path[2] === 'sheet' && o.path.length === 3 && SAFE.test(o.path[1])).map((o) => o.path[1]));
  for (const id of ids) {
    try {
      const prev = ((before.songs || {})[id] || {}).sheet || '';
      const op = [...ops].reverse().find((o) => o.path[1] === id && o.path[2] === 'sheet');
      const text = op.op === 'set' && typeof op.value === 'string' ? op.value : '';
      const list = (await store.get(VERS + id, { type: 'json' })) || [];
      if (prev && (!list.length || list[0].text !== prev)) list.unshift({ ts: Date.now() - 1, by: '', text: prev });
      if (!list.length || list[0].text !== text) list.unshift({ ts: Date.now(), by, text });
      await store.setJSON(VERS + id, list.slice(0, 25));
    } catch {}
  }
}

/* ----- Ce qui mérite une notification ----- */
const FR_DAY = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const whenOf = (ev) => {
  const [y, m, d] = String(ev.date || '').split('-').map(Number);
  const day = y ? FR_DAY.format(new Date(Date.UTC(y, m - 1, d))) : '';
  const t = ev.time ? ` à ${ev.time.replace(':00', ' h').replace(':', ' h ')}` : '';
  return day + t;
};
const kindOf = (ev) => (ev.type === 'concert' ? 'Concert' : ev.type === 'repet' || ev.type === 'repete' ? 'Répète' : 'Date');
const nameOf = (id) => (MEMBERS.find((m) => m.id === id) || {}).name || '';
function notifications(ops, before, next, by) {
  const out = [];
  const who = nameOf(by);
  const seen = new Set();
  for (const o of ops) {
    if (!o || !Array.isArray(o.path) || o.op !== 'set') continue;
    const [root, id, f, sub] = o.path;
    if (root === 'events' && id) {
      const ev = (next.events || {})[id];
      const old = (before.events || {})[id];
      if (!ev || seen.has('e' + id)) continue;
      const isNew = !old;
      const moved = old && (old.date !== ev.date || (old.time || '') !== (ev.time || ''));
      if (!isNew && !moved) continue;
      seen.add('e' + id);
      out.push({ cat: 'dates', by, data: { title: isNew ? `${kindOf(ev)} ajoutée` : `${kindOf(ev)} déplacée`, body: `${whenOf(ev)}${ev.place ? ', ' + ev.place : ''}${who ? ` (par ${who})` : ''}`, tag: 'ev-' + id, url: '/#e=' + id } });
    } else if (root === 'ideas' && id && !f && !(before.ideas || {})[id] && o.value) {
      out.push({ cat: 'idees', by, data: { title: 'Nouvelle idée de morceau', body: `${who || 'Quelqu’un'} propose « ${o.value.title || ''} »${o.value.artist ? ' de ' + o.value.artist : ''}. À toi de voter !`, tag: 'idea-' + id, url: '/#ideas' } });
    } else if (root === 'notes' && id && !f && !(before.notes || {})[id] && o.value) {
      const song = (next.songs || {})[o.value.songId] || {};
      out.push({ cat: 'reperes', by, data: { title: `Note sur « ${song.title || 'un morceau'} »`, body: `${who ? who + ' : ' : ''}${String(o.value.text || '').slice(0, 120)}`, tag: 'note-' + id, url: '/#s=' + (o.value.songId || '') } });
    } else if (root === 'songs' && id && f === 'marks' && sub && o.path.length === 4 && !(((before.songs || {})[id] || {}).marks || {})[sub] && o.value) {
      const song = (next.songs || {})[id] || {};
      out.push({ cat: 'reperes', by, data: { title: `Repère sur « ${song.title || 'un morceau'} »`, body: `${who ? who + ' : ' : ''}${String(o.value.text || '').slice(0, 120)}`, tag: 'mark-' + id, url: '/#s=' + id } });
    } else if (root === 'songs' && id && f === 'sheet' && o.path.length === 3 && !seen.has('s' + id)) {
      seen.add('s' + id);
      const song = (next.songs || {})[id] || {};
      out.push({ cat: 'grilles', by, data: { title: `Grille modifiée`, body: `${who || 'Quelqu’un'} a modifié les paroles et accords de « ${song.title || 'un morceau'} »`, tag: 'sheet-' + id, url: '/#s=' + id } });
    }
  }
  return out.slice(0, 4);
}

// Signaux de scène : courts messages pour tout le groupe pendant un concert ou une répète.
const SIGNALS = ['refrain', 'fin', 'solo', 'break', 'plus', 'moins', 'lent', 'vite', 'moi'];
// Lecture et écriture de l'état « en direct » (morceau en cours + derniers signaux) en un seul blob.
async function liveUpdate(store, fn) {
  for (let i = 0; i < 4; i++) {
    const e = await store.getWithMetadata(LIVE, { type: 'json' });
    const cur = (e && e.data) || {};
    const next = fn({ ...cur });
    next.st = Date.now();
    const res = e && e.etag ? await store.setJSON(LIVE, next, { onlyIfMatch: e.etag }) : await store.setJSON(LIVE, next, e ? {} : { onlyIfNew: true });
    if (!res || res.modified !== false) return next;
    await sleep(30 + Math.random() * 60);
  }
  return null;
}
const cleanLive = (v) => (v && typeof v === 'object' ? {
  src: String(v.src || '').slice(0, 60),
  id: String(v.id || '').slice(0, 60),
  i: Math.max(0, Math.min(999, Math.round(Number(v.i) || 0))),
  by: String(v.by || '').slice(0, 20),
  k: String(v.k || '').slice(0, 30),
  t: Number(v.t) || Date.now(),
} : null);

export default async (req, context) => {
  const store = getStore({ name: 'hysteria', consistency: 'strong' });
  const q = new URL(req.url).searchParams;

  // En direct : avec « wait », on garde la question ouverte jusqu'à 8 s et on répond dès qu'il se passe
  // quelque chose (changement de morceau, signal). Le relevé interne se fait toutes les 0,35 s.
  if (req.method === 'GET' && q.has('live')) {
    const since = Number(q.get('since')) || 0;
    const wait = q.has('wait') ? Math.max(0, Math.min(8000, Number(q.get('wait')) || 0)) : 0;
    const t0 = Date.now();
    for (;;) {
      const cur = (await store.get(LIVE, { type: 'json' })) || null;
      const st = (cur && Number(cur.st)) || 0;
      if (!wait || st > since || Date.now() - t0 >= wait) {
        const live = cur && cur.src ? { src: cur.src, id: cur.id, i: cur.i, by: cur.by, k: cur.k, t: cur.t } : null;
        return json({ live, sigs: (cur && Array.isArray(cur.sigs)) ? cur.sigs : [], st, now: Date.now() });
      }
      await sleep(350);
    }
  }
  if (req.method === 'GET' && q.has('versions')) {
    const id = q.get('versions') || '';
    return json({ versions: SAFE.test(id) ? ((await store.get(VERS + id, { type: 'json' })) || []) : [] });
  }
  if (req.method === 'GET' && q.has('backups')) {
    const { blobs } = await store.list({ prefix: BACKUP });
    return json({ backups: blobs.map((b) => b.key.slice(BACKUP.length)).filter((d) => DAY.test(d)).sort().reverse() });
  }
  if (req.method === 'GET' && q.has('backup')) {
    const day = q.get('backup') || '';
    const data = DAY.test(day) ? await store.get(BACKUP + day, { type: 'json' }) : null;
    return data ? json({ day, data }) : json({ error: 'introuvable' }, 404);
  }

  if (req.method === 'GET') {
    const entry = await readState(store);
    const known = new URL(req.url).searchParams.get('rev');
    if (known && known === entry.etag) return json({ same: true, rev: entry.etag });
    return json({ rev: entry.etag, data: entry.data });
  }

  if (req.method === 'POST') {
    let body;
    try {
      body = await req.json();
    } catch {
      return json({ error: 'json' }, 400);
    }
    if (body && body.live) {
      const live = cleanLive(body.live);
      if (!live.src) return json({ error: 'live' }, 400);
      const out = await liveUpdate(store, (cur) => ({ ...live, sigs: cur.sigs || [] }));
      return json({ ok: !!out, st: out && out.st });
    }
    if (body && body.signal) {
      const code = String(body.signal.code || '');
      if (!SIGNALS.includes(code)) return json({ error: 'signal' }, 400);
      const by = MEMBERS.some((m) => m.id === body.signal.by) ? body.signal.by : '';
      const id = String(body.signal.id || '').slice(0, 30) || String(Date.now());
      const out = await liveUpdate(store, (cur) => ({ ...cur, sigs: [...(cur.sigs || []).filter((x) => Date.now() - x.st < 60000), { id, code, by, st: Date.now() }].slice(-10) }));
      return json({ ok: !!out, st: out && out.st });
    }
    const ops = Array.isArray(body && body.ops) ? body.ops.slice(0, MAX_OPS) : [];
    const by = MEMBERS.some((m) => m.id === body.by) ? body.by : '';

    // Lecture → modification → écriture conditionnelle (si personne n'a écrit entre-temps).
    for (let attempt = 0; attempt < 8; attempt++) {
      const entry = await readState(store);
      const before = JSON.stringify(entry.data);
      const next = applyOps(entry.data, ops);
      const res = await store.setJSON(KEY, next, { onlyIfMatch: entry.etag });
      if (res.modified) {
        if (ops.length) {
          const prev = JSON.parse(before);
          await dailyBackup(store, prev);
          await keepVersions(store, ops, prev, by);
          // Notifications : envoyées sans faire attendre la réponse quand la plateforme le permet.
          const items = notifications(ops, prev, next, by);
          if (items.length) {
            const job = notify(store, items, new URL(req.url).origin).catch(() => {});
            if (context && typeof context.waitUntil === 'function') context.waitUntil(job); else await job;
          }
        }
        return json({ rev: res.etag, data: next });
      }
      await sleep(40 + Math.random() * 120 * (attempt + 1));
    }
    return json({ error: 'busy' }, 409);
  }

  return json({ error: 'method' }, 405);
};

export const config = { path: '/api/state' };
