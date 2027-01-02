# Khet Mitra

**[Try the live sample farm](https://khet-mitra.onrender.com/?sample=1)** · No sign-in required.

Khet Mitra (खेत मित्र) is a farm workspace in English, Hindi, Punjabi, Gujarati, Marathi, Telugu, and Tamil. **Crop Care** manages crop cycles, activity records, observations and reminders offline. **Scan** offers online chat about any crop photo and an offline leaf check for 14 crops recognized by the bundled model. See the [Crop Care system design and API setup](./CROP-CARE.md) and [release checklist](./RELEASE-CHECKLIST.md).

## Run locally

Requires Node.js 20 or newer. In this folder, run:

```sh
npm start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173), choose your language, and set a comfortable text size. Sign in with your phone number and passphrase, or choose **Create a diary** to add your name, phone number, and a new passphrase. Rahul and Gauri’s **Listen** instructions and the field guides are cached for offline use after preparation. Dictation depends on the browser’s speech service. First-time phone setup and restore need internet. **Sign-in help → Use on this device only** starts a local diary without signing in. Start the FastAPI service from the [Crop Care setup](./CROP-CARE.md#8-sample-backend-code-python) to enable phone sign-in, cross-device backup, and forecasts.

Use **Plants** to choose a crop, check soil, log watering, and read the next tip. **Diary** shows field work, **Scan** opens the crop-photo assistant, and **To-do** keeps reminders and completed tasks. Open **Account** to edit your farm details, change language or text size, and check backup status.

Before you go offline, open **Account → Ready for the field** to check the diary, voice tips in your selected language, and the scanner. If the scanner needs preparation, tap **Open scanner** and run one scan while connected.

For a portfolio walkthrough, open [Try a sample farm](http://127.0.0.1:4173/?sample=1). Log watering, undo it, or edit the existing watering entry. Choose **Reset sample farm** to restore the starting diary. The sample uses a separate local diary, needs no sign-in, and reopens offline after the app is loaded once.

**Account** shows whether data is saved on this device, waiting for backup, or backed up. Open **Diary → More options → Print crop summary** for an offline printout with sowing date, harvest totals by unit, and up to 12 recent watering entries. After the final harvest, choose **Start next season** to reuse the field name while keeping the old diary under **Harvested crops**. Open **Sign-in help** for instructions on moving to another phone. If you forget your passphrase, use **Forgot passphrase?** with your phone number and private backup key. Save the replacement key shown after recovery.

Use **Crop details** to correct the crop, field name, or sowing date. If existing diary entries would predate the new sowing date, review those entries first. If you watered twice on one date, choose **Log another watering** after checking the existing record. Use **Reminder options** to change the date or cancel a reminder. These diary actions work offline in all seven languages. The reminder list is available offline, and device alerts may only appear while Crop Care is open.

To restore an exported JSON file offline, open **Sign-in help → Import diary** from setup or **Farm settings → Backup and sign-in**. Review the new crops, new records, and duplicates before confirming. Existing records with the same ID are kept, and an existing farm profile is preserved. Imported records back up to the account open on the device when it reconnects.

Choose **Scan** and ask a farming question by typing or using **Speak to write**. To ask about a plant, optionally add a JPG, PNG or WebP or take a photo. Basic offline guidance covers watering, fertilizer, planting, harvest, pests and leaf symptoms. Dictation uses your browser's speech service.

The device-only leaf model checks 14 crops: apple, blueberry, cherry, maize, grapes, orange, peach, bell pepper, potato, raspberry, soybean, squash, strawberry and tomato. Some have only one class. Choose a listed crop to get a possibly matching condition and next steps. With no crop selected, a strong match is presented as a suggestion to confirm. Other plants can still be attached, and the assistant offers basic guidance based on the question. One successful check prepares the model and runtime for offline use while the browser cache is available. Matching maize, potato and tomato checks can be attached to their field diaries.

### Enable online questions with Gemini

1. Create a key in [Google AI Studio](https://aistudio.google.com/api-keys) and check your project's [free quota](https://aistudio.google.com/rate-limit).
2. From the project folder in PowerShell, run `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-live-chat.ps1`. Paste the key at the hidden prompt and leave the terminal open. The launcher passes the key to the local Node server as `GEMINI_API_KEY` for that session.
3. Open the [sample scanner on port 4174](http://127.0.0.1:4174/scanner.html?app=1&sample=1#scanner). Use **Ask online** for Gemini 3.5 Flash-Lite with or without an attached photo. **Ask** uses the on-device guide.

For hosting, configure `GEMINI_API_KEY` as a server secret and serve the site and `/api/farm-chat` on the same origin. Use sample photos and questions with the free tier. Google may use unpaid-tier inputs to improve its products. [Gemini API terms](https://aistudio.google.com/docs/terms#data-use-unpaid)

### Publish a portfolio demo on Render

1. Push the project to GitHub. In the [Render dashboard](https://dashboard.render.com/), choose **New → Web Service** and connect the repository.
2. Use the project root, choose **Node** and **Free**, and set the build command to `npm install` and start command to `npm start`.
3. In **Environment**, set `HOST` to `0.0.0.0` and add your key as `GEMINI_API_KEY`. Render supplies `PORT`. If you add the key after creating the service, choose **Save and deploy**. [Render environment settings](https://render.com/docs/configure-environment-variables)
4. Open `/?sample=1` on the published HTTPS domain. In **Scan**, choose **Ask online** with a sample question or public leaf photo.

The free web service can take about a minute to wake after 15 minutes of idle time. The sample diary is stored in the browser. Phone sign-in and cross-device backup also require the separate FastAPI service and durable database storage. [Render Free plan](https://render.com/docs/free)

### Try a separate Vercel preview

The repository includes a Vercel build for the static app and Node handlers for the two API routes. Run `node scripts/build-vercel.mjs` to build the public assets in `dist`. Import the repository in Vercel using its root directory and the included `vercel.json`. [Vercel Node.js runtime](https://vercel.com/docs/functions/runtimes/node-js)

For a portfolio preview, open `/?sample=1` to try the diary and offline scanner. Enable Gemini by adding `GEMINI_API_KEY` to the preview environment. To test sign-in and backup, set `CROP_CARE_API_URL` in that environment to a separate FastAPI service backed by a test database. The current Render site can continue serving the portfolio link.

### Prepare for the field

Open **Account → Ready for the field** while connected. The diary gets ready first and the app downloads voice tips for the selected language. Use **Download scanner** if you want photo checks offline. Diary changes are saved on the device and the app retries temporary backup failures while it is open and connected.

### Release checks

The Vercel smoke test waits for the production deployment and checks Hindi and English sign-in, reopening the diary offline, and automatic watering backup after a lost server response. It creates and removes a disposable diary. To run it directly, use Node.js 22 or later and Chrome.

```sh
node scripts/smoke-vercel.mjs https://khet-mitra-rho.vercel.app
```

The [regional voice review](REGIONAL-VOICE-REVIEW.md) records the offline audio audit and provides sample clips for native speakers to check.

## How it works

- The browser crops the photo and normalizes its RGB values using the model's published preprocessing settings.
- A Web Worker runs MobileNetV2 through ONNX Runtime Web and scores all 38 model classes. A confirmed result must match the crop the farmer selected. For an uploaded or camera photo, the app compares the standard center crop with a slightly wider crop. Disagreement, a weak score or a different crop produces an inconclusive result.
- The offline check processes images on the device. To sync a diary, open **Farm settings → Backup and sign-in → Set up phone sign-in**. On another device, choose **Sign in with phone** and enter the same phone number and passphrase. The first restore needs a connection. After the diary downloads, it works offline. Keep the private backup key from the original device for recovery.
- The thresholds are prototype heuristics. Model scores are not field accuracy or calibrated probabilities. The PlantVillage sample demonstrates the flow and may overlap with training data. Field photos and local agricultural guidance are needed before relying on results for crop decisions.

## Static hosting

Serve the HTML, CSS, JavaScript, JPG, and browser runtime assets over HTTPS. Serve WASM as `application/wasm`. Keep the directory structure and make missing files return HTTP 404. The local checkout includes a copy of the model for offline inference. The model file is ignored by Git because the publisher's model card lists its license as “other.” A hosted copy without local model weights downloads the pinned model directly from Hugging Face on the first scan. Confirm the model's redistribution terms before including its weights in a public deployment.

## Credits

- **Model** — [ONNX Community MobileNetV2 conversion](https://huggingface.co/onnx-community/mobilenet_v2_1.0_224-plant-disease-identification-ONNX), based on [linkanjarad's PlantVillage classifier](https://huggingface.co/linkanjarad/mobilenet_v2_1.0_224-plant-disease-identification).
- **Browser runtime** — Microsoft ONNX Runtime Web 1.22.0, [MIT license](./vendor/ONNX-Runtime-LICENSE.txt).
- **Sample photo** — Unmodified [PlantVillage early-blight image](https://raw.githubusercontent.com/spMohanty/PlantVillage-Dataset/master/raw/color/Tomato___Early_blight/0012b9d2-2130-4a06-a834-b1f3af34f57e___RS_Erly.B%208389.JPG) from PlantVillage, credited to Mohanty, Hughes and Salathé. The [dataset card](https://huggingface.co/datasets/mohanty/PlantVillage) lists [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
- **Hero image** — AI-generated photograph for the interface. It is separate from the sample photo used for inference.
- **Crop guide** — Original summaries with sources from University of Minnesota Extension and UF/IFAS Extension linked beside each condition.


