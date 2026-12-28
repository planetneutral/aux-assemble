import test from 'node:test';
import assert from 'node:assert/strict';
import { rank, sameSong } from '../src/rank.js';
import { searchSongs, exactApple } from '../src/search.js';

const s = (trackName, artistName, collectionName, x = {}) => ({ trackName, artistName, collectionName, trackCount: 10, ...x });
const band = 'The Band';
const list = [
  s('Big Song', band, 'The Very Best of The Band', { trackCount: 20 }),
  s('Big Song (Live)', band, 'Live in Town'),
  s('Big Song (Karaoke Version)', 'Party Singers', 'Karaoke Hits'),
  s('Big Song', band, 'First Record'),
  s('Other Song', 'Someone Else', 'Second Record'),
];

test('one line per recording, on its studio album, odd versions last', () => {
  assert.deepEqual(rank(list, 'big song').map((x) => x.collectionName), ['First Record', 'Second Record', 'Live in Town', 'Karaoke Hits']);
});
test('asking for a live version puts it first', () => {
  assert.equal(rank(list, 'big song live')[0].collectionName, 'Live in Town');
});
test('incomplete rows are dropped and at most 15 are shown', () => {
  assert.equal(rank([{ trackName: 'x' }, ...Array.from({ length: 40 }, (_, i) => s(`Song ${i}`, `Band ${i}`, 'A'))], 'song').length, 15);
});

const answer = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });
async function withFetch(fn, run) {
  const real = globalThis.fetch; const urls = [];
  globalThis.fetch = async (u) => { urls.push(String(u)); return fn(String(u), urls.length); };
  try { return [await run(), urls]; } finally { globalThis.fetch = real; }
}

test('the main list: no media=music, year kept, tries counted', async () => {
  const [r, urls] = await withFetch((u, n) => (n === 1 ? answer({}, 403) : answer({ results: [s('Big Song', band, 'First Record', { releaseDate: '1980-07-29T07:00:00Z' })] })), () => searchSongs('retry one'));
  assert.ok(urls.every((u) => u.includes('itunes.apple.com') && !u.includes('media=music')));
  assert.equal(r[0].year, '1980'); assert.equal(r.tries, 2); assert.ok(!r.backup);
});
test('the backup list: studio recording before live, marked, never kept', async () => {
  const rel = (title, date, secondary = []) => ({ title, date, status: 'Official', 'track-count': 10, 'release-group': { 'primary-type': 'Album', 'secondary-types': secondary } });
  const recordings = [
    { title: 'Big Song', disambiguation: 'live, 2008', 'artist-credit': [{ name: band }], releases: [rel('On Stage', '2008', ['Live'])] },
    { title: 'Big Song', 'first-release-date': '1980-07-29', 'artist-credit': [{ name: band }], releases: [rel('Hits', '1999', ['Compilation']), rel('First Record', '1980')] },
  ];
  const [r, urls] = await withFetch((u) => (u.includes('itunes') ? answer({}, 403) : answer({ recordings })), async () => { await searchSongs('backup one'); return searchSongs('backup one'); });
  assert.deepEqual(r.map((x) => [x.title, x.album]), [['Big Song', 'First Record'], ['Big Song (Live)', 'On Stage']]);
  assert.equal(r.backup, true); assert.equal(r.tries, 3); assert.equal(r[0].year, '1980'); assert.deepEqual(r[0].links, {});
  assert.equal(urls.filter((u) => u.includes('itunes')).length, 6);
});

test('a typed-in song finds its exact Apple link, never an odd version or another artist', async () => {
  const got = { title: 'Big Song (Come True)', artist: 'The Band & Friends' };
  assert.ok(sameSong({ title: 'big song', artist: 'the band' }, got));
  assert.ok(sameSong({ title: 'Big Song', artist: 'Hall & Oates' }, { title: 'Big Song', artist: 'Daryl Hall & John Oates' }));
  assert.ok(!sameSong({ title: 'Big Song', artist: 'Someone Else' }, got));
  assert.ok(!sameSong({ title: 'Big Song', artist: band }, { title: 'Big Song (Live)', artist: band }));
  const [url] = await withFetch(() => answer({ results: [s('Big Song (Live)', band, 'L', { trackViewUrl: 'https://music.apple.com/us/album/l/1?i=1' }), s('Big Song', band, 'First Record', { trackViewUrl: 'https://music.apple.com/us/album/f/2?i=2' })] }), () => exactApple({ title: 'big song', artist: 'the band' }));
  assert.match(url, /i=2/);
});
test('when both lists fail, the reason for each is kept', async () => {
  const [e] = await withFetch((u) => answer({}, u.includes('itunes') ? 403 : 503), () => searchSongs('both fail').catch((x) => x));
  assert.deepEqual(e.lists, { tries: 3, main: 'refused (403)', backup: 'refused (503)' });
});
