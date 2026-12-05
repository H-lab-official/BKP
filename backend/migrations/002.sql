CREATE UNIQUE INDEX IF NOT EXISTS seat_zones_unique_area ON seat_zones (seat_id, UPPER(area));
CREATE SEQUENCE IF NOT EXISTS seat_revision_seq;
SELECT setval('seat_revision_seq',
    GREATEST(COALESCE((SELECT MAX(version) FROM seat_zones), 0), 1),
    COALESCE((SELECT MAX(version) > 0 FROM seat_zones), false));
CREATE OR REPLACE FUNCTION seat_increment_version() RETURNS trigger AS $$
BEGIN
    -- A database-wide revision never rewinds, even after restoring an empty workspace.
    NEW.version := nextval('seat_revision_seq');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS seat_version ON seat_zones;
CREATE TRIGGER seat_version BEFORE INSERT OR UPDATE ON seat_zones
    FOR EACH ROW EXECUTE FUNCTION seat_increment_version();
