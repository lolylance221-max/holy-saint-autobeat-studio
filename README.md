# Holy Saint AutoBeat Studio

An offline-capable, browser-first music production studio focused on recording a real vocal performance, analysing it, and building a musical arrangement around it.

## First foundation
- Record vocals from a microphone with browser permission.
- Play back and download the raw vocal recording.
- Analyse approximate tempo and pitch centre.
- Modular audio engine for independently testable features.
- Installable PWA shell with offline app assets.

## Roadmap
1. Recording and playback foundation.
2. Better vocal analysis: rhythm tracking, pitch contour, key confidence and chord inference.
3. Sample-based instruments using a properly licensed SoundFont/library.
4. Vocal processing: denoise, EQ, compression, de-essing, pitch and timing correction.
5. Arrangement, mixing, mastering and WAV/MP3 export.
6. Android packaging.

## Current limitations
This first build does not yet provide note-for-note transcription, professional pitch correction, realistic sampled instruments, automatic mastering, or guaranteed professional results. Tempo and pitch estimates are approximate and must be validated against real recordings. No feature should be described as complete until implemented and tested.

## Run locally
```bash
npm install
npm run dev
```
Microphone recording requires HTTPS or localhost.

## Licensing
Verify redistribution terms before bundling third-party SoundFonts, DSP libraries, or instrument samples.