# Crop Care System

Crop Care is the Khet Mitra workspace for recording field work and planning checks from sowing through harvest. The browser app works directly on a smartphone and can reopen offline after its initial load. The optional FastAPI service synchronizes records across devices.

## 1. High Level System Architecture

```mermaid
flowchart LR
    Farmer[Farmer on a smartphone] --> PWA[Khet Mitra web app]
    PWA --> Local[(IndexedDB event log)]
    PWA --> Rules[Offline care rules]
    Scanner[Khet Mitra scanner] --> PWA
    PWA <-->|Batched sync| API[FastAPI]
    API --> DB[(PostgreSQL or local SQLite)]
    API --> Weather[Open-Meteo]
    Scheduler[Reminder worker] --> DB
```

The Scan page accepts questions with or without a plant photo. Basic guidance and the 14-crop leaf model run on the device. A linked maize, potato or tomato diary can still receive its leaf check report. Speak to write uses the browser's speech service.

## 2. Component Breakdown

| Component | Implementation |
| --- | --- |
| Farmer profile | Name, district, preferred language, device time zone and optional farm area. The selected language and crop cycles remain available offline. |
| Crop cycles | Crop, field, variety, sowing date, soil, area, optional coordinates and grower-entered scheduling inputs. Wheat, rice, maize, tomato, potato and cotton share a typed cycle model. |
| Activity and health | Irrigation, fertilizer, pesticide, fungicide, scouting, observations, disease reports and partial or final harvests. A cycle contributes the original planting record. |
| Offline client | Service worker for the app shell, IndexedDB for events, in-browser projections for the field diary and reminder list. |
| Sync and backup | Create a private backup key, or enter an existing key on a second device. Unsynced events stay queued on the browser and replay when the app reconnects. |
| Weather | A server-side adapter fetches forecast precipitation, current temperature and humidity using optional field coordinates. A successful refresh becomes a timestamped forecast record. |

## 3. Database Schema Design

| Relation | Main fields and constraints |
| --- | --- |
| `care_accounts` | Account UUID, unique backup-key digest, creation timestamp. The raw key is returned at creation and kept by the farmer. |
| `care_events` | Monotonic sequence, account FK, event UUID, optional cycle UUID, event kind, JSON payload, receipt timestamp. Unique on account plus event UUID. Indexed by account and cursor, and by account and cycle. |
| `care_reminders` | Account FK and reminder UUID as composite key, cycle UUID, UTC due and ready times, completion flag. An index supports due scans. |
| IndexedDB `events` | Client UUID as key, event envelope, and local sync flag. The client builds its active view from the same events the API stores. |

The API validates references within the authenticated account in the sync transaction. Records survive logout on the server. Account deletion cascades to server records and clears the current browser copy. Unsynced changes block logout so the shared device does not silently lose field work. Local exports contain the diary as JSON and omit the access key.

The farmer can save their first crop before setting up a profile. Adding a name and district later from **Farm settings** saves a `profile` event in the browser’s IndexedDB database, `leafcheck-care`. Creating or connecting a backup keeps its sign-in key in that browser’s local storage. The backend stores a digest of the key in `care_accounts` and the synced profile and diary in `care_events`. The preview database defaults to `backend/crop-care.db`. Set `CROP_CARE_DATABASE_URL` to use PostgreSQL for a deployment.

## 4. API Endpoints

Prefix all paths with `/api/care/v1`. Authenticated requests pass the backup key as a bearer credential.

| Method and path | Behavior |
| --- | --- |
| `GET /health` | Service health response. |
| `POST /accounts` | Create a backup account and issue its access key. |
| `GET /account` | Check that a backup key is valid. |
| `DELETE /account` | Delete the account and its server-side records. |
| `POST /sync` | Accept up to 50 event envelopes and return up to 200 events after the account cursor. Exact retries are idempotent. |
| `GET /reminders` | List up to 100 open reminders and report whether the worker has marked them ready. |
| `GET /weather?latitude=…&longitude=…` | Get a compact forecast using coordinates rounded to two decimal places for an hourly cache. |
| `GET /docs`, `GET /openapi.json` | Interactive API documentation and schema. |

Each event carries `id`, `cycle`, `kind`, `created` and `data`. The client persists accepted event updates before advancing its cursor. The server validates the event, source crop and cycle ownership, and rejects a reused UUID with different data.

## 5. Crop Care Recommendation Engine Logic

| Decision | Rule |
| --- | --- |
| Planting | Compare planned sowing against a local crop calendar. Bundled historical examples cover irrigated rabi wheat in Jaipur, rainfed kharif maize in Dungarpur, and irrigated kharif rice and cotton in Fazilka. Other crop–region combinations link to the district calendar and avoid a fabricated date. |
| Irrigation | Schedule a soil check after the last watering, using a farmer-entered check interval or a two-day diary default. Fresh qualitative moisture readings take precedence over the same-day forecast. For rice, refer to the local field-water plan. |
| Crop protection | Schedule scouting using a farmer-entered interval or a weekly diary default. A recent concerning scanner report triggers a review. Local scouting thresholds and an advisor determine whether treatment is warranted. |
| Fertilizer | Show the last fertilizer application and an optional review date from the farmer’s soil-test-based plan. The app does not generate product or dose instructions. |
| Harvest | Add entered variety days to the sowing date to estimate a maturity check. Keep partial harvests in the active cycle. A final harvest closes it. |

The growth stage comes from a recorded observation rather than an assumed milestone. Numeric sensor readings are shown as volumetric water content and never interpreted as dry or wet without local calibration. Every default interval is for field review and can be superseded by the grower’s plan.

Farmers can tap **Listen** on a tip or beside a form field in English, Hindi, Punjabi, Gujarati, Marathi, Telugu, or Tamil. Rahul reads form instructions and Gauri reads care tips. The app adds the check date when applicable. Once **Ready for the field** shows voice tips are ready, the bundled clips play offline. **Speak to fill** handles structured fields, and **Speak to write** enters free text. Dictation uses the browser's speech service and needs microphone permission and an internet connection. Farmers can review the result before saving. [MDN SpeechRecognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition).

English and Hindi use the bundled Kokoro MP3s. The other five languages use Sulabh Katiyar’s Indic Tiny TTS models, trained on AI4Bharat’s Rasa speech dataset and converted to ONNX by Maximilian228 for Geode. The render script spells out numbers in the selected language, uses separate male and female speakers, trims excess edge silence, and levels volume. The acoustic models and Rasa dataset are licensed CC BY 4.0 and the Vocos vocoder is MIT-licensed. Only the resulting MP3s ship to farmers. [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), [regional models and attribution](https://huggingface.co/Maximilian228/Geode-TTS-Indic#licence-and-attribution).

To regenerate the regional MP3s, install `numpy`, `lameenc==1.9.0`, and `sherpa-onnx==2.0.4`. In a build-only model directory, use `vocos.onnx` and each language’s `model.onnx` and `tokens.txt` from the pinned Geode export. Put the two Indic Tiny TTS number-normalization Python files under `textnorm/` in the same directory. Run `node scripts/prepare-regional-audio.mjs | python scripts/build-regional-audio.py /path/to/model-directory`. Update the audio URL version in `care-voice.js` and the cache name in `care-sw.js` when replacing the published clips. [Pinned model export](https://huggingface.co/Maximilian228/Geode-TTS-Indic/tree/6fec41350a92ce264becdec4f0ab0b78b91414f1), [number normalization source](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-tamil/tree/c3a32ece466031c8a18e72047ab37f5c143cd2b0/indic_tiny_tts/textnorm) (`numbers.py` and `_number_tables.py`).

Sources for the pilot rules include the district planning calendar, the FAO root-zone water balance and integrated pest-management guidance. [IMD district calendars](https://agromet.imd.gov.in/weather-crop-calendar/), [ICAR Jaipur sowing window](https://www.icar-crida.res.in/CP-2012/statewiseplans/Rajastan%20%28Pdf%29/RAU%2C%20Bikaner/RAJ1-Jaipur%203.2.2011.pdf#page=8), [ICAR Dungarpur sowing window](https://www.icar-crida.res.in/CP/Rajastan/MPUA%26T%2C%20Udaipur/Rajasthan24-Dungarpur-5.6.2012.pdf#page=6), [ICAR Fazilka sowing window](https://www.icar-crida.res.in/CP-2012/statewiseplans/Punjab%20%28Pdf%29/PUNJAB%2022-Fazilka-07.05.2016.pdf#page=7), [FAO irrigation scheduling](https://www.fao.org/4/X0490E/x0490e0e.htm), [FAO integrated pest management](https://www.fao.org/agriculture/crops/thematic-sitemap/theme/compendium/tools-guidelines/how-to-ipm/en/).

## 6. Reminder Scheduling System

The farmer converts a care check into a reminder or schedules a custom task. The app stores the chosen local time as a UTC instant and displays it in the current device time zone. The in-app list updates offline. If the browser grants notification permission, due reminders can appear as on-device alerts while the workspace is open.

The separate worker updates ready status with one conditional SQL statement. Multiple passes are safe. Its ready status endpoint is available to future delivery adapters. Background push, native device scheduling, quiet hours and SMS delivery are deployment extensions. A closed crop keeps its reminder history. The server inbox and browser alerts suppress pending delivery after final harvest.

## 7. Data Logging System

The append-only diary records what happened separately from when the device submitted it. It supports product/material, quantity and unit, notes, soil moisture, recorded rain, temperature, humidity, growth stage and scanner provenance. Date and amount corrections reference the original entry, and undoing quick watering records its removal. Both changes apply on the device and sync with the rest of the diary. Weather refreshes are labeled forecasts rather than observations. The server logs batch counts, scheduler transitions and provider failure types without logging keys or field notes.

## 8. Sample Backend Code (Python)

The runnable implementation is in [backend/main.py](./backend/main.py), [backend/models.py](./backend/models.py), [backend/database.py](./backend/database.py), and [backend/scheduler.py](./backend/scheduler.py).

```python
@app.get(prefix + "/account")
def check_account(key: Key):
    with Session() as session:
        account_for(session, key)
    return {"connected": True}
```

From the project root, use three terminals:

```powershell
python -m pip install -r backend/requirements.txt
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8008
```

```powershell
npm start
```

```powershell
python -m backend.scheduler
```

Open [Crop Care](http://127.0.0.1:4173/) and optionally [API docs](http://127.0.0.1:4173/api/care/v1/docs). For PostgreSQL, create a database and set `CROP_CARE_DATABASE_URL` in both Python processes to a `postgresql+psycopg://` connection string before starting them. If no database URL is supplied, the API uses an ignored local SQLite file. Production schema changes should use migrations. For static hosting, route `/api/care/v1/` to FastAPI on the same HTTPS origin.

## 9. Example Farmer Workflow

1. Choose **Add a crop** and enter the crop, field name, and sowing date. Use **Edit crop details** whenever you want to add the seed variety or field information. The app uses the farm profile’s district as the initial district when available.
2. Read **Next check**. Use **Check soil** to record dry, moist, or wet soil. Tap **Log watering**, choose a date, then use **Use last amount** or **Add amount or notes** if needed. For another watering on the same date, choose **Log another watering**. Tap **Save watering** to record it offline.
3. Add a reminder from a tip and use **Reminder options** to change the date or cancel it. After backup finishes, connect the new phone to the internet and use **Open my diary** with the same phone number and passphrase. **Sign-in help** also explains how to use a private backup key.
4. In a supported cycle such as maize, potato or tomato, open the scanner and run an offline leaf check. Add the report to that field’s history.
5. Record partial harvests as needed. Select **This was the last harvest** when logging the final harvest to close the cycle and keep the full season history.

The crop screen shows the last watering date and amount when available. If you marked the wrong harvest as final, use **Undo final harvest** to reopen the crop and keep the harvest record. The app keeps unfinished crop and work forms on the current device. Use **Continue draft** to pick up where you left off.

When entering an amount, tap a unit or reuse the last unit recorded for that kind of work. **Larger text** in Farm settings makes text and tap targets bigger on the current device. In **Work diary**, choose **This week** for entries from Monday through today, or **All dates** to include older work.

## 10. Edge Cases and Error Handling

- Repeated event submissions return the same data. A UUID reused with a different payload returns HTTP 409. Invalid input returns HTTP 422 and the entire batch is rejected.
- Offline app reloads rely on a previously cached app shell. Expired credentials, forecast outages and delayed sync leave the local diary available. The app identifies weather records older than 12 hours as stale.
- The scanner can attach an inconclusive result. Recommendations use a follow-up field check in that case. When the crop or locality lacks a reviewed rule, the care plan asks for observations or local guidance.
- A shared device can clear server-backed local records with sign out after sync. Account deletion cannot remotely erase copies already held offline by another device. Production must define expiry for backups and local cache revocation on reconnect.
- Moving devices uses a bearer recovery key. Before a public rollout, replace the pilot’s browser-stored key with revocable sessions and recovery, and add rate limits, abuse controls and HTTPS. Browser storage eviction can remove unsynced work.

## 11. Scalability Considerations

Use a stateless FastAPI deployment and PostgreSQL with pooled connections, migrations and tested backups. Retain per-account write serialization and cursor pagination. At larger scale, use per-farm cycle projections and incremental client reads to avoid rescanning the local season history. Partition events by tenant or time only after measuring write and retention patterns. An outbox and idempotent consumers can feed push delivery without holding a request open. Replace the single-process forecast cache with a shared cache for multiple API replicas and use a weather plan licensed for the deployment. [Open-Meteo documentation](https://open-meteo.com/en/docs).

Regional support should be expanded with versioned agronomist-reviewed crop × district × irrigation-system entries, effective dates and source links. Add real farm trials before making yield or scheduling accuracy claims. If a store-distributed app becomes necessary, Flutter or React Native can use the same event API and replace browser notifications with native scheduling.

Run API regression checks with `python -m unittest backend.test_api`. Browser persistence follows the service worker and IndexedDB lifecycle. [MDN offline operation](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Offline_and_background_operation), [MDN IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API).


