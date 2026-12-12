-- Arquivos bônus do produto: vão logo depois do arquivo/link principal, em toda entrega (funil, comprovante, venda manual, order bump)
alter table public.produtos add column if not exists bonus jsonb not null default '[]'::jsonb;
alter table public.produtos drop constraint if exists produtos_bonus_lista;
alter table public.produtos add constraint produtos_bonus_lista check (jsonb_typeof(bonus) = 'array' and jsonb_array_length(bonus) <= 20);
