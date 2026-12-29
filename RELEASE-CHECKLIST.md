# Khet Mitra release checklist

Run this checklist with a test diary and a separate test account. Record the build, browser, phone, date, and any failures. Repeat the language and voice walkthrough in English, Hindi, Punjabi, Gujarati, Marathi, Telugu, and Tamil. Use two separate Chrome profiles for backup checks and a real Android phone for camera, voice, file picker, and print checks.

## Prepare the test

- [ ] Open Crop Care online once and wait for offline preparation to finish. Run an online scanner test once to cache the model files.
- [ ] Create a test account and sign in to the same account in a second Chrome profile. Check that the first backup is present there.
- [ ] Disconnect the app from the network for offline checks. Reopen the app and verify it still loads before continuing.

## Crop Care offline

- [ ] Add a crop before entering a profile. Log watering for **Yesterday** and one date from the calendar. Correct an amount and date. Verify that Undo removes only the intended watering.
- [ ] Run a soil check, add a note from a tip, and change a reminder. Reopen offline and check the dates, soil result, and note. Verify that a cancelled reminder stays gone.
- [ ] Record partial and final harvests using two units. Confirm separate totals in **Harvest summary** and **Work diary → More options → Print crop summary**. Check the print preview in both languages for clipping and page breaks.
- [ ] Choose **Start next season**. Confirm the field name is reused and the new diary starts empty. Reopen offline and select the old season under **Harvested crops**. Its entries and totals should still be available.
- [ ] Open **Farm settings → Backup and sign-in → Sign-in help → Import diary**. Preview an exported JSON file with some existing and some new records. Cancel once and confirm nothing was written. Import, reopen offline, and select the same file again. The preview should show duplicates and zero new records. Check that the original edits and removals were preserved.

## Reconnect and restore

- [ ] Confirm offline edits show a pending backup and the last backup time has not advanced. Reconnect and wait for the backup to complete.
- [ ] Reopen the second profile. Confirm the corrected records, both seasons, and imported changes appear once. Switch to both languages and reopen offline to check the restored diary.
- [ ] Open **Try a sample farm** without signing in. Log and undo watering, edit an entry, then reset the sample farm offline. Confirm the separate test diary is unchanged.

## Scanner and voice

- [ ] On Android, use the camera or file picker to load a leaf photo. Check the scanner with Larger text in both languages. Check that an uncertain scan is labeled inconclusive and a built-in sample cannot be saved as a field report.
- [ ] Reopen the scanner offline after the model is cached. Save a test report and verify it syncs once after reconnecting. In a fresh profile with no model downloaded, check that the first offline scan explains how to get the scanner files.
- [ ] While connected, try **Listen** and dictate a crop, date, and quantity in Hindi and English. Check that the audio is clear, starts promptly, and that the spoken values can be corrected before saving.

## Automated checks

- [ ] Run `node --test scripts/*.test.js`.
- [ ] Run `python -m unittest backend.test_api` from the project root. The suite uses a temporary test database by default.
- [ ] After deployment, repeat the backup and restore check using the public URL and separate test profiles.
