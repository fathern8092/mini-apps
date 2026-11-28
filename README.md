# Mini apps

Small, browser-based tools for everyday use. Each app runs on GitHub Pages and can have its own icon on an Android home screen.

**[Open the app collection](https://fathern8092.github.io/mini-apps/)**

## On your Pixel

Open the collection in Chrome and tap the app you want. From that app’s own page, choose **⋮ → Install and create shortcut → Install**. The icon opens the app directly. Future updates use the same address.

## How this repository works

Each app has its own folder with an `index.html`, a web app manifest and icons. The [collection homepage](./index.html) is the list of published apps. The folder name forms part of the app’s permanent address.

GitHub Pages publishes the root of `main`. A commit records what changed, and its SHA identifies the exact revision. To request a change, name the app and describe what you want to do with it.

[Maintenance instructions for contributors and AI tools](./AGENTS.md)
