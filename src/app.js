import * as core from './core.js';
import { Store, DemoStore, STORE_NAME } from './store.js';
import { searchSongs, lookupLink, exactApple } from './search.js';
import { seedDemo, demoSearch } from './demo.js';

const VERSION = '0.3.0';
const installed = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const phone = iphone || /Android/.test(navigator.userAgent);
let installAsk = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installAsk = e; });
const RELAYS = window.AUX_RELAYS || ['wss://relay.primal.net', 'wss://relay.ditto.pub', 'wss://relay.coinos.io'];
const DEMO = !!window.AUX_DEMO || new URLSearchParams(location.search).has('demo');
const COPY = !!window.AUX_COPY; // a trial copy that says where each search came from
const COLORS = ['Tangerine', 'Blueberry', 'Strawberry', 'Grape', 'Lime', 'Teal', 'Bubblegum', 'Lemon'];
const memory = () => { const m = {}; return { getItem: (k) => m[k] ?? null, setItem: (k, v) => { m[k] = v; } }; };

const store = new (DEMO ? DemoStore : Store)({ storage: DEMO ? memory() : localStorage, relays: DEMO ? [] : RELAYS });
const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');

// ---------- small helpers
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  return el;
}
const btn = (label, onclick, cls = '', props = {}) => h('button', { type: 'button', class: `btn ${cls}`, onclick, ...props }, label);
const link = (label, url, cls = '', onclick) => h('a', { class: `btn ${cls}`, href: url, target: '_blank', rel: 'noopener noreferrer', onclick }, label);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const svcName = (s) => core.SERVICES[s].name;
const mySvc = () => store.s.profile.svc;
const b64 = (hex) => btoa(String.fromCharCode(...hex.match(/../g).map((x) => parseInt(x, 16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const unb64 = (s) => [...atob(s.replace(/-/g, '+').replace(/_/g, '/'))].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
const base = () => location.href.split('#')[0].split('?')[0];

let toastTimer;
function toast(text) {
  const box = $sheet.open ? $sheet : document.body;
  box.append($toast); $toast.textContent = text; $toast.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $toast.hidden = true; }, 3200);
}
async function copy(text, said) {
  try { await navigator.clipboard.writeText(text); toast(said); } catch { openSheet('Copy this', () => [h('p', {}, 'Press and hold to copy.'), h('textarea', { rows: 4, readonly: true }, text)]); }
}
async function share(text, url) {
  if (navigator.share) { try { await navigator.share({ text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  copy(`${text} ${url}`, 'Copied. Paste it in your group chat.');
}
/** Runs a change and explains the one way it can fail. */
function attempt(fn) {
  try { return fn(); } catch (e) {
    if (e.message !== 'full') throw e;
    toast('You\'ve filled your share of this mix. Start a new mix to keep adding.');
    return null;
  }
}

const dot = (p, big) => h('span', { class: `dot c${p?.color ?? 0}${big ? ' big' : ''}`, title: p?.name || 'Friend' }, [...(p?.name || '?')][0].toUpperCase());
const dots = (people) => h('span', { class: 'dots', role: 'img', 'aria-label': people.map((p) => p.name).join(', ') }, people.slice(0, 6).map((p) => dot(p)), people.length > 6 ? h('span', { class: 'more' }, `+${people.length - 6}`) : null);

function art(song, cls = '') {
  const n = [...song.title].reduce((a, c) => a + c.charCodeAt(0), 0) % 8;
  const tile = h('span', { class: `art c${n} ${cls}`, 'aria-hidden': 'true' }, [...song.title][0]);
  if (song.art) {
    const img = h('img', { src: song.art, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => img.remove()); tile.append(img);
  }
  return tile;
}

// ---------- bottom sheet
let sheetDraw = null;
function openSheet(title, draw, live = false) {
  sheetDraw = () => {
    const body = draw();
    if (!body) return closeSheet();
    $sheet.replaceChildren(h('div', { class: 'sheet-head' }, h('h2', { id: 'sheet-title' }, title), btn('Close', closeSheet, 'quiet')), h('div', { class: 'sheet-body' }, body));
  };
  $sheet.live = live; sheetDraw();
  if (sheetDraw && !$sheet.open) $sheet.showModal();
  $sheet.scrollTop = 0;
}
function closeSheet() { sheetDraw = null; stopPreview(); if ($sheet.open) $sheet.close(); }
$sheet.addEventListener('close', () => { sheetDraw = null; stopPreview(); });
$sheet.addEventListener('click', (e) => { if (e.target === $sheet) closeSheet(); });

function ask(title, text, yes, act, danger) {
  openSheet(title, () => [h('p', {}, text), h('div', { class: 'stack' }, btn(yes, () => { closeSheet(); act(); }, danger ? 'danger' : 'main'), btn('Never mind', closeSheet))]);
}

// ---------- 30 second previews
const audio = new Audio(); let playing = '';
function stopPreview() { audio.pause(); playing = ''; document.querySelectorAll('[data-play]').forEach((b) => { b.textContent = 'Play a clip'; }); }
function playButton(song) {
  if (!song.preview) return null;
  const b = btn('Play a clip', () => {
    if (playing === song.preview) return stopPreview();
    stopPreview(); audio.src = song.preview; playing = song.preview; b.textContent = 'Stop';
    audio.play().catch(() => { stopPreview(); toast('That clip won\'t play here.'); });
  }, '', { 'data-play': true });
  return b;
}
audio.addEventListener('ended', stopPreview);

// ---------- where am I
let place = { at: 'home' };
let queue = null; // the catch-up run
const leave = () => { if (place.since && store.s.rooms[place.id]) store.look(place.id, place.at === 'mix' ? place.mix : ''); };
function go(next) { leave(); place = arrive(next); history.pushState(next, ''); draw(); window.scrollTo(0, 0); $app.focus({ preventScroll: true }); }
window.addEventListener('popstate', (e) => { closeSheet(); leave(); place = e.state || { at: 'home' }; draw(); });

/** Remembers what was new on arrival, then marks the place as looked at. */
function arrive(next) {
  if (!store.s.rooms[next.id] || next.since) return next;
  if (next.at === 'crew') { const p = { ...next, since: store.since(next.id) }; store.look(next.id); return p; }
  if (next.at === 'mix') { const p = { ...next, since: store.since(next.id, next.mix) }; store.look(next.id, next.mix); return p; }
  return next;
}

function draw() {
  const screen = !store.s.profile ? hello : { home, crew, mix, catchup, first, keep: keepScreen, me: meScreen }[place.at] || home;
  const kids = screen();
  if (!kids) { place = { at: 'home' }; return draw(); }
  $app.replaceChildren(...[COPY ? h('p', { class: 'note', id: 'copy' }, `Test copy ${VERSION}, build 2. Not the real app.`) : null, browserWarning(), ...[kids].flat(Infinity)].filter(Boolean));
}
let drawSoon;
store.onChange = () => {
  cancelAnimationFrame(drawSoon);
  drawSoon = requestAnimationFrame(() => {
    if (restoring && store.s.profile) { restoring = false; closeSheet(); toast('You\'re back.'); }
    if (!$app.contains(document.activeElement) || !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) draw();
    if ($sheet.open && $sheet.live) sheetDraw?.();
  });
};
let restoring = false;

const top = (title, back, right) => h('header', { class: 'top' }, back ? btn('Back', () => history.state && place.at !== 'home' ? go(back) : go({ at: 'home' }), 'quiet') : null, h('span', { class: 'grow' }), right);

function browserWarning() {
  if (!/Instagram|FBAN|FBAV|Snapchat|musical_ly|Bytedance/i.test(navigator.userAgent)) return null;
  return h('aside', { class: 'warn' }, h('p', {}, 'You\'re inside another app\'s browser. Open this in Safari or Chrome, or your crews may be gone next time.'), btn('Copy link', () => copy(pendingJoin ? joinUrl(pendingJoin.key, pendingJoin.name) : base(), 'Copied. Paste it in Safari or Chrome.')));
}

const syncLine = () => {
  const text = { saved: null, saving: 'Sending your changes…', offline: 'No connection. Your changes are saved here and will send later.', stuck: 'Friends can\'t get your latest changes yet. They\'re saved here and will be sent again.', full: 'This phone is out of storage. New changes won\'t be kept.' }[store.syncState()];
  return text ? h('p', { class: 'sync', role: 'status' }, text) : null;
};

// ---------- joining
let pendingJoin = null;
/** For news: says where to look, but can't let anyone in. */
const seeUrl = (room, mix) => `${base()}#see=${room}.${mix}`;
const joinUrl = (key, name) => `${base()}#join=${b64(key)}.${encodeURIComponent(name)}`;
function readHash() {
  const m = location.hash;
  if (!m) return;
  history.replaceState(history.state, '', location.pathname + location.search);
  try {
    if (m.startsWith('#join=')) {
      const [k, n = ''] = m.slice(6).split('.');
      const key = unb64(k);
      if (!/^[0-9a-f]{64}$/.test(key)) throw 0;
      pendingJoin = { key, name: decodeURIComponent(n).slice(0, 40) || 'Crew' };
      if (store.s.profile) offerJoin();
    } else if (m.startsWith('#see=')) {
      const [id, mix] = m.slice(5).split('.');
      if (store.s.profile && store.s.rooms[id] && !store.s.rooms[id].left) place = arrive({ at: 'mix', id, mix });
      else outsider();
    } else if (m.startsWith('#me=')) offerRestore(m.slice(4));
  } catch { toast('That link is incomplete. Ask for it again.'); }
}
function outsider() {
  openSheet('You\'re not in this crew here', () => [
    h('p', {}, 'If you use Aux Assemble from your home screen, open it there. That\'s where your crews are.'),
    h('p', {}, 'New to this? Ask the friend who sent it for the crew link. This link only points to a mix. It can\'t let anyone in.')]);
}
function offerJoin() {
  const j = pendingJoin;
  ask(`Join ${j.name}?`, 'Everyone in the crew will see your first name and your music app.', 'Join', () => { pendingJoin = null; go({ at: 'crew', id: store.joinCrew(j.key, j.name), fresh: true }); });
}
function offerRestore(code) {
  let sk = ''; try { sk = unb64(code.trim().replace(/^.*#me=/, '')); } catch { /* checked below */ }
  if (store.s.profile && store.s.sk === sk) return toast('You\'re already set up here.');
  if (!/^[0-9a-f]{64}$/.test(sk)) return toast('That link is incomplete. Copy it again on your other phone.');
  const run = () => {
    store.restore(sk); restoring = true;
    openSheet('Getting your crews', () => [h('p', {}, 'This takes a few seconds. Keep this page open.'), h('p', {}, 'Still waiting after a minute? Check your connection, then open the link again.')]);
  };
  if (store.s.profile && store.s.sk !== sk) ask('Replace who you are here?', `This browser is set up as ${store.s.profile.name}. Opening this link swaps it. Copy your own move link first if you want to come back.`, 'Replace', run, true);
  else run();
}

function profileForm(save, label) {
  const p = store.s.profile || { name: '', svc: '', color: Math.floor(Math.random() * 8) };
  const name = h('input', { id: 'name', maxlength: 24, autocomplete: 'given-name', placeholder: 'First name or nickname', value: p.name, required: true });
  const pick = (id, items, on) => h('div', { class: id }, items.map(([v, text, cls]) => h('label', { class: cls || '' }, h('input', { type: 'radio', name: id, value: v, checked: String(v) === String(on), required: true }), h('span', {}, text))));
  return h('form', { class: 'stack form', onsubmit: (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (!name.value.trim()) return name.focus();
    save({ name: name.value.trim(), svc: f.get('svc'), color: Number(f.get('color')) });
  } },
  h('label', { for: 'name' }, 'What do friends call you?'), name,
  h('fieldset', {}, h('legend', {}, 'Where do you play music?'), pick('svc', Object.entries(core.SERVICES).map(([k, s]) => [k, s.name]), p.svc)),
  h('fieldset', {}, h('legend', {}, 'Pick your cable color'), pick('color', COLORS.map((c, i) => [i, c, `c${i}`]), p.color)),
  h('button', { class: 'btn main', type: 'submit' }, label));
}

function hello() {
  const back = installed() && !pendingJoin;
  return [
    h('section', { class: 'hello' }, bigCable(),
      h('h1', {}, pendingJoin ? `Join ${pendingJoin.name}` : 'One playlist. Every music app.'),
      h('p', { class: 'lead' }, pendingJoin ? 'Your friends share a playlist here. You play it in whatever app you already use.' : 'Make mixes with friends, even when you all use different music apps. No sign-up.')),
    back ? h('section', { class: 'catch' }, h('h2', {}, 'Already have crews?'), h('p', {}, 'Paste the move link you copied, and they\'ll appear here.'), btn('Paste my move link', pasteRestore, 'main')) : null,
    profileForm((p) => {
      store.signUp(p);
      if (pendingJoin) { const j = pendingJoin; pendingJoin = null; go({ at: 'crew', id: store.joinCrew(j.key, j.name), fresh: true }); } else go({ at: 'first' });
    }, pendingJoin ? 'Join the crew' : 'Get started'),
    back ? null : h('p', { class: 'center' }, btn('I already use this on another phone', pasteRestore, 'quiet')),
  ];
}
/** First time in: one name, and there's a list ready to send to a friend. */
function first() {
  const name = h('input', { id: 'first', maxlength: 50, placeholder: 'Songs for the bus', autocomplete: 'off' });
  return [h('h1', {}, 'Name your first playlist'), h('p', { class: 'lead' }, 'Next you\'ll send it to a friend.'),
    h('form', { class: 'stack form', onsubmit: (e) => {
      e.preventDefault();
      if (!name.value.trim()) return name.focus();
      const id = store.startCrew(`${store.s.profile.name}'s crew`);
      go({ at: 'mix', id, mix: store.startMix(id, name.value.trim(), false) });
    } }, h('label', { for: 'first' }, 'Playlist name'), name, h('button', { class: 'btn main', type: 'submit' }, 'Make it')),
    h('p', { class: 'center' }, btn('I\'m waiting for a friend\'s link', () => go({ at: 'home' }), 'quiet'))];
}

// ---------- not losing your crews
const copyMove = async () => {
  if (DEMO) return toast('In the real app this copies your private link.');
  await copy(`${base()}#me=${b64(store.s.sk)}`, 'Copied. Paste it in your notes.'); store.markSaved();
};
function keepNudge() {
  if (DEMO || !store.crewIds().length || (store.s.saved && (!phone || installed()))) return null;
  return h('section', { class: 'catch' }, h('h2', {}, 'Don\'t lose your crews'),
    h('p', {}, iphone ? 'Safari can wipe them if you don\'t open this for a week. Two quick steps stop that.' : 'They live in this browser only. Keep a way back in.'),
    btn('Keep them safe', () => go({ at: 'keep' }), 'main'));
}
function keepScreen() {
  const add = iphone
    ? [h('p', {}, 'In Safari, press the share button, then Add to Home Screen.'), h('p', {}, 'Open Aux Assemble from the new icon. It starts empty. Press Paste my move link, and your crews come back.')]
    : [h('p', {}, 'Then it opens like any other app.'), installAsk ? btn('Add to home screen', async () => { installAsk.prompt(); await installAsk.userChoice; installAsk = null; draw(); }) : h('p', {}, 'In your browser\'s menu, press Add to Home screen or Install.')];
  return [top('', { at: 'home' }), h('h1', {}, 'Keep your crews safe'),
    h('section', {}, h('h2', {}, 'First, copy your move link'), h('p', {}, 'Paste it somewhere only you can see, like your notes. Anyone who has it can act as you.'), btn(store.s.saved ? 'Copy it again' : 'Copy my move link', copyMove, store.s.saved ? 'wide' : 'main wide')),
    installed() ? h('section', {}, h('p', {}, 'You\'re already using it from your home screen.')) : h('section', {}, h('h2', {}, 'Then add it to your home screen'), add)];
}

const newsLine = (c, n) => {
  const name = c.people[n.who]?.name || 'Someone';
  if (n.kind === 'joined') return [`${new Intl.ListFormat('en').format(n.names)} joined`];
  if (n.kind === 'back') return [`${name} is back on a new phone`];
  if (n.kind === 'deleted') return [`${name} deleted ${n.mix.name}`];
  const by = n.mix.guess ? [] : [...new Set(n.songs.map((s) => c.people[s.by]?.name || 'Someone'))];
  return [`${by.length === 1 ? `${by[0]} added ` : ''}${plural(n.songs.length, by.length === 1 ? 'song' : 'new song')} ${by.length === 1 ? 'to' : 'in'} ${n.mix.name}`];
};
function newsBox(items) {
  if (!items.length) return null;
  return h('section', { class: 'news' }, h('h2', {}, 'New since you last looked'), h('ul', {}, items.slice(0, 8).map(([c, n, where]) => h('li', {},
    n.kind === 'songs' ? h('button', { type: 'button', onclick: () => go({ at: 'mix', id: c.id, mix: n.mix.id }) }, newsLine(c, n), where ? h('small', {}, c.name) : null)
      : n.kind === 'deleted' ? h('div', { class: 'undo' }, h('span', {}, newsLine(c, n), where ? h('small', {}, c.name) : null), btn('Bring it back', () => { store.editMix(c.id, n.mix.id, {}); toast(`${n.mix.name} is back.`); }))
        : h('button', { type: 'button', onclick: () => go({ at: 'crew', id: c.id }) }, newsLine(c, n), where ? h('small', {}, c.name) : null)))));
}

function pasteRestore() {
  const i = h('input', { id: 'move', placeholder: 'Paste your move link', autocomplete: 'off' });
  openSheet('Move to this phone', () => [h('p', {}, 'On your other phone, open You, then copy your move link. Paste it here.'), h('div', { class: 'stack form' }, h('label', { for: 'move' }, 'Move link'), i, btn('Bring me back', () => offerRestore(i.value), 'main'))]);
}

const NS = 'http://www.w3.org/2000/svg';
function svg(cls, box, paths) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', cls); s.setAttribute('viewBox', box); s.setAttribute('preserveAspectRatio', 'none'); s.setAttribute('aria-hidden', 'true');
  for (const [d, c] of paths) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('class', c); s.append(p); }
  return s;
}
const bigCable = () => { const s = svg('big-cable', '0 0 360 150', [['M-10 40 C60 40 60 120 120 110 S150 10 200 30 S230 130 290 90', 'wire c1'], ['M-10 100 C70 100 60 20 130 40 S190 140 235 110 S260 50 290 90', 'wire c0'], ['M286 90 h22', 'plug-body'], ['M306 90 h40', 'plug-tip'], ['M322 82 v16 M334 82 v16', 'plug-ring']]); s.setAttribute('preserveAspectRatio', 'xMidYMid meet'); return s; };

// ---------- home
function home() {
  const crews = store.crews();
  const invites = store.invites();
  return [
    top('', null, btn(['You ', dot(store.s.profile)], () => go({ at: 'me' }), 'quiet you')),
    h('h1', {}, 'Your crews'), syncLine(),
    DEMO ? h('p', { class: 'note' }, 'This is a try-out with pretend friends. Nothing you do here is saved or sent.') : null,
    keepNudge(), newsBox(crews.flatMap((c) => store.news(c.id).map((n) => [c, n, true])).sort((a, b) => b[1].at - a[1].at)),
    invites.map((i) => h('section', { class: `invite c${i.from.color}` },
      h('p', {}, `${i.from.name} wants you in `, h('strong', {}, i.name), i.prev && store.s.rooms[i.prev] ? '. It replaces the crew you share now.' : ''),
      h('div', { class: 'row' }, btn('Join', () => go({ at: 'crew', id: store.accept(i) }), 'main'), btn('No thanks', () => store.decline(i.id))))),
    crews.length ? h('ul', { class: 'crews' }, crews.map((c) => {
      const waiting = c.mixes.reduce((n, m) => n + store.todo(c.id, m.id).length, 0);
      return h('li', {}, h('button', { type: 'button', class: 'crew', onclick: () => go({ at: 'crew', id: c.id }) },
        h('span', { class: 'crew-name' }, c.name), dots(Object.values(c.people)),
        h('span', { class: 'sub' }, c.mixes.length ? plural(c.mixes.length, 'mix', 'mixes') : 'No mixes yet', waiting ? `, ${plural(waiting, 'song')} to grab` : '')));
    })) : h('p', { class: 'empty' }, 'A crew is you plus any friends you want. Make as many as you like: the whole group, just two of you, or everyone except the one whose birthday it is.'),
    btn('Start a crew', newCrew, 'main wide'),
  ];
}

function newCrew() {
  const friends = store.friends();
  const name = h('input', { id: 'crew', maxlength: 40, placeholder: 'Bus crew', autocomplete: 'off' });
  const picks = friends.map((p) => h('label', { class: 'pick' }, h('input', { type: 'checkbox', value: p.pk }), dot(p), h('span', {}, p.name)));
  openSheet('Start a crew', () => [h('form', { class: 'stack form', onsubmit: (e) => {
    e.preventDefault();
    if (!name.value.trim()) return name.focus();
    const who = [...e.target.querySelectorAll('input:checked')].map((x) => x.value);
    const id = store.startCrew(name.value.trim(), who);
    closeSheet(); go({ at: 'crew', id });
    if (who.length) toast(`Invited ${plural(who.length, 'friend')}. They'll see it here.`);
  } },
  h('label', { for: 'crew' }, 'Crew name'), name,
  friends.length ? h('fieldset', {}, h('legend', {}, 'Who\'s in?'), picks) : null,
  h('p', { class: 'hint' }, friends.length ? 'Someone not listed? Send them the crew link next.' : 'Next you\'ll get a link to send your friends.'),
  h('button', { class: 'btn main', type: 'submit' }, 'Start crew'))]);
}

// ---------- crew
function crew() {
  if (!store.s.rooms[place.id] || store.s.rooms[place.id].left) return null;
  const c = store.crew(place.id);
  if (place.fresh && c.mixes.length === 1) { place = arrive({ at: 'mix', id: c.id, mix: c.mixes[0].id }); history.replaceState(place, ''); return mix(); }
  const people = Object.values(c.people);
  return [
    top('', { at: 'home' }, btn('Crew settings', () => crewSettings(c.id), 'quiet')),
    h('h1', {}, c.name), syncLine(), twinBox(c), newsBox(store.news(c.id, place.since).filter((n) => n.kind !== 'songs').map((n) => [c, n, false])),
    h('ul', { class: 'people' }, people.map((p) => h('li', {}, dot(p, true), h('span', {}, p.pk === store.me ? 'You' : p.name, h('small', {}, svcName(p.svc)))))),
    btn('Send the crew link', () => shareCrew(c), 'wide'),
    h('h2', {}, 'Mixes'),
    c.mixes.length ? h('ul', { class: 'mixes' }, c.mixes.map((m) => {
      const v = store.mix(c.id, m.id); const n = v.songs.filter((s) => !s.got[store.me]).length;
      return h('li', {}, h('button', { type: 'button', class: 'mixrow', onclick: () => go({ at: 'mix', id: c.id, mix: m.id }) },
        stripes(v.songs, m.guess, c), h('span', {}, h('span', { class: 'mix-name' }, m.name), h('span', { class: 'sub' }, plural(v.songs.length, 'song'), n ? `, ${n} to grab` : v.songs.length ? ', all caught up' : ''))));
    })) : h('p', { class: 'empty' }, 'No mixes yet. Name one after a mood, a place or an inside joke.'),
    btn('New mix', () => newMix(c.id), 'main wide'),
  ];
}
const stripes = (songs, guess, c) => h('span', { class: 'stripes', 'aria-hidden': 'true' }, songs.length ? songs.slice(0, 8).map((s) => h('i', { class: hidden(s, guess) ? 'cx' : `c${c.people[s.by]?.color ?? 0}` })) : h('i', { class: 'cx' }));
const shareCrew = (c) => (DEMO ? toast('In the real app this shares a link to your group chat.') : share(`Join ${c.name} and add songs from any music app:`, joinUrl(store.s.rooms[c.id].key, c.name)));

function twinBox(c) {
  const t = store.twin(c.id);
  if (!t) return null;
  return h('section', { class: 'catch' }, h('h2', {}, `There's already a ${t.name} here`), h('p', {}, 'If that\'s you from another phone, you can pick up where you left off. The crew will see that you\'re back.'),
    h('div', { class: 'stack' }, btn('That\'s me', () => { store.claim(c.id, t.pk); toast('Welcome back.'); }, 'main'), btn('Different person', () => store.decline(`twin ${c.id}`))));
}

function newMix(room) {
  const name = h('input', { id: 'mix', maxlength: 50, placeholder: '7am survival', autocomplete: 'off' });
  const guess = h('input', { type: 'checkbox' });
  openSheet('New mix', () => [h('form', { class: 'stack form', onsubmit: (e) => {
    e.preventDefault();
    if (!name.value.trim()) return name.focus();
    const id = store.startMix(room, name.value.trim(), guess.checked);
    closeSheet(); go({ at: 'mix', id: room, mix: id });
  } }, h('label', { for: 'mix' }, 'Mix name'), name,
  Object.keys(store.crew(room).people).length > 2 ? h('label', { class: 'pick tall' }, guess, h('span', {}, 'Guess who', h('small', {}, 'Hides who added each song until you guess.'))) : null,
  h('button', { class: 'btn main', type: 'submit' }, 'Make mix'))]);
}

function crewSettings(room) {
  const c = store.crew(room);
  const others = Object.values(c.people).filter((p) => p.pk !== store.me);
  const name = h('input', { id: 'rename', maxlength: 40, value: c.name });
  openSheet('Crew settings', () => [
    h('form', { class: 'stack form', onsubmit: (e) => { e.preventDefault(); if (name.value.trim()) { store.renameCrew(room, name.value.trim()); closeSheet(); } } },
      h('label', { for: 'rename' }, 'Crew name'), name, h('button', { class: 'btn', type: 'submit' }, 'Save name')),
    others.length ? h('section', {}, h('h3', {}, 'Remove someone'), h('p', {}, 'This moves everyone else to a new, locked crew with the same mixes. The person keeps what they can see now, and nothing new.'),
      h('div', { class: 'stack' }, others.map((p) => btn(`Remove ${p.name}`, () => ask(`Remove ${p.name}?`, `Everyone else gets an invite to the new crew. ${p.name} doesn't.`, `Remove ${p.name}`, () => attempt(() => { const id = store.restartWithout(room, [p.pk]); go({ at: 'crew', id }); toast('New crew made. Everyone else is invited.'); }), true))))) : null,
    c.deleted.length ? h('section', {}, h('h3', {}, 'Deleted mixes'), h('div', { class: 'stack' }, c.deleted.map((m) => btn(`Bring back ${m.name}`, () => { store.editMix(room, m.id, {}); closeSheet(); toast(`${m.name} is back.`); })))) : null,
    h('section', {}, h('h3', {}, 'Leave'), btn('Leave this crew', () => ask(`Leave ${c.name}?`, 'Songs you added stay. You\'d need the link to come back.', 'Leave crew', () => { store.leaveCrew(room); go({ at: 'home' }); }, true), 'danger')),
  ]);
}

// ---------- mix
const hidden = (s, guess) => guess && s.by !== store.me && !s.guess[store.me];

function mix() {
  if (!store.s.rooms[place.id] || store.s.rooms[place.id].left) return null;
  const c = store.crew(place.id); const m = c.mixes.find((x) => x.id === place.mix);
  if (!m) return null;
  const v = store.mix(c.id, m.id);
  const who = (pk) => c.people[pk];
  return [
    top('', { at: 'crew', id: c.id }, btn('Mix settings', () => mixSettings(c.id, m.id), 'quiet')),
    h('h1', {}, m.name), h('p', { class: 'under' }, c.name, ' ', dots(Object.values(c.people))), syncLine(), twinBox(c),
    takeOutBox(c, m),
    catchupBox(c, m, v),
    m.guess ? scoreLine(c, v.songs) : null,
    h('div', { class: 'cable' },
      h('button', { type: 'button', class: 'jack', onclick: () => addSong(c.id, m.id) },
        svg('jack-art', '0 0 64 72', [['M32 0 v26', 'plug-tip'], ['M24 9 h16 M24 17 h16', 'plug-ring'], ['M32 26 v24', 'plug-body'], ['M32 48 v24', `wire ${v.songs.length ? wireOf(v.songs[0], m, c) : `c${store.s.profile.color}`}`]]),
        h('span', {}, 'Add a song')),
      v.songs.length ? h('ol', {}, v.songs.map((s, i) => songRow(c, m, s, i, who, i === v.songs.length - 1))) : h('p', { class: 'empty' }, 'Nothing plugged in yet. Add the first song and send the mix to your crew.')),
    Object.keys(c.people).length < 2 ? btn('Send a friend the link', () => shareCrew(c), 'wide')
      : v.songs.length ? btn('Tell the group chat', () => (DEMO ? toast('In the real app this shares to your group chat.') : share(`New songs in ${m.name} on Aux Assemble:`, seeUrl(c.id, m.id))), 'wide') : null,
  ];
}
function takeOutBox(c, m) {
  const list = store.takeOut(c.id, m.id);
  if (!list.length) return null;
  return h('section', { class: 'catch' }, h('h2', {}, `${plural(list.length, 'song')} to take out`), h('p', {}, `The crew removed ${list.length === 1 ? 'this' : 'these'}. Delete ${list.length === 1 ? 'it' : 'them'} from your ${svcName(mySvc())} playlist too.`),
    h('ul', { class: 'outs' }, list.map((s) => h('li', {}, h('span', {}, s.title, h('small', {}, s.artist)), btn('Done', () => attempt(() => store.put(c.id, m.id, 'got', s.id, { v: 0 })), '', { 'aria-label': `Done with ${s.title}` })))));
}
const wireOf = (s, m, c) => (hidden(s, m.guess) ? 'cx' : `c${c.people[s.by]?.color ?? 0}`);

function songRow(c, m, s, i, who, last) {
  const swing = i % 2 ? 'M32 0 C32 30 14 30 14 50 S32 70 32 100' : 'M32 0 C32 30 50 30 50 50 S32 70 32 100';
  const by = hidden(s, m.guess) ? 'Who added this?' : s.by === store.me ? 'You' : who(s.by)?.name || 'Someone who left';
  const tally = Object.values(s.react);
  return h('li', {}, h('button', { type: 'button', class: 'song', onclick: () => songSheet(c.id, m.id, s.id) },
    svg('run', '0 0 64 100', [[last ? swing.split(' S')[0] : swing, `wire ${wireOf(s, m, c)}`]]),
    art(s), h('span', { class: 'words' }, h('span', { class: 'title' }, s.title), h('span', { class: 'artist' }, s.artist),
      h('span', { class: 'by' }, by, s.note ? h('q', {}, s.note) : null),
      tally.length ? h('span', { class: 'tally' }, tally.join(' ')) : null),
    s.got[store.me] ? h('span', { class: 'got' }, 'Got it') : place.since && s.by !== store.me && s.at > place.since ? h('span', { class: 'got fresh' }, 'New') : null));
}

function scoreLine(c, songs) {
  const list = Object.entries(core.guessScores(songs)).filter(([pk]) => c.people[pk]).sort((a, b) => b[1].right - a[1].right);
  return h('section', { class: 'scores' }, h('h2', {}, 'Guess who'), list.length ? h('ul', {}, list.map(([pk, x]) => h('li', {}, dot(c.people[pk]), ` ${pk === store.me ? 'You' : c.people[pk].name}: ${x.right} of ${x.total}`))) : h('p', {}, 'Tap a song to guess who added it.'));
}

function catchupBox(c, m, v) {
  if (!v.songs.length) return null;
  const svc = mySvc(); const keep = v.keepers[svc];
  const mineToDo = v.songs.filter((s) => !s.got[store.me]).length;
  if (keep && keep.pk !== store.me && c.people[keep.pk]) {
    const behind = v.songs.filter((s) => !s.got[keep.pk]).length;
    const n = c.people[keep.pk].name;
    return h('section', { class: 'catch' }, h('h2', {}, `${n} keeps this in ${svcName(svc)}`), h('p', {}, behind ? `${n} has ${plural(behind, 'song')} left to add. Save the playlist once and it stays current.` : 'It has every song. Save the playlist once and it stays current.'),
      link(`Open ${n}'s playlist`, keep.url, 'main'), mineToDo ? btn('Build my own copy instead', () => startCatchup(c, m), 'quiet') : null);
  }
  if (!mineToDo) {
    return h('section', { class: 'catch done' }, h('h2', {}, 'You have every song'),
      keep ? h('p', {}, `Friends on ${svcName(svc)} are following your playlist.`)
        : [h('p', {}, `Other friends on ${svcName(svc)}? Share your playlist so they don't have to add songs one at a time.`), btn('Share my playlist', () => keeperSheet(c.id, m.id))]);
  }
  return h('section', { class: 'catch' }, h('h2', {}, `${plural(mineToDo, 'song')} to grab`), h('p', {}, `Add them to your own playlist in ${svcName(svc)}. It takes a few taps per song.`), btn('Start grabbing', () => startCatchup(c, m), 'main'));
}

const OPEN_HOW = {
  apple: 'In Apple Music, press the three dots, then Add to a Playlist.',
  amazon: 'In Amazon Music, press the three dots, then Add to Playlist.',
  spotify: 'In Spotify, press the plus or the three dots, then add it to your playlist.',
  youtube: 'In YouTube Music, press the three dots, then Save to playlist.',
};
/** The button for one song. A search link copies the name too, since a music app may open without searching. */
const looked = new Set();
function openIn(room, id, s) {
  const svc = mySvc(); const l = core.songLink(svc, s); const key = `${room}|${id}|${s.id}`;
  if (!l.exact && svc === 'apple' && !DEMO && !looked.has(key)) {
    looked.add(key);
    exactApple(s).then((url) => { if (url) store.put(room, id, 'links', `${s.id}|apple`, { url }); }).catch(() => looked.delete(key));
  }
  const name = `${s.title} ${s.artist}`;
  return { exact: l.exact, button: link(l.exact ? `Open in ${svcName(svc)}` : `Find in ${svcName(svc)}`, l.url, 'main', l.exact ? undefined : () => { navigator.clipboard?.writeText(name).catch(() => {}); }),
    hint: l.exact ? '' : `This also copies the song name. If ${svcName(svc)} opens without searching, press Search and paste.` };
}
function startCatchup(c, m) {
  queue = store.todo(c.id, m.id).reverse().map((s) => s.id);
  go({ at: 'catchup', id: c.id, mix: m.id, n: 0 });
}
function catchup() {
  const c = store.s.rooms[place.id] && store.crew(place.id); const m = c?.mixes.find((x) => x.id === place.mix);
  if (!m || !queue) return null;
  const back = { at: 'mix', id: place.id, mix: place.mix };
  const songs = Object.fromEntries(store.mix(c.id, m.id).songs.map((s) => [s.id, s]));
  while (place.n < queue.length && !songs[queue[place.n]]) place.n += 1;
  const s = songs[queue[place.n]];
  if (!s) {
    const left = store.todo(c.id, m.id).length;
    return [top('', back), h('section', { class: 'finish' }, h('h1', {}, left ? 'End of the line' : 'All caught up'), h('p', { class: 'lead' }, left ? `You skipped ${plural(left, 'song')}. They'll wait for you.` : `${m.name} is all in your ${svcName(mySvc())}.`), btn('Back to the mix', () => go(back), 'main wide'))];
  }
  const l = openIn(c.id, m.id, s);
  const next = () => { place = { ...place, n: place.n + 1 }; history.replaceState(place, ''); draw(); window.scrollTo(0, 0); };
  return [
    top('', back, h('span', { class: 'count' }, `${place.n + 1} of ${queue.length}`)),
    h('section', { class: 'grab' }, art(s, 'huge'), h('h1', {}, s.title), h('p', { class: 'lead' }, s.artist),
      s.note ? h('q', {}, s.note) : null,
      h('div', { class: 'stack' }, l.button,
        btn('Got it, next', () => { attempt(() => store.put(c.id, m.id, 'got', s.id, { v: 1 })); next(); }), btn('Skip for now', next, 'quiet')),
      l.hint ? h('p', { class: 'hint' }, l.hint) : null, h('p', { class: 'hint' }, OPEN_HOW[mySvc()])),
  ];
}

function keeperSheet(room, id) {
  const svc = mySvc(); const i = h('input', { id: 'keep', placeholder: 'Paste the link', autocomplete: 'off', inputmode: 'url' });
  openSheet('Share my playlist', () => [h('p', {}, `In ${svcName(svc)}, open your playlist and copy its share link. Friends on ${svcName(svc)} will follow it, and you keep it up to date.`),
    h('form', { class: 'stack form', onsubmit: (e) => {
      e.preventDefault(); const url = core.serviceUrl(svc, i.value);
      if (!url) return toast(`That link isn\'t from ${svcName(svc)}.`);
      attempt(() => store.put(room, id, 'keep', svc, { url })); closeSheet(); toast('Shared with your crew.');
    } }, h('label', { for: 'keep' }, `${svcName(svc)} playlist link`), i, h('button', { class: 'btn main', type: 'submit' }, 'Share it'))]);
}

function songSheet(room, id, sid) {
  const get = () => store.mix(room, id).songs.find((x) => x.id === sid);
  const s0 = get(); if (!s0) return;
  openSheet(s0.title, () => {
    const s = get(); const c = store.crew(room); const m = c.mixes.find((x) => x.id === id);
    if (!s || !m) return null;
    const l = openIn(room, id, s); const me = store.me;
    const put = (f, v) => attempt(() => store.put(room, id, f, sid, { v }));
    const secret = hidden(s, m.guess);
    const got = Object.keys(s.got).map((pk) => c.people[pk]).filter(Boolean);
    const mine = s.guess[me];
    const adder = s.by === me ? 'you' : c.people[s.by]?.name || 'someone who left';
    return [
      h('div', { class: 'song-top' }, art(s, 'large'), h('div', {}, h('p', { class: 'lead' }, s.artist), secret ? null : h('p', {}, `Added by ${adder}`), s.note ? h('q', {}, s.note) : null)),
      secret ? h('section', {}, h('h3', {}, 'Who added this?'), h('div', { class: 'row' }, Object.values(c.people).filter((p) => p.pk !== me).map((p) => btn([dot(p), ` ${p.name}`], () => { put('guess', p.pk); toast(p.pk === s.by ? `Yes, it was ${p.name}.` : `Nope. It was ${c.people[s.by]?.name || 'someone who left'}.`); })))) : null,
      m.guess && mine ? h('p', { class: 'hint' }, mine === s.by ? 'You guessed right.' : `You guessed ${c.people[mine]?.name || 'someone else'}.`) : null,
      h('div', { class: 'stack' }, l.button, l.hint ? h('p', { class: 'hint' }, l.hint) : null,
        btn(s.got[me] ? 'Take back "Got it"' : 'Got it', () => put('got', s.got[me] ? 0 : 1)), playButton(s)),
      s.preview ? h('p', { class: 'hint' }, 'Clip provided courtesy of iTunes. ', s.links.apple ? h('a', { href: s.links.apple, target: '_blank', rel: 'noopener noreferrer' }, 'Get it on Apple Music') : null) : null,
      h('section', {}, h('h3', {}, 'React'), h('div', { class: 'reacts' }, core.REACTIONS.map((r) => {
        const n = Object.values(s.react).filter((x) => x === r).length;
        return h('button', { type: 'button', class: 'react', 'aria-pressed': String(s.react[me] === r), 'aria-label': `${r} ${n}`, onclick: () => put('react', s.react[me] === r ? '' : r) }, r, n ? h('b', {}, n) : null);
      }))),
      got.length ? h('section', {}, h('h3', {}, 'Who has it'), h('p', {}, dots(got), ` ${got.map((p) => (p.pk === me ? 'You' : p.name)).join(', ')}`)) : null,
      h('section', {}, h('h3', {}, 'More'), h('div', { class: 'stack' },
        !l.exact ? btn('Paste the exact link', () => exactSheet(room, id, s)) : null,
        btn('Add to another mix', () => copySheet(s)),
        btn('Remove from this mix', () => { attempt(() => store.removeSong(room, id, s)); closeSheet(); toast('Removed for everyone.'); }, 'danger'))),
    ];
  }, true);
}
function exactSheet(room, id, s) {
  const svc = mySvc(); const i = h('input', { id: 'exact', placeholder: 'Paste the link', autocomplete: 'off' });
  openSheet('Paste the exact link', () => [h('p', {}, `Found "${s.title}" in ${svcName(svc)}? Paste its share link once and every friend on ${svcName(svc)} jumps straight to it.`),
    h('form', { class: 'stack form', onsubmit: (e) => {
      e.preventDefault(); const url = core.serviceUrl(svc, i.value);
      if (!url) return toast(`That link isn\'t from ${svcName(svc)}.`);
      attempt(() => store.put(room, id, 'links', `${s.id}|${svc}`, { url })); closeSheet(); toast('Saved for everyone.');
    } }, h('label', { for: 'exact' }, `${svcName(svc)} song link`), i, h('button', { class: 'btn main', type: 'submit' }, 'Save link'))]);
}
function copySheet(s) {
  openSheet('Add to another mix', () => store.crews().map((c) => (c.mixes.length ? h('section', {}, h('h3', {}, c.name), h('div', { class: 'stack' }, c.mixes.map((m) => btn(m.name, () => {
    const r = attempt(() => store.addSong(c.id, m.id, { ...s, note: '' })); closeSheet();
    if (r) toast(r.already ? `Already in ${m.name}.` : `Added to ${m.name}.`);
  })))) : null)));
}

function mixSettings(room, id) {
  const m = store.crew(room).mixes.find((x) => x.id === id);
  const name = h('input', { id: 'mname', maxlength: 50, value: m.name }); const guess = h('input', { type: 'checkbox', checked: m.guess });
  openSheet('Mix settings', () => [
    h('form', { class: 'stack form', onsubmit: (e) => { e.preventDefault(); if (name.value.trim()) { store.editMix(room, id, { name: name.value.trim(), guess: guess.checked }); closeSheet(); } } },
      h('label', { for: 'mname' }, 'Mix name'), name, h('label', { class: 'pick tall' }, guess, h('span', {}, 'Guess who', h('small', {}, 'Hides who added each song until you guess.'))), h('button', { class: 'btn main', type: 'submit' }, 'Save')),
    h('section', {}, h('h3', {}, `Your ${svcName(mySvc())} playlist`), h('div', { class: 'stack' }, btn('Share my playlist', () => keeperSheet(room, id)),
      btn('Copy the song list', () => copy(store.mix(room, id).songs.map((s) => `${s.title}, ${s.artist}`).join('\n'), 'Song list copied.')))),
    h('section', {}, h('h3', {}, 'Delete'), btn('Delete this mix', () => ask(`Delete ${m.name}?`, 'It disappears for the whole crew. Anyone can bring it back from Crew settings.', 'Delete mix', () => { store.editMix(room, id, { gone: true }); go({ at: 'crew', id: room }); }, true), 'danger')),
  ]);
}

// ---------- add a song
function addSong(room, id) {
  const box = h('div', { class: 'results', 'aria-live': 'polite' });
  const input = h('input', { id: 'q', type: 'search', placeholder: 'Song or artist', autocomplete: 'off', enterkeyhint: 'search' });
  let run = 0; let wait;
  const hand = () => btn('Type it in myself', () => byHand(room, id, input.value));
  const source = (list) => (COPY ? [h('p', { class: 'hint', id: 'source' }, `List: ${list.backup ? 'backup' : 'Apple'}. Apple tries: ${list.tries ?? 0}.${list.main ? ` Apple: ${list.main}.` : ''}`)] : []);
  const show = (list) => box.replaceChildren(...source(list), ...(list.backup ? [h('p', { class: 'hint' }, 'Apple\'s list is busy. Check the artist before you pick.')] : []), ...(list.length ? list.map((s) => h('button', { type: 'button', class: 'hit', onclick: () => noteSheet(room, id, s) }, art(s), h('span', { class: 'words' }, h('span', { class: 'title' }, s.title), h('span', { class: 'artist' }, [s.artist, s.album, s.year].filter(Boolean).join(', '))))) : [h('p', {}, 'No match. Check the spelling, or type it in yourself.')]), ...(list.length && !list.backup && !DEMO ? [h('p', { class: 'hint' }, 'Songs and covers from Apple Music.')] : []), hand());
  const find = async () => {
    const q = input.value.trim(); const n = ++run;
    if (q.length < 2) return box.replaceChildren();
    if (/^https?:/i.test(q) && !core.serviceUrl('apple', q)) return box.replaceChildren(h('p', {}, 'Only Apple Music links work here. For other apps, search the song name.'));
    box.replaceChildren(h('p', {}, 'Looking…'));
    try {
      let list;
      if (DEMO) list = await demoSearch(q);
      else { const exact = await lookupLink(q); list = exact ? [exact] : await searchSongs(q); }
      if (n === run) show(list);
    } catch (e) { if (n === run) box.replaceChildren(...(COPY ? [h('p', { class: 'hint', id: 'source' }, `List: none. Apple: ${e.lists?.main || e.why || 'unknown'}, ${e.lists?.tries || 1} tries. Backup: ${e.lists?.backup || 'not asked'}.`)] : []), h('p', {}, 'Search isn\'t answering. Wait a minute and try again, or type the song in yourself.'), hand()); }
  };
  input.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(find, 650); });
  openSheet('Add a song', () => [h('form', { class: 'form stack', onsubmit: (e) => { e.preventDefault(); clearTimeout(wait); find(); } }, h('label', { for: 'q' }, 'Search by name'), input), DEMO ? h('p', { class: 'hint' }, 'The try-out knows 24 songs. Try "killers" or "dreams".') : null, box]);
  input.focus();
}
function byHand(room, id, start) {
  const t = h('input', { id: 't', maxlength: 200, value: start || '' }); const a = h('input', { id: 'a', maxlength: 200 });
  openSheet('Type it in', () => [h('form', { class: 'stack form', onsubmit: (e) => { e.preventDefault(); if (!t.value.trim()) return t.focus(); if (!a.value.trim()) return a.focus(); noteSheet(room, id, { title: t.value.trim(), artist: a.value.trim() }); } },
    h('label', { for: 't' }, 'Song'), t, h('label', { for: 'a' }, 'Artist'), a, h('button', { class: 'btn main', type: 'submit' }, 'Next'))]);
}
function noteSheet(room, id, s) {
  const note = h('input', { id: 'note', maxlength: 140, placeholder: 'this one is yours', autocomplete: 'off' });
  openSheet(s.title, () => [h('div', { class: 'song-top' }, art(s, 'large'), h('p', { class: 'lead' }, s.artist)), playButton(s), s.preview ? h('p', { class: 'hint' }, 'Clip provided courtesy of iTunes. ', h('a', { href: s.links.apple, target: '_blank', rel: 'noopener noreferrer' }, 'Get it on Apple Music')) : null,
    h('form', { class: 'stack form', onsubmit: (e) => {
      e.preventDefault();
      const r = attempt(() => store.addSong(room, id, { ...s, note: note.value.trim() })); closeSheet();
      if (r) toast(r.already ? 'That one\'s already in the mix.' : 'Added.');
    } }, h('label', { for: 'note' }, 'Say something about it (optional)'), note, h('button', { class: 'btn main', type: 'submit' }, 'Add song'))]);
}

// ---------- you
function meScreen() {
  return [
    top('', { at: 'home' }), h('h1', {}, 'You'), syncLine(),
    profileForm((p) => { store.signUp(p); go({ at: 'home' }); toast('Saved.'); }, 'Save'),
    h('section', {}, h('h2', {}, 'Use another phone'), h('p', {}, 'Your crews live on this phone, with no password. Copy your move link and keep it somewhere safe, so a lost phone or a cleared browser doesn\'t lose them. Anyone who has this link can act as you, so don\'t post it.'),
      btn('Copy my move link', copyMove, 'wide'), btn('Add to your home screen', () => go({ at: 'keep' }), 'wide')),
    h('section', {}, h('h2', {}, 'Who can see what'), h('ul', { class: 'facts' },
      h('li', {}, 'Only people with a crew\'s link can see that crew. Anyone they pass it to can join, and the crew sees who joined.'), h('li', {}, 'Strangers can\'t search for you or message you.'),
      h('li', {}, 'Crews are scrambled before they leave your phone. The public servers that pass them along can\'t read them.'),
      h('li', {}, 'Those servers can see your internet address, like any website you visit.'),
      h('li', {}, 'Song search asks Apple\'s public song list. It gets the words you type, not your name.'),
      h('li', {}, 'No ads and no tracking.'))),
    h('section', {}, h('h2', {}, `Version ${VERSION}`), h('ul', { class: 'facts' }, h('li', {}, 'New: song search shows the album and year.'), h('li', {}, 'Changed: the best known version comes first, and each recording shows once.'), h('li', {}, 'Fixed: song search on iPhone uses the main song list.'))), h('section', {}, h('h2', {}, 'Version 0.2.1'), h('ul', { class: 'facts' }, h('li', {}, 'New: nothing.'), h('li', {}, 'Changed: the app is now called Aux Assemble.'), h('li', {}, 'Fixed: nothing.'))), h('section', {}, h('h2', {}, 'Version 0.2.0'), h('ul', { class: 'facts' }, h('li', {}, 'New: a reminder to keep your crews safe, home screen app, what\'s new since you last looked, songs to take out, bringing back a deleted mix, picking up where you left off after losing a phone.'), h('li', {}, 'Changed: you start with one playlist to send a friend. Group chat messages no longer let people in.'), h('li', {}, 'Fixed: grabbing songs said one tap. It takes a few.'))),
  ];
}

// ---------- go
async function start() {
  if (DEMO) await seedDemo(store, DemoStore, memory);
  history.replaceState(place, '');
  readHash(); draw();
  if (!DEMO) {
    store.connect(); navigator.storage?.persist?.();
    window.addEventListener('hashchange', () => { readHash(); draw(); });
    window.addEventListener('storage', (e) => { if (e.key === STORE_NAME) { store.load(); store.opened.clear(); store.connect(); store.onChange(); } });
    const wake = () => { if (!document.hidden) store.net.wake(); };
    document.addEventListener('visibilitychange', wake); window.addEventListener('online', wake);
  }
}
window.aux = { store, draw };
start();
