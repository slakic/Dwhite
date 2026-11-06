CREATE TABLE `source_refs` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`sticky_id` integer NOT NULL,
	`source` text NOT NULL,
	`source_key` text NOT NULL,
	`url` text,
	`title` text DEFAULT '' NOT NULL,
	`excerpt` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sticky_id`) REFERENCES `stickies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `source_refs_user_key_idx` ON `source_refs` (`user_id`,`source_key`);--> statement-breakpoint
CREATE INDEX `source_refs_sticky_idx` ON `source_refs` (`sticky_id`);