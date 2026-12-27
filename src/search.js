// Finds songs by name. No key, no account. If both lookups fail, people can type a song in by hand.
import { artUrl, previewUrl, serviceUrl } from './core.js';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** The song list turns some requests away at random. Asking again usually works. */
async function getJson(url, waits = [500, 1500]) {
  try { return await getOnce(url); } catch (e) {
    if (!waits.length) throw e;
    await pause(waits[0]);
    return getJson(url, waits.slice(1));
  }
}

async function getOnce(url) {
  const stop = new AbortController();
  const t = setTimeout(() => stop.abort(), 8000);
  try {
    const r = await fetch(url, { signal: stop.signal, referrerPolicy: 'no-referrer', credentials: 'omit' });
    if (!r.ok) throw new Error(String(r.status));
    return await r.json();
  } finally { clearTimeout(t); }
}

const fromApple = (x) => ({
  title: x.trackName, artist: x.artistName, album: x.collectionName || '',
  art: artUrl((x.artworkUrl100 || '').replace('100x100', '200x200')),
  preview: previewUrl(x.previewUrl),
  links: { apple: serviceUrl('apple', (x.trackViewUrl || '').replace(/&uo=\d+/, '')) },
});

const cache = new Map();

export async function searchSongs(term) {
  const key = term.trim().toLowerCase();
  if (cache.has(key)) return cache.get(key);
  let list;
  try {
    const j = await getJson(`https://itunes.apple.com/search?media=music&entity=song&limit=15&term=${encodeURIComponent(key)}`);
    list = j.results.filter((x) => x.trackName && x.artistName).map(fromApple);
  } catch {
    const j = await getJson(`https://musicbrainz.org/ws/2/recording?fmt=json&dismax=true&limit=15&query=${encodeURIComponent(key)}`, [1200]);
    list = (j.recordings || []).map((r) => ({ title: r.title, artist: (r['artist-credit'] || []).map((a) => a.name + (a.joinphrase || '')).join(''), album: r.releases?.[0]?.title || '', links: {} }))
      .filter((s) => s.title && s.artist);
    list.backup = true;
    return list; // not kept, so the next search tries the main list again
  }
  cache.set(key, list);
  return list;
}

/** A pasted Apple Music link already names the exact song. */
export async function lookupLink(text) {
  const url = serviceUrl('apple', text);
  if (!url) return null;
  const u = new URL(url);
  const id = u.searchParams.get('i') || u.pathname.match(/\/song\/(?:[^/]+\/)?(\d+)$/)?.[1];
  if (!/^\d+$/.test(id || '')) return null;
  const j = await getJson(`https://itunes.apple.com/lookup?entity=song&id=${id}`);
  const hit = j.results.find((x) => x.trackName);
  return hit ? fromApple(hit) : null;
}
