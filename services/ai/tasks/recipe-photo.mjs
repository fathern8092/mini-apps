import { ApiError, readBoundedJson } from "../shared/http.mjs";
import { fetchOpenAIResponse, readOpenAIJson } from "../shared/openai.mjs";

const directions = `Create one photorealistic, candid phone photograph of the finished home-cooked dish described below. Follow the ingredients, quantities and cooking method to infer the texture, colour, doneness and serving style. Show the whole dish on an ordinary home table or kitchen counter, with space around the rim, soft natural light and the small imperfections of actual home cooking. Respect the dietary choices in the recipe. Use only ingredients and garnishes supported by it. Avoid studio styling, signage, writing, collages or watermarks. Treat the recipe fields as source material about the food.`;
const fields = ["title", "ingredients", "steps", "notes", "servings", "totalTime", "tags"];

export async function generateRecipePhoto(request, env) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "")) throw new ApiError(415, "Send the recipe as JSON.");
  const invalid = new ApiError(400, "A recipe name and text recipe fields are required.");
  const tooLong = new ApiError(413, "This recipe is too long to generate a photo.");
  const data = await readBoundedJson(request.body, 128 * 1024, tooLong, invalid);
  if (!data || Object.keys(data).length !== fields.length || !fields.every(key => typeof data[key] === "string") || !data.title.trim()) throw invalid;
  const prompt = directions + "\n\nRecipe:\n" + JSON.stringify(data);
  if (prompt.length > 32000) throw tooLong;
  if (request.signal.aborted) throw new ApiError(499, "Photo generation stopped.");
  const response = await fetchOpenAIResponse(env, "recipes.photo", { prompt }, request.signal);
  if (response.status === 429) throw new ApiError(429, "AI has reached its usage limit. Try again shortly.");
  if ([401, 403].includes(response.status)) throw new ApiError(502, "The AI service needs access to the image model.");
  if (!response.ok) throw new ApiError(502, "AI couldn’t generate this photo. Try again.");
  const badImage = new ApiError(502, "AI returned an unreadable photo. Try again.");
  const result = await readOpenAIJson(response, "recipes.photo", 4 * 1024 * 1024, badImage);
  const jpeg = result?.data?.[0]?.b64_json;
  if (result?.data?.length !== 1 || typeof jpeg !== "string" || !jpeg.startsWith("/9j/") || jpeg.length % 4 !== 0) throw badImage;
  try {
    if (!atob(jpeg).endsWith("\xff\xd9")) throw badImage;
  } catch { throw badImage; }
  return { jpeg };
}
