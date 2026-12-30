-- Read-only 14-day comparison. Run after 14 complete UTC days post deployment.
-- Timestamp is the first successful production HTTP verification after deployment.
-- Only raw rows within the 30-day retention window support this comparison.
WITH settings AS (SELECT timestamptz '2026-12-30T18:33:04.901Z' AS deployed),
observations AS (
 SELECT t.*, CASE WHEN created_at < deployed THEN 'before' ELSE 'after' END AS period
 FROM public.widget_load_timings t CROSS JOIN settings
 WHERE created_at >= deployed - interval '14 days' AND created_at < deployed + interval '14 days'
), traffic AS (
 SELECT period, widget_id, host, count(*) / 14.0 AS loads_per_day
 FROM observations GROUP BY period, widget_id, host
)
SELECT o.period, o.telemetry_version, coalesce(connection_type,'unknown') AS connection,
 coalesce(screen_width,'unknown') AS screen_width, (loads_per_day < 40) AS low_traffic,
 count(*) AS observations, count(*) FILTER (WHERE NOT ok) AS failures,
 count(*) FILTER (WHERE renderer_missing) AS renderer_missing,
 count(*) FILTER (WHERE data_ms IS NOT NULL AND renderer_ms IS NOT NULL) AS paired_samples,
 round(100.0 * count(*) FILTER (WHERE data_ms >= renderer_ms + 200) /
   nullif(count(*) FILTER (WHERE data_ms IS NOT NULL AND renderer_ms IS NOT NULL),0),2) AS data_slower_200_percent,
 percentile_cont(0.75) WITHIN GROUP (ORDER BY data_ms) AS data_p75_ms,
 percentile_cont(0.95) WITHIN GROUP (ORDER BY data_ms) AS data_p95_ms,
 percentile_cont(0.75) WITHIN GROUP (ORDER BY first_image_ms) AS first_image_p75_ms,
 sum(image_failures) AS image_errors
FROM observations o JOIN traffic USING (period,widget_id,host)
GROUP BY o.period,o.telemetry_version,connection_type,screen_width,(loads_per_day < 40)
ORDER BY 1,2,3,4,5;
