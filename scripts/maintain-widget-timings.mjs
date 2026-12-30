// Authorized production retention catch-up. Roll back each day unless counts match.
import { config } from 'dotenv';
import pg from 'pg';
import fs from 'node:fs';
config({path:'.env.local',quiet:true});
if(process.argv[2]!=='--approved-retention') throw new Error('Explicit retention approval required');
const c=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},statement_timeout:60000});
await c.connect();
const evidence=[];
try {
  for(let i=0;i<200;i++) {
    await c.query('begin');
    await c.query('select pg_advisory_xact_lock(247246)');
    const {rows}=await c.query("select (created_at at time zone 'UTC')::date::text as day from public.widget_load_timings where created_at < (date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' - interval '30 days') order by created_at limit 1");
    if(!rows.length) {await c.query('commit');break;}
    const day=rows[0].day;
    const countSql="select count(*)::integer as n from public.widget_load_timings where created_at >= $1::date::timestamp at time zone 'UTC' and created_at < ($1::date+1)::timestamp at time zone 'UTC'";
    const before=(await c.query(countSql,[day])).rows[0].n;
    await c.query('select public.maintain_widget_timings()');
    const rolled=Number((await c.query('select sum(loads) as n from public.widget_timing_daily where day=$1::date',[day])).rows[0].n);
    const after=(await c.query(countSql,[day])).rows[0].n;
    if(rolled!==before || after!==0) throw new Error(`Count mismatch for ${day}`);
    await c.query('commit');
    evidence.push({day,rolledUp:rolled,deleted:before});
    console.log(JSON.stringify(evidence.at(-1)));
  }
  await c.query('select public.maintain_widget_timings()');
  const final=(await c.query('select min(created_at) as oldest from public.widget_load_timings')).rows[0];
  fs.mkdirSync('reports/dev-246-247',{recursive:true});
  fs.writeFileSync('reports/dev-246-247/retention.json',JSON.stringify({days:evidence,final},null,2));
  console.log(JSON.stringify(final));
} catch(e) {await c.query('rollback');throw e;} finally {await c.end();}
