import { ApiError, readBoundedJson, logMetadata } from "./http.mjs";
import { taskModels } from "../task-models.mjs";

const OPENAI_API = "https://api.openai.com/v1/";

export async function fetchOpenAIResponse(env, task, payload, signal) {
  const configuration = taskModels[task];
  if (!configuration) throw new ApiError(500, "This AI task is not configured.");
  if (typeof env?.OPENAI_API_KEY !== "string" || !env.OPENAI_API_KEY) throw new ApiError(503, "The AI connection is not ready.");
  const { timeoutMs, endpoint = "responses", ...settings } = configuration;
  const started = Date.now();
  try {
    const deadline = AbortSignal.timeout(timeoutMs);
    const response = await fetch(OPENAI_API + endpoint, {
      method: "POST",
      headers: { Authorization: "Bearer " + env.OPENAI_API_KEY, "Content-Type": "application/json" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      body: JSON.stringify({ ...payload, ...settings, ...(endpoint === "responses" && { store: false }) })
    });
    logMetadata("mini-apps.ai.request", { task, model: settings.model, status: response.status, durationMs: Date.now() - started });
    return response;
  } catch (error) {
    const outcome = ["AbortError", "TimeoutError"].includes(error?.name) ? "timeout" : "network-error";
    logMetadata("mini-apps.ai.request", { task, model: settings.model, outcome, durationMs: Date.now() - started });
    throw error;
  }
}

export async function readOpenAIJson(response, task, maxBytes = 512 * 1024, error = new ApiError(502, "AI returned an incomplete result. Try again.")) {
  const data = await readBoundedJson(response.body, maxBytes, error);
  const usage = {};
  for (const name of ["input_tokens", "output_tokens", "total_tokens"]) {
    if (Number.isSafeInteger(data?.usage?.[name]) && data.usage[name] >= 0) usage[name] = data.usage[name];
  }
  if (Object.keys(usage).length) logMetadata("mini-apps.ai.usage", { task, model: taskModels[task]?.model, ...usage });
  return data;
}

export async function structuredModel(env, task, instructions, content, properties) {
  const response = await fetchOpenAIResponse(env, task, {
    instructions, input: [{ role: "user", content }],
    text: { format: { type: "json_schema", name: "sleevenote", strict: true,
      schema: { type: "object", additionalProperties: false, properties, required: Object.keys(properties) } } }
  });
  if (!response.ok) {
    if ([401, 403].includes(response.status)) throw new ApiError(502, "The AI service’s OpenAI key or model access needs checking.");
    if (response.status === 429) throw new ApiError(429, "OpenAI reached a usage limit. Check API credit or retry shortly.");
    throw new ApiError(502, "OpenAI could not finish the scan. Try the same photo again.");
  }
  const data = await readOpenAIJson(response, task);
  const contentItems = Array.isArray(data?.output) ? data.output.flatMap(item => Array.isArray(item?.content) ? item.content : []) : [];
  const outputs = contentItems.filter(item => item?.type === "output_text");
  if (data?.status !== "completed" || contentItems.some(item => item?.type === "refusal") || outputs.length !== 1 || typeof outputs[0].text !== "string") {
    throw new ApiError(422, "Couldn’t read this image. Try a clearer close-up.");
  }
  let result;
  try { result = JSON.parse(outputs[0].text); }
  catch { throw new ApiError(502, "AI returned an incomplete result. Try again."); }
  if (!result || typeof result !== "object" || Array.isArray(result) ||
      Object.keys(result).length !== Object.keys(properties).length ||
      !Object.keys(properties).every(key => typeof result[key] === "string" &&
      (!properties[key].enum || properties[key].enum.includes(result[key])))) {
    throw new ApiError(502, "AI returned an incomplete result. Try again.");
  }
  return result;
}
