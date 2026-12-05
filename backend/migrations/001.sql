
        CREATE TABLE IF NOT EXISTS seat_zones (
            id SERIAL PRIMARY KEY,
            seat_id VARCHAR(50) NOT NULL,
            area VARCHAR(50) NOT NULL,
            zone_data JSONB NOT NULL,
            created_by VARCHAR(100) DEFAULT '',
            status VARCHAR(20) DEFAULT 'draft',
            version INTEGER DEFAULT 1,
            created_at TIMESTAMP DEFAULT NOW(),
            updated_at TIMESTAMP DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_seat_zones_seat_id ON seat_zones(seat_id);

        CREATE TABLE IF NOT EXISTS seat_locks (
            id SERIAL PRIMARY KEY,
            seat_id VARCHAR(50) NOT NULL,
            area VARCHAR(50) NOT NULL,
            item_key VARCHAR(64) NOT NULL,
            user_name VARCHAR(100) NOT NULL,
            client_id VARCHAR(64) NOT NULL,
            locked_at TIMESTAMPTZ DEFAULT NOW(),
            expires_at TIMESTAMPTZ NOT NULL,
            UNIQUE (seat_id, area, item_key)
        );
        CREATE INDEX IF NOT EXISTS idx_seat_locks_seat ON seat_locks(seat_id);
    
ALTER TABLE seat_zones ADD COLUMN IF NOT EXISTS version INTEGER DEFAULT 1;

        CREATE TABLE IF NOT EXISTS app_users (
            id SERIAL PRIMARY KEY,
            username VARCHAR(64) UNIQUE NOT NULL,
            display_name VARCHAR(100) NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL CHECK (role IN ('admin', 'editor')),
            active BOOLEAN NOT NULL DEFAULT true,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS app_sessions (
            token_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
            expires_at TIMESTAMPTZ NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS app_sessions_expiry ON app_sessions(expires_at);
        CREATE TABLE IF NOT EXISTS audit_logs (
            id BIGSERIAL PRIMARY KEY,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            user_id INTEGER,
            username TEXT NOT NULL,
            action TEXT NOT NULL,
            details JSONB NOT NULL DEFAULT '{}',
            zone_id INTEGER,
            seat_id TEXT,
            area TEXT,
            before_data JSONB,
            after_data JSONB
        );
        CREATE INDEX IF NOT EXISTS audit_logs_time ON audit_logs(id DESC);
        CREATE INDEX IF NOT EXISTS audit_logs_zone ON audit_logs(zone_id, id DESC);
        CREATE TABLE IF NOT EXISTS app_backups (
            id BIGSERIAL PRIMARY KEY,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            created_by TEXT NOT NULL,
            label TEXT NOT NULL,
            data JSONB NOT NULL
        );
        CREATE OR REPLACE FUNCTION seat_audit_change() RETURNS trigger AS $$
        DECLARE actor JSONB; old_row JSONB; new_row JSONB; row_data JSONB;
        BEGIN
            actor := COALESCE(NULLIF(current_setting('seat.actor', true), '')::jsonb,
                              '{"username":"system","action":"database"}'::jsonb);
            IF TG_OP <> 'INSERT' THEN old_row := to_jsonb(OLD); END IF;
            IF TG_OP <> 'DELETE' THEN new_row := to_jsonb(NEW); END IF;
            row_data := COALESCE(new_row, old_row);
            INSERT INTO audit_logs (user_id, username, action, details, zone_id, seat_id, area, before_data, after_data)
            VALUES ((actor->>'id')::integer, COALESCE(actor->>'username','system'),
                    'zone.' || lower(TG_OP),
                    jsonb_build_object('request',actor->>'action','ip',actor->>'ip','requestId',actor->>'requestId'),
                    (row_data->>'id')::integer, row_data->>'seat_id', row_data->>'area', old_row, new_row);
            RETURN COALESCE(NEW, OLD);
        END; $$ LANGUAGE plpgsql;
        CREATE OR REPLACE FUNCTION seat_increment_version() RETURNS trigger AS $$
        BEGIN
            NEW.version := GREATEST(COALESCE(NEW.version, 1), COALESCE(OLD.version, 1) + 1);
            RETURN NEW;
        END; $$ LANGUAGE plpgsql;
        DROP TRIGGER IF EXISTS seat_audit ON seat_zones;
        CREATE TRIGGER seat_audit AFTER INSERT OR UPDATE OR DELETE ON seat_zones
            FOR EACH ROW EXECUTE FUNCTION seat_audit_change();
        DROP TRIGGER IF EXISTS seat_version ON seat_zones;
        CREATE TRIGGER seat_version BEFORE UPDATE ON seat_zones
            FOR EACH ROW EXECUTE FUNCTION seat_increment_version();
    