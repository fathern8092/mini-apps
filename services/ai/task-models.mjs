// Task-level settings are independent. A shopping-list model change must not
// change image recognition or researched album recommendations.
const definitions = {
  "sleevenote.scan": { model: "gpt-6.1-terra", reasoning: { effort: "low" }, max_output_tokens: 2048, timeoutMs: 35000 },
  "sleevenote.album-plan": { model: "gpt-4.1-mini", max_output_tokens: 650, timeoutMs: 35000 },
  "sleevenote.album-choose": { model: "gpt-6.1-sol", service_tier: "ultrafast", reasoning: { effort: "low" }, max_output_tokens: 2048, timeoutMs: 35000 },
  "sleevenote.about": { model: "gpt-6.1-terra", reasoning: { effort: "low" }, max_output_tokens: 2048, timeoutMs: 45000 },
  "sleevenote.taste-research": { model: "gpt-6.1-terra", reasoning: { effort: "low" }, max_output_tokens: 2048, timeoutMs: 45000 },
  "sleevenote.taste-verdict": { model: "gpt-6.1-terra", reasoning: { effort: "low" }, max_output_tokens: 2048, timeoutMs: 35000 },
  "kart-klub.scan": { model: "gpt-6.1-terra", reasoning: { effort: "medium" }, max_output_tokens: 4096, timeoutMs: 80000 },
  "recipes.shopping-list": { model: "gpt-6-luna", reasoning: { effort: "none" }, max_output_tokens: 10000, timeoutMs: 35000 },
  "recipes.meal-plan": { model: "gpt-6-luna", reasoning: { effort: "none" }, max_output_tokens: 8000, timeoutMs: 45000 },
  "recipes.photo": { endpoint: "images/generations", model: "gpt-image-2.6-sunburst", size: "1024x1024", quality: "medium", output_format: "jpeg", output_compression: 80, n: 1, timeoutMs: 105000 },
  "recipes.edit": { model: "gpt-6-luna", reasoning: { effort: "none" }, max_output_tokens: 10000, timeoutMs: 45000 },
  "recipes.parse": { model: "gpt-6-luna", reasoning: { effort: "none" }, max_output_tokens: 10000, timeoutMs: 45000 }
};

for (const settings of Object.values(definitions)) {
  if (settings.reasoning) Object.freeze(settings.reasoning);
  Object.freeze(settings);
}
export const taskModels = Object.freeze(definitions);
