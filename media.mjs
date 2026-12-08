import { getStore } from '@netlify/blobs';

// Fichiers du groupe : mémos vocaux, versions audio, photos et affiches de concert.
// Envoyés en morceaux de 3 Mo (limite des fonctions), relus par plages (lecteurs audio, Safari).
const CHUNK = 3 * 1024 * 1024;
const MAX_PARTS = 6; // 18 Mo par fichier
const SAFE = /^[A-Za-z0-9_-]{4,64}$/;
const TYPE = /^(audio|image|video)\/[a-z0-9.+-]{1,40}(;[ a-z0-9=.,"-]{0,60})?$/i;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const store = () => getStore({ name: 'hysteria-media', consistency: 'strong' });
const partKey = (id, n) => `f/${id}/${n}`;
const metaKey = (id) => `m/${id}`;

async function readPart(st, id, n) {
  const b = await st.get(partKey(id, n), { type: 'arrayBuffer' });
  return b ? new Uint8Array(b) : null;
}

export default async (req) => {
  const q = new URL(req.url).searchParams;
  const id = q.get('id') || '';
  if (!SAFE.test(id)) return json({ error: 'id' }, 400);
  const st = store();

  if (req.method === 'POST') {
    const part = Number(q.get('part'));
    const parts = Number(q.get('parts'));
    const size = Number(q.get('size'));
    const type = String(q.get('type') || '').slice(0, 100);
    if (!Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS || !Number.isInteger(part) || part < 0 || part >= parts) return json({ error: 'parts' }, 400);
    if (!Number.isFinite(size) || size <= 0 || size > parts * CHUNK) return json({ error: 'size' }, 400);
    if (!TYPE.test(type)) return json({ error: 'type' }, 415);
    const body = new Uint8Array(await req.arrayBuffer());
    const expected = part < parts - 1 ? CHUNK : size - CHUNK * (parts - 1);
    if (body.length !== expected) return json({ error: 'length', got: body.length, expected }, 400);
    const old = await st.get(metaKey(id), { type: 'json' });
    if (old && (old.parts !== parts || old.size !== size)) return json({ error: 'exists' }, 409);
    await st.set(partKey(id, part), body);
    if (!old) await st.setJSON(metaKey(id), { parts, size, type, ts: Date.now() });
    return json({ ok: true });
  }

  if (req.method === 'DELETE') {
    const meta = await st.get(metaKey(id), { type: 'json' });
    if (meta) for (let n = 0; n < meta.parts; n++) await st.delete(partKey(id, n));
    await st.delete(metaKey(id));
    return json({ ok: true });
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    const meta = await st.get(metaKey(id), { type: 'json' });
    if (!meta) return new Response('Introuvable', { status: 404 });
    const base = {
      'content-type': meta.type,
      'accept-ranges': 'bytes',
      'cache-control': 'private, max-age=31536000, immutable',
    };
    const range = (req.headers.get('range') || '').match(/^bytes=(\d*)-(\d*)$/);
    // Sans plage et en plusieurs morceaux : on envoie le tout en flux.
    if (!range && meta.parts > 1 && req.method === 'GET') {
      let n = 0;
      const stream = new ReadableStream({
        async pull(ctrl) {
          if (n >= meta.parts) { ctrl.close(); return; }
          const b = await readPart(st, id, n++);
          if (!b) { ctrl.error(new Error('part')); return; }
          ctrl.enqueue(b);
        },
      });
      return new Response(stream, { headers: { ...base, 'content-length': String(meta.size) } });
    }
    let start = 0, end = meta.size - 1;
    if (range && (range[1] || range[2])) {
      if (range[1]) { start = Number(range[1]); end = range[2] ? Math.min(Number(range[2]), meta.size - 1) : meta.size - 1; }
      else { start = Math.max(0, meta.size - Number(range[2])); }
      if (start >= meta.size || start > end) return new Response('', { status: 416, headers: { ...base, 'content-range': `bytes */${meta.size}` } });
    }
    // Une réponse ne dépasse jamais un morceau : le navigateur redemande la suite.
    const n = Math.floor(start / CHUNK);
    end = Math.min(end, (n + 1) * CHUNK - 1);
    const partial = !(start === 0 && end === meta.size - 1);
    if (req.method === 'HEAD') return new Response(null, { status: partial ? 206 : 200, headers: { ...base, 'content-length': String(end - start + 1), ...(partial ? { 'content-range': `bytes ${start}-${end}/${meta.size}` } : {}) } });
    const buf = await readPart(st, id, n);
    if (!buf) return new Response('Introuvable', { status: 404 });
    const slice = buf.subarray(start - n * CHUNK, end - n * CHUNK + 1);
    return new Response(slice, {
      status: partial ? 206 : 200,
      headers: { ...base, 'content-length': String(slice.length), ...(partial ? { 'content-range': `bytes ${start}-${end}/${meta.size}` } : {}) },
    });
  }
  return json({ error: 'method' }, 405);
};

export const config = { path: '/api/media' };
