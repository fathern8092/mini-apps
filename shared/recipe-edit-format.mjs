// Wire format shared by the recipe editor and its Worker. Null in a proposal means keep the original.
const text = (maxLength, minLength = 0) => ({ type: "string", minLength, maxLength });
const list = (items, maxItems) => ({ type: "array", items, maxItems });
const object = properties => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

const fields = {
  title: text(240, 1), servings: text(100), totalTime: text(100), tags: list(text(100, 1), 100),
  ingredients: list(object({ title: text(240), items: list(text(1000, 1), 150) }), 60),
  steps: list(object({ text: text(4000, 1), boldFirstLine: { type: "boolean" } }), 150),
  notes: text(12000)
};
export const editFields = Object.keys(fields);
export const inputSchema = object({ instruction: text(2000, 1), recipe: object(fields) });
export const proposalSchema = object(Object.fromEntries(editFields.map(key =>
  [key, { anyOf: [fields[key], { type: "null" }] }])));

// Installed clients still use the original first-line format.
const richFields = { ...fields, steps: list(object({
  runs: list(object({ text: text(4000), bold: { type: "boolean" }, italic: { type: "boolean" } }), 500)
}), 150) };
export const richInputSchema = object({ richSteps: { type: "boolean" }, instruction: text(2000, 1), recipe: object(richFields) });
export const richProposalSchema = object(Object.fromEntries(editFields.map(key =>
  [key, { anyOf: [richFields[key], { type: "null" }] }])));

// Only the schema constructs above are used. Validate model responses at both boundaries.
export function matches(value, schema) {
  if (schema.anyOf) return schema.anyOf.some(option => matches(value, option));
  switch (schema.type) {
    case "null": return value === null;
    case "boolean": return typeof value === "boolean";
    case "integer": return Number.isSafeInteger(value) && value >= schema.minimum;
    case "string": return typeof value === "string" && value.length <= schema.maxLength &&
      value.trim().length >= schema.minLength && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
    case "array": return Array.isArray(value) && value.length <= schema.maxItems && value.every(item => matches(item, schema.items));
    case "object": return value !== null && typeof value === "object" && !Array.isArray(value) &&
      Object.keys(value).length === schema.required.length &&
      schema.required.every(key => Object.hasOwn(value, key) && matches(value[key], schema.properties[key]));
    default: return false;
  }
}
