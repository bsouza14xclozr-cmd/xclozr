-- Funil por instância: leads novos que chegam neste número seguem este funil
-- (regras por anúncio/campanha/palavra continuam valendo antes; sem funil, vale teste A/B ou o padrão).
alter table public.numeros add column if not exists funil_id uuid references public.funis(id) on delete set null;
