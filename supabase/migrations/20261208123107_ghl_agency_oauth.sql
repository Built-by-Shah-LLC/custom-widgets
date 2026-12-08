BEGIN;

-- Serialize repeat deployment attempts; reapplying this additive migration keeps data.
SELECT pg_advisory_xact_lock(78210002);

-- These tables are API-accessible only to the server service role. No browser policies.
CREATE TABLE IF NOT EXISTS public.ghl_oauth_states (
  state_hash text PRIMARY KEY,
  browser_hash text NOT NULL,
  user_id uuid NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS ghl_oauth_states_expiry ON public.ghl_oauth_states (expires_at);

CREATE TABLE IF NOT EXISTS public.ghl_agency_connection (
  singleton integer PRIMARY KEY DEFAULT 1 CHECK (singleton = 1),
  connection_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  app_id text NOT NULL,
  company_id text NOT NULL,
  encrypted_tokens text NOT NULL,
  expires_at timestamptz NOT NULL,
  scopes text[] NOT NULL,
  status text NOT NULL CHECK (status IN ('connected', 'refreshing', 'reconnect_required', 'revoked')),
  refresh_started_at timestamptz,
  connected_at timestamptz NOT NULL DEFAULT now(),
  connected_by uuid NOT NULL,
  last_synced_at timestamptz,
  last_event_at timestamptz NOT NULL DEFAULT now(),
  needs_sync boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS public.ghl_locations (
  location_id text PRIMARY KEY,
  connection_id uuid NOT NULL REFERENCES public.ghl_agency_connection(connection_id) ON DELETE CASCADE,
  name text NOT NULL,
  status text NOT NULL CHECK (status IN ('installed', 'pending', 'uninstalled')),
  last_event_at timestamptz NOT NULL DEFAULT '-infinity'
);
CREATE INDEX IF NOT EXISTS ghl_locations_connection ON public.ghl_locations(connection_id);

CREATE TABLE IF NOT EXISTS public.ghl_install_events (
  webhook_id text PRIMARY KEY,
  event_type text NOT NULL,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ghl_oauth_states', 'ghl_agency_connection', 'ghl_locations', 'ghl_install_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', name);
  END LOOP;
END $$;

-- Serialize first connection/reconnection, preserving the agency identity.
CREATE OR REPLACE FUNCTION public.ghl_save_connection(p_app text, p_company text, p_tokens text,
  p_expires timestamptz, p_scopes text[], p_user uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE old public.ghl_agency_connection; new_id uuid := gen_random_uuid();
BEGIN
  PERFORM pg_advisory_xact_lock(78210001);
  SELECT * INTO old FROM public.ghl_agency_connection WHERE singleton = 1 FOR UPDATE;
  IF FOUND AND (old.company_id <> p_company OR old.app_id <> p_app) THEN
    RAISE EXCEPTION 'agency_mismatch';
  END IF;
  DELETE FROM public.ghl_agency_connection WHERE singleton = 1;
  INSERT INTO public.ghl_agency_connection
    (connection_id, app_id, company_id, encrypted_tokens, expires_at, scopes, status, connected_by)
    VALUES (new_id, p_app, p_company, p_tokens, p_expires, p_scopes, 'connected', p_user);
  RETURN new_id;
END $$;

-- Apply only a complete authoritative list, without overwriting newer webhook events.
CREATE OR REPLACE FUNCTION public.ghl_sync_locations(p_connection uuid, p_started timestamptz, p_locations jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE current_row public.ghl_agency_connection; item jsonb;
BEGIN
  SELECT * INTO current_row FROM public.ghl_agency_connection
    WHERE connection_id = p_connection FOR UPDATE;
  IF NOT FOUND OR current_row.status NOT IN ('connected', 'refreshing') THEN RETURN false; END IF;
  IF current_row.last_synced_at > p_started THEN RETURN true; END IF;
  UPDATE public.ghl_locations SET status = 'uninstalled'
    WHERE connection_id = p_connection AND last_event_at <= p_started;
  FOR item IN SELECT * FROM jsonb_array_elements(p_locations) LOOP
    INSERT INTO public.ghl_locations(location_id, connection_id, name, status)
      VALUES (item->>'id', p_connection, item->>'name', 'installed')
    ON CONFLICT (location_id) DO UPDATE SET name = EXCLUDED.name, status = 'installed'
      WHERE public.ghl_locations.connection_id = p_connection AND public.ghl_locations.last_event_at <= p_started;
  END LOOP;
  UPDATE public.ghl_agency_connection SET last_synced_at = p_started,
    needs_sync = last_event_at > p_started WHERE connection_id = p_connection;
  RETURN true;
END $$;

-- Signed lifecycle events are deduplicated and applied atomically; no raw payload is retained.
CREATE OR REPLACE FUNCTION public.ghl_install_event(p_id text, p_type text, p_app text, p_company text,
  p_location text, p_time timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE current_row public.ghl_agency_connection;
BEGIN
  SELECT * INTO current_row FROM public.ghl_agency_connection WHERE singleton = 1 FOR UPDATE;
  IF NOT FOUND OR current_row.app_id <> p_app
    OR (p_company IS NOT NULL AND current_row.company_id <> p_company)
    OR (p_company IS NULL AND p_location IS NULL)
    OR p_time < current_row.connected_at THEN RETURN false; END IF;
  IF p_type NOT IN ('INSTALL', 'UNINSTALL') THEN RETURN false; END IF;
  p_time := coalesce(p_time, now());
  IF p_id IS NOT NULL THEN
    INSERT INTO public.ghl_install_events(webhook_id, event_type, occurred_at) VALUES (p_id, p_type, p_time)
      ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  IF p_location IS NULL THEN
    -- A later location event cannot cancel an agency-wide revocation.
    IF p_type = 'UNINSTALL' THEN
      UPDATE public.ghl_agency_connection SET status = 'revoked', encrypted_tokens = '',
        revision = gen_random_uuid(), last_event_at = p_time WHERE singleton = 1;
      UPDATE public.ghl_locations SET status = 'uninstalled' WHERE connection_id = current_row.connection_id;
    END IF;
    RETURN true;
  END IF;
  IF current_row.status = 'revoked' THEN RETURN false; END IF;
  IF p_company IS NULL AND NOT EXISTS (SELECT 1 FROM public.ghl_locations
      WHERE location_id = p_location AND connection_id = current_row.connection_id) THEN
    -- Unknown future location: reconcile the agency list before associating it.
    UPDATE public.ghl_agency_connection SET needs_sync = true,
      last_event_at = greatest(last_event_at, p_time) WHERE singleton = 1;
    RETURN true;
  END IF;
  INSERT INTO public.ghl_locations(location_id, connection_id, name, status, last_event_at)
    VALUES (p_location, current_row.connection_id, p_location,
      CASE WHEN p_type = 'INSTALL' THEN 'pending' ELSE 'uninstalled' END, p_time)
    ON CONFLICT (location_id) DO UPDATE SET status = EXCLUDED.status, last_event_at = p_time
      WHERE public.ghl_locations.connection_id = current_row.connection_id AND public.ghl_locations.last_event_at < p_time;
  UPDATE public.ghl_agency_connection SET needs_sync = true,
    last_event_at = greatest(last_event_at, p_time) WHERE singleton = 1;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.ghl_save_connection(text,text,text,timestamptz,text[],uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ghl_sync_locations(uuid,timestamptz,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ghl_install_event(text,text,text,text,text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ghl_save_connection(text,text,text,timestamptz,text[],uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.ghl_sync_locations(uuid,timestamptz,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.ghl_install_event(text,text,text,text,text,timestamptz) TO service_role;

COMMIT;
