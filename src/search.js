// Finds songs by name. No key, no account. If both lookups fail, people can type a song in by hand.
import { artUrl, previewUrl, serviceUrl } from './core.js';
import { rank, sameSong } from './rank.js';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** The song list turns some requests away at random. Asking again usually works. */
async function getJson(url, waits = [500, 1500], tried = () => {}) {
  tried();
  try { return await getOnce(url); } catch (e) {
    if (!waits.length) throw e;
    await pause(waits[0]);
    return getJson(url, waits.slice(1), tried);
  }
}

async function getOnce(url) {
  const stop = new AbortController();
  const t = setTimeout(() => stop.abort(), 8000);
  try {
    const r = await fetch(url, { cache: globalThis.AUX_COPY ? 'no-store' : 'default', signal: stop.signal, referrerPolicy: 'no-referrer', credentials: 'omit' });
    if (!r.ok) throw Object.assign(new Error(String(r.status)), { why: `refused (${r.status})` });
    return await r.json();
  } catch (e) {
    e.why = e.why || (e.name === 'AbortError' ? 'timed out' : navigator.onLine === false ? 'no connection' : e.name === 'TypeError' ? 'blocked, or no connection' : 'unreadable answer');
    throw e;
  } finally { clearTimeout(t); }
}

const fromApple = (x) => ({
  title: x.trackName, artist: x.artistName, album: x.collectionName || '', year: (x.releaseDate || '').slice(0, 4),
  art: artUrl((x.artworkUrl100 || '').replace('100x100', '200x200')),
  preview: previewUrl(x.previewUrl),
  links: { apple: serviceUrl('apple', (x.trackViewUrl || '').replace(/&uo=\d+/, '')) },
});

/** The backup list has no popularity. A recording on a proper studio album is the better guess, so those go first. */
function fromBackup(r) {
  const all = r.releases || [];
  const group = (x) => x['release-group'] || {};
  const extra = (x) => group(x)['secondary-types'] || [];
  const studio = all.filter((x) => x.status === 'Official' && group(x)['primary-type'] === 'Album' && !extra(x).length)
    .sort((a, b) => (a.date || '9').localeCompare(b.date || '9'));
  const album = studio[0] || all.find((x) => x.status === 'Official') || all[0];
  const live = /\blive\b/i.test(r.disambiguation || '') || (all.length > 0 && all.every((x) => extra(x).includes('Live')));
  return {
    trackName: r.title + (live && !/\blive\b/i.test(r.title) ? ' (Live)' : ''),
    artistName: (r['artist-credit'] || []).map((a) => a.name + (a.joinphrase || '')).join(''),
    collectionName: album?.title || '', trackCount: album?.['track-count'],
    releaseDate: r['first-release-date'] || '', studio: Math.min(studio.length, 3),
  };
}

const cache = new Map();
const FRESH = !!globalThis.AUX_COPY; // a trial must ask again each time, or a second network would only repeat the first one's answer

export async function searchSongs(term) {
  const key = term.trim().toLowerCase();
  if (!FRESH && cache.has(key)) return cache.get(key);
  let list; let tries = 0;
  try {
    // Never add media=music: Apple then sends iPhones to its Music app instead of answering.
    const j = await getJson(`https://itunes.apple.com/search?entity=song&limit=50&term=${encodeURIComponent(key)}`, undefined, () => { tries += 1; });
    list = rank(j.results, key).map(fromApple);
  } catch (main) {
    const why = { tries, main: main.why || 'unreadable answer' };
    let j; // often busy for a second or two, so ask three times
    try { j = await getJson(`https://musicbrainz.org/ws/2/recording?fmt=json&dismax=true&limit=100&query=${encodeURIComponent(key)}`, [1200, 2500]); } catch (e) { throw Object.assign(e, { lists: { ...why, backup: e.why } }); }
    const found = (j.recordings || []).map(fromBackup).sort((a, b) => b.studio - a.studio);
    list = rank(found, key).map((x) => ({ ...fromApple(x), links: {} }));
    return Object.assign(list, { backup: true, tries, main: why.main }); // not kept, so the next search tries the main list again
  }
  cache.set(key, Object.assign(list, { tries }));
  return list;
}

/** A song typed by hand has no link, and Apple's app may open without searching. Finds the exact song when the main list has it. */
export async function exactApple(song) {
  const list = await searchSongs(`${song.title} ${song.artist}`);
  return (!list.backup && list.find((x) => x.links.apple && sameSong(song, x))?.links.apple) || '';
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
