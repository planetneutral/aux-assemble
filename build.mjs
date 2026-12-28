import { build } from 'esbuild';
import { readFileSync as read, writeFileSync as write, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
mkdirSync('dist/preview', { recursive: true });
const js = (await build({ entryPoints: ['src/app.js'], bundle: true, minify: true, format: 'iife', target: ['safari16', 'chrome110'], write: false })).outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const font = (n) => read(`node_modules/@fontsource-variable/${n}/files/${n}-latin-wght-normal.woff2`).toString('base64');
const face = (n, name, w) => `@font-face{font-family:"${name} Variable";font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${font(n)}) format("woff2")}`;
const css = face('unbounded', 'Unbounded', '200 900') + face('onest', 'Onest', '100 900') + read('src/style.css', 'utf8');
const icon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#dce8f2"/><path d="M32 6v20" stroke="#8d99ab" stroke-width="9" stroke-linecap="round"/><path d="M26 13h12M26 20h12" stroke="#5d6880" stroke-width="2.5"/><path d="M32 26v16" stroke="#191d4a" stroke-width="20"/><path d="M32 42v24" stroke="#f26a1b" stroke-width="10"/></svg>';
const testRelay = process.env.AUX_TEST_RELAY; // local tests only
const relays = testRelay || 'wss://relay.primal.net wss://relay.ditto.pub wss://relay.coinos.io';
const page = (demo, copy) => {
  const pre = copy ? 'window.AUX_COPY=true;' : demo ? 'window.AUX_DEMO=true;' : testRelay ? `window.AUX_RELAYS=["${testRelay}"];` : '';
  const sha = createHash('sha256').update(pre + js).digest('base64');
  const csp = demo ? '' : `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${sha}'; style-src 'unsafe-inline'; font-src data:; img-src 'self' data: https://*.mzstatic.com; media-src https://*.itunes.apple.com https://*.mzstatic.com; connect-src https://itunes.apple.com https://musicbrainz.org ${relays}; manifest-src 'self'; base-uri 'none'; form-action 'none'">`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">${csp}
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">
<meta name="description" content="Make playlists with friends, whatever music app each of you uses.">
<meta name="theme-color" content="#dce8f2" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#15183c" media="(prefers-color-scheme: dark)">
<title>${copy ? 'Aux TEST' : 'Aux Assemble'}</title>${demo ? '<meta name="claude:search" content="A try-out of Aux Assemble, a shared playlist app for friends who use different music apps. Pretend friends, crews and mixes to tap through, drawn as a colored audio cable linking songs. Also: collaborative playlist, cross-platform playlist.">' : ''}<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(icon)}">
${demo || copy ? '' : '<link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="icon-180.png"><meta name="apple-mobile-web-app-title" content="Aux Assemble">'}
<style>${css}</style></head>
<body><main id="app" tabindex="-1"></main><dialog id="sheet" aria-labelledby="sheet-title"></dialog><div id="toast" role="status" hidden></div>
<script>${pre}${js}</script></body></html>`;
};
if (testRelay) { mkdirSync('dist/test', { recursive: true }); write('dist/test/index.html', page(false)); } else {
  write('dist/index.html', page(false));
  write('dist/preview/index.html', page(true));
  mkdirSync('dist/copy', { recursive: true }); write('dist/copy/index.html', page(false, true)); // for a trial on a real phone
  write('dist/manifest.webmanifest', JSON.stringify({ name: 'Aux Assemble', short_name: 'Aux Assemble', description: 'Make playlists with friends, whatever music app each of you uses.', start_url: './', scope: './', display: 'standalone', background_color: '#dce8f2', theme_color: '#dce8f2', icons: [192, 512].map((n) => ({ src: `icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any maskable' })) }));
  write('dist/icon.svg', icon);
  console.log('built', Math.round(read('dist/index.html').length / 1024), 'KB');
}
