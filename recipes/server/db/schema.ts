import { sql } from "drizzle-orm";
import { check, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Schema only. The first API request seeds the supplied recipe in a transaction.
export const cookbookMeta = sqliteTable("cookbook_meta", {
  id: integer("id").primaryKey(),
  revision: integer("revision").notNull(),
  mutationId: text("mutation_id").notNull(),
}, table => [
  check("cookbook_singleton", sql`${table.id} = 1`),
  check("cookbook_revision_positive", sql`${table.revision} >= 1`),
]);

export const recipes = sqliteTable("recipes", {
  id: text("id").primaryKey(),
  detailsJson: text("details_json").notNull(),
  ingredientsJson: text("ingredients_json").notNull(),
  stepsJson: text("steps_json").notNull(),
  notesJson: text("notes_json").notNull(),
  updatedAt: text("updated_at").notNull(),
  byteSize: integer("byte_size").notNull(),
}, table => [
  check("recipe_size_valid", sql`${table.byteSize} > 0 AND ${table.byteSize} <= 1500000`),
]);
