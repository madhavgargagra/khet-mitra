import argparse
import logging
from time import sleep

from sqlalchemy import update

from .database import Base, Reminder, Session, cycle_is_closed, engine, utc

log = logging.getLogger("crop_care.scheduler")


def schedule_once():
    now = utc()
    with Session.begin() as session:
        result = session.execute(update(Reminder).where(Reminder.due_at <= now, Reminder.ready_at.is_(None),
                                                       Reminder.completed.is_(False), ~cycle_is_closed()).values(ready_at=now))
        return result.rowcount


def main():
    parser = argparse.ArgumentParser(description="Mark pending Crop Care reminders ready for delivery")
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--interval", type=int, default=60)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    Base.metadata.create_all(engine)
    while True:
        count = schedule_once()
        if count:
            log.info("crop_care_reminders_ready count=%s", count)
        if args.once:
            return
        sleep(max(5, args.interval))


if __name__ == "__main__":
    main()

