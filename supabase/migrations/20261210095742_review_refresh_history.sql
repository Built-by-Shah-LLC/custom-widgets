BEGIN;

ALTER TABLE public.businesses ADD COLUMN reviews_last_attempted_at timestamptz;
UPDATE public.businesses SET reviews_last_attempted_at=reviews_last_synced_at;
-- Older partial timestamps meant 'attempted', not 'successful'. Recover only
-- successes supported by the durable worker history; do not invent a date.
UPDATE public.businesses b SET reviews_last_synced_at=(
  SELECT max(j.completed_at) FROM review_refresh.jobs j
  WHERE j.business_id=b.id AND j.status='complete'
) WHERE b.review_sync_status='partial';

ALTER TABLE review_refresh.runs
  ADD COLUMN source text NOT NULL DEFAULT 'scheduled' CHECK(source IN ('scheduled','manual')),
  ADD COLUMN requested_by uuid,
  ADD COLUMN worker_started_at timestamptz,
  ADD COLUMN dispatch_token uuid,
  ADD COLUMN dispatch_at timestamptz,
  ADD COLUMN dispatch_error text;
UPDATE review_refresh.runs SET worker_started_at=started_at;
ALTER TABLE review_refresh.jobs ADD COLUMN business_name text NOT NULL DEFAULT '', ADD COLUMN started_at timestamptz;
UPDATE review_refresh.jobs j SET business_name=b.name FROM public.businesses b WHERE b.id=j.business_id;
ALTER TABLE review_refresh.jobs DROP CONSTRAINT jobs_business_id_fkey;
-- Preserve historical results when a business is removed. Workers explicitly
-- terminate pending jobs whose business has since been deleted.
CREATE INDEX refresh_runs_page ON review_refresh.runs(started_at DESC,id DESC);
CREATE INDEX refresh_jobs_page ON review_refresh.jobs(run_id,business_name,business_id);

CREATE TABLE review_refresh.executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES review_refresh.runs(id),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK(status IN ('running','completed','failed')),
  github_run_id text,
  github_attempt integer,
  trigger text NOT NULL DEFAULT 'local'
);
ALTER TABLE review_refresh.executions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON review_refresh.executions FROM PUBLIC,anon,authenticated;

CREATE VIEW review_refresh.run_summaries WITH(security_invoker=true) AS
SELECT r.id,r.started_at,r.finished_at,r.heartbeat_at,r.source,r.worker_started_at,r.pause_reason,r.dispatch_error,
 CASE WHEN r.status='running' AND r.pause_reason IS NOT NULL THEN 'paused'
      WHEN r.status='running' AND r.worker_started_at IS NULL THEN 'queued' ELSE r.status END AS status,
 (SELECT count(*)::int FROM review_refresh.jobs j WHERE j.run_id=r.id) AS businesses,
 (SELECT count(*)::int FROM review_refresh.jobs j WHERE j.run_id=r.id AND j.status='complete' AND j.image_failures=0) AS successful,
 (SELECT count(*)::int FROM review_refresh.jobs j WHERE j.run_id=r.id AND j.status='complete' AND j.image_failures>0) AS warnings,
 (SELECT count(*)::int FROM review_refresh.jobs j WHERE j.run_id=r.id AND j.status='partial') AS partial,
 (SELECT count(*)::int FROM review_refresh.jobs j WHERE j.run_id=r.id AND j.status='failed') AS failed,
 (SELECT count(*)::int FROM review_refresh.jobs j WHERE j.run_id=r.id AND j.status='pending') AS pending,
 (SELECT count(*)::int FROM review_refresh.seen_reviews s WHERE s.run_id=r.id) AS fetched,
 (SELECT coalesce(sum(j.image_failures),0)::int FROM review_refresh.jobs j WHERE j.run_id=r.id) AS image_failures,
 (SELECT coalesce(sum(q.credits),0)::int FROM review_refresh.requests q WHERE q.run_id=r.id) AS credits
FROM review_refresh.runs r;

CREATE VIEW review_refresh.job_summaries WITH(security_invoker=true) AS
SELECT j.run_id,j.business_id AS id,j.business_name,j.status,j.target,j.pages,j.image_failures,j.error,
 j.started_at,j.completed_at,j.updated_at,
 CASE WHEN j.status='complete' AND j.image_failures>0 THEN 'warnings' ELSE j.status END AS outcome,
 (SELECT count(*)::int FROM review_refresh.seen_reviews s WHERE s.run_id=j.run_id AND s.business_id=j.business_id) AS fetched,
 (SELECT coalesce(sum(q.credits),0)::int FROM review_refresh.requests q WHERE q.run_id=j.run_id AND q.business_id=j.business_id) AS credits,
 (SELECT coalesce(jsonb_agg(jsonb_build_object('id',w.id,'name',w.name,'type',w.widget_type) ORDER BY w.id),'[]'::jsonb)
  FROM public.widgets w WHERE w.business_id=j.business_id AND w.widget_type IN ('google_reviews','google_reviews_carousel')) AS widgets
FROM review_refresh.jobs j;

-- Called only by authenticated admin server routes using the service key.
-- SECURITY INVOKER preserves the caller's permissions; private schema stays
-- outside the Data API. No public/anon/authenticated execute privileges.
GRANT USAGE ON SCHEMA review_refresh TO service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA review_refresh TO service_role;
GRANT INSERT,UPDATE ON review_refresh.runs TO service_role;
GRANT INSERT ON review_refresh.jobs TO service_role;
GRANT UPDATE ON review_refresh.schedule TO service_role;

CREATE FUNCTION public.review_refresh_history(p_run_id uuid DEFAULT NULL,p_search text DEFAULT '',p_status text DEFAULT '',
 p_source text DEFAULT '',p_from timestamptz DEFAULT NULL,p_to timestamptz DEFAULT NULL,p_cursor jsonb DEFAULT NULL,p_limit integer DEFAULT 25)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE items jsonb; last_row jsonb; next_cursor jsonb; metadata jsonb; size integer:=greatest(1,least(p_limit,100));
BEGIN
 IF p_run_id IS NULL THEN
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.started_at DESC,t.id DESC),'[]'::jsonb) INTO items FROM (
   SELECT r.* FROM review_refresh.run_summaries r
   WHERE (p_status='' OR r.status=p_status) AND (p_source='' OR r.source=p_source)
   AND (p_from IS NULL OR r.started_at>=p_from) AND (p_to IS NULL OR r.started_at<p_to)
   AND (p_search='' OR strpos(r.id::text,lower(p_search))>0 OR EXISTS(
     SELECT 1 FROM review_refresh.jobs j WHERE j.run_id=r.id AND strpos(lower(j.business_name),lower(p_search))>0))
   AND (p_cursor IS NULL OR (r.started_at,r.id)<((p_cursor->>'at')::timestamptz,(p_cursor->>'id')::uuid))
   ORDER BY r.started_at DESC,r.id DESC LIMIT size+1
  ) t;
  metadata:=jsonb_build_object('next_cycle_at',(SELECT next_cycle_at FROM review_refresh.schedule),
   'active',(SELECT to_jsonb(r) FROM review_refresh.run_summaries r WHERE r.status IN ('running','queued','paused') LIMIT 1));
 ELSE
  SELECT to_jsonb(r) INTO metadata FROM review_refresh.run_summaries r WHERE r.id=p_run_id;
  IF metadata IS NULL THEN RETURN NULL; END IF;
  metadata:=jsonb_build_object('run',metadata,'executions',(SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.started_at DESC),'[]'::jsonb)
    FROM (SELECT id,started_at,finished_at,status,github_run_id,github_attempt,trigger FROM review_refresh.executions WHERE run_id=p_run_id ORDER BY started_at DESC LIMIT 100) e));
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.business_name,t.id),'[]'::jsonb) INTO items FROM (
   SELECT j.* FROM review_refresh.job_summaries j WHERE j.run_id=p_run_id
   AND (p_search='' OR strpos(lower(j.business_name),lower(p_search))>0)
   AND (p_status='' OR j.outcome=p_status)
   AND (p_cursor IS NULL OR (j.business_name,j.id)>((p_cursor->>'name'),(p_cursor->>'id')::uuid))
   ORDER BY j.business_name,j.id LIMIT size+1
  ) t;
 END IF;
 IF jsonb_array_length(items)>size THEN
  items:=items-size;
  last_row:=items->(size-1);
  next_cursor:=CASE WHEN p_run_id IS NULL THEN jsonb_build_object('at',last_row->>'started_at','id',last_row->>'id')
    ELSE jsonb_build_object('name',last_row->>'business_name','id',last_row->>'id') END;
 END IF;
 RETURN jsonb_build_object('items',items,'next_cursor',next_cursor,'meta',metadata);
END $$;

CREATE FUNCTION public.review_refresh_request(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE r review_refresh.runs; token uuid:=gen_random_uuid(); reused boolean:=true;
BEGIN
 PERFORM 1 FROM review_refresh.schedule FOR UPDATE;
 SELECT * INTO r FROM review_refresh.runs WHERE status='running';
 IF r.id IS NULL THEN
  -- Prevent accidental repeat cycles from replayed POSTs after a fast finish.
  IF EXISTS(SELECT 1 FROM review_refresh.runs WHERE source='manual' AND started_at>now()-interval '5 minutes') THEN
   RETURN jsonb_build_object('limited',true);
  END IF;
  INSERT INTO review_refresh.runs(credit_limit,source,requested_by) VALUES(50000,'manual',p_actor) RETURNING * INTO r;
  INSERT INTO review_refresh.jobs(run_id,business_id,business_name,target)
   SELECT r.id,id,name,least(coalesce(total_reviews,500),500) FROM public.businesses;
  UPDATE review_refresh.schedule SET next_cycle_at=r.started_at+interval '10 days';
  reused:=false;
 END IF;
 IF (r.worker_started_at IS NOT NULL AND r.heartbeat_at>now()-interval '3 minutes' AND r.pause_reason IS NULL)
    OR r.dispatch_at>now()-interval '1 minute' THEN
  RETURN jsonb_build_object('run_id',r.id,'should_dispatch',false,'existing',true);
 END IF;
 UPDATE review_refresh.runs SET dispatch_token=token,dispatch_at=now(),dispatch_error=NULL WHERE id=r.id;
 RETURN jsonb_build_object('run_id',r.id,'dispatch_token',token,'should_dispatch',true,'existing',reused);
END $$;

CREATE FUNCTION public.review_refresh_dispatch_result(p_run_id uuid,p_token uuid,p_error text DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 UPDATE review_refresh.runs SET dispatch_error=p_error WHERE id=p_run_id AND dispatch_token=p_token;
$$;

REVOKE ALL ON FUNCTION public.review_refresh_history(uuid,text,text,text,timestamptz,timestamptz,jsonb,integer) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.review_refresh_request(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.review_refresh_dispatch_result(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.review_refresh_history(uuid,text,text,text,timestamptz,timestamptz,jsonb,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.review_refresh_request(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.review_refresh_dispatch_result(uuid,uuid,text) TO service_role;
COMMIT;
