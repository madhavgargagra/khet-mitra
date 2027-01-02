# Regional voice review

The offline audio audit decoded all 119 clips per language. It flagged no clips for an unusually low signal, clipping, or a very short duration. This checks the recordings as audio. A native speaker still needs to check pronunciation and whether a farmer can follow the instructions.

| Language | Decoded | Active RMS range | Native-speaker review |
| --- | --- | --- | --- |
| Punjabi (ਪੰਜਾਬੀ) | 119/119 | −24.2 to −16.2 dBFS | Pending |
| Gujarati (ગુજરાતી) | 119/119 | −26.7 to −16.3 dBFS | Pending |
| Marathi (मराठी) | 119/119 | −21.8 to −15.7 dBFS | Pending |
| Telugu (తెలుగు) | 119/119 | −25.5 to −16.7 dBFS | Pending |
| Tamil (தமிழ்) | 119/119 | −25.4 to −16.5 dBFS | Pending |

## Listening check

Play the three clips once through a phone speaker at normal volume. Ask the listener what each clip told them to do before showing the on-screen text. Record any hard-to-hear or unnatural word, whether the instruction was clear on the first listen, and how they would say it locally.

| Language | Onboarding | Account | Plant care |
| --- | --- | --- | --- |
| Punjabi | [Text size](voice-audio/pa/setup-text-size.mp3) | [Sign in](voice-audio/pa/setup-sign-in.mp3) | [Check wet soil](voice-audio/pa/tip-waterWet.mp3) |
| Gujarati | [Text size](voice-audio/gu/setup-text-size.mp3) | [Sign in](voice-audio/gu/setup-sign-in.mp3) | [Check wet soil](voice-audio/gu/tip-waterWet.mp3) |
| Marathi | [Text size](voice-audio/mr/setup-text-size.mp3) | [Sign in](voice-audio/mr/setup-sign-in.mp3) | [Check wet soil](voice-audio/mr/tip-waterWet.mp3) |
| Telugu | [Text size](voice-audio/te/setup-text-size.mp3) | [Sign in](voice-audio/te/setup-sign-in.mp3) | [Check wet soil](voice-audio/te/tip-waterWet.mp3) |
| Tamil | [Text size](voice-audio/ta/setup-text-size.mp3) | [Sign in](voice-audio/ta/setup-sign-in.mp3) | [Check wet soil](voice-audio/ta/tip-waterWet.mp3) |

To repeat the technical check, run `node scripts/audit-regional-voice.mjs` with Node.js 22 or later and Chrome installed.
