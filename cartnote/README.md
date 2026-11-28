# Cartnote

Open Cartnote from the mini apps directory. Use **Take photo** for a single box, cartridge or barcode. A straight-on photo that fills the frame gives the built-in artwork matcher the best chance. The scanner can also read Japanese and English lettering. Titles and PriceCharting game URLs can be entered manually.

## Recognition

The built-in scanner runs in the browser. Its cover index contains compact colour signatures of Japanese physical releases from the [Libretro thumbnail collections](https://github.com/libretro-thumbnails), with additional signatures and verified product links for selected PriceCharting editions. Bilingual title and English article mappings come from [Wikidata](https://www.wikidata.org/) (CC0). Coverage varies by system. On supported devices an EAN/UPC can identify a release when the guide lists that same code. Text recognition loads Tesseract.js and its Japanese and English language data on demand.

The optional **Use my Sleevenote scanner** setting sends a resized photo to the existing authenticated Cloudflare Worker for model-based recognition. To enable this on an older installation, deploy the current version of the repository’s [Sleevenote Worker](../sleevenote/worker/) to the same service with its existing bindings. No scanner credential is bundled with Cartnote.

## Price and history

PriceCharting’s complete-in-box field covers the game with its original box and manual. The app reads Japanese catalogue pages through Jina Reader, with a source link for each quote. It checks the platform, keeps separate editions available for selection, and treats a missing CIB field as unavailable. Game and box without a manual can have a different value. The source amount is USD. Optional JPY and GBP displays use Frankfurter reference rates and show the rate date. An offline or failed refresh can show a previously checked value with its date.

Game summaries link to their Wikipedia articles. Optional scanner summaries are labelled. Recent scans and settings are stored on the device.
