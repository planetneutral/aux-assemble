// Three pretend phones using the real page, a local relay and a stand-in song search.
import { chromium } from 'playwright-core';
import http from 'node:http'; import { readFileSync } from 'node:fs'; import { execSync } from 'node:child_process';
import assert from 'node:assert/strict'; import { startRelay } from './relay.mjs';
const relay = await startRelay();
execSync('node build.mjs', { env: { ...process.env, AUX_TEST_RELAY: relay.url } });
const html = readFileSync('dist/test/index.html');
const web = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(html); }).listen(0); const url = `http://127.0.0.1:${web.address().port}/`;
const b = await chromium.launch({ executablePath: process.env.CHROME || '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const bad = [];
const phone = async (who) => {
  const c = await b.newContext({ viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await c.route(/itunes\.apple\.com/, (r) => { const t = new URL(r.request().url()).searchParams.get('term'); r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { results: t === 'zzz' ? [] : [{ trackName: `${t} song`, artistName: 'Band <b>x</b>', collectionName: 'LP', trackViewUrl: 'https://music.apple.com/us/album/a/1?i=2&uo=4', previewUrl: 'https://audio-ssl.itunes.apple.com/a.m4a' }] } }); });
  const p = await c.newPage(); p.setDefaultTimeout(6000);
  p.on('pageerror', (e) => bad.push(`${who}: ${e.message}`)); p.on('console', (m) => m.type() === 'error' && !/audio|media/i.test(m.text()) && bad.push(`${who}: ${m.text()}`));
  return p;
};
const tap = (p, name, exact = true) => p.getByRole('button', { name, exact }).last().click();
const signup = async (p, name, app) => { await p.getByLabel('What do friends call you?').fill(name); await p.getByRole('radio', { name: app }).check(); };
const sees = (p, t) => p.getByText(t).first().waitFor();
try {
  const sam = await phone('sam'); await sam.goto(url); await signup(sam, 'Sam', 'Apple Music'); await tap(sam, 'Get started');
  await sam.getByLabel('Playlist name').fill('Mornings'); await tap(sam, 'Make it'); await sees(sam, 'Nothing plugged in');
  await sam.evaluate(() => { delete Navigator.prototype.share; }); await tap(sam, 'Back'); await tap(sam, 'Crew settings'); await sam.getByLabel('Crew name').fill('Bus crew'); await tap(sam, 'Save name'); await sam.locator('.mixrow').click(); await tap(sam, 'Send a friend the link'); await sees(sam, 'Copied.');
  const join = (await sam.evaluate(() => navigator.clipboard.readText())).match(/http\S+/)[0];
  let jay = await phone('jay'); const kit = await phone('kit');
  for (const [p, n, a] of [[jay, 'Jay', 'Amazon Music'], [kit, 'Kit', 'Spotify']]) { await p.goto(join); await sees(p, 'Join Bus crew'); assert.ok(!p.url().includes('#')); await signup(p, n, a); await tap(p, 'Join the crew'); await sees(p, 'Nothing plugged in'); }
  await tap(sam, 'Back'); await sees(sam, 'Kit joined'); await sam.locator('.mixrow').click();
  const add = async (p, q, note) => { await tap(p, 'Add a song'); await p.getByLabel('Search by name').fill(q); await p.locator('.hit').first().click(); if (note) await p.getByLabel('Say something').fill(note); await tap(p, 'Add song'); await p.locator('.song', { hasText: `${q} song` }).waitFor(); };
  await add(sam, 'red', 'for Jay');
  await sees(jay, 'red song'); await sees(jay, 'New'); await add(jay, 'blue'); await sees(sam, 'blue song');
  assert.equal(await jay.locator('.song b').count(), 0, 'names are shown as text, never run as page code');
  await tap(jay, 'Start grabbing');
  const href = await jay.locator('a.main').getAttribute('href'); assert.equal(href, 'https://music.amazon.com/search/red%20song%20Band%20%3Cb%3Ex%3C%20b%3E');
  assert.match(await jay.locator('.grab .hint').last().innerText(), /Amazon Music/);
  await tap(jay, 'Got it, next'); await tap(jay, 'Got it, next'); await sees(jay, 'All caught up'); await tap(jay, 'Back to the mix'); await sees(jay, 'You have every song');
  await tap(jay, 'Share my playlist'); await jay.getByLabel('Amazon Music playlist link').fill('https://evil.io/x'); await tap(jay, 'Share it'); await sees(jay, "That link isn't from Amazon Music.");
  await jay.getByLabel('Amazon Music playlist link').fill('https://music.amazon.com/user-playlists/abc'); await tap(jay, 'Share it');
  // group chat message can't let anyone in
  await jay.evaluate(() => { delete Navigator.prototype.share; }); await tap(jay, 'Tell the group chat'); await sees(jay, 'Copied.');
  const news = (await jay.evaluate(() => navigator.clipboard.readText())).match(/http\S+/)[0]; assert.match(news, /#see=/); assert.ok(!news.includes(join.split('#join=')[1].split('.')[0]));
  const out = await phone('stranger'); await out.goto(news); await sees(out, "You're not in this crew here"); await out.context().close();
  // removed song: tell the people who have it
  await sam.locator('.song', { hasText: 'red song' }).click(); await tap(sam, 'Remove from this mix'); await sees(jay, '1 song to take out'); await tap(jay, 'Done with red song'); await jay.getByText('song to take out').waitFor({ state: 'detached' });
  // delete a mix, bring it back
  await kit.goto(url); await kit.locator('.crew').click(); await tap(kit, 'New mix'); await kit.getByLabel('Mix name').fill('Oops'); await tap(kit, 'Make mix'); await tap(kit, 'Mix settings'); await sam.goto(url); await sees(sam, '2 mixes'); await tap(kit, 'Delete this mix'); await tap(kit, 'Delete mix');
  await sees(sam, 'Kit deleted Oops'); await tap(sam, 'Bring it back'); await sees(sam, '2 mixes');
  // Jay loses the phone and comes back with the crew link
  const jayNew = await phone('jay new'); await jayNew.goto(join); await signup(jayNew, 'Jay', 'Amazon Music'); await tap(jayNew, 'Join the crew'); await sees(jayNew, "There's already a Jay here"); await tap(jayNew, "That's me");
  await sam.locator('.crew').click(); await sees(sam, 'Jay is back on a new phone'); assert.equal(await sam.locator('.people li').count(), 3);
  await jayNew.locator('.mixrow', { hasText: 'Mornings' }).click({ timeout: 1500 }).catch(() => {}); await sees(jayNew, 'You have every song'); await jay.context().close(); jay = jayNew; // the old phone is gone
  // new combination, no link
  await jay.goto(url); await tap(jay, 'Start a crew'); await jay.getByLabel('Crew name').fill('Duo'); await jay.locator('dialog .pick', { hasText: 'Kit' }).click(); await tap(jay, 'Start crew');
  await kit.goto(url); await sees(kit, 'Jay wants you in'); await tap(kit, 'Join'); await sees(kit, 'Duo');
  await sam.goto(url); await sees(sam, 'Bus crew'); assert.equal(await sam.getByText('Duo').count(), 0);
  // remove Kit
  await sam.locator('.crew').click(); await tap(sam, 'Crew settings'); await tap(sam, 'Remove Kit'); await tap(sam, 'Remove Kit');
  await sees(jay, 'It replaces the crew').catch(async () => { await jay.goto(url); await sees(jay, 'It replaces the crew'); });
  await jay.locator('.invite').getByRole('button', { name: 'Join' }).click(); await jay.locator('.mixrow', { hasText: 'Mornings' }).click(); await sees(jay, 'You have every song');
  assert.equal(await kit.locator('.invite').count(), 0);
  await jay.goto(url); await sees(jay, 'Duo'); await jay.locator('.sync').waitFor({ state: 'detached' });
  // second phone
  await sam.goto(url); await sam.getByRole('button', { name: /^You/ }).click(); await tap(sam, 'Copy my move link'); await sees(sam, 'Paste it in your notes');
  const move = await sam.evaluate(() => navigator.clipboard.readText()); const sam2 = await phone('sam2'); await sam2.goto(move); await sees(sam2, 'Bus crew');
  // search failure path
  await sam.goto(url); await sam.locator('.crew').click(); await sam.locator('.mixrow', { hasText: 'Mornings' }).click(); await tap(sam, 'Add a song'); await sam.getByLabel('Search by name').fill('zzz'); await sees(sam, 'No match'); await tap(sam, 'Type it in myself'); await sam.getByLabel('Artist').fill('Me'); await tap(sam, 'Next'); await tap(sam, 'Add song'); await sees(sam, 'zzz');
  assert.deepEqual(bad, []); console.log('PHONES OK');
} catch (e) { console.log('FAIL', e.message.slice(0, 900), e.stack.split('\n').find((l) => l.includes('phones.mjs')), bad); process.exitCode = 1;
  let i = 0; for (const c of b.contexts()) for (const p of c.pages()) await p.screenshot({ path: `/tmp/fail${i++}.png` });
} finally { await b.close(); web.close(); relay.close(); }
