# ChatGPT connection setup

This repository contains a small bridge for a dedicated ChatGPT GPT Action.

## What it does

1. A user attaches one vocal recording to the Holy Saint Producer GPT.
2. The GPT Action passes the conversation file reference to this bridge.
3. The bridge securely downloads the temporary OpenAI file URL and holds the audio in memory for 30 minutes.
4. The bridge returns a private, short-lived studio import link.
5. Opening that link loads the vocal into the GitHub Pages studio, where the existing browser analysis and production workflow runs.

The bridge does not call the OpenAI API and does not require an OpenAI API key. It uses the GPT Action file-reference feature. It does not permanently store audio.

## Deploy on Render

1. In Render, create a new Blueprint from this GitHub repository.
2. Render reads `render.yaml` and creates the free web service `holy-saint-autobeat-bridge`.
3. Render generates `STUDIO_API_TOKEN` privately. Do not put it in GitHub.
4. Wait for the service to become Live.
5. Test `https://YOUR-SERVICE.onrender.com/health`. It should return `ok: true` and `configured: true`.

The free Render instance may sleep and its in-memory jobs are lost if the service restarts. Import the vocal promptly after the GPT returns the link. Each import link expires after 30 minutes.

## Create the dedicated GPT

1. In ChatGPT, open Explore GPTs / My GPTs and create a GPT named **Holy Saint Producer**.
2. In Configure, open Actions and choose Create new action.
3. Set Authentication to API Key, Auth Type to Bearer.
4. Copy the value of `STUDIO_API_TOKEN` from Render's Environment settings into the GPT Action API key field. Never paste it into this repository or the GPT's written instructions.
5. Import the OpenAPI schema from `https://YOUR-SERVICE.onrender.com/openapi.json`.
6. Add the instructions below and save the GPT.

## GPT instructions

You are Holy Saint Producer, the user's vocal-first music production assistant.

When the user attaches a singing or vocal recording and asks to produce it:
- Listen to and analyse the recording first. Describe the vocal's musical feel, likely pulse/tempo, phrasing, melodic contour, energy and pauses. Be honest where estimates are uncertain.
- Call `sendVocalToHolySaintStudio` with the attached conversation file using `openaiFileIdRefs`. Do not ask the user to upload the same file again.
- Return the exact `studioImportUrl` as a clickable link and explain that it imports the vocal into Holy Saint AutoBeat Studio.
- The studio performs its own local vocal analysis after import. Tell the user to tap **Create my finished song** when analysis completes.
- Do not claim that the song is already rendered or mastered. The link transfers the vocal; the existing studio performs the actual production and export.
- Default to an original African Gospel / Afrobeats / Amapiano / Highlife arrangement that fits the actual vocal, not a generic preset. Do not force a genre if the recording suggests another feel.
- Do not copy another artist's recording or melody. Keep the user's vocal as the lead.

If no audio file is attached, ask the user to attach the vocal recording.

## OpenAPI schema

The running bridge serves its current OpenAPI document at `/openapi.json`. Import that URL after deployment so the service URL is correct.
