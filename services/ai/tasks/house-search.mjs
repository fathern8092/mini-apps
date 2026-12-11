import { ApiError, readBoundedJson } from "../shared/http.mjs";
import { apifyReader, apifyToken, listingSnapshot, LIMIT, DAILY } from "./house-tinder.mjs";

// Run the Rightmove Actor directly. A task run would replace the latest daily feed.
const ACTOR = "P7qVwhagNWSj7OITw";
const START = "https://api.apify.com/v2/actors/" + ACTOR + "/runs?maxTotalChargeUsd=0.35&restartOnError=false";
const RADII = [1, 3, 5];
const DAY = 86400000;
const encoder = new TextEncoder();

async function input(request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "Send the search as JSON.");
  }
  return readBoundedJson(request.body, 1024, new ApiError(413, "Search request too large."),
    new ApiError(400, "Invalid search request."));
}

function criteria(body) {
  if (!body || body.confirmCharge !== true || Object.keys(body).length !== 4) {
    throw new ApiError(400, "Confirm the cost before starting an on-demand search.");
  }
  const { radiusMiles, minPrice, maxPrice } = body;
  if (!RADII.includes(radiusMiles)) throw new ApiError(400, "Choose a supported Woking search radius.");
  if (!Number.isInteger(minPrice) || !Number.isInteger(maxPrice) || minPrice < DAILY.minPrice ||
      maxPrice > DAILY.maxPrice || minPrice > maxPrice) {
    throw new ApiError(400, "Enter prices between £850,000 and £1,300,000 in whole pounds.");
  }
  return { radiusMiles, minPrice, maxPrice };
}

// A Mini Apps client knows SCAN_TOKEN, so use only the server-side secret.
// Derive a dedicated key via HMAC and seal the run ID and criteria together.
// AES-GCM authenticates the entire ticket without exposing provider identifiers.
async function ticketKey(token) {
  const secret = await crypto.subtle.importKey("raw", encoder.encode(token),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const key = await crypto.subtle.sign("HMAC", secret, encoder.encode("house-tinder/search-ticket/v2"));
  return crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function seal(key, id, search) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = encoder.encode(JSON.stringify({ id, search, expires: Date.now() + DAY }));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data);
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)));
}

async function unseal(token, ticket) {
  let data;
  try {
    if (typeof ticket !== "string" || ticket.length > 512 || btoa(atob(ticket)) !== ticket) throw Error();
    const bytes = Uint8Array.from(atob(ticket), c => c.charCodeAt(0));
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) },
      await ticketKey(token), bytes.slice(12));
    data = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new ApiError(410, "This search ticket is no longer valid. Your saved homes are unchanged.");
  }
  if (data.expires <= Date.now()) throw new ApiError(410, "This search has expired. Your saved homes are unchanged.");
  return data;
}

export async function startHouseSearch(request, env, fetcher = fetch) {
  const search = criteria(await input(request));
  const token = apifyToken(env);
  const key = await ticketKey(token);
  const body = JSON.stringify({
    locations: ["Woking"], listingType: "buy", radiusMiles: search.radiusMiles.toFixed(1),
    minPrice: search.minPrice, maxPrice: search.maxPrice, includeDetails: true,
    includeUnavailable: true, sort: "newest", maxItems: LIMIT, maxItemsPerSearch: LIMIT
  });
  const uncertain = "The search may already have started. Check Apify before trying again to avoid a second charge.";
  if (request.signal?.aborted) throw new ApiError(408, "Search cancelled before it started.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    // Never follow a redirect or retry a request that could incur a charge.
    const response = await fetcher(START, {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body, redirect: "manual", signal: controller.signal
    });
    if (response.status === 403) throw new ApiError(503, "Apify denied access to run the Rightmove scraper. Check its Run permission.");
    if (response.status === 401) throw new ApiError(503, "Apify rejected the configured API token.");
    if (response.status === 402) throw new ApiError(503, "Apify could not start the search. Check the account credit and spending limit.");
    if (response.status === 429) throw new ApiError(429, "Apify is busy. Wait before starting another search.");
    if (!response.ok) throw new ApiError(502, uncertain);
    const { data: run } = await readBoundedJson(response.body, 256 * 1024, new ApiError(502, uncertain));
    if (run?.actId !== ACTOR || typeof run.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(run.id)) {
      throw new ApiError(502, uncertain);
    }
    return { ticket: await seal(key, run.id, search) };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(controller.signal.aborted ? 504 : 502, uncertain);
  } finally {
    clearTimeout(timer);
  }
}

export async function pollHouseSearch(request, env, fetcher = fetch) {
  const body = await input(request);
  if (!body || typeof body.ticket !== "string" || Object.keys(body).length !== 1) {
    throw new ApiError(400, "A search ticket is required.");
  }
  const token = apifyToken(env);
  const { id, search } = await unseal(token, body.ticket);
  criteria({...search,confirmCharge:true});
  const get = apifyReader(token, fetcher);
  const run = (await get("/actor-runs/" + encodeURIComponent(id), "search status"))?.data;
  if (run?.id !== id || run.actId !== ACTOR) throw new ApiError(502, "Apify returned an unexpected search. Your previous homes are unchanged.");
  if (["READY", "RUNNING"].includes(run.status)) return { status: "pending" };
  if (["FAILED", "TIMED-OUT", "ABORTED", "ABORTING", "TIMING-OUT"].includes(run.status)) {
    throw new ApiError(410, "The Rightmove search did not complete. Your previous homes are unchanged.");
  }
  if (run.status !== "SUCCEEDED") throw new ApiError(502, "Apify returned an unknown search status.");
  return { status: "ready", search, ...await listingSnapshot(get, run, search) };
}
