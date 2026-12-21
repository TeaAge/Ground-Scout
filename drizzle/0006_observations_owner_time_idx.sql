CREATE INDEX IF NOT EXISTS `idx_observations_owner_time` ON `market_observations` (`owner_id`,`observed_at`);
