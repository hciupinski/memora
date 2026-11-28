-- Identifiers are never recycled, including after deletion or event retention.
CREATE TABLE IF NOT EXISTS surface_ids (id text PRIMARY KEY);
INSERT INTO surface_ids(id) SELECT id FROM surfaces ON CONFLICT DO NOTHING;
INSERT INTO surface_ids(id) SELECT DISTINCT surface_id FROM events ON CONFLICT DO NOTHING;
