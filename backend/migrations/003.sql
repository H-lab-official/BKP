CREATE TABLE controller_plans (
    seat_id VARCHAR(50) PRIMARY KEY,
    data JSONB NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    updated_by TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE controller_plan_revisions (
    id VARCHAR(36) PRIMARY KEY,
    seat_id VARCHAR(50) NOT NULL REFERENCES controller_plans(seat_id),
    version INTEGER NOT NULL,
    data JSONB NOT NULL,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    action TEXT NOT NULL,
    restored_from VARCHAR(36),
    UNIQUE (seat_id, version)
);
CREATE INDEX controller_plan_history ON controller_plan_revisions(seat_id, version DESC);
