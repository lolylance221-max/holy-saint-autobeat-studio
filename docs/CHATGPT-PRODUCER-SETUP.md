# Holy Saint AutoBeat Studio — ChatGPT bridge

## What has been built

The repository now includes:
- A secure Render backend that accepts one audio file reference from ChatGPT.
- A short-lived private import link for the studio.
- A GitHub Pages importer that downloads the vocal and starts the studio's existing automatic analysis.
- A 30-minute expiry for imported recordings. The bridge keeps audio in memory only; it does not permanently store the recording.

The backend does not call the OpenAI API and does not need an OpenAI API key.

## Important ChatGPT account limitation

As of December 2026:
- New custom GPT creation is no longer available on personal ChatGPT accounts, and custom GPTs have been retired on the standard schedule.
- ChatGPT Sites are not available on Free or Go. Sites are available on Plus, Pro, Business and Enterprise.
- A Site-hosted plugin can expose MCP tools that accept ChatGPT file attachments. A direct custom MCP server connection has separate Business/Enterprise/Edu workspace requirements.

Therefore, this bridge is prepared, but a direct in-chat connection cannot be activated on a personal Free account through a new custom GPT or a ChatGPT Site.

## Deploy the bridge on Render

1. Open Render and create a new Blueprint from this GitHub repository.
2. Render reads `render.yaml` and creates the `holy-saint-autobeat-bridge` web service.
3. Render generates `STUDIO_API_TOKEN` privately. Keep it out of GitHub and chat messages.
4. Wait for the service to become Live.
5. Open `https://YOUR-SERVICE.onrender.com/health`. It should return `ok: true` and `configured: true`.

The free Render instance can sleep, and its in-memory jobs are lost if the service restarts. Import a vocal promptly after ChatGPT returns the link.

## Connect through ChatGPT Sites when available

For an account with ChatGPT Sites access (Plus, Pro, Business or Enterprise):

1. Create a private Site on ChatGPT web.
2. Ask ChatGPT to add an MCP tool named `send_vocal_to_holy_saint_studio`.
3. The tool should accept exactly one audio file using the ChatGPT file-input extension (`_meta["openai/fileParams"]`).
4. It should POST JSON to `https://YOUR-SERVICE.onrender.com/v1/import-vocal` with the file reference in `openaiFileIdRefs`. The bridge accepts the MCP file-reference fields `download_url`, `file_name`, `file_id`, and `mime_type`.
5. Store the Render `STUDIO_API_TOKEN` as a Site secret and send it as an Authorization Bearer token. Never put the token in public Site content or source code.
6. Return the exact `studioImportUrl` from the API response as a link.
7. Add a skill instructing ChatGPT to analyse the attached vocal, call the tool, and direct the user to open the returned studio link.

The Site owner must publish the Site to create its plugin. Test the file transfer with a short vocal before relying on it.

## What happens after import

Opening the returned link loads the vocal into the GitHub Pages studio. The studio analyses the recording automatically. When analysis finishes, tap **Create my finished song**. The existing browser production engine then builds and exports the arrangement.

This is a vocal-transfer bridge, not a claim that the song has already been rendered by ChatGPT.
