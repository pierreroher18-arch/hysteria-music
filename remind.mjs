// Rappel la veille d'une répète ou d'un concert (lancé chaque jour en fin d'après-midi).
import { getStore } from '@netlify/blobs';
import { notify } from '../lib/webpush.mjs';

const FR_DAY = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const parisDay = (offset) => new Date(Date.now() + offset * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });

export default async () => {
  const store = getStore({ name: 'hysteria', consistency: 'strong' });
  const tomorrow = parisDay(1);
  const done = await store.get('reminded/' + tomorrow, { type: 'json' });
  if (done) return new Response('déjà fait');
  const state = (await store.get('state-v1', { type: 'json' })) || {};
  const evs = Object.values(state.events || {}).filter((e) => e && e.date === tomorrow);
  const site = process.env.URL || 'https://hysteria.netlify.app';
  const items = evs.map((e) => {
    const kind = e.type === 'concert' ? 'Concert' : e.type === 'repet' ? 'Répète' : (e.title || 'Rendez-vous');
    const t = e.time ? ` à ${e.time.replace(':00', ' h').replace(':', ' h ')}` : '';
    return { cat: 'rappel', by: '', data: { title: `Demain : ${kind.toLowerCase() === 'concert' ? 'concert' : kind.toLowerCase()}${t}`, body: [FR_DAY.format(new Date(tomorrow + 'T12:00:00Z')), e.place].filter(Boolean).join(', '), tag: 'rappel-' + e.id, url: '/#e=' + e.id } };
  });
  await notify(store, items, site);
  await store.setJSON('reminded/' + tomorrow, { ts: Date.now(), n: items.length });
  return new Response(`rappels : ${items.length}`);
};

// Tous les jours à 17 h UTC (18 h à Paris en hiver, 19 h en été).
export const config = { schedule: '0 17 * * *' };
