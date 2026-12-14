-- Business-owned destinations. Existing forms remain drafts until configured.
alter table public.businesses add column if not exists ghl_location_id text;
alter table public.businesses add column if not exists ghl_submission_field_id text;
alter table public.form_widgets add column if not exists business_id uuid references public.businesses(id) on delete restrict;
alter table public.form_widgets add column if not exists published boolean not null default false;
alter table public.form_widgets add column if not exists ghl_field_mapping jsonb not null default '{}'::jsonb;
create index if not exists form_widgets_business_idx on public.form_widgets(business_id);
-- Rendering goes through the allowlisted DTO. Private routing/mappings must
-- not be readable through the Supabase Data API, including legacy policies.
drop policy if exists "Public read form_widgets" on public.form_widgets;
revoke all on public.form_widgets, public.form_submissions from anon, authenticated;
grant all on public.form_widgets, public.form_submissions to service_role;

alter table public.form_submissions add column if not exists request_id uuid;
alter table public.form_submissions add column if not exists summary jsonb;
create unique index if not exists form_submissions_request_idx on public.form_submissions(form_widget_id, request_id);
-- A form deletion must not cascade away accepted leads or queued work.
alter table public.form_submissions drop constraint if exists form_submissions_form_widget_id_fkey;
alter table public.form_submissions add constraint form_submissions_form_widget_id_fkey
  foreign key (form_widget_id) references public.form_widgets(id) on delete restrict;

create table if not exists public.form_ghl_deliveries (
  submission_id uuid primary key references public.form_submissions(id) on delete restrict,
  location_id text not null,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending','sending','delivered','failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease_id uuid,
  lease_until timestamptz,
  contact_id text,
  error_code text,
  delivered_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.form_ghl_deliveries enable row level security;
revoke all on public.form_ghl_deliveries from public, anon, authenticated;
grant all on public.form_ghl_deliveries to service_role;
create index if not exists form_ghl_due_idx on public.form_ghl_deliveries(next_attempt_at)
  where status in ('pending','sending');

-- Commit the lead and its destination snapshot together. The server validates
-- answers/mappings; revision checks prevent a concurrent edit changing routing.
create or replace function public.form_accept_submission(
  p_form uuid, p_request uuid, p_answers jsonb, p_meta jsonb, p_summary jsonb,
  p_payload jsonb, p_revision timestamptz, p_location text, p_summary_field text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare f public.form_widgets; b public.businesses; s public.form_submissions;
begin
  select * into f from public.form_widgets where id = p_form for share;
  if not found then raise exception 'form_unavailable'; end if;
  select * into s from public.form_submissions where form_widget_id = p_form and request_id = p_request;
  if found then
    if s.answers <> p_answers then raise exception 'request_conflict'; end if;
    return jsonb_build_object('id', s.id, 'duplicate', true);
  end if;
  select * into b from public.businesses where id = f.business_id for share;
  if not f.published or f.updated_at is distinct from p_revision or
     b.ghl_location_id is null or b.ghl_location_id is distinct from p_location or
     b.ghl_submission_field_id is null or b.ghl_submission_field_id is distinct from p_summary_field or
     p_payload->>'locationId' is distinct from p_location then
    raise exception 'form_unavailable';
  end if;
  insert into public.form_submissions(form_widget_id, request_id, answers, meta, summary)
    values(p_form, p_request, p_answers, p_meta, p_summary)
    on conflict (form_widget_id, request_id) do nothing returning * into s;
  if not found then
    select * into s from public.form_submissions where form_widget_id=p_form and request_id=p_request;
    if s.answers <> p_answers then raise exception 'request_conflict'; end if;
    return jsonb_build_object('id', s.id, 'duplicate', true);
  end if;
  insert into public.form_ghl_deliveries(submission_id, location_id, payload) values(s.id, p_location, p_payload);
  return jsonb_build_object('id', s.id, 'duplicate', false);
end $$;

create or replace function public.form_claim_delivery(p_submission uuid default null)
returns setof public.form_ghl_deliveries language plpgsql security invoker set search_path = '' as $$
begin
  return query
  with candidate as (
    select submission_id from public.form_ghl_deliveries
    where (p_submission is null or submission_id = p_submission)
      and attempts < 8
      and ((status='pending' and next_attempt_at <= now()) or (status='sending' and lease_until < now()))
    order by created_at for update skip locked limit 1
  ) update public.form_ghl_deliveries d set status='sending', attempts=attempts+1,
      lease_id=gen_random_uuid(), lease_until=now()+interval '5 minutes'
    from candidate c where d.submission_id=c.submission_id returning d.*;
  -- A worker that died on its final attempt is visible for manual recovery.
  update public.form_ghl_deliveries set status='failed', error_code='worker_interrupted', lease_id=null, lease_until=null
    where status='sending' and attempts>=8 and lease_until<now();
end $$;

revoke all on function public.form_accept_submission(uuid,uuid,jsonb,jsonb,jsonb,jsonb,timestamptz,text,text) from public, anon, authenticated;
revoke all on function public.form_claim_delivery(uuid) from public, anon, authenticated;
grant execute on function public.form_accept_submission(uuid,uuid,jsonb,jsonb,jsonb,jsonb,timestamptz,text,text) to service_role;
grant execute on function public.form_claim_delivery(uuid) to service_role;
