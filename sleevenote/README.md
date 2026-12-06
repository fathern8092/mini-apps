# Sleevenote

Open [Sleevenote](https://fathern8092.github.io/mini-apps/sleevenote/) to photograph Japanese records, check catalogue matches and prices, and research the recording against your taste profile.

## Shared AI connection

Use [Mini Apps connection settings](../launcher/settings.html) to connect this browser to the existing service. A valid older Sleevenote connection migrates automatically. The same connection works for Kart Klub and Kin's Cookbook; each task retains its own model, prompt and result schema. The settings page stores the private service access code, not the OpenAI API key.

The canonical backend source is [`services/ai/`](../services/ai/). Read [Shared services and deployment](../docs/SHARED-SERVICES.md) for the actual Cloudflare cutover status, source of truth, runtime secret bindings and recovery procedure. Preserve the existing Worker address and credentials. Updating GitHub Pages alone does not deploy the backend.

Sleeve images are resized on the phone. Each photo joins a queue on the device with the taste profile in use at capture. While Sleevenote is open and online, it sends one JPEG at a time. Failed or interrupted scans stay in the queue for individual retry. Recognition uses the OpenAI Responses API with image input and response storage disabled. The Worker has no application database. Connection changes update the open app and can resume the queue without deleting history or profiles.

## Optional Discogs matching

For automatic catalogue matching, add a [Discogs personal access token](https://www.discogs.com/settings/developers) as the Worker secret `DISCOGS_TOKEN` and deploy the change. The Worker searches using a visible catalogue number or artist and album, then checks candidate names against the scan. Catalogue styles populate the genre field. Album matches do not establish an exact pressing.

After the basic result appears, the app looks up the lowest current Discogs asking price in GBP for a reference vinyl release. When the Worker supplies no release link, the app searches Discogs directly by catalogue number or artist and album and checks the vinyl format and names. If Discogs requests authentication, **Settings → Discogs pricing** can verify and save a personal Discogs token on the device. This route also works with existing Workers. If the catalogue search misses or a pressing has no price, the app also checks the artist and title, including alternative spellings, and can quote another vinyl edition as a reference. A manually chosen release stays pinned. The quote and release link are saved against the scan on this device. Opening an older history entry refreshes expired quotes. The app identifies the service that failed and retries temporary lookup failures up to twice. If matching fails, open the saved scan, choose **Use a Discogs release**, and enter the URL or numeric ID of the vinyl pressing. This retrieves the listing price without repeating recognition.

The reveal and scan history link to the matched Discogs album as soon as the background search verifies it. When the pressing search misses, Sleevenote also searches Discogs master releases across formats. On an unresolved scan, use **Edit search** to correct the artist, album or catalogue number, or tap a suggested pressing when its details match the sleeve.

After the first direct searches miss, the background lookup asks the Worker for up to two short searches using the scan’s names, sleeve clues and description. The lookup can include the saved, size-limited JPEG preview so both the planner and final comparison can check printed clues. Sleevenote also checks a compact signature of the framed jacket against verified reference artwork, currently the 1973 Hosono House design. A visual match supplies the Discogs master, while pressing evidence is checked separately. Discogs supplies the master album candidates for unresolved scans. GPT-6.1 Terra reads the sleeve using low reasoning effort. GPT-4.1 mini plans the background searches. GPT-6.1 Sol compares the returned candidates in the background using low reasoning effort and the Ultrafast service tier. It can select a returned candidate or abstain. A likely album link can appear before a reference vinyl price is available. The lookup uses the existing OpenAI binding and can search with the Worker’s Discogs token or the phone’s Discogs connection. Older Workers continue to support the direct search. Deploy the updated Worker to enable the `/album-match` route.

After identification, Terra researches the exact recording’s sound, strengths, weaknesses and critical reception and compares cited evidence with the taste profile saved at capture. Genre agreement alone is insufficient for a recommendation. Older verdicts refresh when the scan is opened. This uses the existing OpenAI key and incurs web-search and model usage.

The **About this album** section requests a cited introduction to the artist, their musical scene and the place of the recording in their career in the background. It uses the album and artist names, including Japanese forms when available. Each saved scan retains its note and sources, and older scans refresh album-only notes when expanded. This also incurs OpenAI web-search and model usage.


Sleevenote searches available Japanese and Latin artist/title combinations and ranks tentative catalogue suggestions separately from verified matches. The Worker prompts for both forms when supported by the sleeve or a known album credit.
