import { cp, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicFiles } from '../server.mjs';
import { languageCodes } from '../languages.js';
import { voiceClips } from '../voice-clips.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, 'dist');
const recordings = languageCodes.flatMap(language => voiceClips.map(clip => `voice-audio/${language}/${clip}.mp3`));
for (const file of [...publicFiles, ...recordings]) {
  if (file.endsWith('.onnx')) continue;
  const destination = resolve(output, file);
  await mkdir(dirname(destination), { recursive:true });
  await cp(resolve(root, file), destination);
}
