import { copy, crops, activityTypes, stageKeys, sources, fieldHelp, savedTextSize, textSizeStops, setupGuides } from './care-copy.js';
import { addDays, localDay, project, recommendations, cropDetailFields, latestForecast, harvestSummary } from './care-rules.js';
import {
  allEvents, saveEvents, saveDraftEvent, addWateringOnce, addDiaryChange, clearEvents, api, importDiary,
  sampleMode, sampleCycle, seedSampleFarm, resetSampleFarm
} from './care-store.js';
import { conditions } from './conditions.js';
import { scanCrop, scanHint, supportsQuickCrop } from './scan-catalog.js';
import { createCareVoice, tipClips } from './care-voice.js';
import { identifyUnit } from './care-spoken-values.js';
import { readDiaryFile, planDiaryImport } from './care-import.js';
import { mountFarmTips } from './farm-tips.js';
import { bilingual, languageCodes, languages, localize, supportedLanguage } from './languages.js';

const get = id => document.getElementById(id);
const editor = get('editor');
const form = get('editor-form');
const fields = get('editor-fields');
function mountLanguageChoices(id, name, choose) {
  const container = get(id);
  const inputs = languageCodes.map(code => {
    const choice = document.createElement('label');
    choice.className = 'language-picker-choice';
    choice.lang = code;
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = name;
    input.value = code;
    const label = document.createElement('span');
    label.textContent = languages[code];
    choice.append(label, input);
    container.append(choice);
    return input;
  });
  container.addEventListener('change', ({ target }) => choose(target.value));
  return selected => { for (const input of inputs) input.checked = input.value === selected; };
}
const selectAccountLanguage = mountLanguageChoices('account-language-options', 'account-language', chooseLanguage);
const selectSetupLanguage = mountLanguageChoices('setup-language-options', 'setup-language', language => {
  setupLanguage = language;
  renderSetupGuide();
});
const renderFarmTips = mountFarmTips(document.querySelector('[data-farm-tips]'));
const workspaceViews = [...document.querySelectorAll('[data-workspace-view]')];
const workspaceLinks = [...document.querySelectorAll('[data-workspace-link]')];
const storage = window.localStorage;
const keySlot = 'leafcheck-care-key';
const cursorSlot = 'leafcheck-care-cursor';
const lastBackupSlot = 'leafcheck-care-last-backup';
const accountIdSlot = 'leafcheck-care-account-id';
const phoneLinkedSlot = 'leafcheck-care-phone-linked';
const phoneSessionSlot = 'leafcheck-care-phone-session';
const restoreSlot = 'leafcheck-care-phone-restore';
const languageSlot = sampleMode ? 'leafcheck-sample-language' : 'leafcheck-language';
const voiceHelpSlot = sampleMode ? 'leafcheck-sample-voice-help' : 'leafcheck-care-voice-help';
const selectionSlot = sampleMode ? 'leafcheck-sample-cycle' : 'leafcheck-care-cycle';
const draftsSlot = sampleMode ? 'leafcheck-sample-drafts' : 'leafcheck-care-drafts';
const textSizeSlot = sampleMode ? 'leafcheck-sample-larger-text' : 'leafcheck-care-larger-text';
const diaryPeriodSlot = sampleMode ? 'leafcheck-sample-diary-period' : 'leafcheck-care-diary-period';
const draftModes = new Set(['cycle', 'nextSeason', 'log', 'quickWater']);
const unitLabels = { L:'unitLitres', buckets:'unitBuckets', minutes:'unitMinutes', kg:'unitKilograms',
  bags:'unitBags', g:'unitGrams', ml:'unitMillilitres' };
const unitsByActivity = { irrigation:['L','buckets','minutes'], harvest:['kg','bags'], fertilizer:['kg','bags'],
  pesticide:['ml','L','g'], fungicide:['ml','L','g'] };
const query = new URLSearchParams(location.search);
const preferredLanguage = storage.getItem(languageSlot) ?? (sampleMode ? query.get('lang') : null);
let lang = supportedLanguage(preferredLanguage);
let setupLanguage = lang;
let setupLanguageChosen = languageCodes.includes(storage.getItem(languageSlot));
let setupTextSizeChosen = storage.getItem(textSizeSlot) !== null;
let key = sampleMode ? null : storage.getItem(keySlot);
let needsSignIn = false;
let fieldReadiness;
let readinessCheck = 0;
let events = [];
let view = project(events);
let displayedDay;
let linkedCycleId = sampleMode ? null : query.get('cycle');
let selectedId = (sampleMode ? sampleCycle : linkedCycleId) || storage.getItem(selectionSlot);
let mode;
let report;
let pageSize = 20;
let syncing = false;
let accountChanging = false;
let booted = false;
let dictationStatus;
let editingEntry;
let editingCropDetails;
let editingReminder;
let repeatWateringDate;
let backupIssue;
let backupRetry;
let backupRetryDelay = 2000;
let scannerPreparing = false;
let editingDraft;
let importSession;
let noticeKey;
let savedEntry;
let voiceHelpOpen = storage.getItem(voiceHelpSlot) === 'on';

const text = name => bilingual('care', name, lang, copy) ?? name;
const selected = () => view.cycles.find(cycle => cycle.id === selectedId);
const plotName = cycle => sampleMode && cycle.id === sampleCycle ? text('samplePlot') : cycle.plot;
function latestQuickWater(cycle) {
  if (!cycle) return;
  const today = localDay();
  const latest = events.filter(event => event.cycle === cycle.id && event.kind === 'log' &&
    event.data.type === 'irrigation' && event.data.quick && localDay(new Date(event.created)) === today)
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created) || b.id.localeCompare(a.id))[0];
  return latest && cycle.log.find(entry => entry.id === latest.id);
}
const fmtDate = day => new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(day + 'T12:00:00Z'));
const fmtTime = date => new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date));
const number = value => new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(value);
const displayUnit = value => {
  const unit = identifyUnit(value);
  if (!unit) return value;
  return ['buckets','bags','minutes'].includes(unit) ? text(unitLabels[unit]).toLocaleLowerCase(lang) : unit;
};
const formatAmount = entry => number(entry.quantity) + (entry.unit ? ' ' + displayUnit(entry.unit) : '');
const node = (tag, content, className) => {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
};
const line = (label, value) => value === undefined || value === '' ? '' : text(label) + ' ' + value;
function renderNotice() {
  get('notice').textContent = noticeKey ? text(noticeKey) : '';
  get('edit-saved-entry').hidden = !savedEntry;
}
function notice(name, entry) {
  noticeKey = name;
  savedEntry = entry;
  renderNotice();
}
const canEditEntry = type => type === 'observation' || activityTypes.includes(type);
const dialogError = name => { get('editor-error').textContent = name ? text(name) : ''; };

function updateVoiceButton(control, active) {
  const mode = control.dataset.voice;
  const label = mode === 'listen' ? (active ? 'stopListening' : 'listen')
    : (active ? 'finishSpeaking' : control.dataset.idleLabel || 'dictate');
  const language = control.lang || lang;
  const localized = bilingual('care', label, language, copy);
  const speaker = control.dataset.speaker;
  const name = speaker ? bilingual('care', speaker + 'Name', language, copy) : '';
  const fullLabel = [localized, control.dataset.voiceTarget, name ? '(' + name + ')' : ''].filter(Boolean).join(' ');
  control.querySelector('.voice-button-label').textContent = localized;
  control.setAttribute('aria-label', fullLabel);
  control.classList.toggle('voice-active', active);
}

const voice = createCareVoice({
  onReading: id => {
    for (const control of document.querySelectorAll('[data-voice=listen]')) {
      updateVoiceButton(control, control.dataset.voiceId === id);
    }
  },
  onReadStatus: key => { get('care-voice-status').textContent = key ? text(key) : ''; },
  onDictating: id => {
    for (const control of document.querySelectorAll('[data-voice=dictate]')) {
      updateVoiceButton(control, control.dataset.voiceId === id);
    }
  },
  onDictationStatus: key => {
    if (dictationStatus) dictationStatus.textContent = key ? text(key) : '';
  }
});

function button(label, action, style = 'button secondary') {
  const control = node('button', text(label), style);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

function voiceButton(kind, id, target, action, speaker = 'rahul') {
  const control = button(kind, action, 'button secondary voice-button');
  control.dataset.voice = kind;
  control.dataset.voiceId = id;
  control.dataset.voiceTarget = target;
  const label = node('span', undefined, 'voice-button-label');
  if (kind === 'listen') {
    control.dataset.speaker = speaker;
    const avatar = node('span', undefined, 'voice-avatar voice-avatar-' + speaker);
    avatar.setAttribute('aria-hidden', 'true');
    control.replaceChildren(avatar, label);
  } else {
    const space = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(space, 'svg');
    const path = document.createElementNS(space, 'path');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zm-6 8v1a6 6 0 0 0 12 0v-1M12 18v3m-3 0h6');
    icon.append(path);
    control.replaceChildren(icon, label);
  }
  updateVoiceButton(control, kind === 'listen' && voice.readingId() === id);
  return control;
}

function link(label, target) {
  const anchor = node('a', text(label), 'text-link');
  anchor.href = target;
  return anchor;
}

function makeOptions(control, values, current) {
  control.replaceChildren();
  for (const item of values) {
    const option = item ? node('option', text(item)) : node('option', '—');
    option.value = item;
    control.append(option);
  }
  if (values.includes(current)) control.value = current;
}

function renderState() {
  const pending = events.some(event => !event.synced);
  const state = !key ? 'local' : needsSignIn ? 'backupSignInNeeded' : !navigator.onLine ?
    (pending ? 'offlinePending' : 'offlineBackedUp') : syncing ? (pending ? 'backupInProgress' : 'syncing') :
    backupIssue || (pending ? 'pending' : 'online');
  const status = get('workspace-status');
  const message = text(state);
  if (status.textContent !== message) status.textContent = message;
  const progress = get('backup-progress');
  const progressMessage = state === 'backupInProgress' ? message : '';
  if (progress.textContent !== progressMessage) progress.textContent = progressMessage;
  get('backup-sign-in').hidden = !needsSignIn || !navigator.onLine;
  renderFieldReadiness();
  const onlineActions = get('online-tools-actions');
  if (!navigator.onLine && onlineActions.contains(document.activeElement)) {
    get('online-tools-title').focus({ preventScroll:true });
  }
  onlineActions.hidden = !navigator.onLine;
  get('online-tools-offline').hidden = navigator.onLine;
  const lastBackup = get('last-backup');
  lastBackup.hidden = !key;
  if (key) {
    const date = storage.getItem(lastBackupSlot);
    if (date && Number.isFinite(Date.parse(date))) {
      const time = node('time', fmtTime(date));
      time.dateTime = date;
      lastBackup.replaceChildren(text('lastBackup') + ' ', time);
    } else {
      lastBackup.textContent = text('noBackupYet');
    }
  }
  get('restore-status').textContent = text(syncing ? 'restoreWorking' : 'restoreWaiting');
  get('retry-restore').disabled = syncing;
  get('retry-restore').textContent = text(needsSignIn ? 'signInAgain' : 'retryRestore');
}

function renderFieldReadiness() {
  const indicators = { diary:'offline-readiness', voice:'offline-voice-tips', scanner:'offline-scanner' };
  for (const [kind, id] of Object.entries(indicators)) {
    const preparing = (kind === 'voice' && fieldReadiness?.voicePreparing) || (kind === 'scanner' && scannerPreparing);
    const state = fieldReadiness?.[kind];
    const indicator = get(id);
    const message = text(preparing ? 'offlinePreparing' : state === undefined ? 'fieldChecking' : state ? 'fieldReady' : 'fieldNotReady');
    if (indicator.textContent !== message) indicator.textContent = message;
    indicator.dataset.state = preparing || state === undefined ? 'checking' : state ? 'ready' : 'missing';
  }
  get('prepare-scanner').hidden = fieldReadiness?.scanner !== false;
  get('download-scanner').disabled = scannerPreparing || !navigator.onLine || !navigator.serviceWorker?.controller;
  get('offline-access-help').hidden = fieldReadiness?.diary !== false && fieldReadiness?.voice !== false;
}

async function checkOfflineReadiness() {
  const attempt = ++readinessCheck;
  const worker = navigator.serviceWorker?.controller;
  let result;
  if (worker) {
    result = await new Promise(resolve => {
      const channel = new MessageChannel();
      const finish = value => {
        clearTimeout(timeout);
        channel.port1.close();
        resolve(value);
      };
      let timeout = setTimeout(() => finish(null), 5000);
      channel.port1.onmessage = ({ data }) => {
        if (data?.voicePreparing && attempt === readinessCheck) {
          fieldReadiness = data;
          renderFieldReadiness();
          clearTimeout(timeout);
          timeout = setTimeout(() => finish(null), 120000);
        } else finish(data);
      };
      try {
        worker.postMessage({ type:'check-field-offline', language:lang,
          repair:navigator.onLine && (setupLanguageChosen || sampleMode) }, [channel.port2]);
      } catch {
        finish(null);
      }
    });
  }
  if (attempt !== readinessCheck) return;
  fieldReadiness = {
    diary: (result?.diary ?? fieldReadiness?.diary) === true,
    voice: result?.voice === true && Boolean(window.AudioContext || window.webkitAudioContext),
    scanner: result?.scanner === true
  };
  renderFieldReadiness();
}

get('download-scanner').addEventListener('click', async () => {
  const worker = navigator.serviceWorker?.controller;
  if (!worker || !navigator.onLine || scannerPreparing) return;
  scannerPreparing = true;
  renderFieldReadiness();
  await new Promise(resolve => {
    const channel = new MessageChannel();
    const finish = () => { clearTimeout(timeout); channel.port1.close(); resolve(); };
    const timeout = setTimeout(finish, 120000);
    channel.port1.onmessage = finish;
    try { worker.postMessage({ type:'prepare-field-scanner' }, [channel.port2]); }
    catch { finish(); }
  });
  scannerPreparing = false;
  renderFieldReadiness();
  void checkOfflineReadiness();
});

function recordList(cycle) {
  const filter = get('filter').value;
  const thisWeek = get('diary-period').value === 'week';
  const now = new Date();
  const today = localDay(now);
  const monday = addDays(today, -((now.getDay() + 6) % 7));
  const initial = { type: 'planting', date: cycle.planted, product: cycle.seed };
  const log = [ ...cycle.log, initial ].sort((a, b) => b.date.localeCompare(a.date));
  const matches = log.filter(entry => (filter === 'all' || entry.type === filter) &&
    (!thisWeek || (entry.date >= monday && entry.date <= today)));
  const entries = matches.slice(0, pageSize).map(entry => {
    const item = node('li', undefined, 'entry');
    const time = node('time', fmtDate(entry.date));
    time.dateTime = entry.date;
    const body = node('div');
    body.append(node('strong', text(entry.type)));
    const details = [entry.product, entry.quantity !== undefined ? formatAmount(entry) : '',
      entry.stage ? text(entry.stage) : '', entry.moisture ? text(entry.moisture) : '',
      line('moisturePercent', entry.moistureValue), line('rain', entry.rain), line('temp', entry.temperature),
      line('humidity', entry.humidity), entry.type === 'diagnosis' ? reportText(entry) : '', entry.notes].filter(Boolean);
    for (const detail of details) body.append(node('p', detail));
    if (canEditEntry(entry.type)) {
      const edit = button('editEntry', () => openEditor('edit', { entry }), 'bare');
      edit.dataset.diaryEntry = entry.id;
      edit.setAttribute('aria-label', [text('editEntry'), text(entry.type), fmtDate(entry.date)].join(' '));
      body.append(edit);
    }
    item.append(time, body);
    return item;
  });
  get('entries').replaceChildren(...entries);
  if (!entries.length) get('entries').append(node('li', text('noNotes'), 'quiet'));
  get('more').hidden = matches.length <= pageSize;
}

function printCropSummary() {
  const cycle = selected();
  if (!cycle) return;
  const sheet = get('crop-print');
  const title = node('h1', text('cropSummary'));
  title.id = 'crop-print-title';
  sheet.replaceChildren(title, node('h2', text(cycle.crop) + ' · ' + plotName(cycle)),
    node('p', line('planted', fmtDate(cycle.planted))));
  if (cycle.seed) sheet.append(node('p', line('seed', cycle.seed)));
  sheet.append(node('h2', text('harvestSummary')), ...harvestSummaryContent(cycle));
  sheet.append(node('h2', text('waterSummary')));
  const irrigation = cycle.log.filter(entry => entry.type === 'irrigation');
  if (!irrigation.length) {
    sheet.append(node('p', text('noWatering')));
  } else {
    const table = node('table');
    const heading = table.createTHead().insertRow();
    for (const label of ['date', 'printAmount']) {
      const cell = node('th', text(label));
      cell.scope = 'col';
      heading.append(cell);
    }
    const body = table.createTBody();
    for (const entry of irrigation.slice(0, 12)) {
      const row = body.insertRow();
      row.insertCell().textContent = fmtDate(entry.date);
      row.insertCell().textContent = entry.quantity == null ? text('amountNotRecorded') : formatAmount(entry);
    }
    sheet.append(table);
    if (irrigation.length > 12) sheet.append(node('p', text('latestWatering')));
  }
  document.body.classList.add('printing-crop');
  window.print();
}

function harvestSummaryContent(cycle) {
  const { count, incomplete, totals } = harvestSummary(cycle.log, identifyUnit);
  if (!count) return [node('p', text('noHarvest'))];
  const content = [];
  if (totals.length) {
    const list = node('ul', undefined, 'harvest-totals');
    list.append(...totals.map(total => node('li', formatAmount(total))));
    content.push(list);
  }
  if (incomplete) content.push(node('p', text('harvestIncomplete'), 'quiet'));
  return content;
}

function reportText(entry) {
  const condition = conditions[entry.condition];
  const label = localize('conditions', entry.condition, lang, condition?.[lang] ?? condition?.en)?.name ||
    scanHint(entry.condition, lang) || text('noMatch');
  return entry.score !== undefined
    ? label + ' · ' + text('reportScore') + ' ' + new Intl.NumberFormat(lang, { style: 'percent' }).format(entry.score)
    : label;
}

function renderAdvice(cycle, soilCheckedToday) {
  const advice = get('advice');
  const more = get('more-tips');
  const additional = get('more-advice');
  advice.replaceChildren();
  additional.replaceChildren();
  more.hidden = true;
  const checks = recommendations(cycle);
  const guidance = new Set(['planting', ...checks.map(check => check.source).filter(Boolean)]);
  if (latestForecast(cycle)) guidance.add('forecast');
  const sourceLabels = { planting:'advisories', water:'wateringGuidance', pest:'plantHealthGuidance', forecast:'forecastProvider' };
  const guidanceItems = [...guidance].map(source => {
    const item = node('li');
    item.append(link(sourceLabels[source] || 'plantingGuidance', sources[source]));
    return item;
  });
  get('online-guidance').replaceChildren(...guidanceItems);
  if (cycle.closed) {
    advice.append(node('p', text('complete'), 'quiet'));
    return;
  }
  checks.sort((first, second) => {
    if (first.title === 'diseaseCheck') return -1;
    if (second.title === 'diseaseCheck') return 1;
    if (soilCheckedToday) {
      if (first.title === 'waterCheck') return 1;
      if (second.title === 'waterCheck') return -1;
    }
    return (first.due ?? '9999').localeCompare(second.due ?? '9999');
  });
  const items = checks.map(recommendation => {
    const item = node('div', undefined, 'advice-item');
    item.append(node('strong', text(recommendation.title)), node('p', text(recommendation.body)));
    const reason = node('p', undefined, 'tip-reason');
    reason.append(node('strong', text('whyCheck')), ' ' + text(recommendation.why));
    item.append(reason);
    if (recommendation.due) {
      const date = node('p');
      const time = node('time', fmtDate(recommendation.due));
      time.dateTime = recommendation.due;
      date.append(text('suggestedCheckDate') + ' ', time);
      item.append(date);
    }
    if (recommendation.previous && recommendation.title !== 'waterCheck') {
      item.append(node('p', line('previous', fmtDate(recommendation.previous))));
    }
    const actions = node('div', undefined, 'workspace-identity');
    if (['pestCheck', 'diseaseCheck'].includes(recommendation.title) || (recommendation.title === 'waterCheck' && !soilCheckedToday)) {
      const waterCheck = recommendation.title === 'waterCheck';
      const action = button(waterCheck ? 'checkSoil' : 'recordWhatYouSaw',
        () => openEditor(waterCheck ? 'soilCheck' : 'scout'), 'button primary');
      action.dataset.tipAction = waterCheck ? 'soilCheck' : 'scout';
      actions.append(action);
    }
    const tipId = cycle.id + '/' + recommendation.title;
    actions.append(voiceButton('listen', tipId, text(recommendation.title),
      () => void voice.listen(tipId, tipClips(recommendation), lang), 'gauri'));
    actions.append(button('addReminder', () => openEditor('reminder', recommendation), 'bare'));
    item.append(actions);
    return item;
  });
  advice.append(items[0]);
  if (items.length > 1) {
    additional.append(...items.slice(1));
    more.hidden = false;
  }
}

function renderReminders(cycle) {
  const list = node('ul', undefined, 'reminder-list');
  const completed = node('ul', undefined, 'reminder-list');
  const today = localDay();
  let dueCount = 0;
  for (const reminder of cycle.reminders) {
    const item = node('li', undefined, 'reminder-item');
    const description = node('div');
    description.append(node('strong', reminder.taskKey ? text(reminder.taskKey) : reminder.task));
    const due = new Date(reminder.due).getTime() <= Date.now();
    const status = reminder.done ? text('done') : due ? text('due') : '';
    if (due && !reminder.done && !cycle.closed) dueCount++;
    description.append(node('p', [status, fmtTime(reminder.due)].filter(Boolean).join(' · '), due && !reminder.done ? 'status-due' : 'quiet'));
    item.append(description);
    if (!reminder.done) {
      const actions = node('div', undefined, 'reminder-actions');
      actions.append(button('markDone', async () => {
        if (await commit('done', { reminder: reminder.id }, cycle.id)) get('reminder-summary').focus({ preventScroll:true });
      }, 'bare'));
      if (!cycle.closed && localDay(new Date(reminder.due)) <= today) {
        const postpone = button('remindTomorrow', async () => {
          const tomorrow = new Date();
          const previous = new Date(reminder.due);
          tomorrow.setDate(tomorrow.getDate() + 1);
          tomorrow.setHours(previous.getHours(), previous.getMinutes(), previous.getSeconds(), previous.getMilliseconds());
          postpone.disabled = true;
          if (await commit('postpone', { reminder:reminder.id, due:tomorrow.toISOString() }, cycle.id, { success:'reminderMoved' })) {
            get('reminder-summary').focus({ preventScroll:true });
          }
          postpone.disabled = false;
        }, 'bare');
        postpone.dataset.remindTomorrow = '';
        actions.append(postpone);
      }
      if (!cycle.closed) {
        const options = node('details', undefined, 'secondary-options');
        options.append(node('summary', text('reminderOptions')),
          button('changeReminderDate', () => openEditor('reminderDate', { reminder }), 'bare'),
          button('cancelReminder', async () => {
            if (!window.confirm(text('confirmCancelReminder'))) return;
            if (await commit('reminderCancel', { reminder:reminder.id }, cycle.id, { success:'reminderCancelled' })) {
              get('reminder-summary').focus({ preventScroll:true });
            }
          }, 'bare'));
        actions.append(options);
      }
      item.append(actions);
    }
    (reminder.done ? completed : list).append(item);
  }
  get('reminders').replaceChildren(list);
  if (!cycle.reminders.length) get('reminders').replaceChildren(node('p', text('noReminders'), 'quiet'));
  else if (!list.childElementCount) get('reminders').replaceChildren(node('p', text('noOpenReminders'), 'quiet'));
  get('completed-list').replaceChildren(completed);
  get('completed-reminders').hidden = !completed.childElementCount;
  get('reminder-summary').textContent = text('scheduled') +
    (dueCount ? ' (' + number(dueCount) + ' ' + text('remindersDue') + ')' : '');
}

function renderConditions(cycle) {
  const panel = get('conditions-summary');
  const observation = cycle.log.find(event => event.type === 'observation');
  const forecast = latestForecast(cycle);
  panel.replaceChildren();
  const cropDetails = [cycle.region, cycle.seed].filter(Boolean);
  if (cropDetails.length) panel.append(node('p', cropDetails.join(' · '), 'quiet'));
  if (observation) {
    const values = [fmtDate(observation.date), observation.stage ? text(observation.stage) : '',
      observation.moisture ? text(observation.moisture) : '', line('moisturePercent', observation.moistureValue),
      line('temp', observation.temperature), line('rain', observation.rain), line('humidity', observation.humidity)].filter(Boolean);
    panel.append(node('p', values.join(' · '), 'quiet'));
  } else panel.append(node('p', text('noObs'), 'quiet'));
  if (forecast) {
    const stale = Date.now() - Date.parse(forecast.created) > 12 * 3_600_000 || forecast.date !== localDay();
    const status = stale ? ' · ' + text('stale') : '';
    panel.append(node('strong', text('forecast')), node('p', fmtDate(forecast.date) + ' · ' + number(forecast.temperature) +
      ' °C · ' + number(forecast.rain) + ' mm · ' + number(forecast.humidity) + '%' + status, 'quiet'));
  }
}

function renderField(cycle) {
  const field = get('field-heading');
  field.textContent = cycle ? text(cycle.crop) + ' · ' + plotName(cycle) : text('field');
  get('field').setAttribute('aria-labelledby', cycle ? 'field-heading' : 'empty-title');
  get('field-intro').hidden = !cycle;
  get('empty').hidden = Boolean(cycle);
  get('field-content').hidden = !cycle;
  for (const panel of document.querySelectorAll('[data-needs-crop]')) panel.hidden = !cycle;
  for (const panel of document.querySelectorAll('[data-no-crop]')) panel.hidden = Boolean(cycle);
  const today = localDay();
  const croppedYet = Boolean(cycle && cycle.planted <= today);
  get('field-actions').hidden = !croppedYet || cycle.closed;
  get('observation-actions').hidden = Boolean(cycle?.closed);
  const scanLink = get('scan-link');
  const scanQuery = new URLSearchParams({ app:'1' });
  if (sampleMode) {
    scanQuery.set('sample', '1');
    scanQuery.set('lang', lang);
  }
  if (!sampleMode && croppedYet && !cycle.closed && supportsQuickCrop(cycle.crop)) {
    scanQuery.set('cycle', cycle.id);
    scanQuery.set('crop', cycle.crop);
  }
  scanLink.href = './scanner.html?' + scanQuery;
  get('field-open-scanner').href = scanLink.href;
  get('diary-add-work').hidden = !croppedYet || cycle.closed;
  document.querySelector('[data-open=reminder]').hidden = !cycle || cycle.closed;
  document.querySelector('[data-open=observation]').disabled = !croppedYet;
  const stageLabel = get('current-stage');
  stageLabel.hidden = !cycle;
  if (!cycle) return;
  const soilToday = !cycle.closed && cycle.log.find(entry => entry.type === 'observation' && entry.date === today && entry.moisture);
  get('soil-today').hidden = !soilToday;
  get('soil-today-result').textContent = soilToday ? text('soilCheckedToday') + ' · ' + text(soilToday.moisture) : '';
  get('weather').hidden = sampleMode || cycle.closed;
  get('undo-watering').hidden = !latestQuickWater(cycle);
  get('undo-final-harvest').hidden = !cycle.closed;
  get('start-next-season').hidden = !cycle.closed || sampleMode;
  get('harvest-summary').hidden = !cycle.closed;
  if (cycle.closed) get('harvest-totals').replaceChildren(...harvestSummaryContent(cycle));
  get('field-context').textContent = text('planted') + ' ' + fmtDate(cycle.planted);
  const lastWatering = cycle.log.find(entry => entry.type === 'irrigation' && entry.date <= today);
  get('last-watering').hidden = !lastWatering;
  if (lastWatering) {
    const date = lastWatering.date === today ? text('dateToday').toLocaleLowerCase(lang) :
      lastWatering.date === addDays(today, -1) ? text('dateYesterday').toLocaleLowerCase(lang) : fmtDate(lastWatering.date);
    const amount = lastWatering.quantity === undefined ? '' : ' · ' + formatAmount(lastWatering);
    get('last-watering').textContent = text('lastWatering') + ' ' + date + amount;
  }
  const lastStage = cycle.log.find(entry => entry.type === 'observation' && entry.stage)?.stage;
  const stage = cycle.closed ? 'harvested' : !croppedYet ? 'planned' : lastStage || 'planted';
  const stageName = text(stage === 'planted' ? 'justPlanted' : stage);
  stageLabel.textContent = lastStage && !cycle.closed && croppedYet ? text('stageRecorded') + ' · ' + stageName : stageName;
  const stageStrip = get('stage-strip');
  const stageIndex = stageKeys.indexOf(stage);
  stageStrip.hidden = stageIndex < 0;
  [...stageStrip.children].forEach((segment, index) => segment.toggleAttribute('data-current-stage', index === stageIndex));
  const latest = cycle.log.find(entry => entry.type !== 'forecast');
  const workDate = latest?.date || cycle.planted;
  const workTime = node('time', fmtDate(workDate));
  workTime.dateTime = workDate;
  get('field-latest-work').replaceChildren(text(latest?.type || (croppedYet ? 'planting' : 'planned')) + ' · ', workTime);
  const pending = cycle.reminders.filter(reminder => !reminder.done).length;
  get('field-pending-work').textContent = pending === 1 ? text('onePendingTask') :
    pending ? text('pendingTasks').replace('{count}', number(pending)) : text('noOpenReminders');
  const filter = get('filter');
  makeOptions(filter, ['all','planting',...activityTypes,'observation','diagnosis','forecast'], filter.value);
  renderAdvice(cycle, Boolean(soilToday));
  renderReminders(cycle);
  recordList(cycle);
  renderConditions(cycle);
}

function render() {
  view = project(events);
  const today = localDay();
  displayedDay = today;
  const groups = [
    ['growingCrops', view.cycles.filter(cycle => !cycle.closed && cycle.planted <= today)],
    ['plannedCrops', view.cycles.filter(cycle => !cycle.closed && cycle.planted > today)],
    ['harvestedCrops', view.cycles.filter(cycle => cycle.closed)]
  ].filter(([, cycles]) => cycles.length);
  if (linkedCycleId && view.cycles.some(cycle => cycle.id === linkedCycleId)) {
    selectedId = linkedCycleId;
    linkedCycleId = null;
    pageSize = 20;
  }
  if (!selected()) selectedId = groups[0]?.[1][0].id;
  get('crop-controls').hidden = !view.cycles.length;
  const picker = get('cycles');
  picker.replaceChildren(...groups.map(([label, cycles]) => {
    const group = node('optgroup');
    group.label = text(label);
    for (const cycle of cycles) {
      const name = text(cycle.crop) + ' · ' + plotName(cycle);
      const option = node('option', cycle.closed ? name + ' · ' + fmtDate(cycle.planted) : name);
      option.value = cycle.id;
      group.append(option);
    }
    return group;
  }));
  if (selectedId) picker.value = selectedId;
  get('account-name').textContent = view.profile?.name || text('profile');
  get('account-region').textContent = view.profile?.region || '';
  get('account-region').hidden = !view.profile?.region;
  renderField(selected());
  renderState();
  renderDraftControls();
  if (booted) renderSetup();
}

function renderSetupGuide() {
  const page = document.body.dataset.carePage;
  const clip = page === 'language' ? 'setup-language' : page === 'text-size' ? 'setup-text-size' :
    page === 'account' && mode === 'signup' ? 'setup-create' :
    page === 'account' && mode === 'phoneLogin' ? 'setup-sign-in' : '';
  const guide = get('setup-guide');
  guide.hidden = !clip;
  const guideLanguage = page === 'language' ? setupLanguage : lang;
  if (page === 'language') {
    const next = get('save-setup-language');
    next.textContent = bilingual('care', 'setupSave', guideLanguage, copy);
    next.lang = guideLanguage;
    selectSetupLanguage(guideLanguage);
  }
  const signature = clip + '/' + guideLanguage;
  if (guide.dataset.guide === signature) return;
  guide.dataset.guide = signature;
  if (voice.readingId()?.startsWith('setup-guide-')) voice.stopReading();
  if (!clip) return;
  const status = get('setup-guide-status');
  const isGauri = page === 'text-size';
  const speaker = isGauri ? 'gauri' : 'rahul';
  status.textContent = '';
  get('setup-guide-avatar').classList.toggle('helper-girl', isGauri);
  get('setup-guide-avatar').classList.toggle('helper-boy', !isGauri);
  const transcript = get('setup-guide-copy');
  status.lang = guideLanguage;
  const id = 'setup-guide-' + guideLanguage;
  const target = page === 'language' ? languages[guideLanguage] : '';
  const name = get('setup-guide-name');
  name.textContent = bilingual('care', speaker + 'Name', guideLanguage, copy);
  name.lang = guideLanguage;
  transcript.textContent = bilingual('guides', clip, guideLanguage, setupGuides);
  transcript.lang = guideLanguage;
  const listen = voiceButton('listen', id, target, () => void voice.listen(id, [clip], guideLanguage, key => {
    status.textContent = key ? bilingual('care', key, guideLanguage, copy) : '';
  }), speaker);
  listen.classList.add('instruction-audio');
  listen.lang = guideLanguage;
  listen.setAttribute('aria-describedby', transcript.id + ' ' + status.id);
  updateVoiceButton(listen, false);
  get('setup-guide-audio').replaceChildren(listen);
}

function renderSetup() {
  const restoring = Boolean(key && storage.getItem(restoreSlot));
  const hasFarm = Boolean(key || view.profile || view.cycles.length);
  get('restore-pending').hidden = !restoring;
  get('care-workspace').hidden = !hasFarm || restoring;
  get('workspace-nav').hidden = !hasFarm || restoring;
  get('care-language').hidden = !hasFarm && !restoring;
  get('setup-language').hidden = restoring || hasFarm || setupLanguageChosen;
  const sizeStep = get('setup-text-panel');
  sizeStep.hidden = restoring || hasFarm || !setupLanguageChosen || setupTextSizeChosen;
  const signIn = get('setup-profile');
  signIn.hidden = restoring || hasFarm || !setupLanguageChosen || !setupTextSizeChosen;
  const page = !signIn.hidden ? 'account' :
    !sizeStep.hidden ? 'text-size' : !get('setup-language').hidden ? 'language' : 'workspace';
  get('setup-masthead').hidden = page === 'workspace';
  if (document.body.dataset.carePage !== page) {
    if (page === 'language') setupLanguage = lang;
    document.body.dataset.carePage = page;
    window.scrollTo(0, 0);
  }
  get('setup-sign-in-help').hidden = Boolean(key);
  get('sample-banner').hidden = !sampleMode;
  get('account-tools').hidden = sampleMode;
  get('profile-button').hidden = sampleMode;
  get('add-crop').hidden = sampleMode;
  get('edit-crop-details').hidden = sampleMode;
  if (hasFarm && !restoring) showWorkspaceView();
  if (!signIn.hidden && !editor.open) openEditor('phoneLogin');
  renderSetupGuide();
}

function renderLanguage() {
  document.documentElement.lang = lang;
  for (const slider of document.querySelectorAll('[data-text-size]')) renderTextSizePreview(slider);
  renderFarmTips(lang);
  document.title = text('care') + ' | ' + text('brandName');
  selectAccountLanguage(lang);
  for (const item of document.querySelectorAll('[data-copy]')) item.textContent = text(item.dataset.copy);
  for (const item of document.querySelectorAll('[data-label]')) item.setAttribute('aria-label', text(item.dataset.label));
  for (const link of document.querySelectorAll('[data-sample-entry]')) link.href = './?sample=1&lang=' + lang;
  renderNotice();
  render();
}

async function refresh() {
  events = await allEvents();
  render();
}

async function synchronize() {
  if (sampleMode || syncing || accountChanging || !key || needsSignIn || !navigator.onLine) return false;
  clearTimeout(backupRetry);
  const syncKey = key;
  syncing = true;
  let completed = false;
  let appliedBatch = false;
  let retry = false;
  renderState();
  try {
    const dependent = new Set(['logEdit','logUndo','done','postpone','reminderDate','reminderCancel']);
    const pending = (await allEvents()).filter(event => !event.synced)
      .sort((a, b) => Number(b.kind === 'cycle') - Number(a.kind === 'cycle') ||
        Date.parse(a.created) - Date.parse(b.created) || Number(dependent.has(a.kind)) - Number(dependent.has(b.kind)));
    let cursor = Number(storage.getItem(cursorSlot)) || 0;
    let more = true;
    while (pending.length || more) {
      if (storage.getItem(keySlot) !== syncKey) return false;
      const batch = pending.splice(0, 50).map(({ synced, ...event }) => event);
      const response = await api('sync', syncKey, { method: 'POST', body: JSON.stringify({ cursor, events: batch }) });
      if (storage.getItem(keySlot) !== syncKey) return false;
      await saveEvents([...batch, ...response.events].map(event => ({ ...event, synced: true })));
      appliedBatch = true;
      if (storage.getItem(keySlot) !== syncKey) return false;
      cursor = response.cursor;
      more = response.more;
      storage.setItem(cursorSlot, String(cursor));
      const lastBackup = response.lastBackedUpAt;
      const previous = Date.parse(storage.getItem(lastBackupSlot));
      if (lastBackup && (!Number.isFinite(previous) || Date.parse(lastBackup) > previous)) {
        storage.setItem(lastBackupSlot, lastBackup);
      }
    }
    storage.removeItem(restoreSlot);
    backupIssue = undefined;
    backupRetryDelay = 2000;
    await refresh();
    completed = true;
    return true;
  } catch (error) {
    if (storage.getItem(keySlot) !== syncKey) return false;
    retry = error.status === 408 || error.status === 429 || error.status >= 500 ||
      ['TypeError', 'TimeoutError', 'AbortError'].includes(error.name);
    if (error.status === 401 && storage.getItem(phoneLinkedSlot)) needsSignIn = true;
    backupIssue = retry ? 'backupTryAgain' : 'backupReview';
    if (appliedBatch && storage.getItem(keySlot) === syncKey) await refresh().catch(() => {});
    if (!retry) notice(error.status === 401 ? 'sessionExpired' : error.status === 409 || error.status === 422 ? 'conflict' : 'serverError', savedEntry);
    return false;
  } finally {
    syncing = false;
    renderState();
    if (retry && key === syncKey && navigator.onLine) {
      backupRetry = setTimeout(() => { if (key === syncKey) void synchronize(); }, backupRetryDelay);
      backupRetryDelay = Math.min(60000, backupRetryDelay * 2);
    }
    if (completed && events.some(event => !event.synced)) void synchronize();
  }
}

async function commit(kind, data, cycle = null, { quickWater = false, repeatWatering = false, draftId, success, onError = editor.open ? dialogError : notice } = {}) {
  if (!booted || accountChanging) return false;
  const event = { id:draftId || crypto.randomUUID(), cycle, kind, created:new Date().toISOString(), data };
  try {
    if (quickWater && !repeatWatering) {
      if (!await addWateringOnce(event)) {
        await refresh();
        dialogError('wateringDateExists');
        return false;
      }
    } else if (kind === 'logEdit' || kind === 'logUndo') {
      if (!await addDiaryChange(event)) {
        await refresh();
        onError('entryUnavailable');
        return false;
      }
    } else if (draftId) {
      await saveDraftEvent(event);
    } else {
      await saveEvents([event]);
    }
    if (kind === 'cycle') {
      linkedCycleId = null;
      selectedId = event.id;
      storage.setItem(selectionSlot, selectedId);
    }
    await refresh();
  } catch {
    onError('storageError');
    return false;
  }
  const message = success || (quickWater ? 'waterSaved' : { cycleEdit:'changesSaved', logEdit:'changesSaved', logUndo:'waterUndone' }[kind] || 'created');
  notice(message, kind === 'log' && canEditEntry(data.type) ? { id:event.id, cycle } : undefined);
  void synchronize();
  return true;
}

function addInstruction(container, clip, label) {
  const status = node('p', undefined, 'voice-status');
  const id = 'instruction-' + clip;
  const instruction = node('div', undefined, 'instruction-line');
  const description = node('p', bilingual('fields', clip, lang, fieldHelp));
  description.id = id + '-copy';
  status.id = id + '-status';
  status.setAttribute('role', 'status');
  const listen = voiceButton('listen', id, label, () => {
    void voice.listen(id, ['field-' + clip], lang, key => { status.textContent = key ? text(key) : ''; });
  });
  listen.classList.add('instruction-audio');
  listen.setAttribute('aria-describedby', description.id + ' ' + status.id);
  instruction.append(description, listen);
  container.append(instruction, status);
}

function field(name, { type = 'text', value, choices, required = false, min, max, step, maxLength = 160, label, help,
  dictate = type !== 'password' && name !== 'key', container = fields } = {}) {
  const wrapper = node('div', undefined, 'editor-field');
  const caption = node('label', text(label || name));
  const control = document.createElement(choices ? 'select' : type === 'textarea' ? 'textarea' : 'input');
  if (!choices && type !== 'textarea') control.type = type;
  control.name = name;
  control.id = 'edit-' + name;
  control.required = required;
  if (choices) makeOptions(control, choices, value);
  else if (type === 'checkbox') control.checked = Boolean(value);
  else if (value !== undefined) control.value = value;
  if (['text', 'textarea', 'tel', 'password'].includes(type)) control.maxLength = maxLength;
  if (min !== undefined) control.min = min;
  if (max !== undefined) control.max = max;
  if (step !== undefined) control.step = step;
  if (type === 'checkbox') wrapper.classList.add('inline-check');
  caption.htmlFor = control.id;
  const instruction = help || label || name;
  const description = bilingual('fields', instruction, lang, fieldHelp);
  const status = node('p', undefined, 'voice-status');
  status.id = control.id + '-voice-status';
  status.setAttribute('role', 'status');
  const header = node('div', undefined, 'editor-field-heading');
  const helpId = control.id + '-help';
  const listen = voiceButton('listen', helpId, text(label || name), () => {
    const clip = 'field-' + instruction + (control.required && instruction !== 'key' ? '-required' : '');
    void voice.listen(helpId, [clip], lang, key => { status.textContent = key ? text(key) : ''; });
  });
  listen.classList.add('instruction-audio');
  listen.setAttribute('aria-describedby', status.id);
  header.append(caption, listen);
  wrapper.append(header, control);
  if (dictate) {
    wrapper.classList.add('has-dictation');
    const mic = voiceButton('dictate', control.id, text(label || name), () => {
      if (dictationStatus && dictationStatus !== status) dictationStatus.textContent = '';
      dictationStatus = status;
      voice.dictate(control, lang);
    });
    if (choices || (type !== 'text' && type !== 'textarea')) {
      mic.dataset.idleLabel = 'speakValue';
      updateVoiceButton(mic, false);
    }
    mic.title = text('micHelp');
    mic.setAttribute('aria-describedby', status.id);
    wrapper.append(mic);
  }
  if (description) {
    const hint = node('p', description, 'editor-field-hint');
    hint.id = control.id + '-hint';
    control.setAttribute('aria-describedby',hint.id);
    header.after(hint);
  }
  wrapper.append(status);
  container.append(wrapper);
  return control;
}

function optionalFields(label = 'moreDetails') {
  const details = node('details', undefined, 'optional-fields');
  const body = node('div', undefined, 'editor-fields');
  details.append(node('summary', text(label)), body);
  details.addEventListener('toggle', () => {
    if (details.open || !details.isConnected) return;
    if (details.querySelector('[data-voice=listen].voice-active')) voice.stopReading();
    if (details.querySelector('[data-voice=dictate].voice-active')) {
      voice.stopDictation();
      if (dictationStatus) dictationStatus.textContent = '';
    }
  });
  fields.append(details);
  return body;
}

function diaryDate(planted, value, { collapseCalendar = false } = {}) {
  const today = localDay();
  const date = field('date', { type:'date', value:value || today, min:planted, max:today, required:true });
  const group = node('div', undefined, 'date-shortcuts');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', text('dateShortcuts'));
  let calendar;
  if (collapseCalendar) {
    const body = optionalFields('anotherDate');
    calendar = body.parentElement;
    calendar.dataset.soilCalendar = '';
    fields.insertBefore(group, calendar);
    body.append(date.parentElement);
  } else {
    date.parentElement.append(group);
  }
  const shortcuts = [['dateToday', today], ['dateYesterday', addDays(today, -1)]].map(([label, day]) => {
    const control = button(label, () => {
      if (voice.isDictating()) {
        voice.stopDictation();
        if (dictationStatus) dictationStatus.textContent = '';
      }
      date.value = day;
      date.dispatchEvent(new Event('input', { bubbles:true }));
      date.dispatchEvent(new Event('change', { bubbles:true }));
      if (calendar) calendar.open = false;
    }, 'button secondary date-choice');
    control.disabled = day < date.min || day > date.max;
    group.append(control);
    return { control, day };
  });
  const update = () => {
    for (const { control, day } of shortcuts) control.setAttribute('aria-pressed', String(date.value === day));
  };
  date.addEventListener('input', update);
  date.addEventListener('change', update);
  update();
  return date;
}

function wateringAmountShortcut(cycle, date, quantity, unit, details, irrigation = () => true) {
  let last;
  const use = button('useLastAmount', () => {
    if (!last) return;
    if (voice.isDictating()) {
      voice.stopDictation();
      if (dictationStatus) dictationStatus.textContent = '';
    }
    quantity.value = last.quantity;
    unit.value = last.unit ? displayUnit(last.unit) : '';
    details.open = true;
    unit.dispatchEvent(new Event('input', { bubbles:true }));
  }, 'bare editor-detail-link use-last-water');
  details.before(use);
  const update = () => {
    last = irrigation() && date.value ? cycle.log.find(entry =>
      entry.type === 'irrigation' && entry.date <= date.value && Number.isFinite(entry.quantity)) : undefined;
    use.hidden = !last;
    if (last) use.textContent = text('useLastAmount') + ' · ' + formatAmount(last);
  };
  date.addEventListener('input', update);
  date.addEventListener('change', update);
  update();
  return update;
}

function unitShortcuts(input, activity, ignoreEntry) {
  const group = node('div', undefined, 'unit-shortcuts');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', text('chooseUnit'));
  input.parentElement.append(group);
  const unitKey = value => identifyUnit(value) ?? value.trim().normalize('NFC').toLocaleLowerCase(lang);
  const markSelected = () => {
    for (const control of group.children) {
      control.setAttribute('aria-pressed', String(unitKey(input.value) === control.dataset.unit));
    }
  };
  input.addEventListener('input', markSelected);
  input.addEventListener('change', markSelected);
  const renderUnits = () => {
    const type = activity();
    const presets = unitsByActivity[type] || [];
    const recent = view.cycles.flatMap(cycle => cycle.log)
      .filter(entry => entry.type === type && entry.unit && entry.id !== ignoreEntry)
      .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))[0]?.unit;
    const choices = presets.filter(unit => unit !== identifyUnit(recent)).map(unit => ({
      value:unit, caption:text(unitLabels[unit])
    }));
    if (recent) {
      const known = identifyUnit(recent);
      choices.unshift({ value:recent, caption:text('lastUsedUnit') + ' · ' + (known ? text(unitLabels[known]) : recent) });
    }
    group.replaceChildren(...choices.map(({ value, caption }) => {
      const control = button('', () => {
        if (voice.isDictating()) {
          voice.stopDictation();
          if (dictationStatus) dictationStatus.textContent = '';
        }
        input.value = displayUnit(value);
        input.dispatchEvent(new Event('input', { bubbles:true }));
      }, 'button secondary unit-choice');
      control.textContent = caption;
      control.dataset.unit = unitKey(value);
      return control;
    }));
    group.hidden = !choices.length;
    markSelected();
  };
  renderUnits();
  return renderUnits;
}

function soilCheck(cycle) {
  const date = diaryDate(cycle.planted, undefined, { collapseCalendar:true });
  addInstruction(fields, 'soilCheck', text('checkSoil'));
  const choices = node('div', undefined, 'field-actions soil-choices');
  for (const moisture of ['dry', 'adequate', 'wet']) {
    const control = button(moisture, async () => {
      if (voice.isDictating()) {
        if (dictationStatus) dictationStatus.textContent = text('micFinishFirst');
        return;
      }
      if (!date.validity.valid) {
        date.closest('details').open = true;
        date.reportValidity();
        return;
      }
      for (const choice of choices.children) choice.disabled = true;
      try {
        if (await commit('log', { type:'observation', date:date.value, moisture }, cycle.id, { success:'soilSaved', onError:dialogError })) {
          if (editor.open && mode === 'soilCheck') {
            editor.close();
            get(get('soil-today').hidden ? 'today-title' : 'soil-today').focus();
          }
        }
      } finally {
        for (const choice of choices.children) choice.disabled = false;
      }
    });
    control.dataset.moisture = moisture;
    choices.append(control);
  }
  fields.append(choices);
}

function updateEditorVoice() {
  const toggle = get('editor-voice-toggle');
  const alwaysVisible = ['signup','phoneLogin','phoneCreate','phoneLink','phoneRecovery','phoneRecovered'].includes(mode);
  toggle.hidden = alwaysVisible || !fields.querySelector('[data-voice="dictate"]');
  toggle.textContent = text(voiceHelpOpen ? 'hideVoiceHelp' : 'showVoiceHelp');
  toggle.setAttribute('aria-expanded', String(voiceHelpOpen));
  form.toggleAttribute('data-voice-help', alwaysVisible || voiceHelpOpen);
}

function editCropDetails(cycle) {
  field('crop', { choices:crops, value:cycle.crop, required:true });
  field('plot', { value:cycle.plot, required:true });
  field('planted', { type:'date', value:cycle.planted, required:true });
  field('seed', { value:cycle.seed });
  field('region', { value:cycle.region });
  const container = optionalFields();
  field('soil', { value:cycle.soil, container });
  field('area', { type:'number', min:.001, max:100000, step:'any', value:cycle.area, container });
  field('maturity', { type:'number', min:1, max:730, value:cycle.maturity, container });
  field('irrigationDays', { type:'number', min:1, max:30, value:cycle.irrigationDays, container });
  field('pestReviewDays', { type:'number', min:1, max:60, value:cycle.pestReviewDays, container });
  field('fertilizerOn', { type:'date', value:cycle.fertilizerOn, container });
  field('irrigated', { type:'checkbox', value:cycle.irrigated, container });
  container.append(node('p', text('coordinates')));
  field('latitude', { type:'number', min:-90, max:90, step:'any', value:cycle.latitude, container });
  field('longitude', { type:'number', min:-180, max:180, step:'any', value:cycle.longitude, container });
}

const draftIdentifier = (entryMode, cycle) => entryMode + '/' + (cycle ?? '');

function storedDrafts() {
  try {
    return JSON.parse(storage.getItem(draftsSlot)) || {};
  } catch {
    return {};
  }
}

function availableDraft() {
  return Object.values(storedDrafts()).filter(draft => draftModes.has(draft.mode) &&
    !events.some(event => event.id === draft.id) &&
    (draft.mode === 'cycle' || view.cycles.some(cycle => cycle.id === draft.cycle &&
      (draft.mode === 'nextSeason' ? cycle.closed && !sampleMode : !cycle.closed && cycle.planted <= localDay()))))
    .sort((a, b) => b.updated - a.updated)[0];
}

function renderDraftControls() {
  const draft = availableDraft();
  for (const button of document.querySelectorAll('[data-continue-draft]')) {
    button.hidden = !draft;
    if (draft) button.textContent = text('continueDraft') + ' · ' +
      text({ cycle:'newCycle', nextSeason:'startNextSeason', log:'log', quickWater:'logWater' }[draft.mode]);
  }
  get('discard-draft').hidden = !editingDraft;
}

function saveEditorDraft() {
  if (!editor.open || !draftModes.has(mode) || get('save').disabled) return;
  const cycle = mode === 'cycle' ? null : selected()?.id;
  const draft = {
    id:editingDraft?.id || crypto.randomUUID(), mode, cycle, updated:Date.now(),
    values:Object.fromEntries([...fields.querySelectorAll('[name]')].map(input => [
      input.name, input.type === 'checkbox' ? input.checked : input.value
    ])),
    details:Boolean(fields.querySelector('.optional-fields')?.open)
  };
  try {
    const drafts = storedDrafts();
    drafts[draftIdentifier(mode, cycle)] = draft;
    storage.setItem(draftsSlot, JSON.stringify(drafts));
    editingDraft = draft;
    renderDraftControls();
  } catch {
    dialogError('storageError');
  }
}

function restoreEditorDraft(draft) {
  const controls = fields.querySelectorAll('[name]');
  for (const input of controls) {
    if (!Object.hasOwn(draft.values, input.name)) continue;
    if (input.type === 'checkbox') input.checked = Boolean(draft.values[input.name]);
    else input.value = draft.values[input.name];
  }
  for (const input of controls) input.dispatchEvent(new Event('change'));
  const details = fields.querySelector('.optional-fields');
  if (details) details.open = draft.details;
}

function removeDraft(draft) {
  if (!draft) return;
  const drafts = storedDrafts();
  const identifier = draftIdentifier(draft.mode, draft.cycle);
  if (drafts[identifier]?.id !== draft.id) return;
  delete drafts[identifier];
  storage.setItem(draftsSlot, JSON.stringify(drafts));
}

function openEditor(entryMode, preset = {}) {
  if (!booted) return;
  if (entryMode === 'diaryImport' && sampleMode) return;
  const cycle = selected();
  if (entryMode === 'nextSeason' && (!cycle?.closed || sampleMode)) return;
  const inline = !get('setup-profile').hidden;
  const authSlot = get('setup-auth-slot');
  if (inline && editor.parentElement !== authSlot) authSlot.append(editor);
  if (!inline && editor.parentElement === authSlot) get('workspace-editor-slot').after(editor);
  voice.stopReading();
  voice.stopDictation();
  dictationStatus = undefined;
  mode = entryMode;
  editingEntry = preset.entry;
  editingReminder = preset.reminder;
  repeatWateringDate = undefined;
  editingDraft = undefined;
  importSession = undefined;
  fields.replaceChildren();
  dialogError();
  const save = get('save');
  save.hidden = mode === 'account' || mode === 'soilCheck' || mode === 'diaryImport';
  save.textContent = text({ quickWater:'saveWatering', phoneLogin:'signIn', phoneCreate:'phoneCreate',
    signup:'createDiary',
    phoneLink:'phoneLink', phoneRecovery:'resetPassphrase',diaryImport:'importConfirm' }[mode] || 'save');
  get('editor-title').textContent = text({ cycle:'newCycle',nextSeason:'startNextSeason',cycleDetails:'editCropDetails',profile:'profile',log:'log',observation:'observe',
    reminder:'reminder',account:'backupAndSignIn',diaryImport:'importDiary',diagnosis:'diagnosis',quickWater:'logWater',edit:'editDiaryEntry',
    phoneLogin:'signIn',phoneCreate:'phoneCreate',phoneLink:'phoneLink',phoneRecovery:'resetPassphrase',
    signup:'createDiary',
    soilCheck:'checkSoil',scout:'recordWhatYouSaw',reminderDate:'changeReminderDate' }[mode]);
  get('remove-entry').hidden = mode !== 'edit' || !canEditEntry(editingEntry?.type);
  editingCropDetails = mode === 'cycleDetails' ? cycle : undefined;
  if (mode === 'cycle' || mode === 'nextSeason') {
    if (mode === 'nextSeason') fields.append(node('p', line('plot', plotName(cycle))));
    const crop = field('crop', { choices: ['', ...crops], required: true });
    crop.options[0].textContent = text('chooseCrop');
    if (mode === 'cycle') field('plot', { required:true });
    field('planted', { type: 'date', required: true, value: localDay() });
  } else if (mode === 'cycleDetails') {
    editCropDetails(cycle);
  } else if (mode === 'profile') {
    field('name', { label: 'farmer', value: view.profile?.name, required: true }).autocomplete = 'name';
    field('region', { value: view.profile?.region }).autocomplete = 'address-level2';
    field('area', { label: 'farmArea', type: 'number', min: .001, max: 100000, step: 'any', value: view.profile?.area });
  } else if (mode === 'quickWater') {
    fields.append(node('strong', text(cycle.crop) + ' · ' + plotName(cycle)));
    const date = diaryDate(cycle.planted);
    const dateStatus = node('p', undefined, 'quiet watering-date-status');
    dateStatus.setAttribute('role', 'status');
    const dateActions = node('div', undefined, 'workspace-identity');
    date.parentElement.append(dateStatus, dateActions);
    const updateWateringStatus = () => {
      const current = view.cycles.find(item => item.id === cycle.id);
      const logged = current?.log.find(entry => entry.type === 'irrigation' && entry.date === date.value);
      if (repeatWateringDate !== date.value) repeatWateringDate = undefined;
      const repeat = repeatWateringDate === date.value;
      dateStatus.textContent = logged ? text(repeat ? 'recordingAnotherWatering' : date.value === localDay() ? 'wateredToday' : 'wateringDateExists') : '';
      dateStatus.hidden = !logged;
      dateActions.replaceChildren();
      if (logged && !repeat) dateActions.append(
        button('editExistingWatering', () => openEditor('edit', { entry:logged }), 'bare'),
        button('confirmAnotherWatering', () => {
          repeatWateringDate = date.value;
          dialogError();
          updateWateringStatus();
          get('save').focus({ preventScroll:true });
        }, 'bare')
      );
      if (!logged && get('editor-error').textContent === text('wateringDateExists')) dialogError();
    };
    date.addEventListener('input', updateWateringStatus);
    date.addEventListener('change', updateWateringStatus);
    updateWateringStatus();
    const container = optionalFields('waterDetails');
    const quantity = field('quantity', { label:'amount', type:'number', min:0, max:1e9, step:'any', container });
    const unit = field('unit', { container });
    unitShortcuts(unit, () => 'irrigation');
    field('notes', { type:'textarea', maxLength:1200, container });
    wateringAmountShortcut(cycle, date, quantity, unit, container.parentElement);
  } else if (mode === 'soilCheck') {
    soilCheck(cycle);
  } else if (mode === 'scout') {
    diaryDate(cycle.planted);
    field('notes', { type:'textarea', maxLength:1200 });
  } else if (mode === 'edit') {
    fields.append(node('strong', text(editingEntry.type)));
    diaryDate(cycle.planted, editingEntry.date);
    if (editingEntry.type === 'observation') {
      field('moisture', { choices:['','dry','adequate','wet'], value:editingEntry.moisture });
    } else if (editingEntry.type !== 'scout') {
      field('quantity', { label:'amount', type:'number', min:0, max:1e9, step:'any', value:editingEntry.quantity });
      const unit = field('unit', { value:editingEntry.unit });
      unitShortcuts(unit, () => editingEntry.type, editingEntry.id);
    }
    field('notes', { type:'textarea', maxLength:1200, value:editingEntry.notes });
  } else if (mode === 'log') {
    const type = field('type', { choices: ['', ...activityTypes], required: true });
    type.options[0].textContent = text('chooseWork');
    const date = diaryDate(cycle.planted);
    const product = field('product');
    const final = field('final', { type: 'checkbox', label: 'finalHarvest' });
    const container = optionalFields();
    const quantity = field('quantity', { label: 'amount', type: 'number', min: 0, step: 'any', max: 1e9, container });
    const unit = field('unit', { container });
    const updateUnits = unitShortcuts(unit, () => type.value);
    const updateLastAmount = wateringAmountShortcut(cycle, date, quantity, unit, container.parentElement, () => type.value === 'irrigation');
    field('notes', { type: 'textarea', maxLength: 1200 });
    const update = () => {
      voice.stopDictation();
      final.parentElement.hidden = type.value !== 'harvest';
      final.disabled = final.parentElement.hidden;
      product.required = ['fertilizer','pesticide','fungicide'].includes(type.value);
      const productField = product.parentElement;
      if (product.required) fields.insertBefore(productField, final.parentElement);
      else container.prepend(productField);
      updateLastAmount();
      updateUnits();
    };
    type.addEventListener('change', update);
    update();
  } else if (mode === 'observation') {
    field('date', { type: 'date', value: localDay(), max: localDay(), min: cycle.planted, required: true, help: 'observationDate' });
    field('stage', { choices: ['', ...stageKeys.slice(0,-1)] });
    field('moisture', { choices: ['','dry','adequate','wet'] });
    const container = optionalFields();
    field('moistureValue', { label: 'moisturePercent', type: 'number', min: 0, max: 100, step: 'any', container });
    field('rain', { type: 'number', min: 0, max: 2000, step: 'any', container });
    field('temperature', { label: 'temp', type: 'number', min: -70, max: 70, step: 'any', container });
    field('humidity', { type: 'number', min: 0, max: 100, step: 'any', container });
    field('notes', { type: 'textarea', maxLength: 1200 });
  } else if (mode === 'reminder') {
    const task = field('task', { required: true, value: preset.title ? text(preset.title) : undefined });
    task.dataset.taskKey = preset.title || '';
    const day = [preset.due || localDay(), localDay()].sort()[1];
    field('due', { label: 'dueAt', type: 'datetime-local', value: day + 'T08:00', required: true });
  } else if (mode === 'reminderDate') {
    fields.append(node('p', editingReminder.taskKey ? text(editingReminder.taskKey) : editingReminder.task));
    const due = new Date(editingReminder.due);
    const time = [due.getHours(), due.getMinutes()].map(part => String(part).padStart(2, '0')).join(':');
    field('due', { label:'dueAt', type:'datetime-local', value:localDay(due) + 'T' + time, required:true });
  } else if (mode === 'diagnosis') {
    fields.append(node('p', reportText(report)));
    field('notes', { type: 'textarea', maxLength: 1200 });
  } else if (mode === 'account') {
    renderAccount(preset.showSignInHelp);
  } else if (mode === 'diaryImport') {
    renderDiaryImport();
  } else if (mode === 'signup') {
    field('name', { label:'farmer', required:true }).autocomplete = 'name';
    phoneField();
    passphraseField(true);
  } else {
    renderPhoneForm(mode, preset.phone);
  }
  updateEditorVoice();
  const context = get('editor-context');
  const date = get('edit-date');
  context.hidden = !cycle || !['quickWater','log','edit','observation','diagnosis','soilCheck','scout'].includes(mode);
  if (!context.hidden) {
    const updateContext = () => {
      context.textContent = [line('plot', plotName(cycle)),
        date?.value ? line('date', fmtDate(date.value)) : (!date ? line('date', fmtDate(localDay())) : '')].filter(Boolean).join(' · ');
    };
    date?.addEventListener('input', updateContext);
    date?.addEventListener('change', updateContext);
    updateContext();
  }
  if (draftModes.has(mode)) {
    const scope = mode === 'cycle' ? null : cycle?.id;
    const identifier = draftIdentifier(mode, scope);
    editingDraft = storedDrafts()[identifier];
    if (editingDraft && events.some(event => event.id === editingDraft.id)) editingDraft = undefined;
    if (editingDraft) restoreEditorDraft(editingDraft);
  }
  renderDraftControls();
  const close = get('close');
  close.hidden = inline && mode === 'phoneLogin';
  close.textContent = text(inline ? 'backToSignIn' : 'close');
  get('setup-sign-in-options').hidden = !inline || mode !== 'phoneLogin';
  editor.setAttribute('aria-labelledby', inline ? 'setup-profile-title' : 'editor-title');
  if (inline) get('setup-profile-title').textContent = get('editor-title').textContent;
  if (!editor.open) {
    if (inline) editor.show();
    else editor.showModal();
  }
  if (inline) {
    renderSetupGuide();
    get('setup-profile-title').focus({ preventScroll:true });
  }
}

function formValues(container = fields) {
  const data = {};
  for (const control of container.querySelectorAll(':is(input, select, textarea):enabled')) {
    if (control.type === 'checkbox') data[control.name] = control.checked;
    else if (control.value.trim()) data[control.name] = control.type === 'number' ? control.valueAsNumber : control.value.trim();
  }
  return data;
}

function profileData(data) {
  return { ...data, language: lang, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' };
}

form.addEventListener('invalid', event => {
  const details = event.target.closest('details');
  if (details) details.open = true;
}, true);
form.addEventListener('input', saveEditorDraft);
form.addEventListener('change', saveEditorDraft);

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (mode === 'account' || mode === 'phoneRecovered' || mode === 'soilCheck' || get('save').disabled) return;
  if (mode === 'diaryImport') {
    await applyDiaryImport();
    return;
  }
  if (voice.isDictating()) {
    if (dictationStatus) dictationStatus.textContent = text('micFinishFirst');
    return;
  }
  if (['phoneLogin', 'phoneCreate', 'phoneLink', 'phoneRecovery', 'signup'].includes(mode)) {
    const action = mode;
    if (navigator.locks) {
      await navigator.locks.request('leafcheck-phone-sign-in', () => {
        if (editor.open && mode === action && storage.getItem(keySlot) === key) return submitPhoneForm(action);
      });
    } else await submitPhoneForm(action);
    return;
  }
  dialogError();
  const cycle = selected();
  let data = formValues();
  const missing = [...fields.querySelectorAll('[required]:enabled')].find(input => !input.value.trim());
  if (missing) {
    dialogError('required');
    missing.focus();
    return;
  }
  if (mode === 'cycleDetails' && (data.latitude === undefined) !== (data.longitude === undefined)) {
    dialogError('paired');
    const missingCoordinate = get(data.latitude === undefined ? 'edit-latitude' : 'edit-longitude');
    missingCoordinate.closest('details').open = true;
    missingCoordinate.focus();
    return;
  }
  const kind = { profile:'profile', cycle:'cycle', nextSeason:'cycle', cycleDetails:'cycleEdit', reminder:'reminder', reminderDate:'reminderDate', edit:'logEdit' }[mode] || 'log';
  const firstCrop = kind === 'cycle' && !view.cycles.length;
  const quickWater = mode === 'quickWater';
  const submittedDraft = editingDraft;
  const editId = mode === 'edit' ? editingEntry.id : undefined;
  if (mode === 'nextSeason') {
    if (!cycle?.closed) return dialogError('seasonNeedsHarvest');
    data.plot = cycle.plot;
  }
  if (kind === 'cycle' && view.profile?.region) data.region = view.profile.region;
  if (mode === 'cycleDetails') {
    get('planting-conflicts')?.remove();
    const corrections = {};
    for (const name of cropDetailFields) {
      const previous = editingCropDetails[name] ?? (name === 'irrigated' ? false : undefined);
      if (data[name] !== previous) corrections[name] = data[name] ?? null;
    }
    if (!Object.keys(corrections).length) {
      editor.close();
      return;
    }
    if (corrections.planted) {
      const affected = cycle.log.filter(entry => entry.type !== 'forecast' && entry.date < corrections.planted);
      if (affected.length) {
        const review = node('div');
        review.id = 'planting-conflicts';
        const list = node('ul');
        for (const entry of affected) list.append(node('li', text(entry.type) + ' · ' + fmtDate(entry.date)));
        review.append(list, button('reviewDiary', () => {
          editor.close();
          navigateWorkspace('diary');
        }, 'bare'));
        get('edit-planted').parentElement.after(review);
        dialogError('plantingConflict');
        get('edit-planted').focus();
        return;
      }
    }
    if (Object.hasOwn(corrections, 'latitude') || Object.hasOwn(corrections, 'longitude')) {
      corrections.latitude = data.latitude ?? null;
      corrections.longitude = data.longitude ?? null;
    }
    data = corrections;
  }
  if (editId) {
    const corrections = {};
    for (const name of ['date','quantity','unit','moisture','notes']) {
      if (!get('edit-' + name)) continue;
      const previous = name === 'notes' ? editingEntry.notes?.trim() || undefined : editingEntry[name];
      if (data[name] !== previous) corrections[name] = data[name] ?? null;
    }
    if (!Object.keys(corrections).length) {
      editor.close();
      return;
    }
    data = { entry:editId, ...corrections };
  }
  if (mode === 'profile') data = profileData(data);
  if (mode === 'observation') data.type = 'observation';
  if (mode === 'scout') data.type = 'scout';
  if (quickWater) Object.assign(data, { type:'irrigation', quick:true });
  if (mode === 'diagnosis') Object.assign(data, report, { type: 'diagnosis', date: localDay() });
  if (mode === 'reminder') {
    data.due = new Date(data.due).toISOString();
    const taskKey = get('edit-task').dataset.taskKey;
    if (taskKey && data.task === text(taskKey)) data.taskKey = taskKey;
  }
  if (mode === 'reminderDate') data = { reminder:editingReminder.id, due:new Date(data.due).toISOString() };
  get('save').disabled = true;
  try {
    const cycleId = ['profile','cycle'].includes(kind) ? null : editingCropDetails?.id ?? cycle.id;
    if (await commit(kind, data, cycleId, { quickWater, repeatWatering:quickWater && repeatWateringDate === data.date,
      draftId:submittedDraft?.id, success:kind === 'reminderDate' ? 'reminderDateChanged' : undefined })) {
      try {
        removeDraft(submittedDraft);
      } catch {
        // The saved event also hides its draft if this browser cannot remove it.
      }
      editingDraft = undefined;
      renderDraftControls();
      if (mode === 'diagnosis') {
        sessionStorage.removeItem('leafcheck-care-report');
        report = undefined;
      }
      editor.close();
      if (firstCrop || mode === 'nextSeason') {
        navigateWorkspace('plant');
        get('field-heading').focus({ preventScroll:true });
      }
      if (quickWater) get('undo-watering').focus();
      if (kind === 'log' && data.type === 'harvest' && data.final) {
        navigateWorkspace('plant');
        get('undo-final-harvest').focus();
      }
      if (kind === 'reminder') navigateWorkspace('todo');
      if (editId) {
        navigateWorkspace('diary');
        (document.querySelector('[data-diary-entry="' + CSS.escape(editId) + '"]') || get('diary-page-title')).focus();
      }
    }
  } finally {
    get('save').disabled = false;
  }
});

function exportRecords() {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, events: events.map(({ synced, ...event }) => event) }, null, 2)], { type: 'application/json' }));
  const download = node('a');
  download.href = url;
  download.download = 'leafcheck-records-' + localDay() + '.json';
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  dialogError('exported');
}

function showImportPreview(session) {
  const { preview, plan } = session;
  preview.replaceChildren();
  get('save').hidden = !plan?.additions.length;
  if (!plan) return;
  const values = node('ul');
  for (const [label, count] of [['importNewRecords',plan.additions.length],['importNewCrops',plan.crops.length],
    ['importDuplicates',plan.duplicates]]) {
    values.append(node('li', text(label) + ' · ' + number(count)));
  }
  preview.append(node('strong', text('importPreview')), values);
  if (plan.crops.length) {
    const cropsToAdd = node('ul');
    const visible = plan.crops.slice(0, 6);
    for (const crop of visible) cropsToAdd.append(node('li', text(crop.crop) + ' · ' + crop.plot + ' · ' + fmtDate(crop.planted)));
    if (plan.crops.length > visible.length) cropsToAdd.append(node('li', '+ ' + number(plan.crops.length - visible.length)));
    preview.append(cropsToAdd);
  }
  if (plan.keptProfiles) preview.append(node('p', text('importProfileKept'), 'quiet'));
  if (plan.additions.some(event => ['logEdit','logUndo','cycleEdit','reminderCancel','reminderDate','postpone','done'].includes(event.kind))) {
    preview.append(node('p', text('importChangesHelp'), 'quiet'));
  }
  if (!plan.additions.length) preview.append(node('p', text('importNothing')));
  else if (key) preview.append(node('p', text('importBackupHelp'), 'quiet'));
}

function renderDiaryImport() {
  const caption = node('label', text('chooseDiaryFile'));
  const input = node('input');
  input.id = 'diary-import-file';
  input.type = 'file';
  input.accept = '.json,application/json';
  input.setAttribute('aria-describedby', 'instruction-chooseDiaryFile-copy');
  caption.htmlFor = input.id;
  const preview = node('div', undefined, 'editor-fields');
  preview.id = 'diary-import-preview';
  preview.setAttribute('aria-live', 'polite');
  addInstruction(fields, 'chooseDiaryFile', text('chooseDiaryFile'));
  fields.append(caption, input, preview);
  const session = { input, preview, revision:0, key };
  importSession = session;
  input.addEventListener('change', async () => {
    const file = input.files[0];
    const revision = ++session.revision;
    session.plan = undefined;
    dialogError();
    showImportPreview(session);
    if (!file) return;
    try {
      const incoming = readDiaryFile(await file.text());
      const plan = planDiaryImport(incoming, await allEvents());
      if (importSession !== session || revision !== session.revision || !editor.open) return;
      session.incoming = incoming;
      session.plan = plan;
      showImportPreview(session);
    } catch {
      if (importSession === session && revision === session.revision && editor.open) dialogError('importInvalid');
    }
  });
}

async function applyDiaryImport() {
  const session = importSession;
  if (!session?.plan?.additions.length || sampleMode || accountChanging) return;
  if (session.key !== key || storage.getItem(keySlot) !== key) return dialogError('importReviewAgain');
  const save = get('save');
  save.disabled = session.input.disabled = accountChanging = true;
  let saved = false;
  dialogError();
  try {
    const result = await importDiary(session.incoming, session.plan);
    if (result.invalid) return dialogError('importInvalid');
    if (result.changed) {
      session.plan = result.plan;
      showImportPreview(session);
      dialogError('importReviewAgain');
      return;
    }
    await refresh();
    editor.close();
    notice('importSaved');
    get(selected() ? 'field-heading' : 'main').focus({ preventScroll:true });
    saved = true;
  } catch {
    dialogError('storageError');
  } finally {
    save.disabled = session.input.disabled = accountChanging = false;
    if (saved) void synchronize();
  }
}

function phoneField(value) {
  const phone = field('phone', { type:'tel', value, maxLength:40, required:true });
  phone.autocomplete = 'username';
  return phone;
}

function passphraseField(creating) {
  const passphrase = field('passphrase', { type:'password', maxLength:128, required:true, help:creating ? 'newPassphrase' : 'passphrase' });
  passphrase.autocomplete = creating ? 'new-password' : 'current-password';
  fields.append(button('showPassphrase', event => {
    const visible = passphrase.type === 'password';
    passphrase.type = visible ? 'text' : 'password';
    event.currentTarget.textContent = text(visible ? 'hidePassphrase' : 'showPassphrase');
  }, 'bare editor-detail-link'));
}

function renderPhoneForm(action, initialPhone) {
  const signingIn = action === 'phoneLogin';
  const recovering = action === 'phoneRecovery';
  const inline = editor.parentElement === get('setup-auth-slot');
  if (recovering || (signingIn && !inline)) fields.append(node('p', text(recovering ? 'recoveryHelp' : 'phoneLoginHelp')));
  const phone = phoneField(initialPhone);
  if (recovering) field('key', { type:'password', required:true }).autocomplete = 'off';
  passphraseField(!signingIn);
  if (recovering) field('confirmPassphrase', { type:'password', required:true, maxLength:128 }).autocomplete = 'new-password';
  if (signingIn && !inline) fields.append(button('forgotPassphrase', () =>
    openEditor('phoneRecovery', { phone:phone.value }), 'bare editor-detail-link'));
}

function showRecoveryResult(recoveryKey, phone) {
  mode = 'phoneRecovered';
  get('editor-title').textContent = text('passphraseReset');
  if (editor.parentElement === get('setup-auth-slot')) get('setup-profile-title').textContent = text('passphraseReset');
  get('save').hidden = true;
  fields.replaceChildren(node('p', text('newRecoveryHelp')));
  const backup = field('key', { value:recoveryKey, help:'savedKey' });
  backup.readOnly = true;
  backup.autocomplete = 'off';
  backup.addEventListener('focus', () => backup.select());
  fields.append(button('signIn', () => openEditor('phoneLogin', { phone })));
  updateEditorVoice();
  backup.focus();
}

function rememberAccount(newKey, accountId, { phoneLinked = false, phoneSession = false, keepCursor = false, restore = false } = {}) {
  clearTimeout(backupRetry);
  backupRetryDelay = 2000;
  if (accountId) storage.setItem(accountIdSlot, accountId);
  else storage.removeItem(accountIdSlot);
  if (phoneLinked) storage.setItem(phoneLinkedSlot, '1');
  else storage.removeItem(phoneLinkedSlot);
  if (phoneSession) storage.setItem(phoneSessionSlot, '1');
  else storage.removeItem(phoneSessionSlot);
  if (restore) storage.setItem(restoreSlot, '1');
  if (!keepCursor) {
    storage.removeItem(cursorSlot);
    storage.removeItem(lastBackupSlot);
  }
  needsSignIn = false;
  backupIssue = undefined;
  key = newKey;
  storage.setItem(keySlot, newKey);
}

const phoneErrors = {
  invalid_phone:'invalidPhone', invalid_passphrase:'invalidPassphrase', invalid_sign_in:'invalidSignIn',
  phone_unavailable:'phoneUnavailable', try_again:'signInLimited', invalid_recovery:'invalidRecovery'
};

async function submitPhoneForm(action) {
  if (accountChanging || syncing) return dialogError('syncing');
  if (!navigator.onLine) return dialogError('setupNeedsInternet');
  const signingUp = action === 'signup';
  const signingIn = action === 'phoneLogin';
  const recovering = action === 'phoneRecovery';
  const renewing = signingIn && needsSignIn && Boolean(key);
  const name = signingUp ? get('edit-name').value.trim() : '';
  if (signingUp && !name) {
    get('edit-name').focus();
    return dialogError('required');
  }
  const passphrase = get('edit-passphrase').value;
  if (!signingIn && [...passphrase.normalize('NFC')].length < 15) return dialogError('invalidPassphrase');
  if (recovering && passphrase.normalize('NFC') !== get('edit-confirmPassphrase').value.normalize('NFC')) {
    return dialogError('passphraseMismatch');
  }
  const save = get('save');
  const previousKey = key;
  save.disabled = true;
  accountChanging = true;
  dialogError();
  try {
    if (signingIn && !renewing && (key || (await allEvents()).length)) {
      dialogError('keepDiariesSeparate');
      return;
    }
    const path = { phoneLogin:'phone/login', phoneCreate:'phone/accounts', signup:'phone/accounts',
      phoneLink:'account/phone', phoneRecovery:'phone/recover' }[action];
    const phone = get('edit-phone').value;
    const registration = signingUp ? { profile:profileData({ name }) } : {};
    const recoveryKey = recovering ? get('edit-key').value.trim() : null;
    if (signingIn) get('sign-in-progress').textContent = text('signInProgress');
    const result = await api(path, action === 'phoneLink' ? key : recoveryKey, {
      method:'POST', body:JSON.stringify({ phone, passphrase, ...registration })
    });
    if (recovering) {
      if (previousKey && storage.getItem(keySlot) === previousKey &&
          (previousKey === recoveryKey || storage.getItem(accountIdSlot) === result.accountId)) {
        storage.setItem(accountIdSlot, result.accountId);
        storage.setItem(phoneLinkedSlot, '1');
        needsSignIn = true;
      }
      showRecoveryResult(result.recoveryKey, phone);
      return;
    }
    if (storage.getItem(keySlot) !== previousKey) return;
    if (renewing && result.accountId !== storage.getItem(accountIdSlot)) {
      await api('phone/session', result.key, { method:'DELETE' }).catch(() => {});
      dialogError('sameDiaryRequired');
      return;
    }
    if (action === 'phoneLink') {
      storage.setItem(phoneLinkedSlot, '1');
      storage.setItem(accountIdSlot, result.accountId);
    }
    else rememberAccount(result.key, result.accountId, {
      phoneLinked:true, phoneSession:signingIn, keepCursor:renewing, restore:signingUp || (signingIn && !renewing)
    });
  } catch (error) {
    dialogError(phoneErrors[error.detail] || (recovering && error.status === 401 ? 'invalidRecovery' :
      error.status === 429 ? 'signInLimited' : 'phoneServiceError'));
    return;
  } finally {
    if (signingIn) get('sign-in-progress').textContent = '';
    accountChanging = false;
    save.disabled = false;
  }
  fields.replaceChildren();
  editor.close();
  renderSetup();
  notice(signingIn ? 'signedIn' : 'phoneLinked');
  if (await synchronize() && (signingUp || signingIn) && !editor.open) get('main').focus({ preventScroll:true });
}

async function accountAction(action) {
  if (accountChanging || syncing) {
    dialogError('syncing');
    return;
  }
  accountChanging = true;
  fields.querySelectorAll('button').forEach(control => { control.disabled = true; });
  dialogError();
  try {
    await action();
  } catch (error) {
    dialogError(error.status === 401 ? 'invalidKey' : 'serverError');
  } finally {
    accountChanging = false;
    if (editor.open && mode === 'account') {
      if (!get('setup-profile').hidden && editor.parentElement !== get('setup-auth-slot')) {
        editor.close();
        renderSetup();
      } else renderAccount();
    }
    renderState();
  }
}

function renderAccount(showSignInHelp = fields.querySelector('[data-account-help]')?.open ?? false) {
  fields.replaceChildren();
  const actions = node('div', undefined, 'account-actions');
  fields.append(actions);
  const openHelp = () => {
    const help = optionalFields('signInHelp');
    help.parentElement.dataset.accountHelp = '';
    help.parentElement.open = showSignInHelp;
    help.append(node('strong', text('movingPhone')), node('p', text('movingPhoneSteps')),
      button('importDiary', () => openEditor('diaryImport'), 'bare'));
    return help;
  };
  if (key) {
    const phoneLinked = Boolean(storage.getItem(phoneLinkedSlot));
    const showKey = !storage.getItem(phoneSessionSlot);
    const help = showKey || phoneLinked ? openHelp() : null;
    if (showKey) {
      help.append(node('p', text('keyHelp')));
      const current = field('key', { value:key, type:'password', help:'savedKey', container:help });
      current.readOnly = true;
      current.autocomplete = 'off';
      help.append(button('showBackupKey', () => {
        current.type = 'text';
        current.focus();
        current.select();
      }));
    }
    if (needsSignIn) actions.append(button('signInAgain', () => openEditor('phoneLogin')));
    else if (!phoneLinked) actions.append(button('phoneLink', () => openEditor('phoneLink')));
    if (phoneLinked) help.append(button('forgotPassphrase', () => openEditor('phoneRecovery')));
    actions.append(button('syncNow', async () => {
      const ok = await synchronize();
      dialogError(ok ? 'created' : 'serverError');
    }), button('signOut', () => accountAction(async () => {
      if ((await allEvents()).some(event => !event.synced)) {
        dialogError('transferNeeded');
        return;
      }
      if (storage.getItem(phoneSessionSlot) && navigator.onLine) {
        await api('phone/session', key, { method:'DELETE' }).catch(() => {});
      }
      await forgetAccount();
    })), button('deleteAccount', () => {
      if (window.confirm(text('deleteConfirm'))) void accountAction(async () => {
        await api('account', key, { method: 'DELETE' });
        await forgetAccount();
      });
    }, 'button secondary danger'));
  } else {
    if (view.profile || view.cycles.length) actions.append(button('phoneCreate', () => openEditor('phoneCreate')));
    else actions.append(button('phoneLogin', () => openEditor('phoneLogin')));
    const help = openHelp();
    help.append(node('p', text(view.profile || view.cycles.length ? 'mergeHint' : 'phoneLoginHelp')));
    const input = field('key', { type:'password', container:help });
    input.autocomplete = 'off';
    input.autofocus = showSignInHelp;
    const connect = async (existing) => {
      const result = await api('account', existing);
      rememberAccount(existing, result.accountId, result);
    };
    help.append(button('connect', async () => {
      if (!navigator.onLine) return dialogError('restoreWaiting');
      if (!input.value.trim()) return dialogError('keyRequired');
      const restoring = !get('setup-profile').hidden;
      await accountAction(async () => connect(input.value.trim()));
      if (await synchronize() && restoring && editor.open && mode === 'account') {
        editor.close();
        get(get('care-workspace').hidden ? 'setup-profile-title' : 'main').focus();
      }
    }));
    help.append(button('createBackup', async () => {
      if (!navigator.onLine) return dialogError('restoreWaiting');
      await accountAction(async () => connect((await api('accounts', null, { method: 'POST' })).key));
      void synchronize();
    }));
  }
  actions.append(button('export', exportRecords), button('notify', async () => {
    try {
      const result = await Notification.requestPermission();
      dialogError(result === 'granted' ? 'created' : 'notificationDenied');
      void checkNotifications();
    } catch { dialogError('notificationDenied'); }
  }));
}

async function forgetAccount() {
  clearTimeout(backupRetry);
  backupRetryDelay = 2000;
  await clearEvents();
  storage.removeItem(cursorSlot);
  storage.removeItem(lastBackupSlot);
  storage.removeItem(selectionSlot);
  storage.removeItem(draftsSlot);
  storage.removeItem(keySlot);
  storage.removeItem(accountIdSlot);
  storage.removeItem(phoneLinkedSlot);
  storage.removeItem(phoneSessionSlot);
  storage.removeItem(restoreSlot);
  key = null;
  needsSignIn = false;
  backupIssue = undefined;
  linkedCycleId = null;
  selectedId = undefined;
  history.replaceState(null, '', location.pathname + location.search);
  notice();
  await refresh();
}

async function fetchWeather() {
  if (!navigator.onLine) return notice('onlineToolsOffline');
  const cycle = selected();
  if (!cycle || cycle.latitude === undefined || cycle.longitude === undefined) return notice('noCoordinates');
  const control = get('weather');
  control.disabled = true;
  try {
    const params = new URLSearchParams({ latitude: cycle.latitude, longitude: cycle.longitude });
    const forecast = await api('weather?' + params, null);
    const current = view.cycles.find(item => item.id === cycle.id);
    if (current?.latitude !== cycle.latitude || current?.longitude !== cycle.longitude) return;
    if (await commit('log', { type:'forecast', ...forecast }, cycle.id)) notice('updated');
  } catch { notice('weatherError'); }
  finally { control.disabled = false; }
}

async function checkNotifications() {
  if (sampleMode || !('Notification' in window) || Notification.permission !== 'granted') return;
  const worker = await navigator.serviceWorker?.getRegistration();
  if (!worker) return;
  const due = view.cycles.filter(cycle => !cycle.closed).flatMap(cycle => cycle.reminders)
    .filter(reminder => !reminder.done && Date.parse(reminder.due) <= Date.now());
  for (const reminder of due) {
    const marker = 'leafcheck-notified-' + reminder.id + (reminder.rescheduled ? '/' + reminder.due : '');
    if (storage.getItem(marker)) continue;
    try {
      await worker.showNotification(text('care'), { body: text('remindMessage'), tag: reminder.id, icon: './favicon.svg' });
      storage.setItem(marker, '1');
    } catch { return; }
  }
}

for (const trigger of document.querySelectorAll('[data-open]')) {
  trigger.addEventListener('click', () => openEditor(trigger.dataset.open, {
    showSignInHelp:trigger.id === 'setup-restore', phone:trigger.id === 'setup-phone-recovery' ? get('edit-phone')?.value : undefined,
  }));
}
const sampleReset = get('reset-sample');
const sampleResetDialog = get('sample-reset-dialog');
sampleReset.addEventListener('click', () => {
  if (!sampleMode || !booted) return;
  voice.stopReading();
  get('care-voice-status').textContent = '';
  sampleResetDialog.returnValue = '';
  sampleResetDialog.showModal();
});
sampleResetDialog.addEventListener('close', async () => {
  if (!sampleMode || sampleResetDialog.returnValue !== 'reset') return;
  sampleReset.disabled = true;
  try {
    await resetSampleFarm();
    storage.removeItem(draftsSlot);
    selectedId = sampleCycle;
    pageSize = 20;
    get('filter').value = 'all';
    for (const panel of document.querySelectorAll('.field-disclosure')) panel.open = false;
    await refresh();
    notice('resetSampleDone');
  } catch {
    notice('storageError');
  } finally {
    sampleReset.disabled = false;
    sampleReset.focus();
  }
});
get('undo-watering').addEventListener('click', async () => {
  const cycle = selected();
  const entry = latestQuickWater(cycle);
  if (!entry) return;
  const undo = get('undo-watering');
  undo.disabled = true;
  try {
    if (await commit('logUndo', { entry:entry.id }, cycle.id)) {
      get('water-shortcut').focus();
    }
  } finally {
    undo.disabled = false;
  }
});
get('undo-final-harvest').addEventListener('click', async event => {
  const control = event.currentTarget;
  const cycle = selected();
  const harvest = cycle?.log.find(entry => entry.type === 'harvest' && entry.final);
  if (!harvest) return;
  control.disabled = true;
  try {
    if (await commit('logEdit', { entry:harvest.id, final:false }, cycle.id, { onError:notice })) {
      if (!selected()?.closed) notice('harvestReopened');
      const activeControl = selected()?.closed ? control : document.querySelector('#field-actions [data-open=log]');
      activeControl?.focus();
    }
  } finally {
    control.disabled = false;
  }
});
for (const control of document.querySelectorAll('[data-continue-draft]')) control.addEventListener('click', () => {
  const draft = availableDraft();
  if (!draft) return;
  if (draft.cycle && draft.cycle !== selectedId) {
    linkedCycleId = null;
    selectedId = draft.cycle;
    storage.setItem(selectionSlot, selectedId);
    render();
  }
  openEditor(draft.mode);
});
get('edit-saved-entry').addEventListener('click', () => {
  const cycle = view.cycles.find(item => item.id === savedEntry?.cycle);
  const entry = cycle?.log.find(item => item.id === savedEntry.id);
  if (!entry) return notice('entryUnavailable');
  if (cycle.id !== selectedId) {
    linkedCycleId = null;
    selectedId = cycle.id;
    storage.setItem(selectionSlot, selectedId);
    render();
  }
  openEditor('edit', { entry });
});
get('remove-entry').addEventListener('click', async () => {
  if (mode !== 'edit' || !editingEntry || get('save').disabled || !window.confirm(text('confirmRemoveEntry'))) return;
  const entry = editingEntry;
  const save = get('save');
  get('remove-entry').disabled = save.disabled = true;
  try {
    if (await commit('logUndo', { entry:entry.id }, entry.cycle, { success:'entryRemoved' })) {
      editor.close();
      navigateWorkspace('diary');
    }
  } finally {
    get('remove-entry').disabled = save.disabled = false;
  }
});
get('discard-draft').addEventListener('click', () => {
  if (!editingDraft || !window.confirm(text('discardDraftConfirm'))) return;
  try {
    removeDraft(editingDraft);
    openEditor(mode);
  } catch {
    dialogError('storageError');
  }
});
get('close').addEventListener('click', () => {
  if (accountChanging || get('save').disabled) return;
  if (editor.parentElement === get('setup-auth-slot')) {
    openEditor('phoneLogin');
    get('setup-profile-title').focus();
  } else editor.close();
});
editor.addEventListener('cancel', event => {
  if (accountChanging || get('save').disabled) event.preventDefault();
  else if (editor.parentElement === get('setup-auth-slot')) {
    event.preventDefault();
    if (mode !== 'phoneLogin') openEditor('phoneLogin');
  }
});
get('retry-restore').addEventListener('click', () => {
  if (needsSignIn) openEditor('phoneLogin');
  else void synchronize();
});
get('editor-voice-toggle').addEventListener('click', () => {
  voiceHelpOpen = !voiceHelpOpen;
  storage.setItem(voiceHelpSlot, voiceHelpOpen ? 'on' : 'off');
  if (!voiceHelpOpen) {
    voice.stopReading();
    voice.stopDictation();
  }
  updateEditorVoice();
});
editor.addEventListener('close', () => {
  if (editor.open) return;
  importSession = undefined;
  if (mode === 'phoneRecovered' || mode === 'phoneRecovery') fields.replaceChildren();
  else {
    const passphrase = get('edit-passphrase');
    if (passphrase) passphrase.value = '';
  }
  voice.stopReading();
  voice.stopDictation();
  dictationStatus = undefined;
});
get('cycles').addEventListener('change', event => {
  voice.stopReading();
  get('care-voice-status').textContent = '';
  linkedCycleId = null;
  selectedId = event.target.value;
  storage.setItem(selectionSlot, selectedId);
  pageSize = 20;
  for (const panel of document.querySelectorAll('.field-disclosure')) panel.open = false;
  render();
});
get('more-tips').addEventListener('toggle', () => {
  const more = get('more-tips');
  if (!more.open && more.querySelector('.voice-active')) voice.stopReading();
});
function showWorkspaceView(focus = false) {
  if (get('care-workspace').hidden) return;
  const fragment = location.hash.slice(1);
  const aliases = { history:'diary', 'reminder-panel':'todo', reminders:'todo', today:'plant' };
  const route = Object.hasOwn(aliases, fragment) ? aliases[fragment] : fragment;
  const page = workspaceViews.find(panel => panel.dataset.workspaceView === route) ||
    (fragment ? workspaceViews.find(panel => !panel.hidden) : null) || workspaceViews[0];
  const view = page.dataset.workspaceView;
  const changed = page.hidden;
  for (const panel of workspaceViews) panel.hidden = panel !== page;
  for (const link of workspaceLinks) {
    if (link.dataset.workspaceLink === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  get('workspace-bar').hidden = view === 'account';
  if (focus && (changed || route === view)) {
    voice.stopReading();
    get(view + '-page-title').focus({ preventScroll:true });
    window.scrollTo(0, 0);
  }
}

function navigateWorkspace(view) {
  if (location.hash !== '#' + view) history.pushState(null, '', '#' + view);
  showWorkspaceView(true);
}

window.addEventListener('hashchange', () => {
  showWorkspaceView(true);
  if (!get('account-page').hidden) void checkOfflineReadiness();
});
get('dismiss-farm-welcome').addEventListener('click', () => {
  get('farm-welcome').hidden = true;
  const page = workspaceViews.find(panel => !panel.hidden);
  if (page) get(page.dataset.workspaceView + '-page-title').focus({ preventScroll:true });
});
function refreshDiaryFilter() {
  pageSize = 20;
  if (selected()) recordList(selected());
}
get('filter').addEventListener('change', refreshDiaryFilter);
get('diary-period').addEventListener('change', event => {
  storage.setItem(diaryPeriodSlot, event.target.value);
  refreshDiaryFilter();
});
function renderTextSizePreview(slider) {
  const index = Number(slider.value);
  const size = textSizeStops[index];
  const percent = new Intl.NumberFormat(lang, { style:'percent' }).format(size / 100);
  const control = slider.closest('.text-size-control');
  const labels = [...control.querySelector('.text-size-scale').children];
  const appliedSize = parseFloat(document.documentElement.style.getPropertyValue('--text-scale')) || 100;
  slider.setAttribute('aria-valuetext', text(labels[index].dataset.copy) + ' (' + percent + ')');
  control.style.setProperty('--preview-scale', (size * 100 / appliedSize) + '%');
  labels.forEach((label, position) => label.toggleAttribute('data-selected-size', position === index));
}

function applyTextSize() {
  const size = savedTextSize(storage.getItem(textSizeSlot));
  document.documentElement.style.setProperty('--text-scale', size + '%');
  document.documentElement.toggleAttribute('data-large-text', size > 100);
  for (const slider of document.querySelectorAll('[data-text-size]')) {
    slider.value = textSizeStops.indexOf(size);
    renderTextSizePreview(slider);
  }
}

for (const slider of document.querySelectorAll('[data-text-size]')) {
  slider.addEventListener('input', () => renderTextSizePreview(slider));
}
get('account-text-size').addEventListener('change', event => {
  const slider = event.currentTarget;
  const previousTop = slider.getBoundingClientRect().top;
  storage.setItem(textSizeSlot, textSizeStops[slider.value]);
  applyTextSize();
  window.scrollBy(0, slider.getBoundingClientRect().top - previousTop);
});
get('save-setup-text-size').addEventListener('click', () => {
  const accountMode = canResumeAccountForm() ? mode : null;
  const values = accountMode ? Array.from(fields.querySelectorAll('input'), input => [input.id, input.value]) : [];
  storage.setItem(textSizeSlot, textSizeStops[get('setup-text-size').value]);
  setupTextSizeChosen = true;
  applyTextSize();
  renderSetup();
  if (accountMode && !get('setup-profile').hidden) {
    openEditor(accountMode);
    for (const [id, value] of values) get(id).value = value;
  }
  get('setup-profile-title').focus();
});
get('more').addEventListener('click', () => { pageSize += 20; recordList(selected()); });
get('print-crop').addEventListener('click', printCropSummary);
window.addEventListener('afterprint', () => {
  document.body.classList.remove('printing-crop');
  get('crop-print').replaceChildren();
});
get('weather').addEventListener('click', fetchWeather);
function chooseLanguage(language) {
  voice.stopReading();
  voice.stopDictation();
  dictationStatus = undefined;
  get('care-voice-status').textContent = '';
  lang = language;
  fieldReadiness = undefined;
  storage.setItem(languageSlot, lang);
  renderLanguage();
  void checkOfflineReadiness();
}

const canResumeAccountForm = () => editor.open && ['phoneLogin', 'signup', 'phoneRecovery'].includes(mode);
get('save-setup-language').addEventListener('click', () => {
  if (get('setup-language').hidden) return;
  setupLanguageChosen = true;
  setupTextSizeChosen = false;
  chooseLanguage(setupLanguage);
  get('setup-text-size-title').focus();
});
get('text-size-change-language').addEventListener('click', () => {
  setupLanguageChosen = false;
  renderSetup();
  get('setup-language-title').focus();
});
get('setup-change-language').addEventListener('click', () => {
  if (accountChanging || get('save').disabled) return;
  voice.stopReading();
  voice.stopDictation();
  dictationStatus = undefined;
  setupLanguageChosen = false;
  if (editor.open && !canResumeAccountForm()) editor.close();
  renderSetup();
  get('setup-language-title').focus();
});
window.addEventListener('online', () => { backupRetryDelay = 2000; renderState(); void checkOfflineReadiness(); void synchronize(); });
window.addEventListener('offline', () => { clearTimeout(backupRetry); renderState(); void checkOfflineReadiness(); });
window.addEventListener('focus', () => {
  if (!booted) return;
  if (!get('account-page').hidden || !fieldReadiness?.diary || !fieldReadiness?.voice) void checkOfflineReadiness();
  void refresh().then(synchronize).catch(() => notice('storageError'));
});
window.addEventListener('storage', event => {
  if (event.key === draftsSlot) renderDraftControls();
  if (event.key === textSizeSlot) applyTextSize();
  if (event.key === diaryPeriodSlot) {
    get('diary-period').value = event.newValue === 'week' ? 'week' : 'all';
    refreshDiaryFilter();
  }
  if (sampleMode) return;
  if (event.key === keySlot && event.newValue !== key) location.reload();
  if (event.key === lastBackupSlot && key && key === storage.getItem(keySlot)) {
    void refresh().catch(() => notice('storageError'));
  }
});
window.addEventListener('pagehide', () => {
  clearTimeout(backupRetry);
  voice.stopReading();
  voice.stopDictation();
});
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  const currentLanguage = storage.getItem(languageSlot);
  if (languageCodes.includes(currentLanguage) && currentLanguage !== lang) chooseLanguage(currentLanguage);
  applyTextSize();
  if (!get('account-page').hidden) void checkOfflineReadiness();
  if (event.persisted) void synchronize();
});
setInterval(() => {
  if (selected() && !editor.open && !get('reminders').contains(document.activeElement)) {
    if (localDay() !== displayedDay) render();
    else renderReminders(selected());
  }
  void checkNotifications();
}, 30000);

try {
  applyTextSize();
  get('diary-period').value = storage.getItem(diaryPeriodSlot) === 'week' ? 'week' : 'all';
  if (sampleMode) await seedSampleFarm();
  await refresh();
  booted = true;
  renderLanguage();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', checkOfflineReadiness);
    void navigator.serviceWorker.register('./care-sw.js', { type:'module' }).then(registration => {
      if (navigator.serviceWorker.controller || !registration.installing) void checkOfflineReadiness();
      registration.installing?.addEventListener('statechange', event => {
        if (event.target.state === 'redundant') void checkOfflineReadiness();
      });
    }).catch(() => void checkOfflineReadiness());
  } else void checkOfflineReadiness();
  const scan = sampleMode ? null : sessionStorage.getItem('leafcheck-care-report');
  if (scan) {
    const { cycleId, crop = 'tomato', ...result } = JSON.parse(scan);
    if (selected()?.id === cycleId && selected().crop === crop && supportsQuickCrop(crop) &&
        (result.condition === undefined || scanCrop(result.condition) === crop) &&
        !selected().closed && selected().planted <= localDay()) {
      report = result;
      notice('reportReady');
      openEditor('diagnosis');
    } else notice('reportWrong');
  }
  void synchronize();
  void checkNotifications();
} catch {
  notice('storageError');
}




