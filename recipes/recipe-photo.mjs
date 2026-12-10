export async function generateRecipePhoto(recipe, signal) {
  const body = {
    title: recipe.title.trim(),
    ingredients: recipe.ingredients.map(group => [group.title, ...group.items].filter(Boolean).join("\n")).join("\n\n"),
    steps: recipe.steps.map((step, i) => (i + 1) + ". " + RecipeModel.stepRuns(step).map(run => run.text).join("")).join("\n"),
    tags: recipe.tags.join(", "),
    notes: recipe.notes || "", servings: recipe.servings || "", totalTime: recipe.totalTime || ""
  };
  if (!body.title) throw new Error("Enter a recipe name first.");
  const response = await MiniAppsConnection.request("/recipes/photo", { body, signal, timeoutMs: 120000 });
  if ([401, 403].includes(response.status)) throw Object.assign(new Error("Check your Mini Apps AI connection to generate a photo."), { code: "AI_CONNECTION" });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const message = typeof error?.error === "string" && error.error.length < 240 && error.error;
    throw new Error(message || "AI couldn’t generate a photo. Try again.");
  }
  const { jpeg } = await response.json();
  if (typeof jpeg !== "string" || !jpeg.startsWith("/9j/")) throw new Error("AI returned an unreadable photo. Try again.");
  const bytes = Uint8Array.from(atob(jpeg), char => char.charCodeAt(0));
  return new Blob([bytes], { type: "image/jpeg" });
}
