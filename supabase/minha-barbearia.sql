-- =====================================================================
-- Cria a SUA barbearia. Antes de rodar:
--   1) No Supabase, vá em Authentication > Users > Add user e crie o
--      usuário do barbeiro (e-mail e senha). Marque "Auto Confirm User".
--   2) Troque abaixo o e-mail, o nome e o link (slug) da barbearia.
-- Depois cole no SQL Editor e clique em RUN.
-- =====================================================================

with dono as (
  select id from auth.users where email = 'EMAIL_DO_BARBEIRO@exemplo.com'
), nova as (
  insert into public.shops (slug, name, address, whatsapp, owner)
  select 'barbearia-teste', 'Barbearia Teste', 'Rua Exemplo, 123', '11912345678', id from dono
  returning id
), servicos as (
  insert into public.services (shop_id, name, price, duration_min, sort)
  select nova.id, s.name, s.price, s.dur, s.ord from nova,
    (values ('Corte', 40.00, 40, 1), ('Barba', 30.00, 30, 2), ('Corte + barba', 65.00, 70, 3),
            ('Pezinho / acabamento', 15.00, 15, 4)) as s(name, price, dur, ord)
)
insert into public.hours (shop_id, weekday, is_open, open_min, close_min, lunch_start, lunch_end)
select nova.id, d.wd, d.open, d.o, d.c, d.ls, d.le from nova,
  (values (0, false, 540, 780, null::int, null::int),
          (1, true, 540, 1140, 720, 780), (2, true, 540, 1140, 720, 780), (3, true, 540, 1140, 720, 780),
          (4, true, 540, 1140, 720, 780), (5, true, 540, 1140, 720, 780),
          (6, true, 540, 840, null, null)) as d(wd, open, o, c, ls, le)
returning 'Barbearia criada' as resultado;

-- Deu certo se aparecerem 7 linhas "Barbearia criada".
-- Se não aparecer nenhuma, o e-mail acima não é igual ao do usuário criado.

-- Os preços acima são de teste: o barbeiro troca na área dele.
