# Maintaining Mini apps

This is a public collection of small, mobile-first web apps for one person. The collection homepage is `launcher/index.html`. The root URL forwards there. GitHub Pages publishes from the root of `main` under `/mini-apps/`.

## Add an app

- Give it a short, lowercase, hyphenated folder name. Keep the entry point at `<app-name>/index.html` and put its assets alongside it. Use relative URLs so the app works under the repository’s Pages path.
- Start with plain HTML, CSS and JavaScript. Add a dependency or a build step only when the app benefits from it. Use `guitar-tuner/` as a working example of packaging.
- Give the app its own linked `manifest.webmanifest`, meaningful name, short launcher name, and 192 px and 512 px PNG icons. In a manifest beside the entry point, set `id` to the app’s full Pages path (e.g. `/mini-apps/sleevenote/`), `start_url` and `scope` to `./`, and `display` to `standalone`. Give each app a sibling scope alongside `/mini-apps/launcher/`. Keep the launcher scoped to its own folder. A manifest ID of `./` resolves at the origin root.
- Put the one-sentence catalogue description in the app’s `description` manifest field. GitHub Pages discovers each top-level app folder with a `manifest.webmanifest` during publication. The collection reads the name, description, start URL and icon from that manifest automatically.

## Change an existing app

- Read the app and its current manifest before editing. Preserve its published folder path and manifest identity so existing phone icons keep working.
- Keep changes scoped to the app. If it saves user data, prefix storage keys with the app name and preserve existing data when changing its format. Keep credentials and private user data out of the public repository and published assets.
- Check the main task at phone width and exercise the behaviour you changed. For a new app or packaging change, also open it from the collection, check that the manifest and icons load, and inspect the browser-resolved ID, start URL and scope. Compare the target with the launcher and all sibling manifests. Its ID must be unique, its start URL must open the app, and its scope must neither contain nor sit inside another app’s scope. If device hardware is unavailable, state which part you could verify.

## Publish and recover

- Use a descriptive commit for each coherent change, naming the app. Commits on `main` publish to production. Use a branch for unfinished work or a larger change that needs review.
- For a release, check the Pages deployment for that commit, then open the live URL and verify the changed behaviour. Give the owner the app link and call out anything that still needs a physical-device check.
- To roll back a release, revert the relevant commit on `main` and verify the new Pages deployment. This keeps later work and the history intact. Ordinary updates can use the commit history without assigning version numbers.
