-- =====================================================================
-- Agenda Barbearia: estrutura do banco (cole tudo no SQL Editor do
-- Supabase e clique em RUN). Pode rodar de novo sem problema.
-- =====================================================================

create extension if not exists btree_gist;

-- Barbearias (uma por barbeiro; já preparado para várias)
create table if not exists public.shops (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (slug ~ '^[a-z0-9-]{3,40}$'),
  name text not null,
  address text default '',
  whatsapp text default '',
  accent text default '#E00000',
  slot_step int not null default 30 check (slot_step in (15, 30, 60)),
  cover_url text,
  logo_url text,
  owner uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz default now()
);

-- Serviços
create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null,
  price numeric(10,2),
  duration_min int not null default 30 check (duration_min between 5 and 480),
  active boolean not null default true,
  sort int not null default 0
);

-- Expediente por dia da semana (0 = domingo ... 6 = sábado), em minutos
create table if not exists public.hours (
  shop_id uuid not null references public.shops(id) on delete cascade,
  weekday int not null check (weekday between 0 and 6),
  is_open boolean not null default true,
  open_min int not null default 540,
  close_min int not null default 1140,
  lunch_start int,
  lunch_end int,
  primary key (shop_id, weekday)
);

-- Folgas e bloqueios
create table if not exists public.blocks (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text default '',
  check (ends_at > starts_at)
);

-- Agendamentos
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  service_id uuid references public.services(id) on delete set null,
  service_name text not null,
  customer_name text not null check (length(customer_name) between 2 and 80),
  customer_phone text not null check (length(customer_phone) between 10 and 20),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'confirmed' check (status in ('confirmed', 'cancelled')),
  created_at timestamptz default now(),
  check (ends_at > starts_at)
);

-- Impede dois agendamentos no mesmo horário, mesmo que cheguem juntos
do $$ begin
  alter table public.bookings add constraint bookings_no_overlap
    exclude using gist (shop_id with =, tstzrange(starts_at, ends_at) with &&)
    where (status = 'confirmed');
exception when duplicate_object or duplicate_table then null; end $$;

create index if not exists bookings_shop_time on public.bookings (shop_id, starts_at);

-- ---------------------------------------------------------------------
-- Regras de acesso (RLS): cliente só lê o público; dono faz o resto
-- ---------------------------------------------------------------------
alter table public.shops enable row level security;
alter table public.services enable row level security;
alter table public.hours enable row level security;
alter table public.blocks enable row level security;
alter table public.bookings enable row level security;

drop policy if exists shops_read on public.shops;
create policy shops_read on public.shops for select using (true);
drop policy if exists shops_owner on public.shops;
create policy shops_owner on public.shops for update using (owner = auth.uid()) with check (owner = auth.uid());

drop policy if exists services_read on public.services;
create policy services_read on public.services for select
  using (active or exists (select 1 from public.shops s where s.id = shop_id and s.owner = auth.uid()));
drop policy if exists services_owner on public.services;
create policy services_owner on public.services for all
  using (exists (select 1 from public.shops s where s.id = shop_id and s.owner = auth.uid()))
  with check (exists (select 1 from public.shops s where s.id = shop_id and s.owner = auth.uid()));

drop policy if exists hours_read on public.hours;
create policy hours_read on public.hours for select using (true);
drop policy if exists hours_owner on public.hours;
create policy hours_owner on public.hours for all
  using (exists (select 1 from public.shops s where s.id = shop_id and s.owner = auth.uid()))
  with check (exists (select 1 from public.shops s where s.id = shop_id and s.owner = auth.uid()));

drop policy if exists blocks_owner on public.blocks;
create policy blocks_owner on public.blocks for all
  using (exists (select 1 from public.shops s where s.id = shop_id and s.owner = auth.uid()))
  with check (exists (select 1 from public.shops s where s.id = shop_id and s.owner = auth.uid()));

-- Clientes NÃO leem agendamentos (nem nomes nem telefones); só o dono
drop policy if exists bookings_owner on public.bookings;
create policy bookings_owner on public.bookings for all
  using (exists (select 1 from public.shops s where s.id = shop_id and s.owner = auth.uid()))
  with check (exists (select 1 from public.shops s where s.id = shop_id and s.owner = auth.uid()));

-- ---------------------------------------------------------------------
-- Funções públicas: horários livres e criar agendamento
-- (rodam com permissão do sistema, mas só devolvem o necessário)
-- ---------------------------------------------------------------------
create or replace function public.free_slots(p_slug text, p_date date, p_service uuid)
returns table (slot text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_shop shops; v_h hours; v_dur int; m int;
  v_tz text := 'America/Sao_Paulo';
  v_start timestamptz; v_end timestamptz;
  v_now timestamptz := now();
begin
  select * into v_shop from shops where slug = p_slug;
  if not found then return; end if;
  select duration_min into v_dur from services where id = p_service and shop_id = v_shop.id and active;
  if v_dur is null then return; end if;
  select * into v_h from hours where shop_id = v_shop.id and weekday = extract(dow from p_date)::int;
  if not found or not v_h.is_open then return; end if;
  if p_date > (v_now at time zone v_tz)::date + 60 then return; end if;

  m := v_h.open_min;
  while m + v_dur <= v_h.close_min loop
    v_start := (p_date + make_interval(mins => m)) at time zone v_tz;
    v_end := v_start + make_interval(mins => v_dur);
    if v_start > v_now + interval '15 minutes'
       and not (v_h.lunch_start is not null and m < v_h.lunch_end and m + v_dur > v_h.lunch_start)
       and not exists (select 1 from bookings b where b.shop_id = v_shop.id and b.status = 'confirmed'
                       and tstzrange(b.starts_at, b.ends_at) && tstzrange(v_start, v_end))
       and not exists (select 1 from blocks k where k.shop_id = v_shop.id
                       and tstzrange(k.starts_at, k.ends_at) && tstzrange(v_start, v_end))
    then
      slot := to_char(make_time(m / 60, m % 60, 0), 'HH24:MI');
      return next;
    end if;
    m := m + v_shop.slot_step;
  end loop;
end $$;

create or replace function public.book(p_slug text, p_service uuid, p_date date, p_time text,
                                       p_name text, p_phone text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_shop shops; v_svc services; v_id uuid;
  v_start timestamptz;
begin
  select * into v_shop from shops where slug = p_slug;
  if not found then raise exception 'Barbearia não encontrada'; end if;
  select * into v_svc from services where id = p_service and shop_id = v_shop.id and active;
  if not found then raise exception 'Serviço indisponível'; end if;
  if not exists (select 1 from free_slots(p_slug, p_date, p_service) f where f.slot = p_time) then
    raise exception 'HORARIO_OCUPADO';
  end if;
  v_start := (p_date + p_time::time) at time zone 'America/Sao_Paulo';
  insert into bookings (shop_id, service_id, service_name, customer_name, customer_phone, starts_at, ends_at)
  values (v_shop.id, v_svc.id, v_svc.name, trim(p_name), regexp_replace(p_phone, '\D', '', 'g'),
          v_start, v_start + make_interval(mins => v_svc.duration_min))
  returning id into v_id;
  return v_id;
exception when exclusion_violation then
  raise exception 'HORARIO_OCUPADO';
end $$;

grant execute on function public.free_slots(text, date, uuid) to anon, authenticated;
grant execute on function public.book(text, uuid, date, text, text, text) to anon, authenticated;

-- Permissões de acesso às tabelas (iguais às de permissoes.sql)
grant usage on schema public to anon, authenticated;

-- Cliente (sem login): só leitura do que é público
grant select on public.shops, public.services, public.hours to anon;

-- Barbeiro (com login): só mexe na própria barbearia, por causa das regras
grant select, update on public.shops to authenticated;
grant select, insert, update, delete
  on public.services, public.hours, public.blocks, public.bookings to authenticated;
