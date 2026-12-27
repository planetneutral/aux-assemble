import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startRelay } from './relay.mjs';
import { Store } from '../src/store.js';
const mem = () => { const m = {}; return { getItem: (k) => m[k] ?? null, setItem: (k, v) => { m[k] = v; } }; };
const until = async (fn, what) => { for (let i = 0; i < 150; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 40)); } assert.fail(`timed out: ${what}`); };
const person = (relays, name, svc, storage = mem()) => { const s = new Store({ storage, relays, WS: WebSocket }); if (name) s.signUp({ name, svc, color: 1 }); return s; };
const T = (title) => ({ title, artist: 'Band' });
const titles = (s, r, m) => s.mix(r, m).songs.map((x) => x.title).sort().join();

test('friends, combinations, removal of a person, second phone, relay loss', async (t) => {
  let r1 = await startRelay(); const r2 = await startRelay();
  const urls = [r1.url, r2.url];
  const sam = person(urls, 'Sam', 'apple'), jay = person(urls, 'Jay', 'amazon'), kit = person(urls, 'Kit', 'spotify');
  const all = [sam, jay, kit]; let sam2;
  t.after(() => { [...all, sam2].forEach((s) => s?.net.stop()); r1.close(); r2.close(); });

  const crew = sam.startCrew('Bus'); const key = sam.s.rooms[crew].key;
  jay.joinCrew(key, 'Bus'); kit.joinCrew(key, 'Bus');
  await until(() => all.every((s) => Object.keys(s.crew(crew).people).length === 3), 'all see three people');
  const mix = sam.startMix(crew, 'Mornings', false);
  await until(() => jay.crew(crew).mixes.length && kit.crew(crew).mixes.length, 'mix arrives');

  sam.addSong(crew, mix, T('One')); jay.addSong(crew, mix, T('Two')); kit.addSong(crew, mix, T('Three')); // at the same moment
  await until(() => all.every((s) => titles(s, crew, mix) === 'One,Three,Two'), 'clash-free adds');
  assert.equal(jay.addSong(crew, mix, T('one')).already.by, sam.me);
  const one = jay.mix(crew, mix).songs.find((s) => s.title === 'One');
  jay.put(crew, mix, 'got', one.id, { v: 1 });
  await until(() => sam.mix(crew, mix).songs.find((s) => s.id === one.id).got[jay.me], 'mark arrives');
  assert.equal(jay.todo(crew, mix).length, 2);

  // Different combination, no link needed
  const duo = sam.startCrew('Duo', [jay.me]);
  await until(() => jay.invites().length === 1, 'invite arrives');
  assert.equal(kit.invites().length, 0);
  jay.accept(jay.invites()[0]);
  await until(() => Object.keys(sam.crew(duo).people).length === 2, 'duo formed');
  const secret = sam.startMix(duo, 'Secret', false); sam.addSong(duo, secret, T('Hidden'));

  // A stranger who somehow knows Jay's id cannot reach Jay
  const odd = person(urls, 'Odd', 'apple'); all.push(odd);
  odd.startCrew('Hi', [jay.me]);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(jay.invites().length, 0);

  // Second phone
  sam2 = person(urls); sam2.restore(sam.s.sk);
  await until(() => sam2.crewIds().length === 2 && titles(sam2, crew, mix) === 'One,Three,Two', 'second phone restored');
  assert.equal(sam2.s.profile.name, 'Sam');
  sam2.addSong(crew, mix, T('Four')); sam.addSong(crew, mix, T('Five'));
  await until(() => [sam, sam2, jay].every((s) => titles(s, crew, mix) === 'Five,Four,One,Three,Two'), 'two phones agree');

  // Restart without Kit
  const next = sam.restartWithout(crew, [kit.me]);
  await until(() => jay.invites().length === 1, 'replacement invite'); jay.accept(jay.invites()[0]);
  await until(() => titles(jay, next, mix) === 'Five,Four,One,Three,Two', 'songs carried');
  const carried = jay.mix(next, mix).songs.find((s) => s.title === 'One');
  assert.ok(carried.got[jay.me]); assert.equal(carried.by, sam.me);
  assert.equal(kit.invites().length, 0); assert.ok(!kit.s.rooms[next]);
  sam.addSong(next, mix, T('Private'));
  await until(() => titles(jay, next, mix).includes('Private'), 'new song');
  assert.ok(!titles(kit, crew, mix).includes('Private'));

  // Relays see nothing readable
  const dump = JSON.stringify([...r1.store.values(), ...r2.store.values()]);
  for (const w of ['Sam', 'Mornings', 'Hidden', 'Band', key]) assert.ok(!dump.includes(w), w);

  // One relay dies and is replaced by an empty one: phones refill it
  const port = Number(r1.url.split(':').pop()); r1.close(); await new Promise((r) => setTimeout(r, 100));
  r1 = await startRelay(port);
  await until(() => r1.store.size >= r2.store.size - 3 && [...r1.store.values()].length > 5, 'refilled');
  const late = person([r1.url], 'Late', 'youtube'); all.push(late);
  late.joinCrew(sam.s.rooms[next].key, 'Bus');
  await until(() => titles(late, next, mix).includes('Private'), 'newcomer reads refilled relay');
});

test('changes made offline arrive later', async (t) => {
  const r = await startRelay(); const port = Number(r.url.split(':').pop());
  const a = person([r.url], 'A', 'apple'), b = person([r.url], 'B', 'amazon');
  const c = a.startCrew('C'); const m = a.startMix(c, 'M', false); b.joinCrew(a.s.rooms[c].key, 'C');
  await until(() => b.crew(c).mixes.length, 'joined');
  r.close(); await new Promise((x) => setTimeout(x, 100));
  a.addSong(c, m, T('Offline')); assert.equal(a.syncState(), 'offline');
  const r2 = await startRelay(port);
  t.after(() => { a.net.stop(); b.net.stop(); r2.close(); });
  await until(() => titles(b, c, m) === 'Offline' && a.syncState() === 'saved', 'arrived');
});
