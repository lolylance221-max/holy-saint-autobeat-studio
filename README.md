# HOLY SAINT AUTOBEAT STUDIO

A vocal-first music production web app. The production engine is a remote neural accompaniment model: upload or record a vocal, choose a musical direction, and request AI-generated backing from Kie.ai.

## Current production architecture

- The browser is used only to select/record the source vocal, upload it, preview the original, and play/download the returned audio.
- Music accompaniment generation runs remotely through Kie.ai's Add Instrumental model (V6).
- The Kie.ai API key is stored only as a Render environment secret named `KIE_API_KEY`. It must never be put in browser code or committed to GitHub.
- The bridge uploads the vocal through Kie.ai's file-stream upload endpoint, submits an asynchronous Add Instrumental task, checks its status, and retrieves the generated audio.
- The app checks the available Kie.ai balance before starting. One standard Add Instrumental request is currently listed at 12 credits (about US$0.06). Kie.ai advertises 80 free signup credits; that is a limited trial, not unlimited free generation. Pricing and credits can change.
- The app does not auto-top-up or purchase credits.
- The original vocal upload remains available in the source player and is never overwritten by the generated result.

## Configure the cloud bridge

Set these environment variables on the Render service:

- `KIE_API_KEY` — secret API key created in the Kie.ai dashboard.
- `STUDIO_URL` — optional; defaults to the GitHub Pages studio URL.
- `STUDIO_API_TOKEN` — optional separate token for the ChatGPT attachment import endpoint.

Do not put the Kie.ai key in `index.html`, `src/`, or any public GitHub file.

The bridge exposes:

- `GET /health`
- `GET /v1/kie/health` — provider connection and credit balance.
- `POST /v1/kie/generate` — upload a vocal and submit one neural accompaniment task.
- `GET /v1/kie/jobs/:taskId` — poll remote task status.
- `GET /v1/kie/audio/:taskId` — stream the generated audio from the bridge.
- Existing `/v1/import-vocal` routes remain available for ChatGPT attachment import.

## Run locally

```bash
npm install
npm run dev
```

The Vite frontend is static. The cloud bridge is started separately with `npm run start:bridge`.

## Important limitations

- The remote model's quality and exact output structure must be tested with real vocals before calling the workflow production-ready.
- The provider's Add Instrumental task is documented as generating accompaniment from uploaded audio. The result returned by the provider should be auditioned to confirm that it matches the intended vocal and arrangement.
- Kie.ai file uploads are documented as temporary (24 hours), and generated files are retained for 14 days by the provider. The bridge caches a completed audio result in memory for up to one hour; redeploys or restarts clear that temporary cache. Download important results promptly.
- A successful task submission only means the job was accepted. The app waits for the task to finish and download its audio before showing the result.
- This app does not use a local procedural beat generator or browser synthesizer as a fallback.
