// Shared by the Worker and the cookbook. The model identifies purchases;
// amounts and units are quotations from individual sources, never totals.
export const aisles = ["produce", "meat", "dairy", "bread_eggs", "cupboard", "alcohol", "other", "frozen"];
const record = properties => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false
});
export function productsSchema(ids) {
  const part = record({
    id: { type: "string", enum: ids },
    amount: { type: ["string", "null"] },
    unit: { type: "string" }
  });
  return record({ products: { type: "array", items: record({
    name: { type: "string" }, category: { type: "string", enum: aisles },
    parts: { type: "array", items: part }
  }) } });
}

const text = (s,max) => typeof s === "string" && s.length <= max && !/[\u0000-\u001f\u007f<>\u202a-\u202e\u2066-\u2069]/u.test(s);
const fields = (v,keys) => v && typeof v === "object" && !Array.isArray(v) &&
  Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v,key));

export function checkProducts(plan, sources) {
  const allowed = new Map(sources.map(source => [source.id,source]));
  const seen = new Set();
  if (!fields(plan,["products"]) || !Array.isArray(plan.products) || !plan.products.length || plan.products.length > sources.length)
    throw new Error("The shopping result has an invalid product list.");
  for (const product of plan.products) {
    if (!fields(product,["name","category","parts"]) || !text(product.name,160) || !product.name.trim() ||
        !aisles.includes(product.category) || !Array.isArray(product.parts) || !product.parts.length || product.parts.length > sources.length)
      throw new Error("The shopping result contains an invalid product.");
    for (const part of product.parts) {
      if (!fields(part,["id","amount","unit"]) || !allowed.has(part.id) || seen.has(part.id))
        throw new Error("The shopping result repeated or invented an ingredient reference.");
      if (!(part.amount === null || text(part.amount,100)) || !text(part.unit,60) || (!part.amount && part.unit))
        throw new Error("The shopping result contains an invalid measure.");
      const source = allowed.get(part.id);
      if (product.parts.length > 1 && (source.alternative || source.optional))
        throw new Error("The shopping result mixed an optional ingredient or choice into a total.");
      seen.add(part.id);
    }
  }
  if (seen.size !== allowed.size) throw new Error("The shopping result left out an ingredient.");
  return plan;
}
