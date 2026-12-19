# Holy Saint AutoBeat Studio

Holy Saint AutoBeat Studio is a browser-first African music production prototype. It is designed around a real vocal recording and provides a growing set of editing, arrangement and export tools.

## Current feature set

- Record a main vocal and record additional microphone takes as separate audio tracks.
- Import additional audio tracks, position/level them independently and view their arrangement lanes.
- Estimate vocal tempo, pitch centre, key and a coarse monophonic melody contour; show basic chord suggestions inferred from the vocal notes.
- Create, trim, move and split vocal clips on the timeline.
- Create MIDI notes in a four-bar, two-octave piano roll; import and export standard MIDI files using sampled GeneralUser GS-derived instrument presets.
- On-device AI Producer analyses vocal attack density, phrase gaps, tempo and melody range to select a style and generate a vocal-aware drum arrangement for Afrobeats, Amapiano, Highlife and African Gospel.
- Adjust group mixer levels, mute, solo and pan.
- Apply automatic vocal processing and experimental scale-based pitch correction.
- Apply adjustable reverb, delay and low/mid/high EQ controls to the accompaniment mix.
- Save projects locally in IndexedDB and export/import ZIP backups.
- Render WAV mixes and separate group stems; encode a 192 kbps MP3.
- Install the web app as a PWA where supported.
- Build a native Android debug APK through GitHub Actions.

## Run locally

```bash
npm install
npm run dev
```

Microphone recording requires HTTPS or localhost.

## Android APK

The repository includes Capacitor configuration and a manual GitHub Actions workflow:

1. Open the repository's **Actions** tab.
2. Select **Build Android APK**.
3. Choose **Run workflow**.
4. Download the `holy-saint-autobeat-studio-debug-apk` artifact after the workflow succeeds.

The workflow creates a debug APK. A signed release APK/AAB still requires a release keystore and signing configuration. The APK has not been verified on every Android device; test it on the target phone before relying on it.

## AI Producer scope\n\nThe AI Producer currently uses local audio analysis and adaptive music-arrangement rules. It does not call a cloud generative model, and it does not yet compose unrestricted original audio samples or learn from listener feedback. It generates arrangement decisions and MIDI-like drum patterns using the built-in instrument engine. A cloud generative producer would require a separate model service, hosting, and possibly paid API access.\n\n## Important audio limitations

- Tempo, key and melody analysis are estimates. Chord suggestions are derived from a single vocal melody and are not reliable polyphonic chord recognition.
- The piano roll covers four bars and supports standard MIDI import/export, but it is not yet an unrestricted piano-roll timeline with arbitrary-length patterns, note resizing or full velocity editing.
- Extra audio tracks have an arrangement overview and independent start/level controls, but full waveform editing, clip splitting, fades, automation and comping are not yet provided for every track.
- The instrument presets use WebAudioFont and GeneralUser GS-derived sounds. Additional GM patches are available, but this is not a premium studio sample library and the drum kit is still synthesized.
- Automatic vocal processing and pitch correction are experimental. They can produce artifacts and should always be reviewed.
- Reverb, delay and three-band EQ are basic group-mix controls, not per-channel effect inserts or a complete professional effects rack.
- The automatic master is a conservative render chain, not a guarantee of commercial loudness or translation.
- Large projects and repeated stem renders may exceed mobile browser memory. Shorter sessions are safer on phones.
- Offline startup may work for cached assets, but the first instrument load needs an internet connection.

Do not describe this prototype as a finished professional DAW until the remaining editing, automation, instrument quality, performance and device-testing work is complete.

## Sound bank credits

The sample-instrument engine loads GeneralUser GS-derived presets through WebAudioFont by Surikov. The app does not redistribute the original SoundFont bank in this repository. Review the [GeneralUser GS license](https://github.com/ROCKNIX/generaluser-gs/blob/main/LICENSE.txt) and [WebAudioFont project](https://github.com/surikov/webaudiofont) before distributing builds. Verify third-party asset terms again before commercial application distribution.


## Full generative music model

The studio now links to the public ACE-Step 1.5 Hugging Face Space for genuine generative music tasks, including vocal-to-accompaniment workflows where available in the model UI. The workflow is: upload the same vocal in ACE-Step, choose Vocal2BGM, generate and download the backing track, then import that audio into the studio using **Import AI-generated instrumental**. The imported backing becomes a separate audio track for the studio mix and export.

This is currently a manual model handoff, not a direct API integration. The public Space uses shared free ZeroGPU with daily quotas and queue availability; it is not unlimited or guaranteed to be available. The phone only provides the browser interface; generation runs remotely. The existing on-device beat engine remains available as a fallback. No generated accompaniment is claimed until the user has actually run the model and imported its output.


## Direct vocal-to-model generation

The studio now has a server-side bridge route at `POST /v1/generate-accompaniment`. It accepts the lead vocal as a raw audio request body, connects to the public ACE-Step 1.5 Hugging Face Gradio Space with the official `@gradio/client`, discovers a Vocal2BGM/accompaniment endpoint, uploads the vocal, requests generation, retrieves the generated audio and returns it to the browser. The browser then adds the returned audio as an arrangement track automatically.

This integration depends on the public Space exposing a discoverable Vocal2BGM endpoint and a free GPU slot. Public Space queues, sleep/wake behavior, rate limits and API changes can make generation unavailable. The bridge limits each client connection to two requests per hour and accepts up to 50 MB of vocal audio. No generated result is promised until the live endpoint has completed an actual test.
