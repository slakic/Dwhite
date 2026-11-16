-- The first-run welcome shows until settings.setup_completed_at exists.
-- Databases already in use (any sticky, or an About me) count as set up, so their owners never see it.
-- A brand-new database has no users yet when this runs, so nothing is inserted.
INSERT OR IGNORE INTO `settings` (user_id, key, value)
SELECT u.id, 'setup_completed_at', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM `users` u
WHERE EXISTS (SELECT 1 FROM `stickies` s WHERE s.user_id = u.id)
   OR EXISTS (SELECT 1 FROM `settings` x WHERE x.user_id = u.id AND x.key = 'about_me' AND x.value <> '');
