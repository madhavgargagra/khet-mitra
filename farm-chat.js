import { copy } from './care-copy.js';
import { farmChatText } from './farm-chat-copy.js';
import { bilingual } from './languages.js';

const topics = [
  ['diseaseDetail', /yellow|spots?|blight|diseas|fung|wilting|पीली|पीले|धब्ब|रोग|बीमारी|ਪੀਲ|ਧੱਬ|ਰੋਗ|પીળ|ડાઘ|રોગ|पिवळ|ठिपक|रोग|పసుపు|మచ్చ|తెగులు|மஞ்சள்|புள்ளி|நோய்/iu],
  ['pestDetail', /insect|pests?|holes?|spray|कीट|कीड़|छेद|छिड़क|ਕੀੜ|ਛੇਕ|જીવાત|છિદ્ર|कीड|किड|छिद्र|పురుగు|రంధ్ర|பூச்சி|துளை/iu],
  ['waterUnknown', /water|irrigat|soil moisture|पानी|सिंचाई|नमी|ਪਾਣੀ|ਸਿੰਚਾਈ|પાણી|સિંચાઈ|पाणी|सिंचन|నీరు|నీటి|తేమ|தண்ணீர்|நீர்ப்பாசனம்|ஈரம்/iu],
  ['feedDetail', /fertili[sz]|compost|manure|nutrient|खाद|उर्वरक|ਖਾਦ|ખાતર|खत|ఎరువు|உரம்/iu],
  ['plantingLocal', /sow|planting|when to plant|बुवाई|बोना|ਬਿਜਾਈ|વાવણી|पेरणी|విత్త|விதைப்பு/iu],
  ['harvestDetail', /harvest|ripen|कटाई|पक गई|ਵਾਢੀ|લણણી|કાપણી|काढणी|కోత|அறுவடை/iu],
];
const availabilityRetryDelays = [0, 1500, 4000, 10_000, 20_000, 30_000];

export function localQuestionTip(question, language) {
  const topic = topics.find(([, pattern]) => pattern.test(question.normalize('NFC')))?.[0];
  if (topic === 'diseaseDetail') return farmChatText('symptomAdvice', language);
  return topic ? bilingual('care', topic, language, copy) : null;
}

function prepareOnlinePhoto(image) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  for (const edge of [1280, 960, 720]) {
    const scale = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const encoded = canvas.toDataURL('image/jpeg', .8);
    if (encoded.startsWith('data:image/jpeg;base64,') && encoded.length <= 820_000) return encoded;
  }
  throw new Error('Could not prepare online photo');
}

export function mountFarmChat(voice, getLanguage, answerPhoto, getCrop) {
  const form = document.querySelector('#farm-chat-form');
  const question = document.querySelector('#farm-question');
  const voiceButton = document.querySelector('#farm-question-voice');
  const micStatus = document.querySelector('#farm-question-mic-status');
  const send = document.querySelector('#farm-chat-send');
  const online = document.querySelector('#farm-chat-online');
  const onlineNote = document.querySelector('#farm-chat-online-note');
  const transcript = document.querySelector('#farm-chat-turns');
  const notice = document.querySelector('#farm-chat-status');
  const say = key => farmChatText(key, getLanguage());
  const careText = key => bilingual('care', key, getLanguage(), copy);
  let image;
  let photoLoading = false;
  let available = false;
  let availabilityCheck;
  let onlineTurns = [];
  let request;
  let error;
  let mic;
  let dictating = false;

  function renderState() {
    const status = request ? 'waiting' : error;
    notice.textContent = status ? say(status) : '';
    send.disabled = !question.value.trim() || Boolean(request) || dictating || photoLoading;
    online.hidden = onlineNote.hidden = !available || !navigator.onLine;
    online.disabled = online.hidden || send.disabled;
    voiceButton.disabled = Boolean(request);
    question.readOnly = Boolean(request);
    form.setAttribute('aria-busy', String(Boolean(request) || photoLoading));
  }

  async function refreshAvailability() {
    if (!navigator.onLine || availabilityCheck) return;
    const check = new AbortController();
    availabilityCheck = check;
    try {
      for (const delay of availabilityRetryDelays) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        if (check.signal.aborted || !navigator.onLine) return;
        try {
          const response = await fetch('./api/farm-chat', {
            cache: 'no-store',
            signal: AbortSignal.any([check.signal, AbortSignal.timeout(5000)]),
          });
          if ([502, 503, 504].includes(response.status)) {
            void response.body?.cancel().catch(() => {});
            continue;
          }
          const ready = response.ok && (await response.json()).available === true;
          if (!check.signal.aborted) available = ready;
          return;
        } catch {
          // A cold start can also time out before the gateway returns a response.
        }
      }
      if (!check.signal.aborted) available = false;
    } finally {
      if (availabilityCheck === check) {
        availabilityCheck = undefined;
        renderState();
      }
    }
  }

  async function requestOnline(text, language, attachment, pending) {
    const turns = [...onlineTurns.slice(-6), { role: 'user', text }];
    const image = attachment ? prepareOnlinePhoto(attachment) : undefined;
    const crop = image ? getCrop() || undefined : undefined;
    const options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language, image, crop, turns }),
    };
    const submit = () => fetch('./api/farm-chat', {
      ...options,
      signal: AbortSignal.any([pending.signal, AbortSignal.timeout(32_000)]),
    });
    let response = await submit();
    if (response.status === 502) {
      void response.body?.cancel().catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 800));
      pending.signal.throwIfAborted();
      response = await submit();
    }
    if (!response.ok) throw new Error('Online assistant unavailable');
    const { answer } = await response.json();
    if (typeof answer !== 'string' || !answer.trim()) throw new Error('Empty online answer');
    if (request === pending) onlineTurns = [...turns, { role: 'assistant', text: answer }];
    return answer;
  }

  function addTurn(role, text, language) {
    const article = document.createElement('article');
    article.className = 'farm-chat-turn';
    article.dataset.role = role;
    const label = document.createElement('strong');
    label.dataset.chat = role === 'user' ? 'you' : 'reply';
    label.textContent = say(label.dataset.chat);
    const message = document.createElement('p');
    message.textContent = text;
    message.lang = language;
    article.append(label, message);
    transcript.append(article);
    transcript.scrollTop = transcript.scrollHeight;
    return article;
  }

  async function ask(event) {
    event.preventDefault();
    if (send.disabled) return;
    const useOnline = event.submitter === online;
    if (useOnline && online.disabled) return;
    const text = question.value.trim();
    const language = getLanguage();
    const attachment = image;
    const pending = new AbortController();
    request = pending;
    error = undefined;
    renderState();
    try {
      const tip = localQuestionTip(text, language);
      let answer;
      if (useOnline) answer = await requestOnline(text, language, attachment, pending);
      else answer = attachment ? await answerPhoto(language, tip) : tip || farmChatText('clarify', language);
      if (request !== pending) return;
      addTurn('user', text, language);
      const reply = addTurn('assistant', answer, language);
      question.value = '';
      reply.scrollIntoView({ block: 'nearest' });
    } catch {
      if (request === pending) error = useOnline ? 'onlineFailed' : 'failed';
    } finally {
      if (request === pending) {
        request = undefined;
        renderState();
      }
    }
  }

  function setPhoto(next, { loading = false } = {}) {
    request?.abort();
    request = undefined;
    image = next;
    photoLoading = loading;
    onlineTurns = [];
    error = undefined;
    renderState();
  }

  function onDictating(id) {
    dictating = id === question.id;
    voiceButton.classList.toggle('voice-active', dictating);
    voiceButton.querySelector('span').textContent = careText(dictating ? 'finishSpeaking' : 'dictate');
    renderState();
  }

  function onDictationStatus(key) {
    mic = key;
    micStatus.textContent = mic ? careText(mic) : '';
  }

  function renderLanguage() {
    for (const node of document.querySelectorAll('[data-chat]')) node.textContent = say(node.dataset.chat);
    question.placeholder = say('example');
    voiceButton.title = careText('micHelp');
    onDictating(dictating ? question.id : undefined);
    onDictationStatus(mic);
  }

  form.addEventListener('submit', ask);
  question.addEventListener('input', renderState);
  voiceButton.addEventListener('click', () => voice.dictate(question, getLanguage()));
  window.addEventListener('online', () => void refreshAvailability());
  window.addEventListener('offline', () => {
    availabilityCheck?.abort();
    availabilityCheck = undefined;
    renderState();
  });
  void refreshAvailability();
  renderState();
  return { setPhoto, onDictating, onDictationStatus, renderLanguage, focusQuestion: () => question.focus({ preventScroll: true }) };
}
