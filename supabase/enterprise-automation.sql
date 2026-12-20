begin;
create table if not exists public.gt_ai_usage (
 company_id uuid not null references public.companies(id) on delete cascade,
 month_start date not null,
 used integer not null default 0 check(used>=0),
 primary key(company_id,month_start)
);
alter table public.gt_ai_usage enable row level security;
revoke all on public.gt_ai_usage from anon,authenticated;
grant all on public.gt_ai_usage to service_role;
create or replace function public.gt_ai_consume(p_company uuid) returns integer language plpgsql security definer set search_path='' as $$
declare v_owner uuid; v_plan text; v_max int; v_used int; v_month date:=date_trunc('month',now() at time zone 'America/Sao_Paulo')::date;
begin
 if gt_private.company_role(p_company,auth.uid()) not in ('owner','admin','member') or gt_private.company_role(p_company,auth.uid()) is null then raise exception 'Sem autorização para usar IA';end if;
 select owner_id into v_owner from public.companies where id=p_company;
 v_plan:=gt_private.plan_for(v_owner);v_max:=case v_plan when 'basic' then 20 when 'pro' then 100 when 'business' then 300 else 0 end;
 if v_max=0 then raise exception 'A leitura por IA está disponível nos planos empresariais pagos';end if;
 insert into public.gt_ai_usage(company_id,month_start,used) values(p_company,v_month,1)
 on conflict(company_id,month_start) do update set used=public.gt_ai_usage.used+1 where public.gt_ai_usage.used<v_max returning used into v_used;
 if v_used is null then raise exception 'Limite mensal de IA atingido';end if;
 return v_max-v_used;
end $$;
revoke all on function public.gt_ai_consume(uuid) from public,anon;
grant execute on function public.gt_ai_consume(uuid) to authenticated;

create table if not exists public.gt_reminder_settings (
 company_id uuid primary key references public.companies(id) on delete cascade,
 enabled boolean not null default false,
 updated_at timestamptz not null default now()
);
alter table public.gt_reminder_settings enable row level security;
revoke all on public.gt_reminder_settings from anon,authenticated;
grant select,insert,update on public.gt_reminder_settings to authenticated;
grant all on public.gt_reminder_settings to service_role;
drop policy if exists gt_reminder_owner on public.gt_reminder_settings;
create policy gt_reminder_owner on public.gt_reminder_settings for all to authenticated using(public.is_company_owner(company_id)) with check(public.is_company_owner(company_id));
create table if not exists public.gt_reminder_delivery(
 company_id uuid not null references public.companies(id) on delete cascade,
 sent_day date not null,
 sent_at timestamptz not null default now(),
 primary key(company_id,sent_day)
);
alter table public.gt_reminder_delivery enable row level security;
revoke all on public.gt_reminder_delivery from anon,authenticated;
grant all on public.gt_reminder_delivery to service_role;
create or replace function public.gt_reminder_queue(p_day date) returns table(company_id uuid,email text,company_name text,due_count bigint,late_count bigint) language sql security definer set search_path='' as $$
 select c.id,u.email::text,c.display_name,count(*) filter(where r.due_date between p_day and p_day+30),count(*) filter(where r.due_date<p_day)
 from public.gt_reminder_settings s join public.companies c on c.id=s.company_id join auth.users u on u.id=c.owner_id
 join public.gt_records r on r.company_id=c.id
 where s.enabled and u.email_confirmed_at is not null and gt_private.plan_for(c.owner_id) in ('basic','pro','business')
 and r.due_date<=p_day+30 and r.status not in ('completed','archived','rejected')
 and not exists(select 1 from public.gt_reminder_delivery l where l.company_id=c.id and l.sent_day=p_day)
 group by c.id,u.email,c.display_name
$$;
revoke all on function public.gt_reminder_queue(date) from public,anon,authenticated;
grant execute on function public.gt_reminder_queue(date) to service_role;
commit;
