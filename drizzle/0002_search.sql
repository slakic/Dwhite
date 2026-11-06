-- Full-text index over stickies for archive search. rowid = stickies.id.
-- Maintained by application code (src/domain/search.ts), not triggers, because it
-- also indexes source titles from source_refs.
CREATE VIRTUAL TABLE `sticky_search` USING fts5(
	summary, details, project, sources,
	tokenize = 'unicode61 remove_diacritics 2'
);
--> statement-breakpoint
INSERT INTO `sticky_search` (rowid, summary, details, project, sources)
SELECT s.id, s.summary, s.details, coalesce(s.project, ''),
	coalesce((SELECT group_concat(r.title, ' ') FROM source_refs r WHERE r.sticky_id = s.id), '')
FROM stickies s;
