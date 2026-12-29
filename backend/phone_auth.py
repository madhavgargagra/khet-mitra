import hashlib
import re
import secrets
import unicodedata
from threading import BoundedSemaphore
from time import time

from fastapi import HTTPException
from pydantic import Field, SecretStr
from sqlalchemy import delete
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from .database import SignInLimit, Session, digest
from .models import Profile, Record

WINDOW_SECONDS = 300
KDF_SLOTS = BoundedSemaphore(2)
DUMMY_SALT = secrets.token_bytes(16)
COMMON_PHRASES = {
    "correcthorsebatterystaple", "mangoriverlanternwindow", "password", "passphrase",
    "123456789012345", "1234567890123456", "qwertyuiopasdfgh", "iloveyouiloveyou",
}


class PhoneSignIn(Record):
    phone: str = Field(min_length=1, max_length=40)
    passphrase: SecretStr


class PhoneRegistration(PhoneSignIn):
    profile: Profile | None = None


def normalize_phone(value):
    value = unicodedata.normalize("NFKC", value).strip()
    value = "".join(str(unicodedata.decimal(char)) if char.isdecimal() else char for char in value)
    value = re.sub(r"[\s()-]", "", value)
    if re.fullmatch(r"[0-9]{10}", value):
        value = "+91" + value
    if not re.fullmatch(r"\+[1-9][0-9]{7,14}", value):
        raise HTTPException(422, "invalid_phone")
    return value


def normalize_passphrase(value, phone, *, creating=False):
    phrase = unicodedata.normalize("NFC", value.get_secret_value())
    if len(phrase) > 128:
        raise HTTPException(422, "invalid_passphrase")
    if creating:
        compact = "".join(char for char in phrase.casefold() if char.isalnum())
        number = "".join(str(unicodedata.decimal(char)) for char in phrase if char.isdecimal())
        if (len(phrase) < 15 or not phrase.strip() or compact in COMMON_PHRASES
                or phone[1:] in number or phone[-10:] in number
                or len(set(phrase.casefold().strip())) < 4):
            raise HTTPException(422, "invalid_passphrase")
    return phrase


def password_digest(phrase, salt):
    if not KDF_SLOTS.acquire(blocking=False):
        raise HTTPException(429, "try_again")
    try:
        return hashlib.scrypt(phrase.encode("utf-8"), salt=salt, n=2**17, r=8, p=1,
                              maxmem=160 * 1024 * 1024, dklen=32).hex()
    finally:
        KDF_SLOTS.release()


def limit_auth_requests(phone, purpose, maximum):
    now = int(time())
    window = now // WINDOW_SECONDS
    subject = digest(purpose + ":" + phone)
    with Session.begin() as session:
        insert = sqlite_insert if session.bind.dialect.name == "sqlite" else pg_insert
        statement = insert(SignInLimit).values(subject=subject, window=window, attempts=1)
        statement = statement.on_conflict_do_update(
            index_elements=[SignInLimit.subject],
            set_={"window": window, "attempts": 1},
            where=SignInLimit.window < window,
        )
        created = session.execute(statement).rowcount
        if created == 0:
            limit = session.get(SignInLimit, subject, with_for_update=True)
            if limit.attempts >= maximum:
                raise HTTPException(429, "try_again", headers={"Retry-After": str(WINDOW_SECONDS - now % WINDOW_SECONDS)})
            limit.attempts += 1
        if secrets.randbelow(100) == 0:
            session.execute(delete(SignInLimit).where(SignInLimit.window < window - 1))
