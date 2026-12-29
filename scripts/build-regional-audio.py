"""Render the five regional languages as offline MP3s with Indic Tiny TTS."""

import argparse
import json
from pathlib import Path
import sys
import unicodedata

import lameenc
import numpy as np
import sherpa_onnx


RAHUL_GUIDES = {"setup-language", "setup-sign-in", "setup-create"}
ACRONYMS = {
    "gu": {"ICAR®": "આઈ સી એ આર"},
    "te": {"ICAR′s": "ఐ సీ ఏ ఆర్ యొక్క"},
    "ta": {"ICAR′s": "ஐ சி ஏ ஆர் இன்", "&": "மற்றும்"},
}


def normalize(phrase, language, verbalize_digits):
    for written, spoken in ACRONYMS.get(language, {}).items():
        phrase = phrase.replace(written, spoken)
    phrase, _ = verbalize_digits(phrase, language)
    phrase = unicodedata.normalize("NFC", " ".join(phrase.split()))
    # Keep punctuation attached so sentence boundaries guide the model's pauses.
    for punctuation in (".", ",", "।", "?", "!", ":", ";"):
        phrase = phrase.replace(" " + punctuation, punctuation)
    return phrase


def encode(samples, rate, tight):
    waveform = np.asarray(samples, dtype=np.float32)
    if not len(waveform) or not np.all(np.isfinite(waveform)):
        raise ValueError("Missing or invalid speech samples")
    peak = float(np.max(np.abs(waveform)))
    active = np.flatnonzero(np.abs(waveform) > max(0.002, peak * 0.025))
    if not len(active):
        raise ValueError("Silent speech samples")
    margin = int(rate * (0.03 if tight else 0.065))
    waveform = waveform[max(0, active[0] - margin):active[-1] + margin + 1].copy()
    rms = float(np.sqrt(np.mean(waveform ** 2)))
    waveform *= min(0.14 / rms, 0.82 / peak)
    pcm = np.rint(waveform * 32767).astype("<i2")
    encoder = lameenc.Encoder()
    encoder.set_in_sample_rate(rate)
    encoder.set_channels(1)
    encoder.set_bit_rate(40)
    encoder.set_quality(2)
    return encoder.encode(pcm.tobytes()) + encoder.flush()


def render(language, phrases, models, destination, verbalize_digits):
    model = models / language
    tokens = model / "tokens.txt"
    alphabet = {line.rpartition(" ")[0] for line in tokens.read_text(encoding="utf-8").splitlines()}
    alphabet.add(" ")
    matcha = sherpa_onnx.OfflineTtsMatchaModelConfig(
        acoustic_model=str(model / "model.onnx"),
        vocoder=str(models / "vocos.onnx"),
        tokens=str(tokens),
    )
    tts = sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(
        model=sherpa_onnx.OfflineTtsModelConfig(matcha=matcha, num_threads=2),
    ))
    output = destination / language
    output.mkdir(parents=True, exist_ok=True)
    for clip, phrase in phrases.items():
        phrase = normalize(phrase, language, verbalize_digits)
        unknown = set(phrase) - alphabet
        if unknown:
            raise ValueError(f"{language}/{clip} has unsupported characters {sorted(unknown)!r}")
        config = sherpa_onnx.GenerationConfig()
        config.sid = int(clip.startswith("field-") or clip in RAHUL_GUIDES)
        config.speed = 0.92
        config.tokens = [list(phrase)]
        audio = tts.generate(phrase, config)
        tight = clip.startswith(("digit", "day", "month")) or clip in {"year", "tipDate"}
        (output / f"{clip}.mp3").write_bytes(encode(audio.samples, audio.sample_rate, tight))
    print(language, len(phrases), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("models", type=Path)
    parser.add_argument("--destination", type=Path, default=Path("voice-audio"))
    parser.add_argument("--language", choices=("pa", "gu", "mr", "te", "ta"))
    parser.add_argument("--clip")
    args = parser.parse_args()
    sys.path.insert(0, str(args.models.resolve()))
    from textnorm.numbers import verbalize_digits

    phrases = json.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
    for language, clips in phrases.items():
        if args.language and language != args.language:
            continue
        if args.clip and args.clip not in clips:
            parser.error(f"Unknown clip: {args.clip}")
        selected = {args.clip: clips[args.clip]} if args.clip else clips
        render(language, selected, args.models, args.destination, verbalize_digits)


if __name__ == "__main__":
    main()
