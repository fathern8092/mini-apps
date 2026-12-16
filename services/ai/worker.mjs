import { accountRoute, checkRouteQuota, houseSession } from "./tasks/house-accounts.mjs";
import { deliverPush } from "./tasks/house-push.mjs";
import { startHouseSearch, pollHouseSearch } from "./tasks/house-search.mjs";
import { houseTinderListings } from "./tasks/house-tinder.mjs";
import { monitorCatalogue, monitorHealth, syncMonitor } from "./tasks/house-monitor.mjs";
import { stationDrive, extraDrives } from "./tasks/station-drive.mjs";
import { ApiError, logMetadata } from "./shared/http.mjs";
import { scanSleeve, albumMatch } from "./tasks/sleevenote.mjs";
import { scanGame } from "./tasks/kart-klub.mjs";
import { normalizeShoppingList } from "./tasks/kins-cookbook.mjs";
import { generateRecipePhoto } from "./tasks/recipe-photo.mjs";
import { parseRecipe } from "./tasks/recipe-parse.mjs";

import { interpretIngredients } from "./tasks/meal-plan.mjs";
import { editRecipe } from "./tasks/recipe-edit.mjs";

const origin = "https://fathern8092.github.io";
const capabilities = Object.freeze([
  "sleevenote.scan", "sleevenote.album-match", "kart-klub.scan", "recipes.shopping-list", "recipes.parse", "recipes.edit", "recipes.meal-plan", "recipes.photo"
]);
const routes = Object.freeze({
  "/scan": { task: "sleevenote.scan", run: scanSleeve },
  "/album-match": { task: "sleevenote.album-match", run: albumMatch },
  "/game-scan": { task: "kart-klub.scan", run: scanGame },
  "/game-scan/terra": { task: "kart-klub.scan", run: scanGame },
  "/shopping-list/normalize": { task: "recipes.shopping-list", run: normalizeShoppingList },
  "/meal-plan/ingredients": { task: "recipes.meal-plan", run: interpretIngredients },
  "/recipes/photo": { task: "recipes.photo", run: generateRecipePhoto },
  "/recipes/edit": { task: "recipes.edit", run: editRecipe },
  "/recipes/parse": { task: "recipes.parse", run: parseRecipe }
});

export default {
  async scheduled(event, env) {
    await syncMonitor(env);
    await deliverPush(env).catch(()=>console.warn("timber notification retry unavailable."));
  },
  async fetch(request, env, ctx) {
    const headers = { "Content-Type": "application/json", "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "86400", Vary: "Origin" };
    const reply = (body, status = 200, extraHeaders = {}) => Response.json(body, { status, headers: { ...headers, ...extraHeaders } });
    if (request.headers.has("Origin") && request.headers.get("Origin") !== origin) return reply({ error: "Origin not allowed." }, 403);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });

    const path = new URL(request.url).pathname;
    // A fixed runtime marker verifies deployment without exposing credentials or
    // claiming that a configured provider account has credit/model access.
    if (path === "/health") {
      if (request.method !== "GET") return reply({ error: "Method not allowed." }, 405);
      if(new URL(request.url).searchParams.has("feed")){
        try { return reply(await monitorHealth(env)); }
        catch { return reply({stage:"unavailable"},503); }
      }
      return reply({ service: "mini-apps", apiVersion: 1, status: "ok" });
    }
    if (path.startsWith("/house-tinder/account/")) {
      try { return reply(await accountRoute(request,env,ctx)); }
      catch (e) { return e instanceof ApiError ? reply({error:e.message},e.status) : reply({error:"Household service unavailable."},503); }
    }
    // timber uses the shared access code without needing an AI key.
    const catalogue = path === "/house-tinder/catalogue";
    const daily = path === "/house-tinder/listings";
    const drive = path === "/house-tinder/station-drive";
    const extraDrive = path === "/house-tinder/extra-drives";
    if (catalogue || daily || drive || extraDrive || path === "/house-tinder/search" || path === "/house-tinder/search/status") {
      let who = null;
      if ((catalogue || daily || drive || extraDrive) && request.headers.get("Authorization") !== "Bearer "+env.SCAN_TOKEN && request.headers.get("Authorization")?.startsWith("Bearer ht_")) {
        try { who = await houseSession(request,env); }
        catch (e) { return reply({error:"timber session unavailable."},e instanceof ApiError ? e.status : 503); }
      } else {
        if (typeof env?.SCAN_TOKEN !== "string" || env.SCAN_TOKEN.length < 24) return reply({ error: "Mini Apps private access code is not configured." }, 503);
        if (request.headers.get("Authorization") !== "Bearer " + env.SCAN_TOKEN) return reply({ error: "Access code rejected. Check your Mini Apps connection." }, 401);
      }
      if (request.method !== (catalogue || daily ? "GET" : "POST")) return reply({ error: "Method not allowed." }, 405);
      try {
        if (catalogue) {
          const params=new URL(request.url).searchParams;
          const data = await monitorCatalogue(env,params.get("since"),params.get("previous")==="1",params.get("previousSince"));
          return data ? reply(data) : reply({ code:"monitor_pending", error:"Waiting for the first complete catalogue." }, 503);
        }
        if (daily) return reply(await houseTinderListings(env));
        if (who && (drive || extraDrive)) await checkRouteQuota(env.HOUSE_DB, who.owner);
        if (drive) return reply(await stationDrive(request, env));
        if (extraDrive) return reply(await extraDrives(request, env));
        if (path === "/house-tinder/search/status") return reply(await pollHouseSearch(request, env));
        return reply(await startHouseSearch(request, env));
      } catch (error) {
        if (catalogue && error instanceof ApiError && error.lastCompleteAt)
          return reply({error:error.message,lastCompleteAt:error.lastCompleteAt},503);
        if (error instanceof ApiError) return reply({ error: error.message }, error.status);
        return reply({ error: "Could not reach the property service." }, 502);
      }
    }
    const connection = path === "/connection" || path === "/v1/capabilities";
    const route = Object.hasOwn(routes, path) ? routes[path] : null;
    if (!connection && !route) return reply({ error: "Unknown route." }, 404);
    if (typeof env?.OPENAI_API_KEY !== "string" || !env.OPENAI_API_KEY ||
        typeof env?.SCAN_TOKEN !== "string" || env.SCAN_TOKEN.length < 24) {
      return reply({ error: "The Mini Apps AI service needs its OpenAI key and private access code configured." }, 503);
    }
    if (request.headers.get("Authorization") !== "Bearer " + env.SCAN_TOKEN) return reply({ error: "Access code rejected. Check your Mini Apps connection." }, 401);
    if (request.method !== (connection ? "GET" : "POST")) return reply({ error: "Method not allowed." }, 405);
    if (connection) return reply({ ready: true, service: "mini-apps", apiVersion: 1, shoppingList: true, capabilities });

    // Optional native Cloudflare rate limiting. The current owner credential
    // shares one allowance across tasks; never use the secret as a log/key.
    if (env.AI_RATE_LIMITER) {
      try {
        const { success } = await env.AI_RATE_LIMITER.limit({ key: "mini-apps:shared" });
        if (!success) return reply({ error: "AI is handling too many requests. Try again shortly.", code: "AI_RATE_LIMIT" }, 429, { "Retry-After": "60" });
      } catch {
        return reply({ error: "AI request limits could not be checked. Try again shortly." }, 503);
      }
    }

    const started = Date.now();
    try {
      const value = await route.run(request, env);
      logMetadata("mini-apps.task", { task: route.task, status: 200, durationMs: Date.now() - started });
      return reply(value);
    } catch (error) {
      const timeout = ["TimeoutError", "AbortError"].includes(error?.name);
      const status = error instanceof ApiError ? error.status : timeout ? 504 : 502;
      const message = error instanceof ApiError ? error.message : timeout ? "AI took too long. Try again." : "AI could not finish this request. Try again.";
      logMetadata("mini-apps.task", { task: route.task, status, durationMs: Date.now() - started });
      return reply({ error: message }, status);
    }
  }
};
