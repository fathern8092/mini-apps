"use strict";

const apps = document.getElementById("apps");
const statusText = document.getElementById("status");
const retry = document.getElementById("retry");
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
  const manifestURL = new URL(path, document.baseURI);
  const directory = new URL("./", manifestURL);
  const fallbackName = decodeURIComponent(directory.pathname.split("/").at(-2)).replaceAll("-", " ");
  try {
    const manifest = await readJSON(versioned(manifestURL, version));
    const icon = manifest.icons?.find(item => item.sizes?.split(" ").includes("192x192")) || manifest.icons?.[0];
    return {
      name: manifest.name || manifest.short_name || fallbackName,
      description: manifest.description,
      url: new URL(manifest.start_url || "./", manifestURL),
      icon: icon?.src && versioned(new URL(icon.src, manifestURL), version)
    };
  } catch {
    return { name: fallbackName, url: directory, incomplete: true };
  }
}

function card(app) {
  const link = document.createElement("a");
  link.href = app.url;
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
  const copy = document.createElement("span");
  const name = document.createElement("strong");
  name.textContent = app.name;
  copy.append(name);
  if (app.description) {
    const description = document.createElement("small");
    description.textContent = app.description;
    copy.append(description);
  }
  link.append(tile, copy);
  return link;
}

async function refresh() {
  if (loading || document.hidden) return;
  loading = true;
  retry.hidden = true;
  if (!apps.childElementCount) statusText.textContent = "Loading apps…";
  try {
    const catalogue = await readJSON("./catalogue.json", { cache: "no-cache" });
    if (revision !== catalogue.revision) {
      const entries = await Promise.all(catalogue.manifests.map(path => readApp(path, catalogue.revision)));
      entries.sort((a, b) => a.name.localeCompare(b.name));
      apps.replaceChildren(...entries.map(card));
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
