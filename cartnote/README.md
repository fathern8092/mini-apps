# Kart Klub

Open Kart Klub from the mini apps directory. Use **Take photo** for a single box, cartridge or barcode. Photos go first to GPT-6.1 Terra through the saved Sleevenote connection. A straight-on photo that fills the frame helps identify the edition. The scanner can also read Japanese and English lettering. The scanner selects the best-supported game automatically. It labels tentative identifications and may ask for a clearer photo of the spine or barcode when the edition is unresolved. Manual title and PriceCharting URL entry are also available.

## Recognition

Kart Klub checks the illustration against Japanese reference art even when the model returns a confident title. It compares local image features and checks their arrangement, so partial artwork can identify a game without readable text. The original Game Boy Kirby, its sequel and several other releases have detailed references built in. For other candidates it can fetch public reference covers. Colour similarity shortlists candidates and can support other evidence. A weak colour match alone asks for a clearer photo. Its cover index contains compact colour signatures of Japanese physical releases from the [Libretro thumbnail collections](https://github.com/libretro-thumbnails), with additional signatures and verified product links for selected PriceCharting editions. Bilingual title and English article mappings come from [Wikidata](https://www.wikidata.org/) (CC0). Coverage varies by system. On supported devices an EAN/UPC can identify a release when the guide lists that same code. Text recognition loads Tesseract.js and its Japanese and English language data on demand.

The **Use AI photo identification** setting is enabled by default and respects a previously saved on-device preference. It sends a resized photo to the existing authenticated Cloudflare Worker for model-based recognition. To enable this on an older installation, deploy the current version of the repository’s [Sleevenote Worker](../sleevenote/worker/) to the same service with its existing bindings. No scanner credential is bundled with Kart Klub.

## Price and history

PriceCharting’s complete-in-box field covers the game with its original box and manual. The app reads Japanese catalogue pages through Jina Reader, with a source link for each quote. It checks the platform, compares edition names and checks printed product codes when available, and treats a missing CIB field as unavailable. Game and box without a manual can have a different value. The source amount is USD. Results and scan history display pounds with Thai baht in brackets using Frankfurter reference rates. The result includes the rate date. An offline or failed refresh can show a previously checked value with its date.

Game summaries link to their Wikipedia articles. AI scanner summaries are labelled. Recent scans and settings are stored on the device.
