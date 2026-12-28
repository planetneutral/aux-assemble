// What this phone remembers, and how it lines up with everyone else's.
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import * as core from './core.js';
import * as wire from './net.js';

/** A test copy sits on the same site as the real app, so it must never share its saved data. */
export const STORE_NAME = wire.NAME;

const stable = (v) => (v && typeof v === 'object' && !Array.isArray(v)
  ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v));
const clone = (v) => JSON.parse(JSON.stringify(v));
const randomHex = (n) => bytesToHex(crypto.getRandomValues(new Uint8Array(n)));

export class Store {
  constructor({ storage, relays, WS, onChange }) {
    this.storage = storage;
    this.onChange = onChange || (() => {});
    this.opened = new Map(); // event id -> readable note
    this.load();
    this.net = new wire.Net({
      relays, WS, known: () => Object.values(this.s.events),
      onEvent: (ev) => this.receive(ev),
      onStatus: () => { this.flush(); this.onChange('status'); },
    });
  }

  load() {
    let s = null;
    try { s = JSON.parse(this.storage.getItem(STORE_NAME)); } catch { /* start clean */ }
    this.s = { sk: '', profile: null, rooms: {}, mine: {}, events: {}, dirty: {}, declined: {}, visited: {}, ...(s || {}) };
    this.pk = this.s.sk ? getPublicKey(hexToBytes(this.s.sk)) : '';
  }

  save() {
    try { this.storage.setItem(STORE_NAME, JSON.stringify(this.s)); this.full = false; } catch { this.full = true; }
  }

  // ---- who I am
  get me() { return this.pk; }

  signUp(profile) {
    if (!this.s.sk) { this.s.sk = bytesToHex(generateSecretKey()); this.pk = getPublicKey(hexToBytes(this.s.sk)); }
    this.s.profile = { ...profile, at: Date.now() };
    for (const id of this.crewIds()) this.#writeProfile(id);
    this.#saveSelf(); this.save(); this.connect(); this.onChange();
  }

  /** The move link is somewhere safe, so stop asking. */
  markSaved() { this.s.saved = true; this.save(); this.onChange(); }

  restore(skHex) {
    if (!/^[0-9a-f]{64}$/.test(skHex)) throw new Error('bad link');
    const pk = getPublicKey(hexToBytes(skHex));
    this.net.stop();
    this.s = { sk: skHex, profile: null, rooms: {}, mine: {}, events: {}, dirty: {}, declined: {}, visited: {}, saved: true };
    this.pk = pk; this.opened.clear(); this.save(); this.net.topics.clear(); this.connect();
  }

  connect() {
    if (!this.s.sk) return;
    const topics = [wire.selfId(this.s.sk), wire.inboxId(this.pk), ...this.crewIds()];
    if (!this.net.running) this.net.start();
    this.net.watch(topics);
  }

  // ---- notes
  crewIds() { return Object.keys(this.s.rooms).filter((id) => !this.s.rooms[id].left); }
  #key(room) { return hexToBytes(this.s.rooms[room].key); }
  #slot(room, doc) { return `${this.pk}:${wire.hash(`${room}|${doc}`)}`; }

  /** The only way anything this person does is recorded. */
  edit(room, doc, fn) {
    const next = clone(this.s.mine[room]?.[doc] || {});
    fn(next);
    if (new TextEncoder().encode(JSON.stringify(next)).length > wire.MAX_NOTE_BYTES - 200) throw new Error('full');
    (this.s.mine[room] ||= {})[doc] = next;
    this.s.dirty[`${room}|${doc}`] = 1;
    this.save(); this.#soon(); this.onChange();
  }

  #soon() { clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), 700); }

  /** Waits until a relay has shown us the current version, so an old phone can't overwrite a newer one. */
  flush() {
    let wrote = false;
    for (const id of Object.keys(this.s.dirty)) {
      if (!this.s.dirty[id]) continue; // already sent by a nested call
      const cut = id.indexOf('|');
      const room = id.slice(0, cut); const doc = id.slice(cut + 1);
      if (room === 'self') {
        const topic = wire.selfId(this.s.sk);
        if (!this.net.ready(topic)) continue;
        delete this.s.dirty[id];
        this.#emit(topic, 'self', { doc: 'self', body: this.s.mine.self.self }, wire.pairKey(this.s.sk, this.pk));
      } else if (this.s.rooms[room]) {
        if (!this.net.ready(room)) continue;
        delete this.s.dirty[id];
        this.#emit(room, `${room}|${doc}`, { doc, body: this.s.mine[room][doc] }, this.#key(room));
      }
      else delete this.s.dirty[id];
      wrote = true;
    }
    if (wrote) this.save();
  }

  #emit(topic, name, payload, key) {
    const d = wire.hash(name);
    const slot = `${this.pk}:${d}`;
    const ev = wire.makeEvent({ skHex: this.s.sk, topic, d, content: wire.seal(payload, key), after: this.s.events[slot]?.created_at || 0 });
    this.s.events[slot] = ev; this.opened.set(ev.id, payload);
    this.net.publish(ev);
  }

  receive(ev) {
    const slot = wire.slotOf(ev);
    if (!wire.beats(ev, this.s.events[slot]) || this.s.events[slot]?.id === ev.id) return;
    const topic = wire.topicOf(ev);
    const note = this.read(ev, topic);
    if (!note) return;
    this.s.events[slot] = ev;
    if (ev.pubkey === this.pk && note.body) {
      const room = topic === wire.selfId(this.s.sk) ? 'self' : topic;
      if (room !== 'self' && !this.s.rooms[room]) return;
      const theirs = core.cleanDoc(note.body);
      const both = core.mergeDocs(theirs, this.s.mine[room]?.[note.doc]);
      (this.s.mine[room] ||= {})[note.doc] = both;
      if (stable(both) !== stable(theirs)) { this.s.dirty[`${room}|${note.doc}`] = 1; this.#soon(); }
      if (room === 'self') this.#applySelf(both);
    }
    this.save(); this.onChange();
  }

  read(ev, topic = wire.topicOf(ev)) {
    if (this.opened.has(ev.id)) return this.opened.get(ev.id);
    let note = null;
    try {
      if (topic === wire.inboxId(this.pk)) note = wire.open(ev.content, wire.pairKey(this.s.sk, ev.pubkey));
      else if (topic === wire.selfId(this.s.sk)) { if (ev.pubkey === this.pk) note = wire.open(ev.content, wire.pairKey(this.s.sk, this.pk)); }
      else if (this.s.rooms[topic]) {
        note = wire.open(ev.content, this.#key(topic));
        if (typeof note?.doc !== 'string' || slotName(ev) !== wire.hash(`${topic}|${note.doc}`)) note = null;
        else note.body = core.cleanDoc(note.body);
      }
    } catch { note = null; }
    this.opened.set(ev.id, note);
    return note;
  }

  docs(room, doc) {
    const out = {};
    const d = wire.hash(`${room}|${doc}`);
    for (const ev of Object.values(this.s.events)) {
      if (ev.pubkey === this.pk || wire.topicOf(ev) !== room || slotName(ev) !== d) continue;
      const note = this.read(ev, room);
      if (note?.doc === doc) out[ev.pubkey] = note.body;
    }
    const mine = this.s.mine[room]?.[doc];
    if (mine) out[this.pk] = mine;
    return out;
  }

  // ---- crews
  crew(room) {
    const v = core.viewCrew(this.docs(room, 'hub'), this.pk);
    return { id: room, ...v, name: v.name || this.s.rooms[room]?.name || 'Crew' };
  }
  crews() { return this.crewIds().map((id) => this.crew(id)).sort((a, b) => a.name.localeCompare(b.name)); }

  #writeProfile(room, left = false) {
    const { name, svc, color } = this.s.profile;
    this.edit(room, 'hub', (d) => core.setEntry(d, 'me', 'profile', { name, svc, color, left }));
  }

  #saveSelf() {
    const doc = clone(this.s.mine.self?.self || {});
    for (const [id, r] of Object.entries(this.s.rooms)) doc.rooms = { ...doc.rooms, [id]: r };
    if (this.s.profile) doc.me = { profile: this.s.profile };
    this.s.mine.self = { self: doc }; this.s.dirty['self|self'] = 1; this.save(); this.#soon();
  }

  #applySelf(doc) {
    if (doc.me?.profile) this.s.profile = doc.me.profile;
    for (const [id, r] of Object.entries(doc.rooms || {})) if (/^[0-9a-f]{64}$/.test(r.key) && wire.roomId(r.key) === id) {
      this.s.visited[id] ||= Date.now();
      this.s.rooms[id] = r;
    }
    this.connect();
  }

  #enter(key, name) {
    const id = wire.roomId(key);
    this.s.rooms[id] = { key, name, left: false, at: Date.now() };
    this.s.visited[id] = Date.now();
    this.#writeProfile(id);
    this.edit(id, 'hub', (d) => { if (!d.me.joined) core.setEntry(d, 'me', 'joined', {}); });
    this.#saveSelf(); this.connect();
    return id;
  }

  startCrew(name, friends = [], prev = '') {
    const key = randomHex(32);
    const id = this.#enter(key, name);
    this.edit(id, 'hub', (d) => core.setEntry(d, 'info', 'name', { v: name }));
    friends.forEach((pk) => this.invite(id, pk, prev));
    return id;
  }

  joinCrew(key, name) {
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('bad link');
    return this.#enter(key, name);
  }

  leaveCrew(room) {
    this.#writeProfile(room, true);
    this.s.rooms[room] = { ...this.s.rooms[room], left: true, at: Date.now() };
    this.#saveSelf(); this.flush(); this.onChange();
  }

  /** Someone here already has my name. It may be me, from before I lost my phone. */
  twin(room) {
    if (this.s.mine[room]?.hub?.me?.was || this.s.declined[`twin ${room}`]) return null;
    const name = this.s.profile.name.trim().toLowerCase();
    return Object.values(this.crew(room).people).find((p) => p.pk !== this.pk && p.name.trim().toLowerCase() === name) || null;
  }
  claim(room, pk) { this.edit(room, 'hub', (d) => core.setEntry(d, 'me', 'was', { v: pk })); }

  // ---- what's new
  look(room, mix = '') { this.s.visited[mix ? `${room}|${mix}` : room] = Date.now(); this.save(); }
  since(room, mix = '') { return this.s.visited[mix ? `${room}|${mix}` : room] || this.s.visited[room] || this.s.rooms[room].at; }

  /** Everything other people did in a crew since I last looked. */
  news(room, from = null) {
    const c = this.crew(room);
    const start = from ?? this.since(room);
    const out = [];
    const came = Object.values(c.people).filter((p) => p.pk !== this.pk && p.joined > start);
    for (const p of came.filter((x) => x.again)) out.push({ kind: 'back', who: p.pk, at: p.joined });
    const joined = came.filter((x) => !x.again);
    if (joined.length) out.push({ kind: 'joined', names: joined.map((p) => p.name), at: Math.max(...joined.map((p) => p.joined)) });
    for (const m of c.deleted) if (m.at > start && m.by !== this.pk) out.push({ kind: 'deleted', who: m.by, mix: m, at: m.at });
    for (const m of c.mixes) {
      const t = from ?? this.since(room, m.id);
      const fresh = this.mix(room, m.id).songs.filter((s) => s.by !== this.pk && s.at > t);
      if (fresh.length) out.push({ kind: 'songs', mix: m, songs: fresh, at: Math.max(...fresh.map((s) => s.at)) });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  renameCrew(room, name) { this.edit(room, 'hub', (d) => core.setEntry(d, 'info', 'name', { v: name })); }

  /** People I already share a crew with, so a new mix of friends needs no new links. */
  friends() {
    const out = {};
    for (const id of this.crewIds()) for (const p of Object.values(this.crew(id).people)) if (p.pk !== this.pk) out[p.pk] ||= p;
    return Object.values(out).sort((a, b) => a.name.localeCompare(b.name));
  }

  invite(room, pk, prev = '') {
    const r = this.s.rooms[room];
    const topic = wire.inboxId(pk);
    this.#emit(topic, `invite|${room}|${pk}`, { invite: { key: r.key, name: this.crew(room).name, prev } }, wire.pairKey(this.s.sk, pk));
    this.save();
  }

  /** Only invites from people already in one of my crews are shown. Strangers can't reach anyone. */
  invites() {
    // Someone who just moved the crew has already stepped out of the old one, so count them too.
    const known = {};
    for (const id of this.crewIds()) {
      for (const [pk, d] of Object.entries(this.docs(id, 'hub'))) {
        const me = d.me?.profile;
        if (me && pk !== this.pk) known[pk] = { pk, name: String(me.name || 'Friend').slice(0, 24), color: Number.isInteger(me.color) ? Math.abs(me.color) % 8 : 0 };
      }
    }
    const topic = wire.inboxId(this.pk);
    const out = [];
    for (const ev of Object.values(this.s.events)) {
      if (wire.topicOf(ev) !== topic || !known[ev.pubkey]) continue;
      const inv = this.read(ev, topic)?.invite;
      if (!inv || !/^[0-9a-f]{64}$/.test(inv.key || '')) continue;
      const id = wire.roomId(inv.key);
      if (this.s.rooms[id] || this.s.declined[id] || out.some((o) => o.id === id)) continue;
      out.push({ id, key: inv.key, name: String(inv.name || 'Crew').slice(0, 40), from: known[ev.pubkey], prev: String(inv.prev || '') });
    }
    return out;
  }

  accept(inv) {
    const id = this.joinCrew(inv.key, inv.name);
    if (this.s.rooms[inv.prev] && !this.s.rooms[inv.prev].left) this.#carryOver(inv.prev, id);
    return id;
  }
  decline(id) { this.s.declined[id] = 1; this.save(); this.onChange(); }

  /** Moves my own marks to the replacement crew, then steps out of the old one. */
  #carryOver(from, to) {
    const who = core.sameAs(this.docs(from, 'hub'), this.pk);
    for (const { id: doc } of this.crew(from).mixes) {
      // Includes marks from before a lost phone.
      const body = Object.entries(this.docs(from, doc)).filter(([pk]) => who(pk) === this.pk).reduce((all, [, d]) => core.mergeDocs(all, d), {});
      const { got, react, guess, keep } = body;
      this.edit(to, doc, (d) => Object.assign(d, core.mergeDocs(d, clean({ got, react, guess, keep }))));
    }
    this.leaveCrew(from);
  }

  /** New crew, new key, same mixes, everyone except the people left out. */
  restartWithout(room, out) {
    const old = this.crew(room);
    const stay = Object.keys(old.people).filter((pk) => pk !== this.pk && !out.includes(pk));
    const mixes = old.mixes.map((m) => ({ m, songs: this.mix(room, m.id).songs }));
    const id = this.startCrew(old.name, stay, room);
    for (const { m, songs } of mixes) {
      this.edit(id, 'hub', (d) => core.setEntry(d, 'mixes', m.id, { name: m.name, guess: m.guess }));
      this.edit(id, m.id, (d) => songs.forEach((s) => { (d.add ||= {})[s.id] = { ...pack(s), by: s.by, at: s.at }; }));
    }
    this.#carryOver(room, id);
    return id;
  }

  // ---- mixes
  startMix(room, name, guess) {
    const id = randomHex(6);
    this.edit(room, 'hub', (d) => core.setEntry(d, 'mixes', id, { name, guess }));
    return id;
  }
  editMix(room, id, patch) {
    const c = this.crew(room);
    const { name, guess, at } = [...c.mixes, ...c.deleted].find((m) => m.id === id);
    this.edit(room, 'hub', (d) => core.setEntry(d, 'mixes', id, { name, guess, ...patch, ...(patch.gone ? { by: this.pk } : {}) }, Math.max(Date.now(), at + 1)));
  }
  mix(room, id) { return core.viewMix(this.docs(room, id), core.sameAs(this.docs(room, 'hub'), this.pk)); }
  put(room, mix, field, key, value) { this.edit(room, mix, (d) => core.setEntry(d, field, key, value)); }

  addSong(room, mix, song) {
    const id = core.songId(song.title, song.artist);
    const now = this.mix(room, mix).songs.find((s) => s.id === id);
    if (now) return { id, already: now };
    // A removal by someone with a fast clock must not swallow a fresh add.
    const removed = Math.max(0, ...Object.values(this.docs(room, mix)).map((d) => d.rm?.[id]?.at || 0));
    this.edit(room, mix, (d) => core.setEntry(d, 'add', id, pack(song), Math.max(Date.now(), removed + 1)));
    return { id };
  }
  removeSong(room, mix, song) { this.edit(room, mix, (d) => core.setEntry(d, 'rm', song.id, {}, Math.max(Date.now(), song.at + 1))); }

  todo(room, mix) { return this.mix(room, mix).songs.filter((s) => !s.got[this.pk]); }

  /** Songs I put in my own playlist that the crew has since removed. */
  takeOut(room, mix) { return this.mix(room, mix).removed.filter((s) => s.has.includes(this.pk)); }

  /** saved: reached a relay. waiting: still only on this phone. */
  syncState() {
    if (this.full) return 'full';
    if (Object.keys(this.s.dirty).length) return this.net.online ? 'saving' : 'offline';
    const mine = Object.values(this.s.events).filter((e) => e.pubkey === this.pk);
    const out = mine.filter((e) => !this.net.landed(e));
    if (!out.length) return 'saved';
    if (!this.net.online) return 'offline';
    return out.some((e) => this.net.waiting(e)) ? 'saving' : 'stuck';
  }
}

const slotName = (ev) => ev.tags.find((t) => t[0] === 'd')?.[1];
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
export const pack = (s) => clean({ title: s.title, artist: s.artist, art: s.art, preview: s.preview, note: s.note, links: s.links && Object.keys(s.links).length ? s.links : undefined });

/** Demo mode only: pretend friends hand notes over directly, with no network. */
export class DemoStore extends Store {
  idFor(s) { return core.songId(s.title, s.artist); }
  demoNotes() {
    return Object.entries(this.s.mine).filter(([room]) => room !== 'self')
      .flatMap(([room, docs]) => Object.entries(docs).map(([doc, body]) => [`${room}|${doc}`, { pk: this.pk, body }]));
  }
  takeDemo(name, { pk, body }) { ((this.given ||= {})[name] ||= {})[pk] = body; }
  docs(room, doc) { return { ...(this.given?.[`${room}|${doc}`] || {}), ...super.docs(room, doc) }; }
  syncState() { return 'saved'; }
}
