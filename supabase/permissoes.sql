-- =====================================================================
-- Permissões de acesso às tabelas. Cole no SQL Editor e clique em RUN.
-- Pode rodar de novo sem problema.
-- As regras (RLS) do setup.sql continuam decidindo QUAIS linhas cada um vê:
-- cliente só lê barbearia, serviços e expediente; o resto é só do dono.
-- =====================================================================
grant usage on schema public to anon, authenticated;

-- Cliente (sem login): só leitura do que é público
grant select on public.shops, public.services, public.hours to anon;

-- Barbeiro (com login): só mexe na própria barbearia, por causa das regras
grant select, update on public.shops to authenticated;
grant select, insert, update, delete
  on public.services, public.hours, public.blocks, public.bookings to authenticated;
