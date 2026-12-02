CREATE TABLE `responses` (
	`id` text PRIMARY KEY NOT NULL,
	`schedule_id` text NOT NULL,
	`form_version` integer NOT NULL,
	`respondent_mldsa_pk` text NOT NULL,
	`respondent_ed25519_pk` text NOT NULL,
	`key_commitment` text NOT NULL,
	`iv` text NOT NULL,
	`ciphertext` text NOT NULL,
	`kem_ciphertext` text NOT NULL,
	`wrap_iv` text NOT NULL,
	`wrapped_key` text NOT NULL,
	`signature` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`schedule_id`,`form_version`) REFERENCES `schedules`(`id`,`form_version`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `responses_schedule_idx` ON `responses` (`schedule_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`join_verifier` text NOT NULL,
	`organizer_xwing_pk` text NOT NULL,
	`organizer_mldsa_pk` text NOT NULL,
	`organizer_ed25519_pk` text NOT NULL,
	`form_version` integer NOT NULL,
	`form_iv` text NOT NULL,
	`form_ciphertext` text NOT NULL,
	`form_signature` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `schedules_id_version_uidx` ON `schedules` (`id`,`form_version`);