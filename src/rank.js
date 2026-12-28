// Orders search results. No network here, so it can be tested alone.
const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/['’`.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const VAR = /\b(live|karaoke|tribute|cover|covers|remix(es)?|mix|re recorded|rerecorded|taylors version|instrumental|acoustic|demo|sped up|slowed|nightcore|8 bit|lullaby|originally performed|in the style of|made famous|piano version|string|orchestra|a cappella|acapella|workout|session|sessions|rehearsal|reprise|edit|extended|unplugged)\b/;
const FAKE = /\b(karaoke|tribute|cover|covers|lullaby|originally performed|in the style of|made famous|8 bit|workout|kidz bop|party tyme|piano)\b/;
const COMP = /\b(best|greatest|hits|essential|ultimate|collection|anthology|now thats|gold|classics|nostalgia|anos|80s|90s|70s|60s|soundtrack|motion picture|playlist|party|music from|behind the music|number ones|singles|remixes|box set)\b/;
const EDIT = /\b(deluxe|bonus|edition|remaster(ed)?|expanded|anniversary)\b/;
const bare = (t) => fold(t.replace(/\s*[([].*$/, '').replace(/\s+-\s+.*$/, ''));

/** Puts the version people mean first and shows each recording once. `list` uses Apple's field names. */
export function rank(list, term) {
  const q = fold(term).replace(/ by /, ' '); const wantVar = VAR.test(q); const groups = new Map();
  list.forEach((s, i) => {
    if (!s.trackName || !s.artistName) return;
    const t = bare(s.trackName);
    const odd = VAR.test(fold(s.trackName).replace(t, '')) || (/\blive\b/.test(fold(s.collectionName || '')) && !/\blive\b/.test(t));
    const fake = FAKE.test(fold(`${s.trackName} ${s.artistName} ${s.collectionName || ''}`).replace(t, ''));
    const k = `${t}|${fold(s.artistName.split(/,| & | feat/i)[0])}|${odd ? 'v' : ''}`;
    let e = groups.get(k); if (!e) groups.set(k, e = { first: i, n: 0, odd, fake: true, items: [] });
    e.n++; e.fake = e.fake && fake; e.items.push([s, i]);
  });
  // The list arrives most popular first, so its first pick stays first. Songs on many albums move up, odd versions move down.
  const place = (e) => (e.first ? e.first - Math.min(6, (e.n - 1) * 1.5) : -7) + (wantVar ? (e.odd ? 0 : 20) : (e.odd ? 20 : 0)) + (e.fake && !FAKE.test(q) ? 40 : 0);
  // Of the albums holding one recording, prefer the studio album: not a hits, soundtrack or box set, then fewest tracks.
  const pick = (e) => e.items.map(([s, i]) => {
    const c = fold(s.collectionName || ''); const n = s.trackCount || 99; let p = i * 0.02;
    if (COMP.test(c)) p += 6; else if (EDIT.test(c)) p += 1; if (/version|mono|rem.?x/i.test(s.trackName)) p += 7;
    if (s.collectionArtistName && fold(s.collectionArtistName) !== fold(s.artistName)) p += 8;
    if (/ (single|ep)$/.test(c) || n < 5) p += 5; else p += Math.min(5, n * 0.1); if ((s.discCount || 1) > 2) p += 3; if (/remaster/i.test(s.trackName)) p += 0.5;
    return [p, s];
  }).sort((a, b) => a[0] - b[0])[0][1];
  return [...groups.values()].sort((a, b) => place(a) - place(b)).slice(0, 15).map(pick);
}

/** Same recording by name: the title matches with or without its brackets, one artist line holds every word of the other, and neither is an odd version alone. */
export function sameSong(a, b) {
  const odd = (s) => VAR.test(fold(s.title).replace(bare(s.title), ''));
  const words = (t) => fold(t).split(' ').filter((w) => w && w !== 'and' && w !== 'the');
  const x = words(a.artist); const y = words(b.artist); const within = (p, q) => p.length > 0 && p.every((w) => q.includes(w));
  return (fold(a.title) === fold(b.title) || bare(a.title) === bare(b.title) || fold(a.title) === bare(b.title)) && (within(x, y) || within(y, x)) && odd(a) === odd(b);
}
