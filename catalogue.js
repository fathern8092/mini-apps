"use strict";

const catalogueURL = new URL("./catalogue.json", document.currentScript.src);
const apps = document.getElementById("apps");
const statusText = document.getElementById("status");
const retry = document.getElementById("retry");
const repository = "fathern8092/mini-apps";
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
let loading = false;
let revision;

async function readJSON(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error("Could not load " + url);
  return response.json();
}

function versioned(url, version) {
  const result = new URL(url);
  result.searchParams.set("v", version);
  return result;
}

async function readApp(path, version) {
  const manifestURL = new URL(path, catalogueURL);
  const directory = new URL("./", manifestURL);
  const folder = decodeURIComponent(directory.pathname.split("/").at(-2));
  const fallbackName = folder.replaceAll("-", " ");
  try {
    const manifest = await readJSON(versioned(manifestURL, version));
    const icon = manifest.icons?.find(item => item.sizes?.split(" ").includes("192x192")) || manifest.icons?.[0];
    return {
      folder,
      name: manifest.name || manifest.short_name || fallbackName,
      description: manifest.description,
      url: new URL(manifest.start_url || "./", manifestURL),
      icon: icon?.src && versioned(new URL(icon.src, manifestURL), version)
    };
  } catch {
    return { folder, name: fallbackName, url: directory, incomplete: true };
  }
}

// Each folder lookup is independent of the launcher and reusable for this published revision.
async function showUpdated(time, folder, build, commit) {
  const key = "mini-apps.updated." + folder;
  let cached;
  try {
    cached = JSON.parse(localStorage.getItem(key));
  } catch { /* Storage may be unavailable. */ }
  let stamp = cached?.build === build ? cached.stamp : null;
  try {
    if (!stamp) {
      const url = new URL("https://api.github.com/repos/" + repository + "/commits");
      url.search = new URLSearchParams({ path: folder, sha: commit || "main", per_page: "1" });
      const commits = await readJSON(url, { signal: AbortSignal.timeout(10000) });
      stamp = commits[0]?.commit?.committer?.date;
    }
    const display = dateFormat.format(new Date(stamp || ""));
    time.dateTime = stamp;
    time.textContent = "Updated " + display;
    if (cached?.build !== build) {
      try { localStorage.setItem(key, JSON.stringify({ build, stamp })); } catch { /* Optional cache. */ }
    }
  } catch {
    time.textContent = "Update date unavailable";
  }
}

function card(app, build, commit) {
  const row = document.createElement("div");
  row.className = "row";
  const link = document.createElement("a");
  link.className = "open";
  link.href = app.url;
  link.textContent = app.name;
  const tile = document.createElement("span");
  tile.className = "icon";
  tile.setAttribute("aria-hidden", "true");
  tile.textContent = app.name.charAt(0).toUpperCase();
  if (app.icon) {
    const image = document.createElement("img");
    image.alt = "";
    image.addEventListener("load", () => tile.replaceChildren(image), { once: true });
    image.src = app.icon;
  }
  const copy = document.createElement("div");
  copy.append(link);
  if (app.description) {
    const description = document.createElement("p");
    description.className = "description";
    description.textContent = app.description;
    copy.append(description);
  }
  const meta = document.createElement("div");
  meta.className = "meta";
  const updated = document.createElement("time");
  updated.textContent = "Checking date…";
  const source = document.createElement("a");
  source.className = "source";
  source.href = "https://github.com/" + repository + "/tree/main/" + encodeURIComponent(app.folder);
  source.setAttribute("aria-label", app.name + " folder on GitHub");
  source.textContent = "GitHub";
  const arrow = document.createElement("span");
  arrow.setAttribute("aria-hidden", "true");
  arrow.textContent = "↗";
  source.append(arrow);
  meta.append(updated, source);
  row.append(tile, copy, meta);
  void showUpdated(updated, app.folder, build, commit);
  return row;
}

async function refresh() {
  if (loading || document.hidden) return;
  loading = true;
  retry.hidden = true;
  if (!apps.childElementCount) statusText.textContent = "Loading apps…";
  try {
    const catalogue = await readJSON(catalogueURL, { cache: "no-cache" });
    if (revision !== catalogue.revision) {
      const entries = await Promise.all(catalogue.manifests.map(path => readApp(path, catalogue.revision)));
      entries.sort((a, b) => a.name.localeCompare(b.name));
      apps.replaceChildren(...entries.map(app => card(app, catalogue.revision, catalogue.commit)));
      const incomplete = entries.some(app => app.incomplete);
      revision = incomplete ? undefined : catalogue.revision;
      retry.hidden = !incomplete;
    }
    statusText.textContent = apps.childElementCount ? "" : "No apps are published yet.";
  } catch {
    statusText.textContent = apps.childElementCount ? "Couldn’t check for new apps." : "Couldn’t load your apps.";
    retry.hidden = false;
  } finally {
    loading = false;
  }
}

window.addEventListener("pageshow", refresh);
document.addEventListener("visibilitychange", refresh);
retry.addEventListener("click", refresh);
