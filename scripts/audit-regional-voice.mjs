import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { voiceClips } from '../voice-clips.js';
import { openChrome } from './qa-chrome.mjs';

const languages = ['pa', 'gu', 'mr', 'te', 'ta'];
const paths = languages.flatMap(lang => voiceClips.map(clip => '/voice-audio/' + lang + '/' + clip + '.mp3'));
const allowedPaths = new Set(paths);
const server = createServer(async (request, response) => {
  if (request.url === '/') return response.writeHead(200, { 'Content-Type':'text/html' }).end('<title>Regional voice audio check</title>');
  if (!allowedPaths.has(request.url)) return response.writeHead(404).end();
  try {
    const clip = await readFile(new URL('..' + request.url, import.meta.url));
    response.writeHead(200, { 'Content-Type':'audio/mpeg' }).end(clip);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let chrome;
try {
  chrome = await openChrome();
  const tab = await chrome.tab();
  await tab.send('Page.navigate', { url:'http://127.0.0.1:' + server.address().port + '/' });
  const samples = [];
  for (let first = 0; first < paths.length; first += 20) {
    samples.push(...await tab.evaluate(async batch => {
      const audio = new OfflineAudioContext(1, 1, 24_000);
      const decibels = value => Math.round(20 * Math.log10(Math.max(value, 1e-8)) * 10) / 10;
      return Promise.all(batch.map(async path => {
        try {
          const response = await fetch(path);
          if (!response.ok) return { path, error:'HTTP ' + response.status };
          const clip = await audio.decodeAudioData(await response.arrayBuffer());
          const data = clip.getChannelData(0);
          const windowSize = Math.round(clip.sampleRate * .02);
          let peak = 0;
          let energy = 0;
          let active = 0;
          let clipped = 0;
          for (let start = 0; start < data.length; start += windowSize) {
            const end = Math.min(data.length, start + windowSize);
            let sum = 0;
            for (let index = start; index < end; index++) {
              const amplitude = Math.abs(data[index]);
              peak = Math.max(amplitude, peak);
              if (amplitude >= .999) clipped++;
              sum += amplitude * amplitude;
            }
            if (decibels(Math.sqrt(sum / (end - start))) > -45) {
              energy += sum;
              active += end - start;
            }
          }
          return {
            path, seconds:clip.duration, peak:decibels(peak),
            activeRms:decibels(Math.sqrt(energy / Math.max(active, 1))), clippedFraction:clipped / data.length
          };
        } catch (error) {
          return { path, error:error.message };
        }
      }));
    }, paths.slice(first, first + 20)));
  }
  for (const lang of languages) {
    const clips = samples.filter(sample => sample.path.startsWith('/voice-audio/' + lang + '/'));
    const valid = clips.filter(clip => !clip.error);
    const rms = valid.map(clip => clip.activeRms).sort((a, b) => a - b);
    const review = valid.filter(clip => clip.seconds < .15 || clip.activeRms < -30 || clip.clippedFraction > .001);
    console.log(lang + ': ' + valid.length + '/' + clips.length + ' decoded, active RMS ' +
      rms[0] + ' to ' + rms.at(-1) + ' dBFS, ' + review.length + ' flagged for level or duration review');
    for (const clip of clips.filter(clip => clip.error)) console.log('Decode failure', clip.path, clip.error);
    for (const clip of review) console.log('Review', clip.path, clip.seconds.toFixed(2) + 's', clip.activeRms + ' dBFS');
  }
  if (samples.some(sample => sample.error)) process.exitCode = 1;
} finally {
  try {
    await chrome?.close();
  } finally {
    server.close();
  }
}
