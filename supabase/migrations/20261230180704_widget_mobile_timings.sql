-- DEV-247. Additive schema; apply before deploying new beacon intake.
BEGIN;
ALTER TABLE public.widget_load_timings
  ADD COLUMN IF NOT EXISTS connection_type text,
  ADD COLUMN IF NOT EXISTS screen_width text,
  ADD COLUMN IF NOT EXISTS save_data boolean,
  ADD COLUMN IF NOT EXISTS first_image_ms integer,
  ADD COLUMN IF NOT EXISTS image_failures integer,
  ADD COLUMN IF NOT EXISTS renderer_missing boolean,
  ADD COLUMN IF NOT EXISTS telemetry_version integer NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS public.widget_timing_daily (
  day date NOT NULL, connection_type text NOT NULL, screen_width text NOT NULL,
  telemetry_version integer NOT NULL,
  loads bigint NOT NULL, failures bigint NOT NULL, renderer_missing bigint NOT NULL,
  image_failures bigint NOT NULL, data_slower_200 bigint NOT NULL,
  data_samples bigint NOT NULL, data_ms_sum bigint NOT NULL,
  image_samples bigint NOT NULL, image_ms_sum bigint NOT NULL,
  PRIMARY KEY(day, connection_type, screen_width, telemetry_version)
);
ALTER TABLE public.widget_timing_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.widget_timing_daily FROM anon, authenticated;
GRANT ALL ON public.widget_timing_daily TO service_role;
-- Invoker-only maintenance: aggregate yesterday and one oldest expired day.
-- Rollup and purge are atomic; retries cannot double count. UTC day boundaries.
CREATE OR REPLACE FUNCTION public.maintain_widget_timings() RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE cutoff timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '30 days';
  oldest date; target date;
BEGIN
  IF NOT pg_try_advisory_xact_lock(247246) THEN RETURN; END IF;
  SELECT (min(created_at) AT TIME ZONE 'UTC')::date INTO oldest
    FROM public.widget_load_timings WHERE created_at < cutoff;
  FOR target IN SELECT DISTINCT x FROM unnest(ARRAY[oldest, (now() AT TIME ZONE 'UTC')::date - 1]) AS x WHERE x IS NOT NULL LOOP
    INSERT INTO public.widget_timing_daily
    SELECT target, coalesce(connection_type, 'unknown'), coalesce(screen_width, 'unknown'), telemetry_version,
      count(*), count(*) FILTER (WHERE NOT ok), count(*) FILTER (WHERE renderer_missing),
      coalesce(sum(image_failures),0), count(*) FILTER (WHERE data_ms >= renderer_ms + 200),
      count(data_ms), coalesce(sum(data_ms),0), count(first_image_ms), coalesce(sum(first_image_ms),0)
    FROM public.widget_load_timings
    WHERE created_at >= target::timestamp AT TIME ZONE 'UTC'
      AND created_at < (target + 1)::timestamp AT TIME ZONE 'UTC'
    GROUP BY coalesce(connection_type, 'unknown'), coalesce(screen_width, 'unknown'), telemetry_version
    ON CONFLICT (day, connection_type, screen_width, telemetry_version) DO UPDATE SET
      loads=excluded.loads, failures=excluded.failures, renderer_missing=excluded.renderer_missing,
      image_failures=excluded.image_failures, data_slower_200=excluded.data_slower_200,
      data_samples=excluded.data_samples, data_ms_sum=excluded.data_ms_sum,
      image_samples=excluded.image_samples, image_ms_sum=excluded.image_ms_sum;
    IF target = oldest THEN
      DELETE FROM public.widget_load_timings
      WHERE created_at >= target::timestamp AT TIME ZONE 'UTC'
        AND created_at < (target + 1)::timestamp AT TIME ZONE 'UTC' AND created_at < cutoff;
    END IF;
  END LOOP;
  DELETE FROM public.widget_timing_daily WHERE day < (now() AT TIME ZONE 'UTC')::date - interval '13 months';
END $$;
REVOKE ALL ON FUNCTION public.maintain_widget_timings() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.maintain_widget_timings() TO service_role;
-- Scheduling is a separate approved production step, after rollup verification.
COMMIT;
