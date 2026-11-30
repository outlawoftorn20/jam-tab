# Jam Tab

Personal tab player (Songsterr-class): view/play Guitar Pro & MusicXML, practice tools, YouTube play-along.
Local-first; the optional home server is never required. Brief: `CLAUDE.md` (copy in `docs/`).

- `web/`      the whole app (HTML/JS + alphaTab). Runs in any browser and is bundled into the APK. No build step.
- `android/`  Kotlin WebView shell (file picker, share/"open with", exports, mic, keep-awake). Built by GitHub Actions.
- `server/`   optional LAN helper (Python stdlib): backup, transcription/stems/LLM job queue. See `server/README.md`.

## Try it now
    cd web && python -m http.server 8080      # open http://localhost:8080  -> "Add demo song"
Install as an app from Chrome (PWA, works offline), or build the APK below.

## Android APK
Push to GitHub; the workflow in `.github/workflows/android.yml` builds `app-release.apk`.
Set repo secrets `JT_KEYSTORE_B64` (base64 of your .jks), `JT_KEYSTORE_PASSWORD`, `JT_KEY_ALIAS`, `JT_KEY_PASSWORD` for a stable
signing key (create once: `keytool -genkeypair -v -keystore jt.jks -alias jt -keyalg RSA -keysize 4096 -validity 36500`).
Without secrets it signs with the debug key (fine for a first test, but later updates then need an uninstall).
Updates: download the new signed APK from the Release (or from your server) and install over the old one. Android only accepts
updates signed with the same key, so there is no in-app updater and no extra attack surface.
Local build (needs JDK 17 + Android SDK + Gradle 8.9): `cd android && gradle assembleDebug`.

## Deviations from the brief (and why)
1. UI is a web app inside a WebView, not Compose + alphaTab-Android + Room. The build machine had no JDK/Android SDK, so only a
   web app could be built and tested here; alphaTab JS is the same engine. Storage is IndexedDB (not Room); settings in localStorage.
2. YouTube uses the official IFrame API directly (not android-youtube-player) with alphaTab's external-media output.
3. Voice commands need Chrome speech recognition; unavailable in Android WebView. Phones' mic recording works.
4. Not done: Cast receiver (system-cast only), own-audio/backing-track sync (P3), stems playback UI, on-device Demucs/transcription
   engines (server has the job pipeline; you supply engine commands), GP8 embedded backing tracks, MP3 export (alphaTab has none).
5. Left-handed mode applies to chord diagrams only. Pitch shift is whole semitones (no cents).
6. `songsterr-clone-proposal.md` was not in the folder, so it is not in `docs/`.

## Tested here (headless Chrome)
Import, render, playback, speed, loop, mixer, track display, transpose, video mode with real YouTube sync (cursor followed the video),
GP/MIDI/WAV export, zip backup round-trip, setlists/stage mode, chords view, backing generation, editor, compare, server API + app<->server.
NOT tested: the APK itself, real-phone audio/battery/cast, microphone feedback accuracy, voice commands.
