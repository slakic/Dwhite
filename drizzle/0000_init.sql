CREATE TABLE `activity` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`sticky_id` integer,
	`type` text NOT NULL,
	`data` text,
	`origin` text NOT NULL,
	`proposal_id` integer,
	`at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `activity_user_at_idx` ON `activity` (`user_id`,`at`);--> statement-breakpoint
CREATE TABLE `settings` (
	`user_id` integer NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`user_id`, `key`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `stickies` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`summary` text NOT NULL,
	`details` text DEFAULT '' NOT NULL,
	`urgency` integer DEFAULT 3 NOT NULL,
	`importance` integer DEFAULT 3 NOT NULL,
	`x` real DEFAULT 0 NOT NULL,
	`y` real DEFAULT 0 NOT NULL,
	`project` text,
	`deadline` text,
	`ai_rationale` text,
	`status` text DEFAULT 'open' NOT NULL,
	`merged_into_id` integer,
	`focus_date` text,
	`completed_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`last_touched_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "stickies_summary_len" CHECK(length("stickies"."summary") between 1 and 80),
	CONSTRAINT "stickies_urgency_range" CHECK("stickies"."urgency" between 1 and 5),
	CONSTRAINT "stickies_importance_range" CHECK("stickies"."importance" between 1 and 5)
);
--> statement-breakpoint
CREATE INDEX `stickies_user_status_idx` ON `stickies` (`user_id`,`status`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
