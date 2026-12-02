CREATE TABLE `shared_deleted_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`deleted_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `shared_responses` (
	`id` text PRIMARY KEY NOT NULL,
	`schedule_id` text NOT NULL,
	`edit_verifier` text NOT NULL,
	`iv` text NOT NULL,
	`ciphertext` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`schedule_id`) REFERENCES `shared_schedules`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `shared_responses_schedule_idx` ON `shared_responses` (`schedule_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `shared_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`join_verifier` text NOT NULL,
	`delete_verifier` text NOT NULL,
	`form_iv` text NOT NULL,
	`form_ciphertext` text NOT NULL,
	`created_at` text NOT NULL
);
