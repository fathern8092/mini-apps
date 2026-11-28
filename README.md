# Mini apps

Small, browser-based tools for everyday use. Each app runs on GitHub Pages and can have its own icon on an Android home screen.

**[Open the app collection](https://fathern8092.github.io/mini-apps/)**

## On your Pixel

Open the collection in Chrome and choose **⋮ → Add to home screen → Install** (some versions call this **Install and create shortcut**). The Mini apps icon opens the full collection. To install just one app, open it first and use the same menu from its own page.

## How this repository works

Each app has its own folder with an `index.html`, a web app manifest and icons. GitHub Pages discovers app manifests when it publishes. The [collection homepage](./launcher/index.html) uses them to show each app’s current name, description and icon, and checks for changes when reopened. The folder name forms part of the app’s permanent address.

GitHub Pages publishes the root of `main`. A commit records what changed, and its SHA identifies the exact revision. To request a change, name the app and describe what you want to do with it.

[Maintenance instructions for contributors and AI tools](./AGENTS.md)
