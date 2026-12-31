import { hostedScannerModel } from './scanner-assets.js';
import { voiceClips } from './voice-clips.js';

const cacheName = 'leafcheck-care-v103';
const scannerCache = 'leafcheck-scanner-v1';
const root = new URL('./', self.location);
const diaryFiles = ['', 'index.html', 'styles.css', 'care.css', 'care.js', 'care-store.js', 'care-rules.js',
  'care-copy.js', 'care-voice.js', 'care-spoken-values.js', 'care-import.js', 'care.webmanifest', 'favicon.svg',
  'conditions.js', 'scan-catalog.js', 'scanner-catalog.json', 'scanner-match.js', 'farm.jpg', 'farm-tools.jpg', 'farm-lines.svg', 'farm-helpers.png', 'farm-tips.js', 'languages.js', 'regional-copy.js', 'voice-clips.js']
  .map(path => new URL(path, root).href);
const scanFiles = ['scanner.html', 'app.js', 'farm-chat.js', 'farm-chat-copy.js', 'messages.js', 'inference.js', 'scanner-assets.js', 'scan-catalog.js', 'scanner-catalog.json', 'scanner-match.js', 'photo-crop.js', 'leaf.jpg']
  .map(path => new URL(path, root).href);
const voiceFiles = Object.fromEntries(['en', 'hi', 'pa', 'gu', 'mr', 'te', 'ta'].map(language => [language,
  voiceClips.map(clip => new URL('voice-audio/' + language + '/' + clip + '.mp3', root).href)]));
const shell = [...new Set([...diaryFiles, ...scanFiles, ...Object.values(voiceFiles).flat()])];
const shellSet = new Set(shell);
const scannerRuntime = ['vendor/ort.wasm.min.mjs', 'vendor/ort-wasm-simd-threaded.mjs', 'vendor/ort-wasm-simd-threaded.wasm']
  .map(path => new URL(path, root).href);
const scannerModels = [new URL('vendor/plant-disease.onnx', root).href, hostedScannerModel];
const scannerAssets = new Set([
  ...scannerRuntime, ...scannerModels
]);

self.addEventListener('install', event => {
  const freshShell = shell.map(url => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(freshShell)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      const oldShell = key.startsWith('leafcheck-care-') && key !== cacheName;
      const oldScanner = key.startsWith('leafcheck-scanner-') && key !== scannerCache;
      if (oldShell || oldScanner || key.startsWith('leafcheck-dictation-')) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (scannerAssets.has(url.href) && !event.request.headers.has('Range')) {
    const cached = caches.open(scannerCache).then(cache => cache.match(event.request)).catch(() => undefined);
    const downloaded = cached.then(found => found ? null : fetch(event.request));
    event.waitUntil(downloaded.then(response => {
      if (response?.status === 200) {
        const copy = response.clone();
        return caches.open(scannerCache).then(cache => cache.put(event.request, copy));
      }
    }).catch(() => {}));
    event.respondWith(cached.then(found => found || downloaded));
    return;
  }
  url.search = '';
  url.hash = '';
  if (!shellSet.has(url.href)) return;
  event.respondWith(caches.open(cacheName).then(cache => cache.match(url.href)).then(cached => cached || fetch(event.request)));
});

self.addEventListener('message', event => {
  if (event.data?.type === 'check-field-offline' && event.ports[0]) {
    event.waitUntil(checkFieldAccess(event.data).then(
      result => event.ports[0].postMessage(result),
      () => event.ports[0].postMessage(null)
    ));
    return;
  }
  if (event.data?.type !== 'check-diary-offline' || !event.ports[0]) return;
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const entries = await Promise.all(shell.map(url => cache.match(url)));
    const missing = shell.filter((url, index) => !entries[index]);
    if (missing.length && event.data.repair) await cache.addAll(missing);
    event.ports[0].postMessage(!missing.length || event.data.repair === true);
  })().catch(() => event.ports[0].postMessage(false)));
});

async function checkFieldAccess({ language, repair }) {
  const cache = await caches.open(cacheName);
  const scanner = await caches.open(scannerCache);
  const voice = Object.hasOwn(voiceFiles, language) ? voiceFiles[language] : voiceFiles.en;
  const required = { diary: diaryFiles, voice, scanner: scanFiles };
  let available = new Set((await cache.keys()).map(request => request.url));
  if (repair) {
    const missing = new Set(Object.values(required).flat().filter(url => !available.has(url)));
    if (missing.size) {
      await Promise.allSettled([...missing].map(url => cache.add(url)));
      available = new Set((await cache.keys()).map(request => request.url));
    }
  }
  const modelAssets = new Set((await scanner.keys()).map(request => request.url));
  return {
    diary: diaryFiles.every(url => available.has(url)),
    voice: voice.every(url => available.has(url)),
    scanner: scanFiles.every(url => available.has(url)) &&
      scannerRuntime.every(url => modelAssets.has(url)) && scannerModels.some(url => modelAssets.has(url))
  };
}

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(root.href + '#todo'));
});




