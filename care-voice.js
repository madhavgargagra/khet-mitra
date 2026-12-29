const recognitionErrors = {
  'not-allowed': 'micPermission',
  'service-not-allowed': 'micUnavailable',
  'audio-capture': 'micUnavailable',
  'no-speech': 'micNoSpeech',
  'language-not-supported': 'micFailed'
};

function insertSpokenText(input, transcript) {
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  const left = input.value.slice(0, start);
  const right = input.value.slice(end);
  const prefix = left && !/\s$/u.test(left) ? ' ' : '';
  const suffix = right && !/^[\s.,!?;:।]/u.test(right) ? ' ' : '';
  const available = input.maxLength < 0 ? Infinity : input.maxLength - left.length - right.length;
  const insertion = (prefix + transcript + suffix).slice(0, Math.max(0, available))
    .replace(/[\uD800-\uDBFF]$/u, '');
  if (!insertion.trim()) return false;
  input.setRangeText(insertion, start, end, 'end');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

export function tipClips({ title, body, due }) {
  if (!due) return ['tip-' + body];
  const [year, month, day] = due.split('-');
  return ['tip-' + body, 'tipDate', 'day' + Number(day), 'month' + Number(month), 'year',
    ...[...year].map(digit => 'digit' + digit)];
}

export function levelCareSpeech(buffer) {
  const speech = buffer.getChannelData(0);
  const frameSize = Math.round(buffer.sampleRate / 100);
  const energy = [];
  let loudestFrame = 0;
  for (let start = 0; start < speech.length; start += frameSize) {
    const end = Math.min(start + frameSize, speech.length);
    let sum = 0;
    for (let index = start; index < end; index++) sum += speech[index] ** 2;
    const mean = sum / (end - start);
    energy.push(mean);
    loudestFrame = Math.max(loudestFrame, mean);
  }
  // Estimate the speech level without counting gaps and quiet background.
  const floor = Math.max(0.0001, loudestFrame * 0.01);
  const active = energy.filter(mean => mean >= floor);
  if (!active.length) return buffer;
  const rms = Math.sqrt(active.reduce((sum, mean) => sum + mean, 0) / active.length);
  const gain = Math.min(3.16, 0.15 / rms);
  if (gain <= 1) return buffer;

  // Keep brief peaks below full scale while raising the rest of the speech.
  const knee = 0.62;
  const headroom = 0.28;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let index = 0; index < samples.length; index++) {
      const sample = samples[index] * gain;
      const amplitude = Math.abs(sample);
      samples[index] = amplitude <= knee ? sample :
        Math.sign(sample) * (knee - headroom * Math.expm1((knee - amplitude) / headroom));
    }
  }
  return buffer;
}

function fillSpokenValue(input, transcript, language) {
  const type = input.type;
  const dateContext = { current: input.value, max: input.max };
  const parsers = {
    'select-one': () => spokenChoice(transcript, Array.from(input.options, option => ({ value: option.value, label: option.textContent }))),
    checkbox: () => spokenCheck(transcript),
    date: () => spokenDate(transcript, dateContext),
    'datetime-local': () => spokenDateTime(transcript, dateContext),
    number: () => spokenNumber(transcript),
    tel: () => spokenPhone(transcript)
  };
  if (!Object.hasOwn(parsers, type)) return insertSpokenText(input, transcript) ? 'micAdded' : 'micFieldFull';
  const value = parsers[type]();
  const failure = { 'select-one':'micChooseOne', checkbox:'micSayYesNo', date:'micSayDate',
    'datetime-local':'micSayDateTime', number:'micSayNumber', tel:'micSayPhone' }[type];
  if (value === null || (type === 'number' && !Number.isFinite(value))) return failure;
  if (type === 'checkbox') input.checked = value;
  else {
    const previous = input.value;
    input.value = value;
    if (!input.value || !input.validity.valid) {
      input.value = previous;
      return 'micInvalidValue';
    }
  }
  if (input.name === 'quantity') {
    const unit = input.form?.elements.namedItem('unit');
    const recognized = spokenUnit(transcript, language);
    if (unit && !unit.value && recognized) {
      unit.value = recognized;
      unit.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'micValueAdded';
}

export function createCareVoice({ onReading, onReadStatus, onDictating, onDictationStatus }) {
  const AudioEngine = window.AudioContext || window.webkitAudioContext;
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let audio;
  let reading;
  let dictating;

  function stopReading() {
    if (!reading) return;
    const playback = reading;
    reading = undefined;
    playback.request.abort();
    for (const source of playback.sources) source.stop();
    onReading();
  }

  function stopDictation() {
    if (!dictating) return;
    const { recognition } = dictating;
    dictating = undefined;
    onDictating();
    try { recognition.abort(); } catch { /* Recognition may already have ended. */ }
  }

  async function listen(id, clips, language, status = onReadStatus) {
    const previous = reading?.id === id;
    stopReading();
    status();
    if (previous) return;
    if (!AudioEngine) return status('readUnavailable');
    stopDictation();
    onDictationStatus();
    const playback = { id, sources: [], request: new AbortController() };
    reading = playback;
    onReading(id);
    try {
      audio ??= new AudioEngine();
      await audio.resume();
      const load = async clip => {
        const url = new URL('./voice-audio/' + language + '/' + clip + '.mp3?v=regional-neural-2', import.meta.url);
        const response = await fetch(url, { signal: playback.request.signal });
        if (!response.ok) throw new Error('Voice audio unavailable');
        return levelCareSpeech(await audio.decodeAudioData(await response.arrayBuffer()));
      };
      const first = load(clips[0]);
      const tail = Promise.all(clips.slice(1).map(load)).catch(() => []);
      const schedule = (buffer, position) => {
        const source = audio.createBufferSource();
        source.buffer = buffer;
        source.connect(audio.destination);
        source.start(position);
        playback.sources.push(source);
        return source;
      };
      const body = await first;
      if (reading !== playback) return;
      const start = audio.currentTime + 0.03;
      let last = schedule(body, start);
      const finish = () => {
        if (reading !== playback) return;
        reading = undefined;
        onReading();
      };
      if (clips.length === 1) {
        last.onended = finish;
        return;
      }
      let primaryEnded = false;
      last.onended = () => { primaryEnded = true; };
      const remaining = await tail;
      if (reading !== playback) return;
      if (!remaining.length) {
        if (primaryEnded) finish();
        else last.onended = finish;
        return;
      }
      let position = Math.max(start + body.duration + 0.14, audio.currentTime + 0.03);
      for (const buffer of remaining) {
        last = schedule(buffer, position);
        position += buffer.duration + 0.03;
      }
      last.onended = finish;
    } catch (error) {
      if (reading !== playback) return;
      console.warn('LeafCheck could not play voice guidance:', error);
      stopReading();
      status('readFailed');
    }
  }

  function dictate(input, language) {
    if (dictating?.input === input) {
      if (dictating.finishing) return;
      dictating.finishing = true;
      onDictationStatus('micProcessing');
      try { dictating.recognition.stop(); } catch {
        stopDictation();
        onDictationStatus('micFailed');
      }
      return;
    }
    stopDictation();
    const textField = input.type === 'text' || input.type === 'textarea';
    const showFallback = key => onDictationStatus(textField ? key : key + 'Value');
    if (!Recognition) return showFallback('micUnavailable');
    stopReading();
    onReadStatus();
    try {
      const recognition = new Recognition();
      recognition.lang = language + '-IN';
      recognition.interimResults = false;
      recognition.continuous = false;
      const session = { input, recognition, received: false, finishing: false };
      dictating = session;
      recognition.onstart = () => {
        if (dictating === session && !session.finishing) onDictationStatus('micListening');
      };
      recognition.onresult = event => {
        if (dictating !== session || session.received || !input.isConnected || input.disabled || input.readOnly) return;
        const transcript = Array.from(event.results).slice(event.resultIndex)
          .filter(result => result.isFinal).map(result => result[0]?.transcript?.trim()).filter(Boolean).join(' ');
        if (!transcript) return;
        session.received = true;
        onDictationStatus(fillSpokenValue(input, transcript, language));
      };
      recognition.onerror = event => {
        if (dictating !== session) return;
        dictating = undefined;
        onDictating();
        if (event.error === 'network') showFallback('micNetwork');
        else if (['micUnavailable', 'micNoSpeech'].includes(recognitionErrors[event.error])) showFallback(recognitionErrors[event.error]);
        else onDictationStatus(recognitionErrors[event.error] || 'micFailed');
      };
      recognition.onend = () => {
        if (dictating !== session) return;
        dictating = undefined;
        onDictating();
        if (!session.received) showFallback('micNoSpeech');
      };
      onDictating(input.id);
      onDictationStatus('micStarting');
      recognition.start();
    } catch {
      stopDictation();
      onDictationStatus('micFailed');
    }
  }

  return { listen, dictate, stopReading, stopDictation,
    readingId: () => reading?.id, isDictating: () => Boolean(dictating) };
}
import { spokenCheck, spokenChoice, spokenDate, spokenDateTime, spokenNumber, spokenPhone, spokenUnit } from './care-spoken-values.js';

