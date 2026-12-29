from datetime import date, datetime, timezone
from json import loads
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, model_validator

Short = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
Crop = Literal["wheat", "rice", "maize", "tomato", "potato", "cotton"]
SCAN_CLASSES = loads((Path(__file__).resolve().parent.parent / "scanner-catalog.json").read_text(encoding="utf-8"))
SCAN_CROPS = {crop for crop, _ in SCAN_CLASSES}
Area = Annotated[float, Field(gt=0, le=100_000)]
Percent = Annotated[float, Field(ge=0, le=100)]
Rain = Annotated[float, Field(ge=0, le=2000)]
Temperature = Annotated[float, Field(ge=-70, le=70)]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Profile(Record):
    name: Short
    region: Short | None = None
    area: Area | None = None
    language: Literal["en", "hi", "pa", "gu", "mr", "te", "ta"] = "en"
    timezone: Short = "UTC"


class CropDetails(Record):
    seed: Short | None = None
    region: Short | None = None
    soil: Short | None = None
    area: Area | None = None
    maturity: Annotated[int, Field(ge=1, le=730)] | None = None
    irrigationDays: Annotated[int, Field(ge=1, le=30)] | None = None
    pestReviewDays: Annotated[int, Field(ge=1, le=60)] | None = None
    fertilizerOn: date | None = None
    irrigated: bool = False
    latitude: Annotated[float, Field(ge=-90, le=90)] | None = None
    longitude: Annotated[float, Field(ge=-180, le=180)] | None = None

    @model_validator(mode="after")
    def coordinate_pair(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Both coordinates are required together")
        return self


class Cycle(CropDetails):
    crop: Crop
    plot: Short
    planted: date


class CycleEdit(CropDetails):
    crop: Crop | None = None
    plot: Short | None = None
    planted: date | None = None

    @model_validator(mode="after")
    def has_changes(self):
        if not self.model_fields_set:
            raise ValueError("Provide at least one crop detail")
        if any(getattr(self, field) is None for field in self.model_fields_set & {"crop", "plot", "planted"}):
            raise ValueError("Crop, field name and sowing date cannot be cleared")
        if len(self.model_fields_set & {"latitude", "longitude"}) == 1:
            raise ValueError("Both coordinates must be updated together")
        return self


ActionType = Literal["irrigation", "fertilizer", "pesticide", "fungicide", "scout", "harvest"]
Quantity = Annotated[float, Field(ge=0, le=1e9)]
DiaryDate = date


class Action(Record):
    type: ActionType
    date: date
    product: Short | None = None
    quantity: Quantity | None = None
    unit: Short | None = None
    final: bool = False
    notes: Annotated[str, Field(max_length=1200)] = ""
    quick: Literal[True] | None = None

    @model_validator(mode="after")
    def action_details(self):
        if self.final and self.type != "harvest":
            raise ValueError("Only a harvest can close a cycle")
        if self.quick and self.type != "irrigation":
            raise ValueError("Only irrigation can be logged with the watering shortcut")
        if self.type in {"fertilizer", "pesticide", "fungicide"} and not self.product:
            raise ValueError("Enter the product actually used")
        return self


class Observation(Record):
    type: Literal["observation"]
    date: date
    stage: Literal["planted", "growing", "reproductive", "ripening"] | None = None
    moisture: Literal["dry", "adequate", "wet"] | None = None
    moistureValue: Percent | None = None
    rain: Rain | None = None
    temperature: Temperature | None = None
    humidity: Percent | None = None
    notes: Annotated[str, Field(max_length=1200)] = ""


class Forecast(Record):
    type: Literal["forecast"] = "forecast"
    date: date
    rain: Rain
    temperature: Temperature
    humidity: Percent


class Diagnosis(Record):
    type: Literal["diagnosis"]
    date: date
    condition: Annotated[int, Field(ge=0, le=len(SCAN_CLASSES) - 1)] | None = None
    score: Annotated[float, Field(ge=0, le=1)] | None = None
    model: Short
    notes: Annotated[str, Field(max_length=1200)] = ""


class ReminderData(Record):
    task: Short
    taskKey: Literal["plantingCheck", "waterCheck", "feedCheck", "pestCheck", "diseaseCheck", "harvestCheck"] | None = None
    due: AwareDatetime


class Done(Record):
    reminder: UUID


class Postpone(Done):
    due: AwareDatetime


class LogUndo(Record):
    entry: UUID


class LogEdit(LogUndo):
    date: DiaryDate | None = None
    quantity: Quantity | None = None
    unit: Short | None = None
    final: Literal[False] | None = None
    moisture: Literal["dry", "adequate", "wet"] | None = None
    notes: Annotated[str, Field(max_length=1200)] | None = None

    @model_validator(mode="after")
    def has_change(self):
        if self.model_fields_set == {"entry"}:
            raise ValueError("Provide at least one correction")
        if "date" in self.model_fields_set and self.date is None:
            raise ValueError("A diary entry must have a date")
        if "final" in self.model_fields_set and self.final is not False:
            raise ValueError("Undoing a final harvest must set final to false")
        return self


class Envelope(Record):
    id: UUID
    cycle: UUID | None = None
    kind: Literal["profile", "cycle", "cycleEdit", "log", "reminder", "done", "postpone", "reminderDate",
                  "reminderCancel", "logEdit", "logUndo"]
    created: AwareDatetime
    data: dict

    @model_validator(mode="after")
    def validate_payload(self):
        payload_type = {
            "profile": Profile, "cycle": Cycle, "reminder": ReminderData, "done": Done,
            "logEdit": LogEdit, "logUndo": LogUndo, "cycleEdit": CycleEdit, "postpone": Postpone,
            "reminderDate": Postpone, "reminderCancel": Done,
        }.get(self.kind)
        if self.kind == "log":
            payload_type = {
                "observation": Observation, "forecast": Forecast, "diagnosis": Diagnosis,
            }.get(self.data.get("type"), Action)
        if (self.kind in {"profile", "cycle"}) != (self.cycle is None):
            raise ValueError("This event has an invalid cycle reference")
        self.created = self.created.astimezone(timezone.utc)
        payload = payload_type.model_validate(self.data)
        if self.kind in {"logEdit", "cycleEdit"}:
            self.data = payload.model_dump(mode="json", exclude_unset=True)
        else:
            self.data = payload.model_dump(mode="json", exclude_none=True)
        return self


class SyncRequest(Record):
    cursor: Annotated[int, Field(ge=0, le=2**63-1)] = 0
    events: Annotated[list[Envelope], Field(max_length=50)] = []

