-- GlobalTools Empresas: additive migration. Apply after checking the existing schema.
begin;
create schema if not exists gt_private;
revoke all on schema gt_private from public, anon, authenticated;
create table if not exists public.gt_entitlements (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null check(plan in ('basic','pro','business')),
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  status text not null default 'incomplete',
  valid_until timestamptz,
  last_event_at bigint not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.gt_entitlements enable row level security;
revoke all on public.gt_entitlements from anon, authenticated;
grant select on public.gt_entitlements to authenticated;
grant all on public.gt_entitlements to service_role;
drop policy if exists gt_own_entitlement on public.gt_entitlements;
create policy gt_own_entitlement on public.gt_entitlements for select to authenticated using (owner_id = (select auth.uid()));

create or replace function gt_private.plan_for(p_owner uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select e.plan from public.gt_entitlements e where e.owner_id=p_owner
      and e.status in ('active','trialing') and e.valid_until > now()),
    case when exists (select 1 from public.subscriptions s where s.user_id=p_owner and s.status in ('active','trialing')
       and (s.current_period_end is null or s.current_period_end > now())) then 'legacy' else 'free' end)
$$;
revoke all on function gt_private.plan_for(uuid) from public, anon, authenticated;

create or replace function gt_private.quota(p_plan text,p_kind text) returns integer
language sql immutable set search_path = '' as $$
select case p_kind
 when 'company' then case p_plan when 'business' then 10 when 'pro' then 3 else 1 end
 when 'team' then case p_plan when 'business' then 25 when 'pro' then 10 when 'basic' then 3 else 1 end
 when 'document' then case p_plan when 'business' then 3000 when 'pro' then 500 when 'basic' then 100 else 10 end
 when 'supplier' then case p_plan when 'business' then 2000 when 'pro' then 300 when 'basic' then 50 else 5 end
 when 'purchase' then case p_plan when 'business' then 5000 when 'pro' then 1000 when 'basic' then 100 else 5 end
 when 'inventory' then case p_plan when 'business' then 5000 when 'pro' then 1000 when 'basic' then 200 else 20 end
 when 'service' then case p_plan when 'business' then 5000 when 'pro' then 1000 when 'basic' then 100 else 5 end
 when 'indicator' then case p_plan when 'business' then 500 when 'pro' then 100 when 'basic' then 30 else 5 end
 when 'finance' then case p_plan when 'free' then 30 else 1000000 end
 when 'account' then case p_plan when 'free' then 2 else 1000000 end
 when 'payable' then case p_plan when 'free' then 10 else 1000000 end
 else 0 end
$$;

create or replace function gt_private.company_role(p_company uuid,p_user uuid) returns text
language sql stable security definer set search_path='' as $$
  select case when p_user is null then null
  when exists(select 1 from public.companies where id=p_company and owner_id=p_user) then 'owner'
  else (select role from public.company_members where company_id=p_company and user_id=p_user) end
$$;
revoke all on function gt_private.company_role(uuid,uuid) from public, anon, authenticated;

create table if not exists public.gt_records (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 created_by uuid not null default auth.uid() references auth.users(id),
 kind text not null check(kind in ('document','supplier','purchase','inventory','service','indicator')),
 title text not null check(char_length(btrim(title)) between 1 and 200),
 category text not null default '' check(char_length(category)<=120),
 contact text not null default '' check(char_length(contact)<=200),
 status text not null default 'active' check(status in ('active','pending','approved','rejected','completed','archived')),
 due_date date,
 amount_cents bigint not null default 0 check(amount_cents between 0 and 999999999999),
 quantity numeric(14,3) not null default 0 check(quantity between 0 and 99999999999),
 minimum numeric(14,3) not null default 0 check(minimum between 0 and 99999999999),
 notes text not null default '' check(char_length(notes)<=4000),
 attachment_path text check(attachment_path is null or char_length(attachment_path)<=400),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists gt_records_company_kind_idx on public.gt_records(company_id,kind);
create index if not exists gt_records_due_idx on public.gt_records(company_id,due_date) where kind='document';
alter table public.gt_records enable row level security;
revoke all on public.gt_records from anon, authenticated;
grant select,insert,update,delete on public.gt_records to authenticated;
grant all on public.gt_records to service_role;
drop policy if exists gt_records_read on public.gt_records;
create policy gt_records_read on public.gt_records for select to authenticated using(public.is_company_owner(company_id) or public.is_company_member(company_id));
drop policy if exists gt_records_insert on public.gt_records;
create policy gt_records_insert on public.gt_records for insert to authenticated with check(created_by=(select auth.uid()) and public.can_edit_company(company_id));
drop policy if exists gt_records_update on public.gt_records;
create policy gt_records_update on public.gt_records for update to authenticated using(public.can_edit_company(company_id)) with check(public.can_edit_company(company_id));
drop policy if exists gt_records_delete on public.gt_records;
create policy gt_records_delete on public.gt_records for delete to authenticated using(public.is_company_owner(company_id));

create table if not exists public.gt_history (
 id bigint generated always as identity primary key,
 company_id uuid not null references public.companies(id) on delete cascade,
 record_id uuid not null,
 kind text not null,
 title text not null,
 event text not null,
 old_quantity numeric(14,3),
 new_quantity numeric(14,3),
 old_status text,
 new_status text,
 actor_id uuid,
 created_at timestamptz not null default now()
);
create index if not exists gt_history_company_idx on public.gt_history(company_id,created_at desc);
alter table public.gt_history enable row level security;
revoke all on public.gt_history from anon, authenticated;
grant select on public.gt_history to authenticated;
grant all on public.gt_history to service_role;
drop policy if exists gt_history_read on public.gt_history;
create policy gt_history_read on public.gt_history for select to authenticated using(public.is_company_owner(company_id) or public.is_company_member(company_id));

create or replace function gt_private.check_record() returns trigger language plpgsql security definer set search_path='' as $$
declare p_owner uuid; p_plan text; p_role text; p_count integer;
begin
 select owner_id into p_owner from public.companies where id=new.company_id;
 if not found then raise exception 'Empresa não encontrada'; end if;
 p_role := gt_private.company_role(new.company_id,auth.uid());
 if p_role is null or p_role='viewer' then raise exception 'Sem permissão para alterar este registro'; end if;
 if tg_op='UPDATE' then
   if new.id<>old.id or new.company_id<>old.company_id or new.created_by<>old.created_by or new.kind<>old.kind then raise exception 'Identidade do registro não pode ser alterada'; end if;
 else
   -- Lock one owner's rows across concurrent requests; count all records including archived.
   perform pg_advisory_xact_lock(hashtextextended(p_owner::text||':'||new.kind,0));
   p_plan:=gt_private.plan_for(p_owner);
   select count(*) into p_count from public.gt_records where company_id=new.company_id and kind=new.kind;
   if p_count>=gt_private.quota(p_plan,new.kind) then raise exception 'Limite do plano atingido. Consulte Planos ou remova um registro.' using errcode='P0001'; end if;
 end if;
 if new.kind='purchase' and p_role not in ('owner','admin') then
   if tg_op='INSERT' and new.status<>'pending' then raise exception 'Uma nova solicitação deve estar pendente'; end if;
   if tg_op='UPDATE' and (old.status<>'pending' or new.status<>'pending') then raise exception 'Somente gestores aprovam ou alteram solicitações decididas'; end if;
 end if;
 if new.attachment_path is not null and (new.kind<>'document' or new.attachment_path<>new.company_id::text||'/'||new.id::text||'/document') then raise exception 'Anexo inválido'; end if;
 new.updated_at:=now();
 return new;
end $$;
revoke all on function gt_private.check_record() from public, anon, authenticated;
drop trigger if exists gt_check_record on public.gt_records;
create trigger gt_check_record before insert or update on public.gt_records for each row execute function gt_private.check_record();

create or replace function gt_private.record_history() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  if not exists(select 1 from public.companies where id=old.company_id) then return old; end if;
  insert into public.gt_history(company_id,record_id,kind,title,event,old_quantity,old_status,actor_id) values(old.company_id,old.id,old.kind,old.title,'deleted',old.quantity,old.status,auth.uid()); return old;
 elsif tg_op='INSERT' then
  insert into public.gt_history(company_id,record_id,kind,title,event,new_quantity,new_status,actor_id) values(new.company_id,new.id,new.kind,new.title,'created',new.quantity,new.status,auth.uid());
 else
  insert into public.gt_history(company_id,record_id,kind,title,event,old_quantity,new_quantity,old_status,new_status,actor_id) values(new.company_id,new.id,new.kind,new.title,'updated',old.quantity,new.quantity,old.status,new.status,auth.uid());
 end if;
 return new;
end $$;
revoke all on function gt_private.record_history() from public, anon, authenticated;
drop trigger if exists gt_record_history on public.gt_records;
create trigger gt_record_history after insert or update or delete on public.gt_records for each row execute function gt_private.record_history();

-- Public RPC wrappers authorize membership before returning plan data.
create or replace function public.gt_access(p_company uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_owner uuid; v_plan text; v_role text; v_limits jsonb; v_counts jsonb;
begin
 v_role:=gt_private.company_role(p_company,auth.uid());
 if v_role is null then raise exception 'Acesso não autorizado'; end if;
 select owner_id into v_owner from public.companies where id=p_company;
 v_plan:=gt_private.plan_for(v_owner);
 select jsonb_object_agg(k,gt_private.quota(v_plan,k)) into v_limits from unnest(array['company','team','document','supplier','purchase','inventory','service','indicator','finance','account','payable']) k;
 select coalesce(jsonb_object_agg(kind,n),'{}'::jsonb) into v_counts from (select kind,count(*) n from public.gt_records where company_id=p_company group by kind)t;
 return jsonb_build_object('plan',v_plan,'role',v_role,'limits',v_limits,'counts',v_counts,'companies',(select count(*) from public.companies where owner_id=v_owner),'members',1+(select count(*) from public.company_members where company_id=p_company and user_id<>v_owner));
end $$;
revoke all on function public.gt_access(uuid) from public,anon;
grant execute on function public.gt_access(uuid) to authenticated;

create or replace function gt_private.check_company_quota() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' then
  if new.owner_id<>old.owner_id then raise exception 'Proprietário não pode ser alterado'; end if;
  return new;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(new.owner_id::text||':company',0));
 if (select count(*) from public.companies where owner_id=new.owner_id)>=gt_private.quota(gt_private.plan_for(new.owner_id),'company') then
  raise exception 'Limite de empresas do plano atingido';
 end if;
 return new;
end $$;
revoke all on function gt_private.check_company_quota() from public,anon,authenticated;
drop trigger if exists gt_company_quota on public.companies;
create trigger gt_company_quota before insert or update on public.companies for each row execute function gt_private.check_company_quota();

-- Existing financial data are retained; only new rows are limited for free accounts.
create or replace function gt_private.limit_finance() returns trigger language plpgsql security definer set search_path='' as $$
declare v_owner uuid; v_plan text; v_count bigint; v_kind text;
begin
 select owner_id into v_owner from public.companies where id=new.company_id;
 if v_owner is null then raise exception 'Empresa não encontrada'; end if;
 if tg_op='UPDATE' then
  if new.company_id<>old.company_id then raise exception 'Não é possível mover registros entre empresas'; end if;
  return new;
 end if;
 v_plan:=gt_private.plan_for(v_owner);
 v_kind:=case tg_table_name when 'transactions' then 'finance' when 'payables' then 'payable' else 'account' end;
 perform pg_advisory_xact_lock(hashtextextended(new.company_id::text||':'||tg_table_name,0));
 if v_plan='free' then
  execute format('select count(*) from public.%I where company_id=$1',tg_table_name) into v_count using new.company_id;
  if v_count>=gt_private.quota(v_plan,v_kind) then raise exception 'Limite gratuito atingido. Consulte os planos.'; end if;
 end if;
 return new;
end $$;
revoke all on function gt_private.limit_finance() from public,anon,authenticated;
do $$ declare t text; begin
 foreach t in array array['transactions','payables','financial_accounts','credit_cards','cost_centers'] loop
  if to_regclass('public.'||t) is not null then
   execute format('drop trigger if exists gt_finance_quota on public.%I',t);
   execute format('create trigger gt_finance_quota before insert or update on public.%I for each row execute function gt_private.limit_finance()',t);
  end if;
 end loop;
end $$;

-- Owner manages other existing registered users; verified login required.
create or replace function public.gt_add_member(p_company uuid,p_email text,p_role text) returns void language plpgsql security definer set search_path='' as $$
declare owner uuid; target uuid;
begin
 if gt_private.company_role(p_company,auth.uid()) is distinct from 'owner' then raise exception 'Somente o proprietário adiciona usuários'; end if;
 if p_role not in ('admin','member','viewer') then raise exception 'Perfil inválido'; end if;
 select owner_id into owner from public.companies where id=p_company;
 select id into target from auth.users where lower(email)=lower(btrim(p_email)) and email_confirmed_at is not null;
 if target is null or target=owner then raise exception 'Informe o e-mail de uma conta já confirmada (diferente da sua)'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_company::text||':team',0));
 if not exists(select 1 from public.company_members where company_id=p_company and user_id=target) and
   1+(select count(*) from public.company_members where company_id=p_company and user_id<>owner)>=gt_private.quota(gt_private.plan_for(owner),'team') then raise exception 'Limite de usuários do plano atingido'; end if;
 insert into public.company_members(company_id,user_id,role) values(p_company,target,p_role) on conflict(company_id,user_id) do update set role=excluded.role;
end $$;
revoke all on function public.gt_add_member(uuid,text,text) from public,anon;
grant execute on function public.gt_add_member(uuid,text,text) to authenticated;
create or replace function public.gt_list_team(p_company uuid) returns table(user_id uuid,email text,role text) language plpgsql stable security definer set search_path='' as $$
begin
 if gt_private.company_role(p_company,auth.uid()) is distinct from 'owner' then raise exception 'Somente o proprietário gerencia usuários'; end if;
 return query select t.user_id,t.email,t.role from (select c.owner_id as user_id,u.email::text,'owner'::text as role from public.companies c join auth.users u on u.id=c.owner_id where c.id=p_company union all select m.user_id,u.email::text,m.role from public.company_members m join auth.users u on u.id=m.user_id join public.companies c on c.id=m.company_id where m.company_id=p_company and m.user_id<>c.owner_id)t order by t.role,t.email;
end $$;
revoke all on function public.gt_list_team(uuid) from public,anon;
grant execute on function public.gt_list_team(uuid) to authenticated;
create or replace function public.gt_remove_member(p_company uuid,p_member uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if gt_private.company_role(p_company,auth.uid()) is distinct from 'owner' or p_member=auth.uid() then raise exception 'Operação não permitida'; end if;
 delete from public.company_members where company_id=p_company and user_id=p_member and role<>'owner';
end $$;
revoke all on function public.gt_remove_member(uuid,uuid) from public,anon;
grant execute on function public.gt_remove_member(uuid,uuid) to authenticated;
-- Private PDF/image attachments; file paths are scoped to an existing document.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('gt-documents','gt-documents',false,10485760,array['application/pdf','image/jpeg','image/png','image/webp'])
 on conflict(id) do nothing;
create or replace function public.gt_file_allowed(p_name text,p_write boolean) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(
   select 1 from public.gt_records r
   where r.kind='document' and p_name=r.company_id::text||'/'||r.id::text||'/document'
   and case when p_write then public.can_edit_company(r.company_id)
      else public.is_company_owner(r.company_id) or public.is_company_member(r.company_id) end)
$$;
revoke all on function public.gt_file_allowed(text,boolean) from public,anon;
grant execute on function public.gt_file_allowed(text,boolean) to authenticated;
drop policy if exists gt_documents_select on storage.objects;
create policy gt_documents_select on storage.objects for select to authenticated using(bucket_id='gt-documents' and public.gt_file_allowed(name,false));
drop policy if exists gt_documents_insert on storage.objects;
create policy gt_documents_insert on storage.objects for insert to authenticated with check(bucket_id='gt-documents' and public.gt_file_allowed(name,true));
drop policy if exists gt_documents_update on storage.objects;
create policy gt_documents_update on storage.objects for update to authenticated using(bucket_id='gt-documents' and public.gt_file_allowed(name,true)) with check(bucket_id='gt-documents' and public.gt_file_allowed(name,true));
drop policy if exists gt_documents_delete on storage.objects;
create policy gt_documents_delete on storage.objects for delete to authenticated using(bucket_id='gt-documents' and public.gt_file_allowed(name,true));
commit;
