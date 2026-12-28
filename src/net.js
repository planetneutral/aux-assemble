// Moves sealed notes between friends' phones through public Nostr relays.
// Relays only ever hold scrambled text: the key lives in the crew link.
import { finalizeEvent, verifyEvent } from 'nostr-tools/pure';
import { v2 as nip44 } from 'nostr-tools/nip44';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

/** A test copy uses its own name, so its crews and saved data stay apart from real ones. */
export const NAME = globalThis.AUX_COPY ? 'auxtest' : 'auxassemble';
export const KIND = 30078;
export const MAX_NOTE_BYTES = 40000;

export const hash = (s) => bytesToHex(sha256(utf8ToBytes(s))).slice(0, 40);
export const roomId = (keyHex) => hash(`${NAME} room ${keyHex}`);
export const inboxId = (pk) => hash(`${NAME} inbox ${pk}`);
export const selfId = (skHex) => hash(`${NAME} self ${skHex}`);

export const seal = (obj, key) => {
  const text = JSON.stringify(obj);
  if (utf8ToBytes(text).length > MAX_NOTE_BYTES) throw new Error('full');
  return nip44.encrypt(text, key);
};
export const open = (text, key) => JSON.parse(nip44.decrypt(text, key));
export const pairKey = (skHex, pk) => nip44.utils.getConversationKey(hexToBytes(skHex), pk);

export function makeEvent({ skHex, topic, d, content, after = 0 }) {
  return finalizeEvent({
    kind: KIND,
    created_at: Math.max(Math.floor(Date.now() / 1000), after + 1),
    tags: [['d', d], ['t', topic]],
    content,
  }, hexToBytes(skHex));
}

const tag = (ev, name) => ev.tags.find((t) => t[0] === name)?.[1];
export const topicOf = (ev) => tag(ev, 't');
export const slotOf = (ev) => `${ev.pubkey}:${tag(ev, 'd')}`;
export const beats = (a, b) => !b || a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id);

export class Net {
  /** `known()` returns every event this device holds; missing ones are handed back to relays. */
  constructor({ relays, onEvent, onStatus, known, WS = globalThis.WebSocket }) {
    Object.assign(this, { onEvent, onStatus, known, WS });
    this.topics = new Set();
    this.relays = relays.map((url) => ({ url, ws: null, up: false, tries: 0, seen: new Map(), synced: new Set(), pending: new Map(), subs: new Map() }));
    this.n = 0;
  }

  start() { this.running = true; this.relays.forEach((r) => this.#dial(r)); }
  stop() { this.running = false; this.relays.forEach((r) => { clearTimeout(r.timer); r.ws?.close(); }); }
  wake() { this.relays.forEach((r) => { if (!r.ws || r.ws.readyState > 1) { clearTimeout(r.timer); r.tries = 0; this.#dial(r); } }); }

  #dial(r) {
    if (!this.running) return;
    let ws;
    try { ws = new this.WS(r.url); } catch { return this.#retry(r); }
    r.ws = ws;
    ws.onopen = () => {
      if (r.ws !== ws) return;
      r.up = true; r.tries = 0; r.synced.clear(); r.subs.clear(); r.seen.clear();
      if (this.topics.size) this.#ask(r, [...this.topics]);
      for (const ev of r.pending.values()) this.#send(r, ['EVENT', ev]);
      // Invites sit in someone else's inbox, which we never read back, so hand them over again.
      for (const ev of this.known()) if (!this.topics.has(topicOf(ev)) && !r.pending.has(slotOf(ev))) this.#give(r, ev);
      this.onStatus?.();
    };
    ws.onmessage = (m) => { if (r.ws === ws) this.#hear(r, m.data); };
    ws.onclose = () => { if (r.ws === ws) { r.up = false; r.ws = null; this.onStatus?.(); this.#retry(r); } };
    ws.onerror = () => {};
  }

  #retry(r) {
    if (!this.running) return;
    clearTimeout(r.timer);
    r.timer = setTimeout(() => this.#dial(r), Math.min(60000, 1500 * 2 ** r.tries++) * (0.7 + Math.random() * 0.6));
  }

  #send(r, msg) { if (r.ws?.readyState === 1) r.ws.send(JSON.stringify(msg)); }

  #ask(r, topics) {
    const id = `a${++this.n}`;
    r.subs.set(id, topics);
    this.#send(r, ['REQ', id, { kinds: [KIND], '#t': topics }]);
  }

  watch(topics) {
    const fresh = topics.filter((t) => !this.topics.has(t));
    if (!fresh.length) return;
    fresh.forEach((t) => this.topics.add(t));
    this.relays.forEach((r) => r.up && this.#ask(r, fresh));
  }

  #hear(r, raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!Array.isArray(m)) return;
    if (m[0] === 'EVENT') {
      const ev = m[2];
      if (!ev || ev.kind !== KIND || !Array.isArray(ev.tags) || !this.topics.has(topicOf(ev)) || !verifyEvent(ev)) return;
      const slot = slotOf(ev);
      if (beats(ev, r.seen.get(slot))) r.seen.set(slot, ev);
      this.onEvent(ev);
    } else if (m[0] === 'EOSE') {
      // Relay has said all it knows. Give it anything newer that this device holds.
      const topics = r.subs.get(m[1]) || [];
      topics.forEach((t) => r.synced.add(t));
      for (const ev of this.known()) {
        if (topics.includes(topicOf(ev)) && beats(ev, r.seen.get(slotOf(ev))) && ev.id !== r.seen.get(slotOf(ev))?.id) this.#give(r, ev);
      }
      this.onStatus?.();
    } else if (m[0] === 'OK') {
      const slot = [...r.pending].find(([, e]) => e.id === m[1])?.[0];
      if (!slot) return;
      const ev = r.pending.get(slot);
      if (m[2] || /^duplicate/.test(m[3] || '')) { r.pending.delete(slot); r.seen.set(slot, ev); }
      else if (/^(rate-limited|error)/.test(m[3] || '')) setTimeout(() => r.pending.get(slot)?.id === ev.id && this.#send(r, ['EVENT', ev]), 8000 + Math.random() * 8000);
      else r.pending.delete(slot); // refused; offered again on the next connection
      this.onStatus?.();
    }
  }

  #give(r, ev) { r.pending.set(slotOf(ev), ev); this.#send(r, ['EVENT', ev]); }
  publish(ev) { this.relays.forEach((r) => this.#give(r, ev)); this.onStatus?.(); }

  /** Stored somewhere friends can reach it. */
  landed(ev) { return this.relays.some((r) => r.seen.get(slotOf(ev))?.id === ev.id); }
  waiting(ev) { return this.relays.some((r) => r.up && (r.pending.get(slotOf(ev))?.id === ev.id || !r.synced.size)); }
  get online() { return this.relays.some((r) => r.up); }
  ready(topic) { return this.relays.some((r) => r.synced.has(topic)); }
}
