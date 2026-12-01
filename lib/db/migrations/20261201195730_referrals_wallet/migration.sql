CREATE TABLE `referral_codes` (
	`id` int AUTO_INCREMENT PRIMARY KEY,
	`customer_id` int NOT NULL,
	`code` varchar(32) NOT NULL,
	`reward_type` varchar(10) NOT NULL DEFAULT 'percent',
	`reward_value` decimal(12,2) NOT NULL DEFAULT (0),
	`is_active` tinyint NOT NULL DEFAULT 1,
	`created_by` varchar(100),
	`created_at` datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP),
	`updated_at` datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP),
	CONSTRAINT `customer_id_unique` UNIQUE INDEX(`customer_id`),
	CONSTRAINT `code_unique` UNIQUE INDEX(`code`)
);
--> statement-breakpoint
CREATE TABLE `wallet_transactions` (
	`id` int AUTO_INCREMENT PRIMARY KEY,
	`customer_id` int NOT NULL,
	`kind` varchar(30) NOT NULL,
	`amount` int NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'available',
	`booking_id` int,
	`referral_code_id` int,
	`description` varchar(255),
	`created_by` varchar(100),
	`created_at` datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP),
	`updated_at` datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP),
	CONSTRAINT `wallet_tx_kind_booking` UNIQUE INDEX(`kind`,`booking_id`)
);
--> statement-breakpoint
ALTER TABLE `bookings` ADD `referral_code_id` int;--> statement-breakpoint
ALTER TABLE `bookings` ADD `wallet_applied` int DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_referral_codes_active` ON `referral_codes` (`is_active`);--> statement-breakpoint
CREATE INDEX `idx_wallet_tx_customer` ON `wallet_transactions` (`customer_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_wallet_tx_code` ON `wallet_transactions` (`referral_code_id`);