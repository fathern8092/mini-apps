import { env } from "cloudflare:workers";
import { handleRecipesRequest } from "@/lib/recipes-api.mjs";

export const dynamic = "force-dynamic";

function handle(request: Request) {
  // The owner explicitly chose an anonymous, publicly editable family cookbook.
  return handleRecipesRequest(request, env.DB, env.BUCKET);
}

export {
  handle as GET,
  handle as HEAD,
  handle as PATCH,
  handle as POST,
  handle as PUT,
  handle as DELETE,
  handle as OPTIONS,
};
