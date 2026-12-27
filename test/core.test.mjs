import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../src/core.js';
import * as n from '../src/net.js';
const A = 'a'.repeat(64), B = 'b'.repeat(64);
const song = (t, at, x = {}) => ({ title: t, artist: 'X', at, ...x });

test('merge gives the same answer in any order', () => {
  const x = { add: { a: { v: 1, at: 5 }, b: { v: 1, at: 2 } } }, y = { add: { a: { v: 2, at: 5 }, b: { v: 3, at: 9 } }, rm: { a: { at: 1 } } };
  assert.deepEqual(c.mergeDocs(x, y), c.mergeDocs(y, x));
  assert.equal(c.mergeDocs(x, y).add.b.v, 3);
});
test('future stamps and junk are dropped', () => {
  const d = c.cleanDoc({ add: { a: { at: Date.now() + 1e9 }, b: { at: 1 }, c: 'x' }, bad: 3 });
  assert.deepEqual(d, { add: { b: { at: 1 } } });
});
test('same song from two people shows once; first adder keeps credit', () => {
  const id = c.songId('Espresso', 'Sabrina');
  assert.equal(id, c.songId('ESPRESSO (feat. Y)', 'Sabrina & Z'));
  assert.notEqual(id, c.songId('Espresso (Live)', 'Sabrina'));
  assert.notEqual(c.songId('夜に駆ける', 'YOASOBI'), c.songId('群青', 'YOASOBI'));
  const v = c.viewMix({ [A]: { add: { [id]: song('Espresso', 9) } }, [B]: { add: { [id]: song('Espresso', 3) } } });
  assert.equal(v.songs.length, 1); assert.equal(v.songs[0].by, B);
});
test('remove, then add back', () => {
  const docs = { [A]: { add: { s: song('T', 1) } }, [B]: { rm: { s: { at: 2 } } } };
  assert.equal(c.viewMix(docs).songs.length, 0);
  docs[A].add.s.at = 3;
  assert.equal(c.viewMix(docs).songs.length, 1);
});
test('unsafe links never get through', () => {
  for (const u of ['javascript:alert(1)', 'https://music.amazon.com.evil.io/x', 'http://music.amazon.com/x', 'https://u:p@music.amazon.com/x']) assert.equal(c.serviceUrl('amazon', u), '');
  const v = c.viewMix({ [A]: { add: { s: song('T', 1, { art: 'https://evil.io/a.png', links: { amazon: 'javascript:1' } }) } } });
  assert.equal(v.songs[0].art, ''); assert.deepEqual(v.songs[0].links, {});
  assert.equal(c.songLink('amazon', { title: 'AC/DC? 100%', artist: 'x' }).url, 'https://music.amazon.com/search/AC%20DC%20100%20x');
});
test('a pasted exact link helps everyone', () => {
  const v = c.viewMix({ [A]: { add: { s: song('T', 1) } }, [B]: { links: { 's|amazon': { url: 'https://music.amazon.com/tracks/B1', at: 2 } } } });
  assert.equal(c.songLink('amazon', v.songs[0]).exact, true);
});
test('sealed notes open only with the key', () => {
  const k = new Uint8Array(32).fill(7), t = n.seal({ hi: 1 }, k);
  assert.deepEqual(n.open(t, k), { hi: 1 });
  assert.throws(() => n.open(t, new Uint8Array(32).fill(8)));
  assert.throws(() => n.seal({ x: 'y'.repeat(50000) }, k), /full/);
});
test('guess scores skip your own songs', () => {
  assert.deepEqual(c.guessScores([{ by: A, guess: { [A]: A, [B]: A } }, { by: A, guess: { [B]: B } }]), { [B]: { right: 1, total: 2 } });
});

test('claiming an old id folds it in, except on its own screen', () => {
  const hubs = { [A]: { me: { profile: { name: 'Jay', at: 1 } } }, [B]: { me: { profile: { name: 'Jay', at: 2 }, was: { v: A, at: 2 } } } };
  assert.deepEqual(Object.keys(c.viewCrew(hubs).people), [B]);
  assert.equal(Object.keys(c.viewCrew(hubs, A).people).length, 2);
  const docs = { [A]: { add: { s: song('T', 1) }, got: { s: { v: 1, at: 2 } } } };
  const v = c.viewMix(docs, c.sameAs(hubs)); assert.ok(v.songs[0].got[B]); assert.equal(v.songs[0].by, B);
  hubs[A].me.was = { v: B, at: 3 };
  assert.equal(Object.keys(c.viewCrew(hubs).people).length, 2, 'two people claiming each other changes nothing');
});
test('removed songs are listed for people who have them', () => {
  const v = c.viewMix({ [A]: { add: { s: song('T', 1) }, got: { s: { v: 1, at: 1 } } }, [B]: { rm: { s: { at: 2 } } } });
  assert.equal(v.songs.length, 0); assert.deepEqual(v.removed[0].has, [A]);
});
