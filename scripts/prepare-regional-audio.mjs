import { readdirSync } from 'node:fs';
import { regionalCopy } from '../regional-copy.js';

const clips = readdirSync(new URL('../voice-audio/en/', import.meta.url))
  .filter(name => name.endsWith('.mp3')).map(name => name.slice(0, -4));
const year = { pa:'ਸਾਲ', gu:'વર્ષ', mr:'वर्ष', te:'సంవత్సరం', ta:'ஆண்டு' };
const standaloneFields = ['irrigated','finalHarvest','key','savedKey','diaryWelcome','soilCheck','chooseDiaryFile','scannerPhoto'];

function phrase(clip, language, data) {
  if (clip.startsWith('setup-')) return data.guides[clip];
  if (clip.startsWith('tip-')) return data.care[clip.slice(4)];
  if (clip.startsWith('field-')) {
    const key = clip.slice(6).replace(/-required$/, '');
    const instruction = data.fields[key];
    if (standaloneFields.includes(key)) return instruction;
    return instruction + ' ' + data.fields[clip.endsWith('-required') ? 'required' : 'optional'];
  }
  if (clip === 'tipDate') return data.care.tipDate;
  if (clip === 'year') return year[language];
  if (clip.startsWith('month')) {
    return new Intl.DateTimeFormat(language, {month:'long', timeZone:'UTC'})
      .format(new Date(Date.UTC(2026, Number(clip.slice(5)) - 1, 1)));
  }
  if (/^(day|digit)\d+$/.test(clip)) return clip.replace(/[^\d]/g, '');
  throw new Error('Unexpected clip: ' + clip);
}

const voices = Object.fromEntries(Object.entries(regionalCopy).map(([language, data]) => [
  language, Object.fromEntries(clips.map(clip => [clip, phrase(clip, language, data)]))
]));
for (const [language, entries] of Object.entries(voices)) {
  for (const [clip, value] of Object.entries(entries)) {
    if (!value || value.includes('undefined')) throw new Error('Missing clip text: ' + language + '/' + clip);
  }
}
process.stdout.write(JSON.stringify(voices));
