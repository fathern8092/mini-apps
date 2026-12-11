import { ApiError, readBoundedJson } from "../shared/http.mjs";
import { railStationById } from "./rail-stations.mjs";

const ROUTES = "https://routes.googleapis.com/directions/v2:computeRoutes";
const STATION = "Woking Railway Station, Woking, Surrey, UK";
const FIELDS = new Set(["latitude", "longitude", "address", "postcode", "outcode"]);
const POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
const DISTRICT = /\b([A-Z]{1,2}\d[A-Z\d]?)\b/i;
// The search extends up to 40 miles from Woking. A district helps disambiguate
// a named road, but is much too broad to serve as the starting point itself.
const LOCAL_DISTRICT = /^(?:GU|KT|TW|RG|SL|RH|SM|CR|SW|SE|W|NW|WC|EC|E|N|UB|HA|WD|HP|BR|DA|TN|BN|PO|SO|OX|LU|AL|EN|IG|RM|SG)\d[A-Z\d]?$/i;
const LOCALITY = /\b(?:Woking|Horsell|Pyrford|Byfleet|Knaphill|Bisley|Brookwood|Chobham|Send|Ripley|Guildford|Weybridge|Addlestone|Camberley|Cobham|Chertsey|Farnham|Surrey|Hampshire|Middlesex|Sussex|Berkshire|Buckinghamshire|Kent|Hertfordshire|Oxfordshire|London)\b/i;
const ROAD = /^(?:\d+[A-Z]?\s+\w|the \w+)|\s(?:road|rd|lane|ln|street|st|avenue|ave|close|drive|way|place|green|rise|terrace|crescent|gardens|court|hill|wood|grove|walk|mews|heights|mount|park|square|common|view|mead|end|villas|chase|fields|copse|row|path|vale|ridge)\b/i;

const noLocation = () => new ApiError(422, "A more precise listing location is needed.");
const unavailable = () => new ApiError(502, "The driving route is unavailable.");

function originFor(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !FIELDS.has(key))) {
    throw new ApiError(400, "Send one property location.");
  }
  const { latitude, longitude } = body;
  if (latitude != null || longitude != null) {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new ApiError(400, "Invalid property coordinates.");
    // Local miles per degree around Woking, with a small margin around the search area.
    if (Math.hypot((latitude - 51.318469) * 69, (longitude + 0.556960) * 43.2) > 45) throw noLocation();
    return { source: "pin", origin: { location: { latLng: { latitude, longitude } } } };
  }
  for (const [field, limit] of [["address", 240], ["postcode", 12], ["outcode", 5]]) {
    const part = body[field];
    if (part != null && (typeof part !== "string" || part.length > limit || /[\x00-\x1f@<>:]/.test(part))) {
      throw new ApiError(400, "Invalid property address.");
    }
  }
  const address = body.address?.trim() || "";
  const postcode = POSTCODE.exec(body.postcode || "") || POSTCODE.exec(address);
  const district = postcode?.[1] || body.outcode?.trim() || DISTRICT.exec(body.postcode || "")?.[1] || DISTRICT.exec(address)?.[1];
  if (district && !LOCAL_DISTRICT.test(district)) throw noLocation();
  const parts = address.split(/[,;·]/).map(part => part.trim());
  const street = parts.find(part => /[A-Z]{2}/i.test(part) && ROAD.test(part));
  if (postcode) {
    // A postcode is a usable fallback on its own. Preserve a numbered street
    // where possible without transmitting the rest of the listing.
    const numberAndStreet = street && /^\d/.test(street) ? street.replace(POSTCODE, "").trim() + ", " : "";
    return { source: "postcode", origin: { address: numberAndStreet + postcode[1].toUpperCase() + " " + postcode[2].toUpperCase() + ", UK" } };
  }
  if (!street || (!district && !parts.some(part => part !== street && LOCALITY.test(part)))) throw noLocation();
  const suffix = district && !DISTRICT.test(address) ? ", " + district.toUpperCase() : "";
  return { source: "street", origin: { address: address + suffix + ", UK" } };
}

export async function stationDrive(request, env, fetcher = fetch) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "Send the property location as JSON.");
  }
  const input = await readBoundedJson(request.body, 1024, new ApiError(413, "Location too large."), new ApiError(400, "Invalid location."));
  const { origin, source } = originFor(input);
  const key = typeof env.GOOGLE_ROUTES_API_KEY === "string" && env.GOOGLE_ROUTES_API_KEY.trim();
  if (!key || !/^[\x21-\x7E]+$/.test(key)) throw new ApiError(503, "Driving routes are not configured.");
  if (request.signal?.aborted) throw new ApiError(408, "Route cancelled.");
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, 8000);
  request.signal?.addEventListener("abort", abort, { once: true });
  try {
    // Only one standard drive per card. No redirects, retries, traffic or alternatives.
    const response = await fetcher(ROUTES, {
      method: "POST", redirect: "manual", signal: controller.signal,
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "routes.distanceMeters,routes.duration" },
      body: JSON.stringify({ origin, destination: { address: STATION }, travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE" })
    });
    if (response.status === 429) throw new ApiError(429, "The driving route request limit was reached.");
    if (response.status === 401 || response.status === 403) throw new ApiError(503, "Google Routes access was denied.");
    if (!response.ok) throw unavailable();
    const result = await readBoundedJson(response.body, 8192, unavailable());
    if (!result || typeof result !== "object" || Array.isArray(result)) throw unavailable();
    if (!Object.keys(result).length || (Array.isArray(result.routes) && !result.routes.length)) throw new ApiError(422, "No driving route found.");
    if (!Array.isArray(result.routes) || result.routes.length !== 1) throw unavailable();
    const { distanceMeters, duration } = result.routes[0] || {};
    if (typeof duration !== "string" || !/^\d{1,5}(?:\.\d{1,9})?s$/.test(duration)) throw unavailable();
    const durationSeconds = Math.round(Number(duration.slice(0, -1)));
    if (!Number.isSafeInteger(distanceMeters) || distanceMeters < 0 || distanceMeters > 180000 || durationSeconds > 14400) {
      throw unavailable();
    }
    return { distanceMeters, durationSeconds, source };
  } catch (error) {
    if (request.signal?.aborted) throw new ApiError(408, "Route cancelled.");
    if (controller.signal.aborted) throw new ApiError(504, "The driving route timed out.");
    if (error instanceof ApiError) throw error;
    throw unavailable();
  } finally {
    clearTimeout(timer);
    request.signal?.removeEventListener("abort", abort);
  }
}

 
const MATRIX="https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix";
function extraAddress(value) {
  if(typeof value!=="string"||!value.trim()||value.length>240||/[\x00-\x1f@<>:]/.test(value))throw new ApiError(400,"Enter a valid UK destination.");
  const address=value.trim().replace(/,\s*(?:UK|United Kingdom|England)\s*$/i,"");
  // Reuse the regional postcode/street guard. Preserve full house and venue
  // names instead of reconstructing the destination from parts.
  originFor({address});
  return {waypoint:{address:address+", UK"}};
}
export async function extraDrives(request,env,fetcher=fetch) {
  if(request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase()!=="application/json")throw new ApiError(415,"Send the destinations as JSON.");
  const input=await readBoundedJson(request.body,4096,new ApiError(413,"Destinations too large."),new ApiError(400,"Invalid destinations."));
  if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!["origin","destinations","stationId"].includes(k))||!Array.isArray(input.destinations)||input.destinations.length>3||(!input.destinations.length&&!input.stationId)||("stationId" in input&&(typeof input.stationId!=="string"||!/^910[A-Z0-9]{4,12}$/.test(input.stationId))))throw new ApiError(400,"Send one origin, up to three addresses and an optional rail station ID.");
  const {origin,source}=originFor(input.origin);
  // Keep invalid individual destinations out of the provider call. Their
  // slots remain null; valid destinations retain their original indices.
  const slots=[],destinations=[];
  for(let i=0;i<input.destinations.length;i++){
    try{destinations.push(extraAddress(input.destinations[i]));slots.push(i);}
    catch(e){if(!(e instanceof ApiError))throw e;}
  }
  // Append a trusted public station waypoint after the existing addresses.
  const station=railStationById(input.stationId);
  if(station){
    destinations.push({waypoint:{location:{latLng:{latitude:station.latitude,longitude:station.longitude}}}});
    slots.push(input.destinations.length);
  }
  const routes=Array(input.destinations.length+(input.stationId?1:0)).fill(null);
  if(!destinations.length)return {routes};
  const key=typeof env.GOOGLE_ROUTES_API_KEY==="string"&&env.GOOGLE_ROUTES_API_KEY.trim();
  if(!key||!/^[\x21-\x7E]+$/.test(key))throw new ApiError(503,"Driving routes are not configured.");
  if(request.signal?.aborted)throw new ApiError(408,"Route cancelled.");
  const controller=new AbortController();
  const abort=()=>controller.abort();
  const timer=setTimeout(abort,8000);
  request.signal?.addEventListener("abort",abort,{once:true});
  try{
    const response=await fetcher(MATRIX,{method:"POST",redirect:"manual",signal:controller.signal,
      headers:{"Content-Type":"application/json","X-Goog-Api-Key":key,"X-Goog-FieldMask":"originIndex,destinationIndex,status,condition,distanceMeters,duration"},
      body:JSON.stringify({origins:[{waypoint:origin}],destinations,travelMode:"DRIVE",routingPreference:"TRAFFIC_UNAWARE"})});
    if(response.status===429)throw new ApiError(429,"The driving route request limit was reached.");
    if(response.status===401||response.status===403)throw new ApiError(503,"Google Routes access was denied.");
    if(!response.ok)throw unavailable();
    const result=await readBoundedJson(response.body,8192,unavailable());
    if(!Array.isArray(result)||result.length>destinations.length)throw unavailable();
    const seen=new Set();
    for(const element of result){
      const i=element?.destinationIndex;
      if(!element||element.originIndex!==0||!Number.isSafeInteger(i)||i<0||i>=slots.length||seen.has(i))throw unavailable();
      seen.add(i);
      if(!element.status||typeof element.status!=="object"||(element.status.code!=null&&element.status.code!==0)||element.condition!=="ROUTE_EXISTS")continue;
      const {distanceMeters,duration}=element;
      if(typeof duration!=="string"||!/^\d{1,5}(?:\.\d{1,9})?s$/.test(duration))continue;
      const durationSeconds=Math.round(Number(duration.slice(0,-1)));
      if(!Number.isSafeInteger(distanceMeters)||distanceMeters<0||distanceMeters>180000||durationSeconds>14400)continue;
      routes[slots[i]]={distanceMeters,durationSeconds,source};
    }
    return {routes};
  }catch(e){
    if(request.signal?.aborted)throw new ApiError(408,"Route cancelled.");
    if(controller.signal.aborted)throw new ApiError(504,"The driving route timed out.");
    if(e instanceof ApiError)throw e;
    throw unavailable();
  }finally{clearTimeout(timer);request.signal?.removeEventListener("abort",abort);}
}
