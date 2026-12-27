// "Try it" mode: pretend friends, no network, nothing saved.
const S = (title, artist, preview) => ({ title, artist, preview });
export const CATALOG = [
  S('Espresso', 'Sabrina Carpenter'), S('Birds of a Feather', 'Billie Eilish'), S('Good Luck, Babe!', 'Chappell Roan'),
  S('Not Like Us', 'Kendrick Lamar'), S('Mr. Brightside', 'The Killers'), S('Redbone', 'Childish Gambino'),
  S('Dreams', 'Fleetwood Mac'), S('Heat Waves', 'Glass Animals'), S('Kill Bill', 'SZA'), S('Levitating', 'Dua Lipa'),
  S('Blinding Lights', 'The Weeknd'), S('Pink + White', 'Frank Ocean'), S('Good 4 U', 'Olivia Rodrigo'), S('Sunflower', 'Post Malone, Swae Lee'),
  S('Take On Me', 'a-ha'), S('Mr. Blue Sky', 'Electric Light Orchestra'), S('Feel Good Inc.', 'Gorillaz'), S('Electric Feel', 'MGMT'),
  S('Everybody Wants to Rule the World', 'Tears for Fears'), S('Bad Habit', 'Steve Lacy'), S('Dog Days Are Over', 'Florence + The Machine'),
  S('September', 'Earth, Wind & Fire'), S('Somebody Told Me', 'The Killers'), S('Cardigan', 'Taylor Swift'),
];
export const demoSearch = async (q) => {
  const w = q.toLowerCase().split(/\s+/).filter(Boolean);
  return CATALOG.filter((s) => w.every((x) => `${s.title} ${s.artist}`.toLowerCase().includes(x)));
};

export async function seedDemo(store, Store, memory) {
  const relayless = { relays: [] };
  const friends = [['Jay', 'amazon', 0], ['Kit', 'spotify', 3], ['Mo', 'apple', 4], ['Remy', 'youtube', 5]].map(([name, svc, color]) => {
    const f = new Store({ storage: memory(), ...relayless });
    f.signUp({ name, svc, color });
    return f;
  });
  store.signUp({ name: 'You', svc: 'apple', color: 1 });
  const [jay, kit, mo, remy] = friends;
  const make = (host, name, people) => {
    const id = host.startCrew(name);
    for (const p of people) p.joinCrew(host.s.rooms[id].key, name);
    return id;
  };
  const give = (from) => {
    for (const [slot, note] of from.demoNotes()) store.takeDemo(slot, note);
  };
  const t0 = Date.now() - 6 * 3600e3;
  const add = (who, room, mix, i, n, note) => {
    const s = CATALOG[i];
    who.edit(room, mix, (d) => { (d.add ||= {})[who.idFor(s)] = { title: s.title, artist: s.artist, ...(note ? { note } : {}), at: t0 + n * 60000 }; });
  };
  const mark = (who, room, mix, field, i, v) => who.put(room, mix, field, who.idFor(CATALOG[i]), { v });

  const bus = make(store, 'Bus crew', [jay, kit, mo]);
  const am = store.startMix(bus, '7am survival', false);
  add(store, bus, am, 15, 1); add(jay, bus, am, 4, 2, 'mandatory'); add(kit, bus, am, 16, 3); add(mo, bus, am, 0, 4);
  add(jay, bus, am, 7, 5, 'for when it rains'); add(kit, bus, am, 21, 6);
  mark(store, bus, am, 'got', 15, 1); mark(store, bus, am, 'got', 4, 1); mark(jay, bus, am, 'got', 4, 1); mark(jay, bus, am, 'got', 15, 1); mark(jay, bus, am, 'got', 16, 1);
  mark(kit, bus, am, 'react', 4, '🔥'); mark(mo, bus, am, 'react', 4, '🕺'); mark(jay, bus, am, 'react', 0, '😭'); mark(mo, bus, am, 'react', 21, '🔥');
  const who = store.startMix(bus, 'Who picked this', true);
  add(jay, bus, who, 14, 1); add(kit, bus, who, 6, 2); add(mo, bus, who, 13, 3); add(kit, bus, who, 17, 4);
  mark(jay, bus, who, 'guess', 6, kit.me); mark(mo, bus, who, 'guess', 6, jay.me); mark(kit, bus, who, 'guess', 14, jay.me);

  const duo = make(store, 'Me and Jay', [jay]);
  const night = store.startMix(duo, 'Late night drive', false);
  add(jay, duo, night, 5, 1); add(store, duo, night, 11, 2, 'this one is yours'); add(jay, duo, night, 18, 3);

  const band = make(remy, 'Marching band', [store, mo]);
  const pep = remy.startMix(band, 'Songs we should play', false);
  add(remy, band, pep, 21, 1); add(mo, band, pep, 14, 2); add(remy, band, pep, 20, 3);
  remy.put(band, pep, 'keep', 'youtube', { url: 'https://music.youtube.com/playlist?list=demo' });
  mo.put(band, pep, 'keep', 'apple', { url: 'https://music.apple.com/us/playlist/demo/pl.u-demo' });
  mark(mo, band, pep, 'got', 21, 1); mark(mo, band, pep, 'got', 14, 1);
  friends.forEach((f) => { for (const docs of Object.values(f.s.mine)) if (docs.hub) docs.hub.me.joined.at = t0; });
  friends.forEach(give);
  for (const id of [bus, duo, band]) store.s.visited[id] = t0 + 4.5 * 60000;
}
