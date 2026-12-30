-- Run only against an empty isolated PostgreSQL database with both migrations applied.
BEGIN;
INSERT INTO public.widget_load_timings (created_at,widget_id,host,data_ms,renderer_ms,ok,first_image_ms,image_failures,connection_type,screen_width,telemetry_version)
VALUES (now()-interval '40 days','00000000-0000-4000-8000-000000000001','fixture.example',500,100,true,800,1,'3g','small',2),
(now()-interval '1 day','00000000-0000-4000-8000-000000000001','fixture.example',200,100,true,400,0,'4g','small',2);
SELECT public.maintain_widget_timings();
SELECT public.maintain_widget_timings();
DO $$ BEGIN
  IF (SELECT count(*) FROM public.widget_load_timings) <> 1 THEN RAISE EXCEPTION 'Retention failed'; END IF;
  IF (SELECT sum(loads) FROM public.widget_timing_daily) <> 2 THEN RAISE EXCEPTION 'Rollup lost or double-counted data'; END IF;
  IF (SELECT sum(data_slower_200) FROM public.widget_timing_daily) <> 1 THEN RAISE EXCEPTION 'Delay metric incorrect'; END IF;
  IF has_function_privilege('anon','public.maintain_widget_timings()','execute') THEN RAISE EXCEPTION 'Public purge access'; END IF;
  IF has_table_privilege('authenticated','public.widget_timing_daily','select') THEN RAISE EXCEPTION 'Public timing access'; END IF;
END $$;
ROLLBACK;
