// Shared data rules. No network and no page code here, so it can be tested alone.
//
// Every person owns one "hub" note per crew and one note per mix. Nobody writes
// to anyone else's note, so two people adding songs at once can never clash.
// Every value carries the time it was set (`at`). The newest value wins.

export const SERVICES = {
  apple: { name: 'Apple Music', hosts: /^music\.apple\.com$/ },
  amazon: { name: 'Amazon Music', hosts: /^music\.amazon\.(com|co\.uk|ca|de|fr|es|it|in|co\.jp|com\.au|com\.br|com\.mx)$/ },
  spotify: { name: 'Spotify', hosts: /^open\.spotify\.com$/ },
  youtube: { name: 'YouTube Music', hosts: /^music\.youtube\.com$/ },
};

const MAX_AHEAD_MS = 5 * 60 * 1000;

const isMap = (v) => v && typeof v === 'object' && !Array.isArray(v);
const isEntry = (v) => isMap(v) && Number.isFinite(v.at);
const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

/** Drops malformed values and any stamped in the future, which would otherwise win forever. */
export function cleanDoc(doc, now = Date.now()) {
  const out = {};
  if (!isMap(doc)) return out;
  for (const [field, map] of Object.entries(doc)) {
    if (!isMap(map) || field === '__proto__') continue;
    out[field] = {};
    for (const [k, v] of Object.entries(map)) {
      if (k !== '__proto__' && isEntry(v) && v.at <= now + MAX_AHEAD_MS) out[field][k] = v;
    }
  }
  return out;
}

const newer = (a, b) => {
  if (!a) return b;
  if (!b) return a;
  if (a.at !== b.at) return a.at > b.at ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b; // same answer on every device
};

export function mergeDocs(a = {}, b = {}) {
  const out = {};
  for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
    out[f] = { ...(a[f] || {}) };
    for (const [k, v] of Object.entries(b[f] || {})) out[f][k] = newer(own(out[f], k), v);
  }
  return out;
}

export function setEntry(doc, field, key, value, now = Date.now()) {
  doc[field] ||= {};
  const prev = own(doc[field], key);
  doc[field][key] = { ...value, at: Math.max(now, (prev?.at || 0) + 1) };
  return doc;
}

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

export function safeUrl(url, hostTest) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.port && hostTest.test(u.hostname) ? u.href : '';
  } catch { return ''; }
}

export const serviceUrl = (svc, url) => (SERVICES[svc] ? safeUrl(String(url || '').trim(), SERVICES[svc].hosts) : '');
export const artUrl = (u) => safeUrl(u, /(^|\.)mzstatic\.com$/);
export const previewUrl = (u) => safeUrl(u, /(^|\.)(itunes\.apple\.com|mzstatic\.com)$/);

const plain = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Same song from two people gets the same id, so it shows once. Remixes and live cuts stay separate. */
export function songId(title, artist) {
  const t = plain(title).replace(/[([]\s*(feat|ft|with)\b[^)\]]*[)\]]/g, '').replace(/\s(feat|ft)\.?\s.*$/, '');
  const a = plain(artist).split(/\s*(?:,|&|\bfeat\b|\bft\b)\s*/)[0];
  const squash = (s) => s.replace(/[^\p{L}\p{N}]+/gu, '');
  return `${squash(t) || plain(title).trim()}~${squash(a) || plain(artist).trim()}`.slice(0, 120);
}

/** Link that opens a song in a given service: the exact song when known, otherwise a search. */
export function songLink(svc, song) {
  const exact = serviceUrl(svc, song.links?.[svc]);
  if (exact) return { url: exact, exact: true };
  const q = encodeURIComponent(`${song.title} ${song.artist}`.replace(/[/\\?#%]+/g, ' ').replace(/\s+/g, ' ').trim());
  const url = {
    apple: `https://music.apple.com/us/search?term=${q}`,
    amazon: `https://music.amazon.com/search/${q}`,
    spotify: `https://open.spotify.com/search/${q}`,
    youtube: `https://music.youtube.com/search?q=${q}`,
  }[svc];
  return { url, exact: false };
}

/**
 * Someone who lost their phone and came back has a new id. They can say "that was me",
 * and the old id then counts as theirs. `self` is never folded into anyone else, so nobody
 * can take over the marks on your own screen.
 */
export function sameAs(hubs, self = '') {
  const was = {};
  for (const [pk, doc] of Object.entries(hubs)) {
    const old = doc.me?.was?.v;
    if (/^[0-9a-f]{64}$/.test(old || '') && old !== pk && old !== self && hubs[old] && !own(was, old)) was[old] = pk;
  }
  return (pk) => {
    const seen = new Set([pk]);
    let at = pk;
    while (own(was, at)) { at = was[at]; if (seen.has(at)) return pk; seen.add(at); }
    return at;
  };
}

/** Everyone's hubs -> crew name, people, mixes. */
export function viewCrew(hubs, self = '') {
  const who = sameAs(hubs, self);
  const people = {};
  let info = {};
  let mixes = {};
  for (const [pk, doc] of Object.entries(hubs)) {
    const me = doc.me?.profile;
    if (me && !me.left && who(pk) === pk) {
      people[pk] = {
        pk,
        name: str(me.name, 24) || 'Friend',
        svc: own(SERVICES, me.svc) ? me.svc : 'apple',
        color: Number.isInteger(me.color) ? Math.abs(me.color) % 8 : 0,
        joined: doc.me.joined?.at || 0,
        again: !!doc.me.was?.v,
      };
    }
    info = mergeDocs({ i: info }, { i: doc.info || {} }).i;
    mixes = mergeDocs({ m: mixes }, { m: doc.mixes || {} }).m;
  }
  return {
    name: str(info.name?.v, 40),
    people,
    deleted: Object.entries(mixes).filter(([, m]) => m.gone)
      .map(([id, m]) => ({ id, name: str(m.name, 50) || 'Untitled mix', guess: !!m.guess, by: who(str(m.by, 64)), at: m.at }))
      .sort((a, b) => b.at - a.at),
    mixes: Object.entries(mixes)
      .filter(([, m]) => !m.gone)
      .map(([id, m]) => ({ id, name: str(m.name, 50) || 'Untitled mix', guess: !!m.guess, at: m.at }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** Everyone's notes for one mix -> the song list each person sees. */
export function viewMix(given, who = (pk) => pk) {
  const docs = {};
  for (const [pk, doc] of Object.entries(given)) docs[who(pk)] = mergeDocs(docs[who(pk)], doc);
  const adds = {};
  const gone = {};
  const links = {};
  for (const [pk, doc] of Object.entries(docs)) {
    for (const [id, a] of Object.entries(doc.add || {})) {
      const by = /^[0-9a-f]{64}$/.test(a.by || '') ? who(a.by) : pk;
      // The first person to add a song keeps the credit.
      const cand = { ...a, by };
      (adds[id] ||= []).push(cand);
    }
    for (const [id, r] of Object.entries(doc.rm || {})) gone[id] = Math.max(gone[id] || 0, r.at);
    for (const [k, l] of Object.entries(doc.links || {})) links[k] = newer(links[k], l);
  }
  const songs = [];
  const removed = [];
  for (const [id, list] of Object.entries(adds)) {
    const live = list.filter((a) => a.at > (gone[id] || 0)).sort((x, y) => x.at - y.at || (x.by < y.by ? -1 : 1));
    if (!live.length) {
      const last = list.sort((x, y) => y.at - x.at)[0];
      removed.push({ id, title: str(last.title, 200), artist: str(last.artist, 200), art: artUrl(last.art), links: {}, has: Object.keys(docs).filter((pk) => own(docs[pk].got || {}, id)?.v) });
      continue;
    }
    const a = live[0];
    const pic = live.find((x) => x.art) || a;
    const exact = {};
    for (const svc of Object.keys(SERVICES)) {
      const u = serviceUrl(svc, own(links, `${id}|${svc}`)?.url)
        || live.map((x) => serviceUrl(svc, x.links?.[svc])).find(Boolean);
      if (u) exact[svc] = u;
    }
    const got = {}; const react = {}; const guess = {};
    for (const [pk, doc] of Object.entries(docs)) {
      if (own(doc.got || {}, id)?.v) got[pk] = true;
      const r = own(doc.react || {}, id)?.v;
      if (REACTIONS.includes(r)) react[pk] = r;
      const g = own(doc.guess || {}, id)?.v;
      if (typeof g === 'string') guess[pk] = who(g);
    }
    songs.push({
      id, by: a.by, at: a.at, title: str(a.title, 200), artist: str(a.artist, 200), note: str(a.note, 140),
      art: artUrl(pic.art), preview: previewUrl(live.find((x) => x.preview)?.preview),
      links: exact, got, react, guess,
    });
  }
  songs.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));

  // One person per service can keep a real playlist that others there simply follow.
  const keepers = {};
  for (const [pk, doc] of Object.entries(docs)) {
    for (const [svc, k] of Object.entries(doc.keep || {})) {
      const url = serviceUrl(svc, k.url);
      if (url && (!keepers[svc] || k.at < keepers[svc].at)) keepers[svc] = { pk, url, at: k.at };
    }
  }
  return { songs, keepers, removed };
}

export const REACTIONS = ['🔥', '😭', '💀', '🫶', '🕺', '😴'];

export function guessScores(songs) {
  const score = {};
  for (const s of songs) {
    for (const [pk, g] of Object.entries(s.guess)) {
      if (pk === s.by) continue;
      score[pk] ||= { right: 0, total: 0 };
      score[pk].total += 1;
      if (g === s.by) score[pk].right += 1;
    }
  }
  return score;
}
