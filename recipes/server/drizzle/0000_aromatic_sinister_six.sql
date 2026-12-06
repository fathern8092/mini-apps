CREATE TABLE `cookbook_meta` (
	`id` integer PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`mutation_id` text NOT NULL,
	CONSTRAINT "cookbook_singleton" CHECK("cookbook_meta"."id" = 1),
	CONSTRAINT "cookbook_revision_positive" CHECK("cookbook_meta"."revision" >= 1)
);
--> statement-breakpoint
CREATE TABLE `recipes` (
	`id` text PRIMARY KEY NOT NULL,
	`details_json` text NOT NULL,
	`ingredients_json` text NOT NULL,
	`steps_json` text NOT NULL,
	`notes_json` text NOT NULL,
	`updated_at` text NOT NULL,
	`byte_size` integer NOT NULL,
	CONSTRAINT "recipe_size_valid" CHECK("recipes"."byte_size" > 0 AND "recipes"."byte_size" <= 1500000)
);
