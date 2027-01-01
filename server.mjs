import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createFarmChat } from './farm-chat-api.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const host = process.env.HOST || '127.0.0.1';
const upstream = process.env.CROP_CARE_API_URL || 'http://127.0.0.1:8008';
const farmChat = createFarmChat();
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.webmanifest': 'application/manifest+json'
};
export const publicFiles = new Set([
  'index.html', 'scanner.html', 'styles.css', 'care.css', 'care.js', 'care-store.js',
  'care-rules.js', 'care-copy.js', 'care-voice.js', 'care-spoken-values.js', 'care-import.js', 'care-sw.js', 'care.webmanifest',
  'app.js', 'farm-chat.js', 'farm-chat-copy.js', 'conditions.js', 'messages.js', 'inference.js', 'scanner-assets.js', 'scanner-match.js', 'scan-catalog.js', 'scanner-catalog.json', 'favicon.svg', 'leaf.jpg', 'sample.jpg', 'farm.jpg', 'farm-tools.jpg', 'farm-lines.svg', 'farm-helpers.png', 'farm-tips.js', 'languages.js', 'regional-copy.js', 'voice-clips.js',
  'vendor/ort.wasm.min.mjs', 'vendor/ort-wasm-simd-threaded.mjs', 'vendor/ort-wasm-simd-threaded.wasm',
  'vendor/plant-disease.onnx', 'photo-crop.js'
]);

async function proxy(request, response, url) {
  const buffer = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 512 * 1024) {
      response.writeHead(413).end();
      return;
    }
    buffer.push(chunk);
  }
  const headers = {};
  for (const name of ['authorization', 'content-type']) {
    if (request.headers[name]) headers[name] = request.headers[name];
  }
  const readOnly = request.method === 'GET' || request.method === 'HEAD';
  const deadline = AbortSignal.timeout(65_000);
  let backoff = 1000;
  try {
    const target = new URL(url.pathname + url.search, upstream);
    while (!deadline.aborted && !response.destroyed) {
      try {
        const result = await fetch(target, {
          method: request.method, headers, body: size ? Buffer.concat(buffer) : undefined,
          signal: readOnly ? AbortSignal.any([deadline, AbortSignal.timeout(15_000)]) : deadline
        });
        if (![502, 503, 504].includes(result.status)) {
          const body = Buffer.from(await result.arrayBuffer());
          response.writeHead(result.status, {
            'Content-Type': result.headers.get('content-type') || 'application/json',
            'Cache-Control': 'no-store'
          }).end(body);
          return;
        }
        await result.body?.cancel();
      } catch {
        if (deadline.aborted) break;
      }
      // Retry reads during Render wake-up. The browser owns retrying diary sync.
      if (!readOnly || response.destroyed) break;
      await delay(backoff, undefined, { signal:deadline });
      backoff = Math.min(8000, backoff * 2);
    }
  } catch {
    // The shared deadline can also expire during backoff.
  }
  if (response.destroyed) return;
  response.writeHead(503, { 'Content-Type':'application/json', 'Cache-Control':'no-store' })
    .end(JSON.stringify({ detail:'Crop Care service unavailable' }));
}

export async function handleRequest(request, response) {
  try {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/api/farm-chat') {
      await farmChat(request, response);
      return;
    }
    if (url.pathname.startsWith('/api/care/v1/')) {
      await proxy(request, response, url);
      return;
    }
    const file = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const voiceClip = /^voice-audio\/(en|hi|pa|gu|mr|te|ta)\/[A-Za-z][A-Za-z0-9-]*\.mp3$/.test(file);
    if (!publicFiles.has(file) && !voiceClip) {
      response.writeHead(404).end();
      return;
    }
    const path = resolve(root, file);
    const asset = await stat(path);
    if (!asset.isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': types[extname(file)], 'Content-Length': asset.size, 'X-Content-Type-Options': 'nosniff',
      'Cache-Control': voiceClip && url.searchParams.has('v') ? 'public, max-age=604800, immutable' : 'no-cache',
      'Referrer-Policy': 'same-origin'
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(path).on('error', () => response.destroy()).pipe(response);
  } catch {
    if (!response.headersSent) response.writeHead(404);
    response.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createServer(handleRequest).listen(Number(process.env.PORT ?? 4173), host, function () {
    console.log(`Khet Mitra listening on ${host}:${this.address().port}`);
  });
}
