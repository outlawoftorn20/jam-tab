# Changelog

## 1.0.1 (2026-11-30)
- Fix: any loop (toolbar Loop, bar range, section, this bar) stalled playback with a NaN time, because alphaTab was given `{start,end}` instead of `{startTick,endTick}`.
- New: "Pick bars on tab" in the Practice panel. Tap the first and last bar to set a loop (touch drag-select does not work in browsers).

## 1.0.0 (2026-11-30)
First complete build covering all phases of the brief.
- Player: alphaTab rendering (tab + standard), synth playback (Sonivox, swappable .sf2), speed 25-200%, loop by bars/sections/selection,
  per-track display/mute/solo/volume, count-in, metronome, pitch shift, zoom, page/horizontal layout, dark/light/high-contrast themes,
  colour-blind-friendly cursor colours.
- Library: import (.gp/.gp3-5/.gpx/.musicxml/.mxl/.tex/ChordPro/text), search, instrument filter, favourites, recents, versions + compare,
  setlists with per-song speed/pitch/mute/notes, stage mode (screen kept awake), profiles.
- Practice: speed trainer, routines, learned bars + progress, sections, practice log/streaks/goal, resurfacing, recording with latency
  compensation and on-device pitch feedback, voice commands, pedal keys.
- YouTube play-along (embedded player only): tap-along sync editor, interpolation, video mode (synth silent), TV layout, diagnostics.
- Output: print, MIDI, Guitar Pro, WAV export; library zip export/restore; text-only export.
- ChordPro chart view with transpose + diagrams (left-handed), generated bass+drums backing, alphaTex editor.
- Optional LAN server (stdlib Python): token auth, backups, job queue for transcription/stems/text->alphaTex engines.
- Android WebView shell + GitHub Actions signed-APK build.
