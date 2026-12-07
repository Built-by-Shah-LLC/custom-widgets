BEGIN;

-- Internal worker state is intentionally outside the Data API's public schema.
CREATE SCHEMA IF NOT EXISTS review_refresh;
REVOKE ALL ON SCHEMA review_refresh FROM PUBLIC, anon, authenticated;

CREATE TABLE review_refresh.schedule (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  next_cycle_at timestamptz NOT NULL DEFAULT now(),
  account_remaining bigint,
  account_checked_at timestamptz
);
INSERT INTO review_refresh.schedule DEFAULT VALUES;

CREATE TABLE review_refresh.runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  heartbeat_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'completed_with_errors')),
  pause_reason text,
  credit_limit integer NOT NULL CHECK (credit_limit BETWEEN 10 AND 50000)
);
CREATE UNIQUE INDEX one_active_refresh ON review_refresh.runs ((status)) WHERE status = 'running';

CREATE TABLE review_refresh.jobs (
  run_id uuid NOT NULL REFERENCES review_refresh.runs ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES public.businesses ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'complete', 'partial', 'failed')),
  sort_pass integer NOT NULL DEFAULT 0 CHECK (sort_pass BETWEEN 0 AND 1),
  cursor text,
  visited_cursors jsonb NOT NULL DEFAULT '[]',
  pending_page jsonb,
  terminal_status text CHECK (terminal_status IN ('complete', 'partial')),
  lease_owner uuid,
  lease_until timestamptz,
  target integer CHECK (target >= 0),
  metadata jsonb NOT NULL DEFAULT '{}',
  pages integer NOT NULL DEFAULT 0,
  stagnant_pages integer NOT NULL DEFAULT 0,
  failures integer NOT NULL DEFAULT 0,
  image_failures integer NOT NULL DEFAULT 0,
  error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY (run_id, business_id)
);

CREATE TABLE review_refresh.seen_reviews (
  run_id uuid NOT NULL,
  business_id uuid NOT NULL,
  review_id text NOT NULL,
  PRIMARY KEY (run_id, business_id, review_id),
  FOREIGN KEY (run_id, business_id) REFERENCES review_refresh.jobs ON DELETE CASCADE
);

-- Reserve before the HTTP request: a crash must not erase credit consumption.
CREATE TABLE review_refresh.requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES review_refresh.runs,
  business_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  credits integer NOT NULL DEFAULT 10 CHECK (credits >= 0),
  http_status integer,
  remaining_credits bigint
);
CREATE INDEX refresh_requests_created ON review_refresh.requests (created_at);
CREATE INDEX refresh_requests_run ON review_refresh.requests (run_id);

ALTER TABLE review_refresh.schedule ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_refresh.runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_refresh.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_refresh.seen_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_refresh.requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA review_refresh FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA review_refresh FROM PUBLIC, anon, authenticated;

COMMIT;
