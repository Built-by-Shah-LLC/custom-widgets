-- PostgREST loads safeupdate: explicitly target the singleton schedule row.
-- Preserve invoker security, existing grants, locking and dispatch deduplication.
BEGIN;

CREATE OR REPLACE FUNCTION public.review_refresh_request(p_actor uuid)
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
  UPDATE review_refresh.schedule SET next_cycle_at=r.started_at+interval '10 days' WHERE singleton=true;
  reused:=false;
 END IF;
 IF (r.worker_started_at IS NOT NULL AND r.heartbeat_at>now()-interval '3 minutes' AND r.pause_reason IS NULL)
    OR r.dispatch_at>now()-interval '1 minute' THEN
  RETURN jsonb_build_object('run_id',r.id,'should_dispatch',false,'existing',true);
 END IF;
 UPDATE review_refresh.runs SET dispatch_token=token,dispatch_at=now(),dispatch_error=NULL WHERE id=r.id;
 RETURN jsonb_build_object('run_id',r.id,'dispatch_token',token,'should_dispatch',true,'existing',reused);
END $$;

COMMIT;
