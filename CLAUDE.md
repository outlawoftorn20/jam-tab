# Claude Code brief: Jam Tab (custom Android tab player, Songsterr-class)

**App name: Jam Tab.** Project folder on Chimera: `jam-tab`. Suggested layout (confirm in Claude Code): `jam-tab/android/` (the app), `jam-tab/server/` (the optional LAN service, its own container), `jam-tab/docs/` (this brief and the proposal). Suggested Android package name: `jamtab`-based, to be chosen once and kept stable. Save this file as `jam-tab/CLAUDE.md` so Claude Code reads it automatically, and keep `songsterr-clone-proposal.md` in `jam-tab/docs/`.

Read `songsterr-clone-proposal.md` first for research, licensing and rationale. This file is the working brief.

## Goal
Personal Android app: view and play Guitar Pro / MusicXML tabs with full practice tools, plus a YouTube play-along mode with optional TV output. Local-first, no ads, no subscription, no catalogue scraping.

## Architecture decision: standalone app, optional Chimera services
1. **The app is standalone and local-first.** Everything needed to view, play and practise a song runs on the phone with no server: library, player, practice tools, YouTube play-along, offline. It must work at a gig, on a plane, or when Chimera is off.
2. **Chimera is an optional helper, never a dependency.** Used for heavy or shared jobs only: AI transcription, stem separation, library backup/sync across devices, and the local-LLM coach. If Chimera is unreachable the app hides or greys those features. Remote access from outside the home needs a VPN/tunnel (not researched; confirm your current setup).
3. **GitHub: private repo for the code, plus small text-only data.** Good fit: source, issues, sync points, setlists, settings, alphaTex files (small, diff-friendly, versioned). Poor fit: Guitar Pro files of licensed tabs and any audio. Binary/large files bloat repos, and keeping other people's licensed tabs on a hosted service adds avoidable licensing exposure. Keep those on the phone and on Chimera (e.g. a synced folder).
4. Sync data format must be independent of the UI so any of these stores can be swapped later.

### Multi-user and Chimera isolation (a second user must not reach Chimera)
1. **Default for a second user: standalone only.** His install has no Chimera address configured. All core features work; Chimera features are simply off. Zero exposure.
2. **If he gets Chimera features** (transcription, backup), expose one narrow service, not Chimera itself:
   - The app only ever holds a per-user API token for that service. Never SSH keys, SMB/network-share credentials, admin passwords or the Gateway's credentials.
   - The service accepts audio uploads and returns .gp files and job status. No file browsing, no shell, no access to other apps or data on Chimera.
   - Runs in its own container (or VM / separate machine) with no mounts to Chimera's other data, on its own port behind a reverse proxy, with upload size limits, rate limits, a job queue, and per-user storage folders.
   - Tokens are revocable per user, and requests are logged.
   - Prefer running the worker on a separate machine/VM that holds nothing private, so even a bug in it can't reach other data.
3. Per-user libraries on the device (separate profiles or separate installs); on the server, separate per-user folders.
4. Do not build admin or settings screens that reveal server addresses or tokens to a non-admin user. Admin config is set up once by you.
5. Treat uploaded files as untrusted: parse Guitar Pro/audio inputs inside the isolated worker only.

### Chimera service security (LAN only, deny by default)
Goal: only known devices/users can use it, anything else is blocked, and the service is low-risk and gives no path to anything else on Chimera.
1. **Network:** bind only to the LAN interface, never the internet. Host firewall rule: allow the service port only from known device addresses (DHCP reservations for the family's devices); everything else dropped. Keep it off the router's port forwarding and UPnP. Treat IP/MAC allow-lists as a second layer only, since they can be spoofed on a LAN.
2. **Authentication (the real gate):** every request needs a per-device credential. Preferred: mutual TLS with a client certificate issued to each approved phone and held in the Android Keystore. Acceptable: per-device API tokens. Credentials map to a user and a role (admin = Mark; family user = tab services only). Revoke per device or user at any time. Unknown or revoked credentials get a bare 403 and no detail.
3. **Encryption on the LAN:** TLS with a private CA or self-signed cert, pinned in the app, so Wi-Fi sniffing can't steal tokens or tabs.
4. **Isolation:** run as its own container, non-root, read-only root filesystem, no privileged mode, no Docker socket, no host mounts except its own data folder, its own Docker network, CPU/RAM/disk limits, and **no outbound internet or access to other Chimera services or ports**. Its own reverse-proxy route, separate from the Gateway. Never share the Gateway's credentials, keys or sessions with it.
5. **Small attack surface:** a narrow API only (upload audio, list jobs, fetch result). No shell, no file browser, no admin UI exposed to family users. Strict file type and size limits; parsers (audio, Guitar Pro) only inside the sandboxed worker; per-user job and storage quotas.
6. **Abuse handling:** rate limits, lockout after repeated failures, structured logs of who did what, alert on unknown-device attempts.
7. **Data sensitivity:** it holds only songs, tabs and sync points (low sensitivity) and no personal or household data. Keep it that way.
8. **Reuse what exists:** Claude Code should first read how your existing Chimera apps and the Gateway handle auth, and follow the same pattern if it supports per-device credentials. If it doesn't, don't weaken it for this app; give this service its own.
9. **Unknowns to settle:** Chimera's OS and firewall tooling, and whether the router can enforce device allow-lists or a separate VLAN/guest segment. A separate VLAN for family devices is a good extra layer if the router supports it.

## Songsterr parity: requirements checklist
Phase numbers match the phases below. "Chimera" = needs the home server. Items marked (check) were not confirmed from sources, so verify in the spike.

### A. Library and discovery
- [ ] Search own library by title, artist, instrument (P1)
- [ ] Instrument filter: guitar / bass / drums / vocals (P1)
- [ ] Favourites, history/recents, playlists and setlists (P1)
- [ ] Tab revisions: keep multiple versions of a song, compare them (P2)
- [ ] Chords and lyrics view alongside the tab (P2)
- [ ] Online catalogue of 1M+ tabs: **not replicable**. Replaced by own files, Plus downloads and AI transcription.

### B. Player
- [ ] Tab plus standard notation, scrolling cursor, portrait and landscape (P1)
- [ ] Multi-track display, switch instrument/track (P1)
- [ ] Synth playback with swappable SoundFont (P1)
- [ ] Master volume and per-track mixer (P1)
- [ ] Transpose in semitones (P1)
- [ ] Display options: zoom, horizontal vs page layout, theme (P1)

### C. Practice tools (Songsterr Plus features)
- [ ] Playback speed without pitch change (P1)
- [ ] Loop selected bars (P1)
- [ ] Solo and mute tracks, play-along with your own track muted (P1)
- [ ] Count-in (P1)
- [ ] Metronome (P1; not confirmed in Songsterr)
- [ ] Pitch shift / retune to match your guitar tuning (P1, check alphaTab support)
- [ ] "Mark as learned" for bars/sections, with progress view (P2)
- [ ] Speed trainer: auto-raise tempo after clean loops (P2, extra)

### D. Original audio and video sync
- [ ] YouTube play-along with tab in time via embedded player (P1.5)
- [ ] Tap-along sync-point editor, saved per song (P1.5)
- [ ] Sync your own audio file or backing track, pause-free (P3)
- [ ] Guitar Pro 8 embedded backing tracks (P3)
- [ ] Mute your instrument over the real recording using stems from Chimera, own audio files only (P3, Chimera)

### E. Offline and storage
- [ ] Everything works offline (inherent to local-first design) (P1)
- [ ] Backup and sync to Chimera (P2, Chimera)

### F. Output
- [ ] Print whole tab or selected pages (P2)
- [ ] Export Guitar Pro, MIDI, WAV (P2). MP3 export not offered by alphaTab (check)
- [ ] Share/import via Android share intent and file picker (P1)

### G. Creation
- [ ] Create a blank tab and make small edits in alphaTex (P3)
- [ ] Full tab editing: hand off to desktop editor (TuxGuitar, MuseScore, Guitar Pro)
- [ ] AI transcription from your own audio files, guitar/bass/drums (P4, Chimera)
- [ ] Community tab publishing: not wanted for a personal app

### H. AI assistant
- [ ] Explain chords/techniques/hard passages, local LLM (P5, Chimera)

### I. Output devices
- [ ] Screen cast to TV with a landscape TV layout (P1.5)
- [ ] Cast receiver with tab + video on the TV and phone as remote (later, optional)
- [ ] Bluetooth page-turner / foot-pedal controls (P2, extra)

### K. Additions beyond Songsterr (agreed 30 Nov)
Phase tags are suggestions; Claude Code should confirm order after the spike.

**Practice and learning**
- [ ] Record yourself playing along (mic or audio interface), with latency compensation; replay your take against the tab (P2)
- [ ] Optional timing and pitch feedback on recorded takes, on-device pitch detection (P3)
- [ ] Practice log: time per song, bars learned, streaks/goals, and songs that resurface when not played for a while (P2)
- [ ] Practice routines: per-song step plans such as loop section at 70% x3, then 85%, then full speed; saved and reusable (P2)
- [ ] Section auto-labelling from Guitar Pro section markers (verse, chorus, solo); practise by section (P2)
- [ ] Backing drums or bass generated from the chords for songs without audio (P3)

**Import and library**
- [ ] Import plain-text tabs and ChordPro; convert to alphaTex using the local LLM on Chimera (P4, Chimera). On-device fallback: simple ChordPro chord-chart view (P2)
- [ ] Full library export and restore; versioned backups to Chimera (P2, Chimera)

**Performance and display**
- [ ] Stage mode and setlists: large text, dark theme, screen kept on, per-song notes (P2)
- [ ] Left-handed mode, capo and alternate tuning handling (P2)
- [ ] Accessibility: font size, high-contrast theme, colour-blind-friendly cursor colours (P1)
- [ ] Hands-free control: foot pedal / Bluetooth page-turner and voice commands such as "loop bars 12 to 16" (P3)

**Profiles and platforms**
- [ ] Multiple family profiles with separate library views and progress per person (P2)
- [ ] Web version of the player served from Chimera over the LAN (alphaTab runs in a browser), for PC and TV browsers. It must follow the same LAN-only, per-device authentication rules as the Chimera service security section (P3, Chimera)

**Build and distribution**
- [ ] Sideloaded, signed APKs built automatically (for example GitHub Actions), no Play Store. Define how family devices receive updates without adding a new attack surface (P1)

**Explicitly skipped for now:** OCR of scanned sheet music, leaderboards and community features.

### J. Not carried over
Ads, subscription and billing, accounts and sign-in, multi-language UI (English only unless you want more).

## Stack
- Kotlin, Jetpack Compose shell, minSdk 26.
- alphaTab Android (`net.alphatab:alphaTab`, MPL-2.0) inside `AndroidView` (no native Compose control yet).
- Room for library/setlists/sync points; DataStore for settings.
- Media3 ExoPlayer for own-audio mode (speed/pitch via Sonic).
- `android-youtube-player` for the YouTube mode. Check current version and maintenance first.
- SoundFont2 file for the synth (start with alphaTab's Sonivox; allow swapping).

## Hard rules
1. Do not scrape Songsterr or decompile its app. Content = user-supplied .gp/.gp5/.musicxml files via file picker / share intent.
2. YouTube: standard embedded player only. No altering controls/ads/links, no background play, no extracting or processing YouTube audio/video (no stems, no transcription, no downloads).
3. Prefer plain numbered instructions over fancy UI cards in any user-facing explanations.
4. Commit small; keep a CHANGELOG; test on the real phone, not just the emulator.

## Phase 0: spike (do this first, report pass/fail)
- New project, load a bundled .gp5, render it, play with SoundFont.
- Wire: play/pause/stop, speed (0.25–2.0), loop on selected bars, per-track mute/solo/volume, count-in, metronome, transpose.
- Pass criteria: smooth scrolling and cursor, no audio glitches at 50% speed, acceptable battery over 15 min, works in landscape.
- YouTube check: implement an `IExternalMediaHandler` over android-youtube-player, hard-code 3 sync points for one video, and measure cursor drift/jitter over a full song. Confirm how speed changes are passed through.
- TV check: screen-cast the phone to the TV and confirm tab + embedded video mirror cleanly.

## Phase 1: MVP
Library (import, search, favourites, history), setlists with per-song default speed/key/tracks, full player and mixer, dark theme, settings, offline by default.

## Phase 1.5: YouTube play-along
- Per-song video link(s) stored in the library.
- Tap-along sync editor: play video, tap at bar/section starts, drag to adjust; auto-interpolate in-between bars; save with the song.
- External-media mode toggle in the player; synth is silent in this mode (alphaTab can't mix); show a clear indicator.
- TV: ship option A (system cast) with a landscape "TV mode" layout (large tab, video alongside). Design for Cast receiver (option B) later; keep the sync data format independent of the UI.

## Later phases
Speed trainer, bar learned-marking, pedal controls, own-audio sync + stems from home server (Demucs, own files only), AI transcription service on the home server (own audio only), local-LLM coach.

## Open questions to ask the user before Phase 1
Instruments (guitar only or bass/drums), where songs come from (Plus downloads vs AI), top customisations, phone vs tablet, personal-only vs shared.
