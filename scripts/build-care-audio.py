"""Render normalized English and Hindi MP3s with Kokoro v1.0."""

import argparse
import json
from pathlib import Path
import re
import sys

import espeakng_loader
import lameenc
import numpy as np
import onnxruntime as ort
from phonemizer.backend import EspeakBackend
from phonemizer.backend.espeak.wrapper import EspeakWrapper


RATE = 24000
TIPS = {
    "plantingCheck": ("plantingLocal", "jaipurWindow", "dungarpurMaize", "fazilkaRice", "fazilkaCotton"),
    "waterCheck": ("waterDry", "waterWet", "waterRain", "waterUnknown", "waterRice"),
    "feedCheck": ("feedDetail",),
    "pestCheck": ("pestDetail",),
    "diseaseCheck": ("diseaseDetail",),
    "harvestCheck": ("harvestDetail", "harvestMissing"),
}
REQUIRED = {
    "crop", "plot", "seed", "region", "planted", "farmer", "type", "date",
    "observationDate", "product", "task", "dueAt", "phone", "passphrase", "newPassphrase", "confirmPassphrase",
}
NO_OPTIONAL = {"irrigated", "finalHarvest", "key", "savedKey", "diaryWelcome", "soilCheck", "chooseDiaryFile", "scannerPhoto"}
MONTHS = (
    "January February March April May June July August September October November December",
    "जनवरी फ़रवरी मार्च अप्रैल मई जून जुलाई अगस्त सितंबर अक्टूबर नवंबर दिसंबर",
)
DIGITS = ("zero one two three four five six seven eight nine", "शून्य एक दो तीन चार पाँच छह सात आठ नौ")
ORDINALS = ("first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth "
            "thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth "
            "twenty-first twenty-second twenty-third twenty-fourth twenty-fifth twenty-sixth "
            "twenty-seventh twenty-eighth twenty-ninth thirtieth thirty-first")


def phrases(source, locale):
    copy = source["copy"]
    field_help = source["fieldHelp"]
    clips = {
        f"tip-{key}": copy[title][locale] + ". " + copy[key][locale]
        for title, descriptions in TIPS.items() for key in descriptions
    }
    for key, instruction in field_help.items():
        if key in {"required", "optional"}:
            continue
        spoken = instruction[locale]
        if key not in REQUIRED or key in {"product", "region", "seed"}:
            optional = "" if key in NO_OPTIONAL else " " + field_help["optional"][locale]
            clips[f"field-{key}"] = spoken + optional
        if key in REQUIRED:
            clips[f"field-{key}-required"] = spoken + " " + field_help["required"][locale]
    clips["tipDate"] = copy["tipDate"][locale]
    clips.update({name: translations[locale] for name, translations in source.get("setupGuides", {}).items()})
    clips["year"] = ("year", "साल")[locale]
    clips.update({f"month{i}": month for i, month in enumerate(MONTHS[locale].split(), 1)})
    clips.update({f"digit{i}": digit for i, digit in enumerate(DIGITS[locale].split())})
    days = ORDINALS.split() if locale == 0 else list(map(str, range(1, 32)))
    clips.update({f"day{i}": day for i, day in enumerate(days, 1)})
    return clips


def phonemes(engine, text):
    result = engine.phonemize([text.replace("।", ".")], strip=True)[0]
    # Kokoro uses single vocabulary symbols for these diphthongs and affricates.
    pairs = {"a^ɪ": "I", "a^ʊ": "W", "d^z": "ʣ", "d^ʒ": "ʤ", "e^ɪ": "A",
             "o^ʊ": "O", "ə^ʊ": "Q", "s^s": "S", "t^s": "ʦ", "t^ʃ": "ʧ", "ɔ^ɪ": "Y"}
    for old, new in pairs.items():
        result = result.replace(old, new)
    return re.sub(r"\s+", " ", result.replace("^", "").replace("-", "")).strip()


def to_mp3(waveform, tight):
    active = np.flatnonzero(np.abs(waveform) > max(0.006, np.max(np.abs(waveform)) * .04))
    if not len(active):
        raise RuntimeError("Neural renderer returned silence")
    margin = int(RATE * (.025 if tight else .065))
    waveform = waveform[max(0, active[0] - margin):active[-1] + margin + 1].copy()
    rms = np.sqrt(np.mean(waveform ** 2))
    peak = np.max(np.abs(waveform))
    waveform *= min(.16 / max(rms, 1e-6), .9 / peak)
    samples = np.rint(waveform * 32767).astype("<i2")
    encoder = lameenc.Encoder()
    encoder.set_in_sample_rate(RATE)
    encoder.set_channels(1)
    encoder.set_bit_rate(48)
    encoder.set_quality(2)
    return encoder.encode(samples.tobytes()) + encoder.flush()


def rahul_clip(name):
    return name.startswith("field-") or name in {"setup-language", "setup-sign-in", "setup-create"}


def render(source, model, destination, sample=False, selected_language=None, selected_clips=None,
           male_styles=None, speaker=None):
    EspeakWrapper.set_library(espeakng_loader.get_library_path())
    EspeakWrapper.set_data_path(espeakng_loader.get_data_path())
    vocab = json.loads((model / "config.json").read_text(encoding="utf8"))["vocab"]
    settings = ort.SessionOptions()
    settings.intra_op_num_threads = 4
    settings.inter_op_num_threads = 1
    runtime = ort.InferenceSession(str(model / "model.onnx"), sess_options=settings, providers=["CPUExecutionProvider"])
    for locale, (language, female_voice, male_voice, phoneme_language) in enumerate(
        (("en", "bf_emma", "bm_george", "en-gb"), ("hi", "hf_alpha", "hm_omega", "hi"))
    ):
        if selected_language and language != selected_language:
            continue
        folder = destination / language
        folder.mkdir(parents=True, exist_ok=True)
        styles = {}
        engine = EspeakBackend(phoneme_language, preserve_punctuation=True, with_stress=True, tie="^",
                               language_switch="remove-flags")
        clips = phrases(source, locale)
        if sample:
            clips = {key: clips[key] for key in ("field-crop-required", "tip-waterUnknown")}
        if selected_clips:
            clips = {key: clips[key] for key in selected_clips}
        if speaker:
            clips = {key: phrase for key, phrase in clips.items() if rahul_clip(key) == (speaker == "rahul")}
        for index, (key, phrase) in enumerate(clips.items(), 1):
            male = rahul_clip(key)
            if male not in styles:
                style_folder = (male_styles or model) if male else model
                voice = male_voice if male else female_voice
                styles[male] = np.fromfile(style_folder / f"{voice}.bin", dtype="<f4").reshape(-1, 1, 256)
            style = styles[male]
            tokens = [vocab[phoneme] for phoneme in phonemes(engine, phrase) if phoneme in vocab]
            if not 0 < len(tokens) <= len(style):
                raise ValueError(f"Unsupported phoneme length for {language}/{key}: {len(tokens)}")
            waveform, = runtime.run(["waveform"], {
                "input_ids": np.array([[0, *tokens, 0]], dtype=np.int64),
                "style": style[len(tokens) - 1],
                "speed": np.array([.96], dtype=np.float32),
            })
            (folder / f"{key}.mp3").write_bytes(to_mp3(waveform.flatten(), key.startswith(("day", "month", "digit"))))
            if index % 25 == 0 or index == len(clips):
                print(f"{language}: {index}/{len(clips)} clips", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("model", type=Path)
    parser.add_argument("--destination", type=Path, default=Path("voice-audio"))
    parser.add_argument("--sample", action="store_true")
    parser.add_argument("--language", choices=("en", "hi"))
    parser.add_argument("--clip", action="append", help="Render only the named clip. Repeat for more clips.")
    parser.add_argument("--male-styles", type=Path, help="Folder holding the male English and Hindi Kokoro voice styles.")
    parser.add_argument("--speaker", choices=("rahul", "gauri"))
    args = parser.parse_args()
    render(json.loads(sys.stdin.buffer.read().decode("utf-8-sig")), args.model, args.destination,
           args.sample, args.language, args.clip, args.male_styles, args.speaker)
