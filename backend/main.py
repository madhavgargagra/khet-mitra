import logging
import re
import secrets
from contextlib import asynccontextmanager
from datetime import datetime
from functools import lru_cache
from time import time
from typing import Annotated
from uuid import uuid4

import httpx
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from .database import Account, Base, FarmEvent, PhoneCredential, PhoneSession, Reminder, Session, acquire_writer, create_key, cycle_is_closed, digest, engine, find_account, utc
from .models import SCAN_CLASSES, SCAN_CROPS, Forecast, ReminderData, SyncRequest
from .phone_auth import DUMMY_SALT, PhoneRegistration, PhoneSignIn, limit_auth_requests, normalize_passphrase, normalize_phone, password_digest

log = logging.getLogger("crop_care")
prefix = "/api/care/v1"
bearer = HTTPBearer(auto_error=False)


@asynccontextmanager
async def lifespan(app):
    Base.metadata.create_all(engine)
    yield
    engine.dispose()


app = FastAPI(title="LeafCheck Crop Care", version="1.0.0", lifespan=lifespan,
              docs_url=prefix + "/docs", openapi_url=prefix + "/openapi.json", redoc_url=None)


@app.exception_handler(RequestValidationError)
async def redact_sign_in_validation(request: Request, error: RequestValidationError):
    if request.url.path in {prefix + path for path in ("/phone/accounts", "/phone/login", "/phone/recover", "/account/phone")}:
        return JSONResponse({"detail": "invalid_sign_in"}, status_code=422, headers={"Cache-Control": "no-store"})
    return await request_validation_exception_handler(request, error)


def access_key(credential: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]):
    if credential is None or not re.fullmatch(r"[A-Za-z0-9_-]{43}", credential.credentials):
        raise HTTPException(401, "A valid backup key is required", headers={"WWW-Authenticate": "Bearer"})
    return credential.credentials


Key = Annotated[str, Depends(access_key)]


def account_for(session, key, *, lock=False):
    account = find_account(session, key, lock)
    if account is None:
        raise HTTPException(401, "Backup key no longer valid")
    return account


@app.get(prefix + "/health")
def health():
    return {"status": "ok"}


@app.post(prefix + "/accounts", status_code=201)
def create_account():
    key = create_key()
    with Session.begin() as session:
        session.add(Account(id=str(uuid4()), key_digest=digest(key), created_at=utc()))
    return {"key": key}


@app.get(prefix + "/account")
def check_account(key: Key):
    with Session() as session:
        account = account_for(session, key)
        phone_linked = session.scalar(select(PhoneCredential.account_id).where(PhoneCredential.account_id == account.id))
        is_phone_session = session.get(PhoneSession, digest(key)) is not None
        return {"connected": True, "accountId": account.id, "phoneLinked": bool(phone_linked), "phoneSession": is_phone_session}


def save_phone_account(request, existing_key=None, profile=None):
    phone = normalize_phone(request.phone)
    phrase = normalize_passphrase(request.passphrase, phone, creating=True)
    limit_auth_requests(phone, "create", 5)
    salt = secrets.token_bytes(16)
    hashed = password_digest(phrase, salt)
    recovery = None if existing_key else create_key()
    try:
        with Session.begin() as session:
            acquire_writer(session)
            if existing_key:
                account = account_for(session, existing_key, lock=True)
            else:
                account = Account(id=str(uuid4()), key_digest=digest(recovery), created_at=utc())
                session.add(account)
                session.flush()
            account_id = account.id
            session.add(PhoneCredential(phone=phone, account_id=account_id, salt=salt.hex(), password_digest=hashed))
            if profile is not None:
                event_id, created = str(uuid4()), utc()
                payload = {"id": event_id, "cycle": None, "kind": "profile", "created": created,
                           "data": profile.model_dump(mode="json", exclude_none=True)}
                session.add(FarmEvent(account_id=account_id, event_id=event_id, kind="profile",
                                      payload=payload, received_at=created))
    except IntegrityError as error:
        raise HTTPException(409, "phone_unavailable") from error
    return JSONResponse({"key": recovery, "accountId": account_id} if recovery else {"linked": True, "accountId": account_id},
                        headers={"Cache-Control": "no-store"})


@app.post(prefix + "/phone/accounts")
def create_phone_account(request: PhoneRegistration):
    return save_phone_account(request, profile=request.profile)


@app.post(prefix + "/account/phone")
def link_phone(request: PhoneSignIn, key: Key):
    return save_phone_account(request, key)


@app.post(prefix + "/phone/login")
def sign_in_by_phone(request: PhoneSignIn):
    phone = normalize_phone(request.phone)
    phrase = normalize_passphrase(request.passphrase, phone)
    limit_auth_requests(phone, "login", 8)
    with Session() as session:
        credential = session.get(PhoneCredential, phone)
    salt = bytes.fromhex(credential.salt) if credential else DUMMY_SALT
    entered = password_digest(phrase, salt)
    if credential is None or not secrets.compare_digest(entered, credential.password_digest):
        raise HTTPException(401, "invalid_sign_in")
    key = create_key()
    now = int(time())
    with Session.begin() as session:
        acquire_writer(session)
        account = session.get(Account, credential.account_id, with_for_update=True)
        current = session.get(PhoneCredential, phone)
        if account is None or current is None or current.password_digest != credential.password_digest:
            raise HTTPException(401, "invalid_sign_in")
        session.execute(delete(PhoneSession).where(PhoneSession.account_id == account.id, PhoneSession.expires <= now))
        session.add(PhoneSession(key_digest=digest(key), account_id=account.id, expires=now + 90 * 86400))
    return JSONResponse({"key": key, "accountId": credential.account_id}, headers={"Cache-Control": "no-store"})


@app.post(prefix + "/phone/recover")
def recover_passphrase(request: PhoneSignIn, key: Key):
    phone = normalize_phone(request.phone)
    phrase = normalize_passphrase(request.passphrase, phone, creating=True)
    limit_auth_requests(phone, "recover", 5)
    recovery_digest = digest(key)
    with Session() as session:
        account_id = session.scalar(select(Account.id).join(PhoneCredential)
                                    .where(Account.key_digest == recovery_digest, PhoneCredential.phone == phone))
    if account_id is None:
        raise HTTPException(401, "invalid_recovery")
    salt = secrets.token_bytes(16)
    hashed = password_digest(phrase, salt)
    recovery = create_key()
    with Session.begin() as session:
        acquire_writer(session)
        account = session.get(Account, account_id, with_for_update=True)
        credential = session.get(PhoneCredential, phone)
        if account is None or account.key_digest != recovery_digest or credential is None or credential.account_id != account_id:
            raise HTTPException(401, "invalid_recovery")
        account.key_digest = digest(recovery)
        credential.salt = salt.hex()
        credential.password_digest = hashed
        session.execute(delete(PhoneSession).where(PhoneSession.account_id == account_id))
    return JSONResponse({"recoveryKey": recovery, "accountId": account_id}, headers={"Cache-Control": "no-store"})


@app.delete(prefix + "/phone/session")
def revoke_phone_session(key: Key):
    with Session.begin() as session:
        session.execute(delete(PhoneSession).where(PhoneSession.key_digest == digest(key)))
    return {"signedOut": True}


@app.delete(prefix + "/account")
def delete_account(key: Key):
    with Session.begin() as session:
        acquire_writer(session)
        session.delete(account_for(session, key, lock=True))
    return {"deleted": True}


def owned_events(session, account_id, ids):
    if not ids:
        return {}
    rows = session.scalars(select(FarmEvent).where(FarmEvent.account_id == account_id, FarmEvent.event_id.in_(ids)))
    return {row.event_id: row.payload for row in rows}


def update_reminder(session, account_id, event):
    if event["kind"] == "reminder":
        due = ReminderData.model_validate(event["data"]).due
        session.add(Reminder(account_id=account_id, reminder_id=event["id"], cycle_id=event["cycle"], due_at=utc(due)))
    elif event["kind"] in {"done", "postpone", "reminderDate", "reminderCancel"}:
        reminder = session.get(Reminder, (account_id, event["data"]["reminder"]))
        if reminder is None or reminder.cycle_id != event["cycle"]:
            raise HTTPException(409, "Reminder belongs to a different crop cycle or does not exist")
        if event["kind"] in {"done", "reminderCancel"}:
            reminder.completed = True
        else:
            original = owned_events(session, account_id, {reminder.reminder_id})[reminder.reminder_id]
            due = datetime.fromisoformat(original["data"]["due"])
            changes = session.scalars(select(FarmEvent.payload).where(
                FarmEvent.account_id == account_id, FarmEvent.cycle_id == reminder.cycle_id,
                FarmEvent.kind.in_(("postpone", "reminderDate")),
                FarmEvent.payload["data"]["reminder"].as_string() == reminder.reminder_id,
            ))
            for change in sorted(changes, key=event_order):
                requested = datetime.fromisoformat(change["data"]["due"])
                due = requested if change["kind"] == "reminderDate" else max(due, requested)
            if utc(due) != reminder.due_at:
                reminder.due_at = utc(due)
                reminder.ready_at = None


def event_order(event):
    return datetime.fromisoformat(event["created"]), event["id"]


def validate_cycle_history(session, account_id, cycle, new_conditions):
    events = session.scalars(select(FarmEvent.payload).where(
        FarmEvent.account_id == account_id, FarmEvent.cycle_id == cycle["id"],
        FarmEvent.kind.in_(("cycleEdit", "log", "logEdit", "logUndo")),
    ))
    details = dict(cycle["data"])
    dates, edits, removed = {}, {}, set()
    for event in sorted(events, key=event_order):
        data = event["data"]
        if event["kind"] == "cycleEdit":
            details.update(data)
        elif event["kind"] == "log" and data["type"] != "forecast":
            dates[event["id"]] = data["date"]
        elif event["kind"] == "logEdit" and "date" in data:
            edits[data["entry"]] = data["date"]
        elif event["kind"] == "logUndo":
            removed.add(data["entry"])
    if new_conditions and (details["crop"] not in SCAN_CROPS or any(
        condition is not None and SCAN_CLASSES[condition][0] != details["crop"]
        for condition in new_conditions
    )):
        raise HTTPException(409, "Scanner report does not match this crop cycle")
    if any(edits.get(entry, day) < details["planted"] for entry, day in dates.items() if entry not in removed):
        raise HTTPException(409, "Activity precedes planting")


def validate_diary_change(event, known):
    data = event["data"]
    original = known.get(data["entry"])
    if original is None or original["kind"] != "log" or original["cycle"] != event["cycle"]:
        raise HTTPException(409, "Diary entry belongs to a different crop cycle or does not exist")
    log_type = original["data"]["type"]
    if log_type in {"forecast", "diagnosis"}:
        raise HTTPException(409, "This entry cannot be changed")
    if event["kind"] == "logUndo":
        return
    if "moisture" in data and log_type != "observation":
        raise HTTPException(409, "Only field observations include soil moisture")
    if "final" in data and (log_type != "harvest" or not original["data"].get("final")):
        raise HTTPException(409, "Only a final harvest can be reopened")
    if log_type == "observation" and ("quantity" in data or "unit" in data):
        raise HTTPException(409, "Field observations do not have an activity amount")


@app.post(prefix + "/sync")
def synchronize(request: SyncRequest, key: Key):
    with Session.begin() as session:
        acquire_writer(session)
        account = account_for(session, key, lock=True)
        events = [event.model_dump(mode="json") for event in request.events]
        references = {event["id"] for event in events} | {event["cycle"] for event in events if event["cycle"]}
        references.update(event["data"]["entry"] for event in events if event["kind"] in {"logEdit", "logUndo"})
        known = owned_events(session, account.id, references)
        # Reserve dependency order without changing the chronological dates in the diary.
        priorities = {"cycle": 0, "cycleEdit": 1, "reminder": 1, "done": 3, "postpone": 3, "reminderDate": 3,
                      "reminderCancel": 3, "logEdit": 3, "logUndo": 3}
        inserted = 0
        cycles_to_check, new_diagnoses = set(), {}
        for event in sorted(events, key=lambda event: priorities.get(event["kind"], 2)):
            existing = known.get(event["id"])
            if existing is not None:
                if existing != event:
                    raise HTTPException(409, "Event ID already exists with different data")
                continue
            if event["cycle"]:
                cycle = known.get(event["cycle"])
                if cycle is None or cycle["kind"] != "cycle":
                    raise HTTPException(409, "Unknown crop cycle")
                if event["kind"] in {"logEdit", "logUndo"}:
                    validate_diary_change(event, known)
                if event["kind"] == "log" and event["data"]["type"] == "diagnosis":
                    new_diagnoses.setdefault(cycle["id"], []).append(event["data"].get("condition"))
                if event["kind"] in {"log", "logEdit"} or (event["kind"] == "cycleEdit" and "planted" in event["data"]):
                    cycles_to_check.add(cycle["id"])
            session.add(FarmEvent(account_id=account.id, event_id=event["id"], cycle_id=event["cycle"],
                                  kind=event["kind"], payload=event, received_at=utc()))
            update_reminder(session, account.id, event)
            known[event["id"]] = event
            inserted += 1
        session.flush()
        for cycle_id in cycles_to_check:
            validate_cycle_history(session, account.id, known[cycle_id], new_diagnoses.get(cycle_id, ()))
        rows = list(session.scalars(select(FarmEvent)
                    .where(FarmEvent.account_id == account.id, FarmEvent.sequence > request.cursor)
                    .order_by(FarmEvent.sequence).limit(201)))
        page = rows[:200]
        latest_backup = session.scalar(select(FarmEvent.received_at)
                                       .where(FarmEvent.account_id == account.id)
                                       .order_by(FarmEvent.sequence.desc()).limit(1))
        response = {"events": [row.payload for row in page],
                    "cursor": page[-1].sequence if page else request.cursor,
                    "more": len(rows) > len(page),
                    "lastBackedUpAt": latest_backup}
    log.info("crop_care_sync inserted=%s returned=%s", inserted, len(page))
    return response


@app.get(prefix + "/reminders")
def get_reminders(key: Key):
    with Session() as session:
        account = account_for(session, key)
        rows = session.scalars(select(Reminder).where(Reminder.account_id == account.id, Reminder.completed.is_(False), ~cycle_is_closed())
                               .order_by(Reminder.due_at).limit(100))
        return {"reminders": [{"id": row.reminder_id, "cycle": row.cycle_id, "due": row.due_at,
                               "ready": row.ready_at is not None} for row in rows]}


@lru_cache(maxsize=512)
def forecast_for(latitude, longitude, hour):
    response = httpx.get("https://api.open-meteo.com/v1/forecast", params={
        "latitude": latitude, "longitude": longitude, "timezone": "auto", "forecast_days": 1,
        "current": "temperature_2m,relative_humidity_2m",
        "daily": "precipitation_sum",
    }, timeout=7.0)
    response.raise_for_status()
    data = response.json()
    return Forecast(date=data["daily"]["time"][0], rain=data["daily"]["precipitation_sum"][0],
                    temperature=data["current"]["temperature_2m"], humidity=data["current"]["relative_humidity_2m"])


@app.get(prefix + "/weather", response_model=Forecast)
def weather(latitude: Annotated[float, Query(ge=-90, le=90)],
            longitude: Annotated[float, Query(ge=-180, le=180)]):
    try:
        return forecast_for(round(latitude, 2), round(longitude, 2), int(time() // 3600))
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as error:
        log.warning("crop_care_weather_unavailable type=%s", type(error).__name__)
        raise HTTPException(503, "Weather provider unavailable") from error

