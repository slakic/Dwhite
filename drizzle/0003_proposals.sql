CREATE TABLE `proposal_batches` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`origin` text NOT NULL,
	`scope_note` text,
	`sources_scanned` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `proposal_batches_user_idx` ON `proposal_batches` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `proposals` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`batch_id` integer NOT NULL,
	`kind` text NOT NULL,
	`target_sticky_id` integer,
	`target_versions` text,
	`payload` text NOT NULL,
	`rationale` text DEFAULT '' NOT NULL,
	`source_refs` text NOT NULL,
	`source_keys` text DEFAULT '' NOT NULL,
	`warnings` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`answer` text,
	`decision_note` text,
	`result_sticky_id` integer,
	`decided_at` text,
	`decided_via` text,
	`delivered_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`batch_id`) REFERENCES `proposal_batches`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `proposals_user_status_idx` ON `proposals` (`user_id`,`status`);--> statement-breakpoint
CREATE INDEX `proposals_batch_idx` ON `proposals` (`batch_id`);--> statement-breakpoint
CREATE TABLE `scan_state` (
	`user_id` integer NOT NULL,
	`source` text NOT NULL,
	`last_scanned_to` text NOT NULL,
	`last_batch_id` integer,
	PRIMARY KEY(`user_id`, `source`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
