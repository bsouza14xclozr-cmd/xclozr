-- Teste A/B de funis: cada conversa nova sorteia um funil (fixo para aquele contato) e o painel compara os resultados.

create table if not exists public.testes_ab (
  id uuid primary key default gen_random_uuid(),
  dono_id uuid not null references auth.users(id) on delete cascade,
  nome text not null,
  funis uuid[] not null,
  pesos int[] not null,
  ativo boolean not null default true,
  vencedor uuid,
  criado_em timestamptz not null default now(),
  encerrado_em timestamptz
);
create unique index if not exists testes_ab_um_ativo on public.testes_ab (dono_id) where ativo;
alter table public.testes_ab enable row level security;
create policy "dono" on public.testes_ab for all to authenticated using (dono_id = auth.uid()) with check (dono_id = auth.uid());

alter table public.contatos add column if not exists teste_ab_id uuid references public.testes_ab(id) on delete set null;
alter table public.contatos add column if not exists variante uuid;
create index if not exists contatos_teste_ab on public.contatos (teste_ab_id) where teste_ab_id is not null;

-- Resultado por variante (funil sorteado)
create or replace function public.resultado_teste_ab(p_teste uuid)
returns table (funil_id uuid, nome text, leads bigint, responderam bigint, pix bigint, vendas bigint, upsells bigint, receita bigint)
language sql stable
set search_path to 'public'
as $$
  with t as (select * from testes_ab where id = p_teste and dono_id = auth.uid()),
  v as (select unnest(t.funis) funil_id from t),
  c as (select * from contatos where teste_ab_id = p_teste and dono_id = auth.uid() and not simulacao),
  p as (
    select c.variante, c.id contato, pg.tipo, pg.status, pg.valor_centavos
    from pagamentos pg join c on c.id = pg.contato_id
    where not pg.simulacao
  )
  select v.funil_id, coalesce(f.nome, 'Funil apagado'),
    (select count(*) from c where c.variante = v.funil_id),
    (select count(*) from c where c.variante = v.funil_id and c.ja_respondeu),
    (select count(distinct contato) from p where p.variante = v.funil_id and p.tipo <> 'upsell'),
    (select count(distinct contato) from p where p.variante = v.funil_id and p.tipo <> 'upsell' and p.status = 'pago'),
    (select count(*) from p where p.variante = v.funil_id and p.tipo = 'upsell' and p.status = 'pago'),
    (select coalesce(sum(valor_centavos), 0) from p where p.variante = v.funil_id and p.status = 'pago')::bigint
  from v left join funis f on f.id = v.funil_id
$$;
grant execute on function public.resultado_teste_ab(uuid) to authenticated;
