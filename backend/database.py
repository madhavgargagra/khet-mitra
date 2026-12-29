import hashlib
import os
import secrets
from datetime import datetime, timezone

from sqlalchemy import JSON, ForeignKey, Index, Integer, String, UniqueConstraint, and_, create_engine, event, or_, select, text
from sqlalchemy.orm import DeclarativeBase, Mapped, aliased, mapped_column, sessionmaker

DATABASE_URL = os.getenv("CROP_CARE_DATABASE_URL", "sqlite:///./backend/crop-care.db")
engine = create_engine(DATABASE_URL, pool_pre_ping=True)

if engine.dialect.name == "sqlite":
    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, record):
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA busy_timeout=5000")


Session = sessionmaker(engine)


class Base(DeclarativeBase):
    pass


class Account(Base):
    __tablename__ = "care_accounts"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    key_digest: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[str] = mapped_column(String(30))


class PhoneCredential(Base):
    __tablename__ = "care_phone_credentials"
    phone: Mapped[str] = mapped_column(String(16), primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("care_accounts.id", ondelete="CASCADE"), unique=True)
    salt: Mapped[str] = mapped_column(String(32))
    password_digest: Mapped[str] = mapped_column(String(64))


class PhoneSession(Base):
    __tablename__ = "care_phone_sessions"
    key_digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("care_accounts.id", ondelete="CASCADE"), index=True)
    expires: Mapped[int] = mapped_column(Integer)


class SignInLimit(Base):
    __tablename__ = "care_sign_in_limits"
    subject: Mapped[str] = mapped_column(String(64), primary_key=True)
    window: Mapped[int] = mapped_column(Integer)
    attempts: Mapped[int] = mapped_column(Integer)


class FarmEvent(Base):
    __tablename__ = "care_events"
    __table_args__ = (
        UniqueConstraint("account_id", "event_id", name="care_account_event"),
        Index("care_event_cursor", "account_id", "sequence"),
        Index("care_event_cycle", "account_id", "cycle_id"),
    )
    sequence: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("care_accounts.id", ondelete="CASCADE"))
    event_id: Mapped[str] = mapped_column(String(36))
    cycle_id: Mapped[str | None] = mapped_column(String(36))
    kind: Mapped[str] = mapped_column(String(12))
    payload: Mapped[dict] = mapped_column(JSON)
    received_at: Mapped[str] = mapped_column(String(30))


class Reminder(Base):
    __tablename__ = "care_reminders"
    __table_args__ = (Index("care_reminder_due", "completed", "ready_at", "due_at"),)
    account_id: Mapped[str] = mapped_column(ForeignKey("care_accounts.id", ondelete="CASCADE"), primary_key=True)
    reminder_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    cycle_id: Mapped[str] = mapped_column(String(36))
    due_at: Mapped[str] = mapped_column(String(30))
    ready_at: Mapped[str | None] = mapped_column(String(30))
    completed: Mapped[bool] = mapped_column(default=False)


def utc(value=None):
    return (value or datetime.now(timezone.utc)).astimezone(timezone.utc).isoformat(timespec="seconds")


def digest(key):
    return hashlib.sha256(key.encode("ascii")).hexdigest()


def create_key():
    return secrets.token_urlsafe(32)


def acquire_writer(session):
    if engine.dialect.name == "sqlite":
        session.execute(text("BEGIN IMMEDIATE"))


def find_account(session, key, lock=False):
    key_digest = digest(key)
    phone_session = session.get(PhoneSession, key_digest)
    if phone_session is not None and phone_session.expires <= int(datetime.now(timezone.utc).timestamp()):
        return None
    query = select(Account).where(Account.id == phone_session.account_id if phone_session else Account.key_digest == key_digest)
    if lock:
        query = query.with_for_update()
    return session.scalar(query)

def cycle_is_closed():
    edit = aliased(FarmEvent)
    reopened = select(edit.sequence).where(
        edit.account_id == FarmEvent.account_id,
        edit.cycle_id == FarmEvent.cycle_id,
        edit.payload["data"]["entry"].as_string() == FarmEvent.event_id,
        or_(edit.kind == "logUndo", and_(edit.kind == "logEdit", edit.payload["data"]["final"].as_boolean().is_(False))),
    ).correlate(FarmEvent).exists()
    return select(FarmEvent.sequence).where(
        FarmEvent.account_id == Reminder.account_id,
        FarmEvent.cycle_id == Reminder.cycle_id,
        FarmEvent.kind == "log",
        FarmEvent.payload["data"]["type"].as_string() == "harvest",
        FarmEvent.payload["data"]["final"].as_boolean().is_(True),
        ~reopened,
    ).exists()
