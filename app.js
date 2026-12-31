import { conditions } from './conditions.js';
import { messages } from './messages.js';
import { healthyScan, matchesCrop, scanCrop as cropForClass, scanCropName, scanCrops, scanHint, supportsQuickCrop } from './scan-catalog.js';
import { createCareVoice } from './care-voice.js';
import { copy, savedTextSize } from './care-copy.js';
import { mountFarmTips } from './farm-tips.js';
import { mountFarmChat } from './farm-chat.js';
import { greenLeafFrame } from './scanner-match.js';
import { adjustPhotoCrop, keepsCenteredScanView } from './photo-crop.js';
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
const cropImage = byId('photo-crop-image');
const cropFrame = byId('photo-crop-frame');
const applyCrop = byId('apply-photo-crop');
const restorePhoto = byId('restore-photo');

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
  const labels = { n:'cropTop', w:'cropLeft', e:'cropRight', s:'cropBottom' };
  for (const handle of cropPreview.querySelectorAll('[data-crop-handle]')) {
    const direction = handle.dataset.cropHandle;
    const label = direction === 'move' ? farmChatText('cropMove', language)
      : [...direction].map(edge => farmChatText(labels[edge], language)).join(' · ');
    handle.setAttribute('aria-label', label);
  }
  setStatus(statusKey);
  renderCareReport();
}

function resetAnalysis() {
  activeRequest?.resolve();
  activeRequest = undefined;
  match = undefined;
  restorePhoto.hidden = !selection?.cropFrame;
  renderCareReport();
}

function clearPhoto() {
  if (selection) URL.revokeObjectURL(selection.url);
  selection = undefined;
  previewImage.removeAttribute('src');
  preview.hidden = true;
  dropzone.hidden = false;
  farmChat.setPhoto(null);
  resetAnalysis();
}

async function showPhoto(url, name, ticket, camera) {
  farmChat.setPhoto(null, { loading: true });
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    if (ticket === revision) {
      farmChat.setPhoto(null);
      setStatus('badImage');
    }
    return;
  }
  if (ticket !== revision) {
    URL.revokeObjectURL(url);
    return;
  }
  selection = { image, url, camera };
  previewImage.src = url;
  byId('filename').textContent = name;
  dropzone.hidden = true;
  preview.hidden = false;
  scanCrop = defaultCrop || (linkedCrop ? 'other' : '');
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
    void showPhoto(URL.createObjectURL(file), file.name, ticket, camera);
  }
}

function showCropFrame(frame) {
  cropEdit.frame = frame;
  const { top, right, bottom, left } = frame;
  cropFrame.style.inset = `${top * 100}% ${(1 - right) * 100}% ${(1 - bottom) * 100}% ${left * 100}%`;
  for (const [edge, value] of Object.entries(frame)) cropPreview.style.setProperty('--crop-' + edge, value * 100 + '%');
}

byId('crop-photo').addEventListener('click', () => {
  if (!selection) return;
  const image = selection.sourceImage ?? selection.image;
  cropEdit = { image };
  cropImage.src = image.src;
  showCropFrame(selection.cropFrame ?? { left:0, top:0, right:1, bottom:1 });
  byId('photo-crop-status').textContent = '';
  cropDialog.showModal();
});
byId('cancel-photo-crop').addEventListener('click', () => cropDialog.close());
cropDialog.addEventListener('close', () => {
  cropEdit = undefined;
  cropDrag = undefined;
});
cropPreview.addEventListener('pointerdown', event => {
  const handle = event.target.closest('[data-crop-handle]');
  if (event.button !== 0 || !event.isPrimary || !handle) return;
  const { width, height } = cropPreview.getBoundingClientRect();
  if (!width || !height) return;
  cropDrag = { id:event.pointerId, x:event.clientX, y:event.clientY, width, height,
    handle:handle.dataset.cropHandle, frame:cropEdit.frame };
  cropPreview.setPointerCapture(event.pointerId);
});
cropPreview.addEventListener('pointermove', event => {
  if (cropDrag?.id !== event.pointerId) return;
  const { frame, handle, x, y, width, height } = cropDrag;
  showCropFrame(adjustPhotoCrop(frame, handle, (event.clientX - x) / width, (event.clientY - y) / height));
});
cropPreview.addEventListener('lostpointercapture', () => { cropDrag = undefined; });
cropPreview.addEventListener('keydown', event => {
  const handle = event.target.closest('[data-crop-handle]');
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const direction = directions[event.key];
  if (!handle || !direction) return;
  event.preventDefault();
  showCropFrame(adjustPhotoCrop(cropEdit.frame, handle.dataset.cropHandle, direction[0] * .02, direction[1] * .02));
});
applyCrop.addEventListener('click', async () => {
  const edit = cropEdit;
  const current = selection;
  const { frame, image: source } = edit;
  const { naturalWidth, naturalHeight } = source;
  const width = (frame.right - frame.left) * naturalWidth;
  const height = (frame.bottom - frame.top) * naturalHeight;
  const scale = Math.min(1, 1024 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d').drawImage(source, frame.left * naturalWidth, frame.top * naturalHeight, width, height,
    0, 0, canvas.width, canvas.height);
  const image = new Image();
  image.src = canvas.toDataURL('image/png');
  applyCrop.disabled = true;
  try {
    await image.decode();
    if (edit !== cropEdit || current !== selection || !cropDialog.open) return;
    selection = { ...current, sourceImage:source, image, cropFrame:frame };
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

restorePhoto.addEventListener('click', () => {
  if (!selection?.sourceImage) return;
  const { sourceImage, cropFrame: _frame, ...original } = selection;
  selection = { ...original, image:sourceImage };
  previewImage.src = sourceImage.src;
  farmChat.setPhoto(sourceImage);
  resetAnalysis();
  byId('crop-photo').focus();
});

function preparePixels(image, fraction, frame, preserveAspect = false) {
  const size = 224;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = 'rgb(255, 255, 255)';
  context.fillRect(0, 0, size, size);
  // The published processor resizes the shorter edge to 256 and center-crops to 224.
  const edge = frame?.size ?? Math.min(image.naturalWidth, image.naturalHeight);
  const width = (preserveAspect ? image.naturalWidth : edge) * fraction;
  const height = (preserveAspect ? image.naturalHeight : edge) * fraction;
  const x = frame ? frame.x + (frame.size - width) / 2 : (image.naturalWidth - width) / 2;
  const y = frame ? frame.y + (frame.size - height) / 2 : (image.naturalHeight - height) / 2;
  const scale = size / Math.max(width, height);
  context.drawImage(image, x, y, width, height,
    (size - width * scale) / 2, (size - height * scale) / 2, width * scale, height * scale);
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

function scanViews({ image, sourceImage, cropFrame }) {
  return [224 / 256, 240 / 256].map((fraction, index) => {
    if (!cropFrame) return preparePixels(image, fraction);
    if (keepsCenteredScanView(cropFrame, sourceImage.naturalWidth, sourceImage.naturalHeight, fraction)) {
      return preparePixels(sourceImage, fraction);
    }
    return preparePixels(image, index === 0 ? 1 : fraction, undefined, true);
  });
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
    const views = scanViews(selection);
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
    return combine(say('uncertain'), say(selection?.cropFrame ? 'cropMoreSpace' : 'retake'), tip || say('symptomAdvice'));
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


