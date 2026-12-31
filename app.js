import { conditions } from './conditions.js';
import { messages } from './messages.js';
import { healthyScan, matchesCrop, scanCrop as cropForClass, scanCropName, scanCrops, scanHint, supportsQuickCrop } from './scan-catalog.js';
import { createCareVoice } from './care-voice.js';
import { copy, savedTextSize } from './care-copy.js';
import { mountFarmTips } from './farm-tips.js';
import { mountFarmChat } from './farm-chat.js';
import { greenLeafFrame } from './scanner-match.js';
import { farmChatText } from './farm-chat-copy.js';
import { bilingual, localize, supportedLanguage } from './languages.js';

const byId = (id) => document.getElementById(id);
const renderFarmTips = mountFarmTips(document.querySelector('[data-farm-tips]'));
const photoInput = byId('file');
const cameraInput = byId('capture');
const dropzone = byId('dropzone');
const preview = byId('preview');
const previewImage = byId('preview-image');
const cropPicker = byId('scan-crop');
const reportActions = byId('report-actions');
const cropDialog = byId('photo-crop-dialog');
const cropPreview = byId('photo-crop-preview');
const cropZoom = byId('photo-crop-zoom');
const applyCrop = byId('apply-photo-crop');

const params = new URLSearchParams(location.search);
const sampleFarm = params.get('sample') === '1';
const careCycle = sampleFarm ? null : params.get('cycle');
const linkedCrop = careCycle ? params.get('crop') || '' : '';
const defaultCrop = supportsQuickCrop(linkedCrop) ? linkedCrop : '';
let scanCrop = defaultCrop;
const languageKey = sampleFarm ? 'leafcheck-sample-language' : 'leafcheck-language';
const textSizeKey = sampleFarm ? 'leafcheck-sample-larger-text' : 'leafcheck-care-larger-text';
if (params.get('app') === '1') {
  document.body.classList.add('workspace-scanner');
  const back = sampleFarm ? './?sample=1&lang=' + supportedLanguage(params.get('lang')) : './';
  for (const item of document.querySelectorAll('#workspace-nav a:not(.scan-tab)')) {
    item.href = back + '#' + item.dataset.workspaceLink;
  }
  byId('workspace-nav').hidden = false;
  document.querySelector('.wordmark').href = back;
}

const fallbackLanguage = supportedLanguage(params.get('lang'));
function savedLanguage() {
  try {
    return supportedLanguage(localStorage.getItem(languageKey) || fallbackLanguage);
  } catch {
    return fallbackLanguage;
  }
}
let language = savedLanguage();
function applyTextSize() {
  const size = savedTextSize(localStorage.getItem(textSizeKey));
  document.documentElement.style.setProperty('--text-scale', size + '%');
  document.documentElement.toggleAttribute('data-large-text', size > 100);
}
try {
  applyTextSize();
} catch {
  // Keep the default text size when browser storage is blocked.
}

let selection;
let statusKey;
let match;
let worker;
let revision = 0;
let activeRequest;
let dragDepth = 0;
let cropEdit;
let cropDrag;

const t = key => localize('scanner', key, language, (messages[language] ?? messages.en)[key]);
const scannerVoice = createCareVoice({
  onReading: () => {},
  onReadStatus: () => {},
  onDictating: id => farmChat.onDictating(id),
  onDictationStatus: key => farmChat.onDictationStatus(key),
});
const farmChat = mountFarmChat(scannerVoice, () => language, answerPhoto, () => scanCrop === 'other' ? '' : scanCrop);
window.addEventListener('pagehide', () => {
  scannerVoice.stopReading();
  scannerVoice.stopDictation();
});

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function setStatus(key) {
  statusKey = key;
  byId('status').textContent = key ? t(key) : '';
}

function renderLanguage() {
  document.documentElement.lang = language;
  renderFarmTips(language);
  farmChat.renderLanguage();
  cropPicker.replaceChildren(new Option(farmChatText('unknownCrop', language), ''),
    ...scanCrops.map(crop => new Option(scanCropName(crop, language), crop)),
    new Option(farmChatText('otherCrop', language), 'other'));
  cropPicker.value = scanCrop;
  document.title = farmChatText('title', language) + ' | ' + t('brandName');
  for (const [key, attribute] of [['text', 'textContent'], ['aria', 'aria-label'], ['alt', 'alt']]) {
    for (const node of document.querySelectorAll('[data-' + key + ']')) {
      const label = node.dataset[key];
      const translation = node.closest('#workspace-nav') ? bilingual('care', label, language, copy) : t(label);
      if (key === 'text') node.textContent = translation;
      else node.setAttribute(attribute, translation);
    }
  }
  if (selection?.sample) byId('filename').textContent = farmChatText('examplePhoto', language);
  setStatus(statusKey);
  renderCareReport();
}

function resetAnalysis() {
  activeRequest?.resolve();
  activeRequest = undefined;
  match = undefined;
  renderCareReport();
}

function clearPhoto() {
  if (selection && !selection.sample) URL.revokeObjectURL(selection.url);
  selection = undefined;
  previewImage.removeAttribute('src');
  preview.hidden = true;
  dropzone.hidden = false;
  farmChat.setPhoto(null);
  resetAnalysis();
}

async function showPhoto(url, name, sample, ticket, camera = false) {
  farmChat.setPhoto(null, { loading: true });
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    if (!sample) URL.revokeObjectURL(url);
    if (ticket === revision) {
      farmChat.setPhoto(null);
      setStatus(sample ? 'sampleError' : 'badImage');
    }
    return;
  }
  if (ticket !== revision) {
    if (!sample) URL.revokeObjectURL(url);
    return;
  }
  selection = { image, url, sample, camera };
  previewImage.src = url;
  byId('filename').textContent = sample ? farmChatText('examplePhoto', language) : name;
  dropzone.hidden = true;
  preview.hidden = false;
  scanCrop = sample ? 'tomato' : defaultCrop || (linkedCrop ? 'other' : '');
  cropPicker.value = scanCrop;
  farmChat.setPhoto(image);
  setStatus();
  farmChat.focusQuestion();
}

function chooseFile(file, camera = false) {
  if (!file) return;
  const ticket = ++revision;
  clearPhoto();
  const allowedMime = ['image/jpeg', 'image/png', 'image/webp'];
  if (file.type ? !allowedMime.includes(file.type) : !/\.(jpe?g|png|webp)$/i.test(file.name)) {
    setStatus('badType');
  } else if (file.size > 10 * 1024 * 1024) {
    setStatus('tooBig');
  } else {
    setStatus();
    void showPhoto(URL.createObjectURL(file), file.name, false, ticket, camera);
  }
}

function cropSquare() {
  const { image, x, y } = cropEdit;
  const size = Math.min(image.naturalWidth, image.naturalHeight) / Number(cropZoom.value);
  return {
    x: Math.min(image.naturalWidth - size, Math.max(0, x - size / 2)),
    y: Math.min(image.naturalHeight - size, Math.max(0, y - size / 2)),
    size,
  };
}

function drawCrop(canvas, square) {
  canvas.getContext('2d').drawImage(cropEdit.image, square.x, square.y, square.size, square.size,
    0, 0, canvas.width, canvas.height);
}

function movePhoto(dx, dy) {
  const square = cropSquare();
  cropEdit.x = square.x + square.size / 2 + dx;
  cropEdit.y = square.y + square.size / 2 + dy;
  const moved = cropSquare();
  cropEdit.x = moved.x + moved.size / 2;
  cropEdit.y = moved.y + moved.size / 2;
  drawCrop(cropPreview, moved);
}

byId('crop-photo').addEventListener('click', () => {
  if (!selection) return;
  const image = selection.sourceImage ?? selection.image;
  cropEdit = {
    image,
    x: selection.cropFrame?.x ?? image.naturalWidth / 2,
    y: selection.cropFrame?.y ?? image.naturalHeight / 2,
  };
  cropZoom.value = selection.cropFrame?.zoom ?? 1;
  byId('photo-crop-status').textContent = '';
  cropDialog.showModal();
  drawCrop(cropPreview, cropSquare());
});
byId('cancel-photo-crop').addEventListener('click', () => cropDialog.close());
cropDialog.addEventListener('close', () => {
  cropEdit = undefined;
  cropDrag = undefined;
});
cropZoom.addEventListener('input', () => movePhoto(0, 0));
cropPreview.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary) return;
  cropPreview.setPointerCapture(event.pointerId);
  cropDrag = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
cropPreview.addEventListener('pointermove', event => {
  if (cropDrag?.id !== event.pointerId) return;
  const scale = cropSquare().size / cropPreview.getBoundingClientRect().width;
  movePhoto((cropDrag.x - event.clientX) * scale, (cropDrag.y - event.clientY) * scale);
  cropDrag = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
cropPreview.addEventListener('lostpointercapture', () => { cropDrag = undefined; });
cropPreview.addEventListener('keydown', event => {
  const directions = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  const direction = directions[event.key];
  if (!direction) return;
  event.preventDefault();
  const step = cropSquare().size / 12;
  movePhoto(direction[0] * step, direction[1] * step);
});
applyCrop.addEventListener('click', async () => {
  const edit = cropEdit;
  const current = selection;
  const zoom = cropZoom.value;
  const square = cropSquare();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(1024, Math.max(1, Math.round(square.size)));
  drawCrop(canvas, square);
  const image = new Image();
  image.src = canvas.toDataURL('image/png');
  applyCrop.disabled = true;
  try {
    await image.decode();
    if (edit !== cropEdit || current !== selection || !cropDialog.open) return;
    selection = { ...current, sourceImage:edit.image, image,
      cropFrame:{ x: square.x + square.size / 2, y: square.y + square.size / 2, zoom } };
    previewImage.src = image.src;
    farmChat.setPhoto(image);
    resetAnalysis();
    cropDialog.close();
  } catch {
    if (cropDialog.open) byId('photo-crop-status').textContent = t('badImage');
  } finally {
    applyCrop.disabled = false;
  }
});

function preparePixels(image, fraction, frame) {
  const size = 224;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = 'rgb(255, 255, 255)';
  context.fillRect(0, 0, size, size);
  // The published processor resizes the shorter edge to 256 and center-crops to 224.
  const crop = (frame?.size ?? Math.min(image.naturalWidth, image.naturalHeight)) * fraction;
  const x = frame ? frame.x + (frame.size - crop) / 2 : (image.naturalWidth - crop) / 2;
  const y = frame ? frame.y + (frame.size - crop) / 2 : (image.naturalHeight - crop) / 2;
  context.drawImage(image, x, y,
    crop, crop, 0, 0, size, size);
  const rgba = context.getImageData(0, 0, size, size).data;
  const area = size * size;
  const pixels = new Float32Array(area * 3);
  for (let i = 0; i < area; i++) {
    for (let channel = 0; channel < 3; channel++) {
      pixels[channel * area + i] = rgba[i * 4 + channel] / 127.5 - 1;
    }
  }
  return pixels;
}

function cameraViews(image) {
  const grid = 64;
  const thumbnail = document.createElement('canvas');
  thumbnail.width = thumbnail.height = grid;
  const context = thumbnail.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, grid, grid);
  const frame = greenLeafFrame(context.getImageData(0, 0, grid, grid).data, grid, image.naturalWidth, image.naturalHeight);
  return frame ? [preparePixels(image, 224 / 256, frame), preparePixels(image, 240 / 256, frame)] : [];
}

function finishAnalysis(prediction) {
  const request = activeRequest;
  activeRequest = undefined;
  match = prediction;
  renderCareReport();
  request.resolve(prediction);
}

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./inference.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.requestId === activeRequest?.id) finishAnalysis(data.match);
  };
  worker.onerror = () => {
    worker.terminate();
    worker = undefined;
    if (activeRequest !== undefined) finishAnalysis();
  };
  return worker;
}

function analyzePhoto() {
  if (!selection || (scanCrop && !supportsQuickCrop(scanCrop))) return;
  if (match) return Promise.resolve(match);
  if (activeRequest) return activeRequest.promise;
  const id = ++revision;
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  activeRequest = { id, promise, resolve };
  try {
    const views = [preparePixels(selection.image, selection.cropFrame ? 1 : 224 / 256)];
    if (!selection.sample) views.push(preparePixels(selection.image, 240 / 256));
    const reframed = selection.camera && !selection.cropFrame ? cameraViews(selection.image) : [];
    const context = selection.camera && selection.sourceImage
      ? [preparePixels(selection.sourceImage, 224 / 256), preparePixels(selection.sourceImage, 240 / 256)] : [];
    getWorker().postMessage({ requestId: id, views, reframed, context },
      [...views, ...reframed, ...context].map(pixels => pixels.buffer));
  } catch {
    finishAnalysis();
  }
  return promise;
}

async function answerPhoto(replyLanguage, tip) {
  const crop = scanCrop;
  const say = key => farmChatText(key, replyLanguage);
  const scanText = key => localize('scanner', key, replyLanguage, (messages[replyLanguage] ?? messages.en)[key]);
  const combine = (...lines) => lines.filter(Boolean).join('\n\n');
  if (crop && !supportsQuickCrop(crop)) return combine(say('outsideModel'), tip || say('symptomAdvice'));

  const prediction = await analyzePhoto();
  if (!prediction) return combine(scanText(navigator.onLine ? 'error' : 'scanOfflineUnavailable'), tip);
  const predictedCrop = cropForClass(prediction.id);
  if (!matchesCrop(prediction, crop || predictedCrop)) {
    return combine(say('uncertain'), say('retake'), tip || say('symptomAdvice'));
  }
  const condition = conditions[prediction.id];
  const entry = condition && localize('conditions', String(prediction.id), replyLanguage, condition[replyLanguage] ?? condition.en);
  const label = entry?.name ?? scanHint(prediction.id, replyLanguage);
  const matchLabel = [scanText('likely'), scanCropName(predictedCrop, replyLanguage), label].join(' · ');
  if (!crop) return combine(matchLabel, say('pickCrop'), tip, scanText('limit'));
  if (healthyScan(prediction.id) && !entry) return combine(matchLabel, tip || say('symptomAdvice'), scanText('limit'));
  const advice = entry?.action ?? bilingual('care', 'diseaseDetail', replyLanguage, copy);
  return combine(matchLabel, advice, tip, scanText('limit'));
}

cropPicker.addEventListener('change', () => {
  scanCrop = cropPicker.value;
  farmChat.setPhoto(selection?.image);
  resetAnalysis();
  setStatus();
});

byId('example').addEventListener('click', () => {
  const ticket = ++revision;
  clearPhoto();
  byId('scanner').focus();
  setStatus('loadSample');
  void showPhoto('./sample.jpg', '', true, ticket);
});

byId('clear').addEventListener('click', () => {
  revision++;
  clearPhoto();
  setStatus('removed');
  byId('pick').focus();
});

byId('pick').addEventListener('click', () => photoInput.click());
byId('take').addEventListener('click', () => cameraInput.click());
for (const input of [photoInput, cameraInput]) {
  input.addEventListener('change', () => {
    chooseFile(input.files[0], input === cameraInput);
    input.value = '';
  });
}

for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
  dropzone.addEventListener(type, (event) => {
    event.preventDefault();
    if (type === 'dragenter') dragDepth++;
    if (type === 'dragleave') dragDepth = Math.max(0, dragDepth - 1);
    if (type === 'drop') {
      dragDepth = 0;
      chooseFile(event.dataTransfer.files[0]);
    }
    dropzone.toggleAttribute('data-active', dragDepth > 0);
  });
}

function syncLanguage() {
  const next = savedLanguage();
  if (next === language) return;
  scannerVoice.stopReading();
  scannerVoice.stopDictation();
  language = next;
  renderLanguage();
}

window.addEventListener('storage', ({ key }) => {
  if (key === languageKey || key === null) syncLanguage();
  if (key === textSizeKey || key === null) applyTextSize();
});
window.addEventListener('pageshow', ({ persisted }) => {
  if (persisted) syncLanguage();
});

renderLanguage();
if ('serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./care-sw.js', { type:'module' }).catch(() => {});
}
function renderCareReport() {
  reportActions.replaceChildren();
  reportActions.hidden = !careCycle || !match || scanCrop !== linkedCrop;
  if (reportActions.hidden) return;
  if (selection?.sample) {
    reportActions.append(element('p', t('sampleReportHelp')));
    return;
  }
  const control = element('button', t('attachReport'));
  control.type = 'button';
  control.className = 'button secondary';
  control.addEventListener('click', () => {
    const clear = matchesCrop(match, scanCrop);
    const report = { cycleId: careCycle, crop: scanCrop, model: 'plantvillage-mobilenetv2-95110a1' };
    if (clear) {
      report.condition = match.id;
      report.score = match.score;
    }
    sessionStorage.setItem('leafcheck-care-report', JSON.stringify(report));
    location.assign('./?cycle=' + encodeURIComponent(careCycle) + '#diary');
  });
  reportActions.append(control);
}


