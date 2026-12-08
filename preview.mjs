// Extrait de 30 secondes d'un morceau, pour l'écouter dans l'appli (ralenti, en boucle).
// Deezer d'abord (liens qui expirent : on les redemande à chaque écoute), iTunes en secours.
const json = (body, cache = 'public, max-age=900') =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': cache } });
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const https = (u) => (typeof u === 'string' && u.startsWith('https://') ? u : '');

function best(list, title, artist) {
  const t = norm(title), a = norm(artist).split(' ').find((w) => w.length > 2) || norm(artist);
  const ok = list.filter((x) => x.url);
  return ok.find((x) => norm(x.title).startsWith(t) && norm(x.artist).includes(a))
    || ok.find((x) => norm(x.artist).includes(a))
    || null;
}

export default async (req) => {
  const p = new URL(req.url).searchParams;
  const title = (p.get('title') || '').trim().slice(0, 150);
  const artist = (p.get('artist') || '').trim().slice(0, 150);
  if (!title) return json({ url: '' }, 'no-store');
  try {
    const q = artist ? `artist:"${artist}" track:"${title}"` : title;
    const r = await fetch(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=10`, { signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    const hit = best((j.data || []).map((t) => ({ url: https(t.preview), title: t.title_short || t.title, artist: (t.artist || {}).name })), title, artist);
    if (hit) return json({ ...hit, source: 'Deezer' }, 'public, max-age=600');
  } catch {}
  try {
    const r = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(artist + ' ' + title)}&entity=song&limit=10&country=FR`, { signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    const hit = best((j.results || []).map((t) => ({ url: https(t.previewUrl), title: t.trackName, artist: t.artistName })), title, artist);
    if (hit) return json({ ...hit, source: 'iTunes' }, 'public, max-age=86400');
  } catch {}
  return json({ url: '' }, 'public, max-age=3600');
};

export const config = { path: '/api/preview' };
