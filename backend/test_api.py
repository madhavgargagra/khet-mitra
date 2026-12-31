
# Crop Care API regression checks
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient

TEST_DIRECTORY = tempfile.TemporaryDirectory()
os.environ["CROP_CARE_DATABASE_URL"] = os.environ.get("CROP_CARE_TEST_DATABASE_URL") or (
    "sqlite:///" + (Path(TEST_DIRECTORY.name) / "test.db").as_posix()
)

from backend.main import app, prefix
from backend.scheduler import schedule_once


def create_event(kind, data, cycle=None):
    return {"id": str(uuid4()), "kind": kind, "data": data, "cycle": cycle,
            "created": datetime.now(timezone.utc).isoformat()}


class CropCareAPI(unittest.TestCase):
    def setUp(self):
        self.connection = TestClient(app)
        self.client = self.connection.__enter__()
        self.key = self.client.post(prefix + "/accounts").json()["key"]
        self.auth = {"Authorization": "Bearer " + self.key}

    def tearDown(self):
        self.connection.__exit__(None, None, None)

    def send(self, events, cursor=0, headers=None):
        return self.client.post(prefix + "/sync", json={"events": events, "cursor": cursor},
                                headers=self.auth if headers is None else headers)

    def cycle(self):
        return create_event("cycle", {"crop": "wheat", "plot": "North", "seed": "Farm lot A",
                                      "region": "Jaipur", "planted": "2026-10-01"})

    def test_multi_crop_scan_reports_keep_their_crop_and_accept_legacy_tomato_ids(self):
        for crop, condition in (("maize", 8), ("potato", 21), ("tomato", 29)):
            with self.subTest(crop=crop):
                cycle = self.cycle()
                cycle["data"]["crop"] = crop
                diagnosis = create_event("log", {
                    "type": "diagnosis", "date": "2026-10-02", "condition": condition,
                    "score": .88, "model": "plantvillage-mobilenetv2-95110a1",
                }, cycle["id"])
                response = self.send([cycle, diagnosis])
                self.assertEqual(response.status_code, 200, response.text)
                restored = next(event for event in self.send([]).json()["events"] if event["id"] == diagnosis["id"])
                self.assertEqual(restored["data"]["condition"], condition)
                mismatch = create_event("log", {**diagnosis["data"], "condition": 0}, cycle["id"])
                self.assertEqual(self.send([mismatch]).status_code, 409)
                self.assertFalse(any(event["id"] == mismatch["id"] for event in self.send([]).json()["events"]))

    def test_inconclusive_scan_syncs_without_a_condition(self):
        cycle = self.cycle()
        cycle["data"]["crop"] = "tomato"
        diagnosis = create_event("log", {
            "type": "diagnosis", "date": "2026-10-02",
            "model": "plantvillage-mobilenetv2-95110a1",
            "notes": "Retake in daylight",
        }, cycle["id"])
        response = self.send([cycle, diagnosis])
        self.assertEqual(response.status_code, 200, response.text)
        restored = next(event for event in self.send([]).json()["events"] if event["id"] == diagnosis["id"])
        self.assertEqual(restored["data"], diagnosis["data"])

    def test_phone_signup_saves_a_name_before_any_crop_exists(self):
        credentials = {"phone": "+12025550149", "passphrase": "Quiet orchard under winter stars"}
        response = self.client.post(prefix + "/phone/accounts", json={**credentials,
                                    "profile": {"name": "किरण", "language": "hi", "timezone": "Asia/Kolkata"}})
        self.assertEqual(response.status_code, 200, response.text)
        session = self.client.post(prefix + "/phone/login", json=credentials)
        self.assertEqual(session.status_code, 200, session.text)
        restored = self.send([], headers={"Authorization": "Bearer " + session.json()["key"]}).json()["events"]
        self.assertEqual([event["kind"] for event in restored], ["profile"])
        self.assertEqual(restored[0]["data"], {"name": "किरण", "language": "hi", "timezone": "Asia/Kolkata"})
        self.assertIsNone(restored[0]["cycle"])

    def test_regional_profile_languages_survive_sync(self):
        for language in ("pa", "gu", "mr", "te", "ta"):
            with self.subTest(language=language):
                event = create_event("profile", {"name": "Test farmer", "language": language})
                response = self.send([event])
                self.assertEqual(response.status_code, 200, response.text)
                events = self.send([]).json()["events"]
                restored = next(item for item in events if item["id"] == event["id"])
                self.assertEqual(restored["data"]["language"], language)

    def test_phone_login_restores_only_its_diary_and_can_sign_out(self):
        phrase = "नीली पतंग खुला आसमान"
        credentials = {"phone": "९१२३४५६७८०", "passphrase": phrase}
        registration = self.client.post(prefix + "/phone/accounts", json=credentials)
        self.assertEqual(registration.status_code, 200, registration.text)
        recovery = {"Authorization": "Bearer " + registration.json()["key"]}
        credentials["phone"] = "+91 91234 56780"
        duplicate = self.client.post(prefix + "/phone/accounts", json=credentials)
        self.assertEqual(duplicate.status_code, 409)
        cycle = self.cycle()
        other_cycle = self.cycle()
        self.assertEqual(self.send([cycle], headers=recovery).status_code, 200)
        self.assertEqual(self.send([other_cycle]).status_code, 200)
        sign_in = self.client.post(prefix + "/phone/login", json=credentials)
        self.assertEqual(sign_in.status_code, 200, sign_in.text)
        self.assertEqual(sign_in.json()["accountId"], registration.json()["accountId"])
        second_device = {"Authorization": "Bearer " + sign_in.json()["key"]}
        self.assertEqual([item["id"] for item in self.send([], headers=second_device).json()["events"]], [cycle["id"]])
        self.assertEqual(self.client.delete(prefix + "/phone/session", headers=second_device).status_code, 200)
        self.assertEqual(self.send([], headers=second_device).status_code, 401)
        self.assertEqual(self.send([], headers=recovery).status_code, 200)

    def test_phone_sign_in_can_be_linked_to_an_existing_backup(self):
        cycle = self.cycle()
        self.assertEqual(self.send([cycle]).status_code, 200)
        credentials = {"phone": "9234567801", "passphrase": "Cedar flute orchard sunset"}
        linked = self.client.post(prefix + "/account/phone", headers=self.auth, json=credentials)
        self.assertEqual(linked.status_code, 200, linked.text)
        login = self.client.post(prefix + "/phone/login", json=credentials)
        session = {"Authorization": "Bearer " + login.json()["key"]}
        self.assertEqual(self.send([], headers=session).json()["events"][0]["id"], cycle["id"])
        invalid = self.client.post(prefix + "/phone/login", json={**credentials, "passphrase": "not the phrase"})
        self.assertEqual(invalid.status_code, 401)
        self.assertNotIn("not the phrase", invalid.text)
        malformed = self.client.post(prefix + "/phone/login", json={**credentials, "passphrase": ["sensitive trial"]})
        self.assertEqual(malformed.status_code, 422)
        self.assertNotIn("sensitive trial", malformed.text)

    def test_recovery_rotates_the_private_key_and_revokes_previous_phone_sessions(self):
        phone = "9234567802"
        previous = {"phone": phone, "passphrase": "Cedar flute orchard sunset"}
        new = {"phone": phone, "passphrase": "Raindrop bamboo velvet sailboat"}
        registered = self.client.post(prefix + "/phone/accounts", json=previous).json()
        recovery = {"Authorization": "Bearer " + registered["key"]}
        cycle = self.cycle()
        self.assertEqual(self.send([cycle], headers=recovery).status_code, 200)
        login = self.client.post(prefix + "/phone/login", json=previous).json()
        session = {"Authorization": "Bearer " + login["key"]}
        self.assertEqual(self.client.post(prefix + "/phone/recover", headers=session, json=new).status_code, 401)
        self.assertEqual(self.client.post(prefix + "/phone/recover", headers=recovery,
                                          json={**new, "phone": "9234567891"}).status_code, 401)
        result = self.client.post(prefix + "/phone/recover", headers=recovery, json=new)
        self.assertEqual(result.status_code, 200, result.text)
        replacement = result.json()
        self.assertEqual(replacement["accountId"], registered["accountId"])
        self.assertNotEqual(replacement["recoveryKey"], registered["key"])
        self.assertNotIn("key", replacement)
        self.assertEqual(self.send([], headers=session).status_code, 401)
        self.assertEqual(self.send([], headers=recovery).status_code, 401)
        self.assertEqual(self.client.post(prefix + "/phone/recover", headers=recovery, json=new).status_code, 401)
        self.assertEqual(self.client.post(prefix + "/phone/login", json=previous).status_code, 401)
        new_session = self.client.post(prefix + "/phone/login", json=new).json()
        new_auth = {"Authorization": "Bearer " + new_session["key"]}
        self.assertEqual(self.send([], headers=new_auth).json()["events"][0]["id"], cycle["id"])

    def test_offline_replay_and_conflict(self):
        cycle = self.cycle()
        entry = create_event("log", {"type": "irrigation", "date": "2026-10-20", "quantity": 400, "unit": "L"}, cycle["id"])
        first = self.send([entry, cycle])
        self.assertEqual(first.status_code, 200, first.text)
        snapshot = first.json()
        self.assertEqual(len(snapshot["events"]), 2)
        self.assertEqual(self.send([cycle, entry]).json(), snapshot)
        entry["data"]["quantity"] = 500
        self.assertEqual(self.send([entry]).status_code, 409)
        self.assertEqual(self.send([], snapshot["cursor"]).json()["events"], [])

    def test_backup_time_tracks_server_writes_and_not_read_only_syncs(self):
        self.assertIsNone(self.send([]).json()["lastBackedUpAt"])
        cycle = self.cycle()
        old_time = "2026-12-20T08:00:00+00:00"
        new_time = "2026-12-21T08:00:00+00:00"
        with patch("backend.main.utc", return_value=old_time):
            first = self.send([cycle]).json()
        change = create_event("log", {"type": "irrigation", "date": "2026-12-20"}, cycle["id"])
        with patch("backend.main.utc", return_value=new_time):
            self.assertEqual(self.send([], first["cursor"]).json()["lastBackedUpAt"], old_time)
            self.assertEqual(self.send([cycle]).json()["lastBackedUpAt"], old_time)
            self.assertEqual(self.send([change]).json()["lastBackedUpAt"], new_time)

    def test_minimal_crop_and_later_details_sync_to_the_same_cycle(self):
        cycle = create_event("cycle", {"crop": "wheat", "plot": "North", "planted": "2026-10-01"})
        entry = create_event("log", {"type": "irrigation", "date": "2026-10-03"}, cycle["id"])
        detail = create_event("cycleEdit", {"seed": "Farm lot A", "region": "Jaipur", "area": 0.5}, cycle["id"])
        result = self.send([detail, entry, cycle])
        self.assertEqual(result.status_code, 200, result.text)
        synced = {event["kind"]: event for event in result.json()["events"]}
        self.assertNotIn("seed", synced["cycle"]["data"])
        self.assertEqual(synced["cycleEdit"]["cycle"], cycle["id"])
        self.assertEqual(synced["cycleEdit"]["data"], detail["data"])
        clear = create_event("cycleEdit", {"seed": None}, cycle["id"])
        self.assertEqual(self.send([clear]).json()["events"][-1]["data"], {"seed": None})
        self.assertEqual(self.send([create_event("cycleEdit", {"planted": "2026-10-07"}, cycle["id"])]).status_code, 409)
        self.assertEqual(self.send([create_event("cycleEdit", {"latitude": 26}, cycle["id"])]).status_code, 422)
        self.assertEqual(self.send([create_event("cycleEdit", {"seed": "Other field"}, str(uuid4()))]).status_code, 409)

    def test_isolation_and_account_deletion(self):
        cycle = self.cycle()
        self.assertEqual(self.send([cycle]).status_code, 200)
        other_key = self.client.post(prefix + "/accounts").json()["key"]
        other = {"Authorization": "Bearer " + other_key}
        self.assertEqual(self.send([], headers=other).json()["events"], [])
        entry = create_event("log", {"type": "harvest", "date": "2026-12-22"}, cycle["id"])
        self.assertEqual(self.send([entry], headers=other).status_code, 409)
        self.assertEqual(self.client.delete(prefix + "/account", headers=self.auth).status_code, 200)
        self.assertEqual(self.send([]).status_code, 401)

    def test_diary_changes_sync_and_replay_without_replacing_the_record(self):
        cycle = self.cycle()
        watering = create_event("log", {"type": "irrigation", "date": "2026-10-20", "quick": True}, cycle["id"])
        edit = create_event("logEdit", {"entry": watering["id"], "date": "2026-10-19", "quantity": 0}, cycle["id"])
        clear = create_event("logEdit", {"entry": watering["id"], "quantity": None}, cycle["id"])
        undo = create_event("logUndo", {"entry": watering["id"]}, cycle["id"])
        batch = [undo, edit, watering, clear, cycle]
        first = self.send(batch)
        self.assertEqual(first.status_code, 200, first.text)
        snapshot = first.json()
        saved = {event["id"]: event["data"] for event in snapshot["events"]}
        self.assertEqual(saved[watering["id"]]["date"], "2026-10-20")
        self.assertEqual(saved[edit["id"]]["quantity"], 0)
        self.assertIsNone(saved[clear["id"]]["quantity"])
        self.assertEqual(self.send(batch).json(), snapshot)

    def test_diary_changes_validate_the_original_entry(self):
        cycle = self.cycle()
        other_cycle = self.cycle()
        watering = create_event("log", {"type": "irrigation", "date": "2026-10-20"}, cycle["id"])
        soil = create_event("log", {"type": "observation", "date": "2026-10-20", "moisture": "dry"}, cycle["id"])
        forecast = create_event("log", {"type": "forecast", "date": "2026-10-20", "rain": 0,
                                        "temperature": 30, "humidity": 40}, cycle["id"])
        self.assertEqual(self.send([cycle, watering, other_cycle, soil, forecast]).status_code, 200)
        self.assertEqual(self.send([create_event("logUndo", {"entry": forecast["id"]}, cycle["id"])]).status_code, 409)
        self.assertEqual(self.send([create_event("logEdit", {"entry": watering["id"], "moisture": "wet"},
                                                 cycle["id"])]).status_code, 409)
        self.assertEqual(self.send([create_event("logEdit", {"entry": watering["id"], "date": "2026-09-30"},
                                                 cycle["id"])]).status_code, 409)
        self.assertEqual(self.send([create_event("logEdit", {"entry": watering["id"], "quantity": 5},
                                                 other_cycle["id"])]).status_code, 409)
        changes = [
            create_event("logUndo", {"entry": watering["id"]}, cycle["id"]),
            create_event("logEdit", {"entry": soil["id"], "moisture": "wet"}, cycle["id"]),
        ]
        result = self.send(changes)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual([row["data"] for row in result.json()["events"][-2:]], [item["data"] for item in changes])

    def test_diary_note_correction_can_be_synced_and_cleared(self):
        cycle = self.cycle()
        scout = create_event("log", {"type": "scout", "date": "2026-10-20", "notes": "Checked one plant"}, cycle["id"])
        self.assertEqual(self.send([cycle, scout]).status_code, 200)
        changes = [
            create_event("logEdit", {"entry": scout["id"], "notes": "दो पौधे देखे"}, cycle["id"]),
            create_event("logEdit", {"entry": scout["id"], "notes": None}, cycle["id"]),
        ]
        self.assertEqual(self.send(changes).status_code, 200)
        restored = self.send([]).json()["events"]
        self.assertEqual([event["data"] for event in restored if event["kind"] == "logEdit"],
                         [event["data"] for event in changes])

    def test_corrected_sowing_date_validates_the_projected_diary(self):
        cycle = self.cycle()
        watering = create_event("log", {"type": "irrigation", "date": "2026-10-05"}, cycle["id"])
        self.assertEqual(self.send([cycle, watering]).status_code, 200)
        crop = create_event("cycleEdit", {"planted": "2026-10-07", "crop": "maize", "plot": "South"}, cycle["id"])
        self.assertEqual(self.send([crop]).status_code, 409)
        corrected = create_event("logEdit", {"entry": watering["id"], "date": "2026-10-08"}, cycle["id"])
        self.assertEqual(self.send([crop, corrected]).status_code, 200)
        self.assertEqual(self.send([create_event("log", {"type": "irrigation", "date": "2026-10-06"}, cycle["id"])]).status_code, 409)

    def test_reminder_can_move_earlier_then_be_cancelled(self):
        cycle = self.cycle()
        reminder = create_event("reminder", {"due": "2099-01-03T08:00:00Z", "task": "Inspect soil"}, cycle["id"])
        move = create_event("reminderDate", {"reminder": reminder["id"], "due": "2099-01-02T08:00:00Z"}, cycle["id"])
        self.assertEqual(self.send([cycle, reminder, move]).status_code, 200)
        inbox = self.client.get(prefix + "/reminders", headers=self.auth).json()["reminders"]
        self.assertEqual(inbox[0]["due"], "2099-01-02T08:00:00+00:00")
        cancel = create_event("reminderCancel", {"reminder": reminder["id"]}, cycle["id"])
        self.assertEqual(self.send([cancel]).status_code, 200)
        self.assertEqual(self.client.get(prefix + "/reminders", headers=self.auth).json()["reminders"], [])

    def test_scheduler_marks_due_once_and_completion_hides_it(self):
        cycle = self.cycle()
        reminder = create_event("reminder", {"due": "2000-01-01T08:00:00Z", "task": "Inspect soil"}, cycle["id"])
        self.assertEqual(self.send([reminder, cycle]).status_code, 200)
        self.assertGreaterEqual(schedule_once(), 1)
        self.assertEqual(schedule_once(), 0)
        inbox = self.client.get(prefix + "/reminders", headers=self.auth).json()["reminders"]
        self.assertTrue(inbox[0]["ready"])
        done = create_event("done", {"reminder": reminder["id"]}, cycle["id"])
        self.assertEqual(self.send([done]).status_code, 200)
        self.assertEqual(self.client.get(prefix + "/reminders", headers=self.auth).json()["reminders"], [])

    def test_postponement_syncs_same_reminder_and_clears_scheduler_readiness(self):
        cycle, other_cycle = self.cycle(), self.cycle()
        reminder = create_event("reminder", {"due": "2000-01-01T08:00:00Z", "task": "Check soil"}, cycle["id"])
        self.assertEqual(self.send([cycle, other_cycle, reminder]).status_code, 200)
        self.assertEqual(schedule_once(), 1)
        changes = {"reminder": reminder["id"], "due": "2099-01-02T08:00:00+05:30"}
        wrong_cycle = create_event("postpone", changes, other_cycle["id"])
        self.assertEqual(self.send([wrong_cycle]).status_code, 409)
        postpone = create_event("postpone", changes, cycle["id"])
        stale = create_event("postpone", {**changes, "due": "2099-01-01T08:00:00Z"}, cycle["id"])
        result = self.send([postpone, stale, postpone])
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual([event["id"] for event in result.json()["events"]].count(postpone["id"]), 1)
        inbox = self.client.get(prefix + "/reminders", headers=self.auth).json()["reminders"]
        self.assertEqual(len(inbox), 1)
        self.assertEqual(inbox[0]["id"], reminder["id"])
        self.assertEqual(inbox[0]["due"], "2099-01-02T02:30:00+00:00")
        self.assertFalse(inbox[0]["ready"])
        self.assertEqual(schedule_once(), 0)

    def test_invalid_activity_rolls_back_the_cycle(self):
        cycle = self.cycle()
        invalid = create_event("log", {"type": "fertilizer", "date": "2026-10-07"}, cycle["id"])
        self.assertEqual(self.send([cycle, invalid]).status_code, 422)
        self.assertEqual(self.send([]).json()["events"], [])


    def test_final_harvest_stops_reminder_delivery(self):
        cycle = self.cycle()
        reminder = create_event("reminder", {"due": "2000-01-01T08:00:00Z", "task": "Check soil"}, cycle["id"])
        harvest = create_event("log", {"type": "harvest", "date": "2026-12-20", "final": True}, cycle["id"])
        response = self.send([cycle, reminder, harvest])
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(schedule_once(), 0)
        inbox = self.client.get(prefix + "/reminders", headers=self.auth).json()["reminders"]
        self.assertEqual(inbox, [])
        self.assertEqual(len(self.send([]).json()["events"]), 3)

    def test_reopening_final_harvest_keeps_yield_and_restores_reminders(self):
        cycle = self.cycle()
        harvest = create_event("log", {"type": "harvest", "date": "2026-12-20", "final": True,
                                       "quantity": 72, "unit": "kg"}, cycle["id"])
        reminder = create_event("reminder", {"due": "2000-01-01T08:00:00Z", "task": "Check soil"}, cycle["id"])
        self.assertEqual(self.send([cycle, harvest, reminder]).status_code, 200)
        self.assertEqual(self.client.get(prefix + "/reminders", headers=self.auth).json()["reminders"], [])
        reopen = create_event("logEdit", {"entry": harvest["id"], "final": False}, cycle["id"])
        response = self.send([reopen])
        self.assertEqual(response.status_code, 200, response.text)
        rows = response.json()["events"]
        self.assertEqual(next(row for row in rows if row["id"] == harvest["id"])["data"]["quantity"], 72)
        self.assertEqual(rows[-1]["data"], {"entry": harvest["id"], "final": False})
        self.assertEqual(self.client.get(prefix + "/reminders", headers=self.auth).json()["reminders"][0]["id"],
                         reminder["id"])
        self.assertGreaterEqual(schedule_once(), 1)
        self.assertEqual(self.send([create_event("logEdit", {"entry": harvest["id"], "final": True},
                                                 cycle["id"])]).status_code, 422)

    def test_removing_final_harvest_restores_reminders(self):
        cycle = self.cycle()
        harvest = create_event("log", {"type": "harvest", "date": "2026-12-20", "final": True}, cycle["id"])
        reminder = create_event("reminder", {"due": "2000-01-01T08:00:00Z", "task": "Check soil"}, cycle["id"])
        self.assertEqual(self.send([cycle, harvest, reminder]).status_code, 200)
        self.assertEqual(self.client.get(prefix + "/reminders", headers=self.auth).json()["reminders"], [])
        removal = create_event("logUndo", {"entry": harvest["id"]}, cycle["id"])
        self.assertEqual(self.send([removal]).status_code, 200)
        reminders = self.client.get(prefix + "/reminders", headers=self.auth).json()["reminders"]
        self.assertEqual([item["id"] for item in reminders], [reminder["id"]])


