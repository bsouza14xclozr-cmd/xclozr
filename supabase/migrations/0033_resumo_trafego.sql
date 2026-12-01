-- Resumo do tráfego estilo Utmify: totais, vendas por produto/fonte/dia/hora, funil e aprovação do Pix.
-- Filtros: período (data de Brasília), conta de anúncio, fonte (meta | organico), produto e campanhas marcadas.

create or replace function public.resumo_trafego_de(
  p_dono uuid, p_inicio date, p_fim date,
  p_conta text default null, p_fonte text default null, p_produto uuid default null, p_campanhas text[] default null
) returns jsonb
language sql stable
set search_path to 'public'
as $$
with
eu as (select p_dono as uid where p_dono = auth.uid() or coalesce(auth.role(), '') = 'service_role'),
cfg as (
  select coalesce((select imposto_venda_pct from configuracoes where dono_id = (select uid from eu)), 0) iv,
         coalesce((select imposto_meta_pct from configuracoes where dono_id = (select uid from eu)), 0) im
),
ads as (
  select a.id, a.conta_id, a.campanha_id from meta_anuncios a where a.dono_id = (select uid from eu)
),
-- pagamentos com a origem do contato
pg as (
  select p.*, pr.nome produto_nome, coalesce(pr.custo_centavos, 0) custo,
         case when ads.id is null then 'organico' else 'meta' end fonte,
         ads.conta_id, ads.campanha_id,
         (p.criado_em at time zone 'America/Sao_Paulo') criado_br,
         (p.pago_em at time zone 'America/Sao_Paulo') pago_br
  from pagamentos p
  join contatos c on c.id = p.contato_id
  left join ads on ads.id = c.meta_ad_id
  left join produtos pr on pr.id = p.produto_id
  where p.dono_id = (select uid from eu) and not p.simulacao
),
f as (
  select * from pg
  where (p_fonte is null or fonte = p_fonte)
    and (p_conta is null or conta_id = p_conta)
    and (p_campanhas is null or campanha_id = any(p_campanhas))
    and (p_produto is null or produto_id = p_produto)
),
pagos as (select * from f where status = 'pago' and pago_br::date between p_inicio and p_fim),
gerados as (select * from f where criado_br::date between p_inicio and p_fim),
ins as (
  select coalesce(sum(i.gasto_centavos), 0) gasto, coalesce(sum(i.impressoes), 0) imp,
         coalesce(sum(i.cliques), 0) cli, coalesce(sum(i.conversas), 0) conv
  from meta_insights_dia i
  where i.dono_id = (select uid from eu) and i.dia between p_inicio and p_fim
    and coalesce(p_fonte, 'meta') = 'meta'
    and (p_conta is null or i.conta_id = p_conta)
    and (p_campanhas is null or i.campanha_id = any(p_campanhas))
),
ct as (
  select count(*) n from contatos c join ads on ads.id = c.meta_ad_id
  where c.dono_id = (select uid from eu) and not c.simulacao
    and coalesce(p_fonte, 'meta') = 'meta'
    and (c.criado_em at time zone 'America/Sao_Paulo')::date between p_inicio and p_fim
    and (p_conta is null or ads.conta_id = p_conta)
    and (p_campanhas is null or ads.campanha_id = any(p_campanhas))
),
tot as (
  select
    coalesce(sum(valor_centavos), 0) bruto,
    coalesce(sum(taxa_centavos), 0) taxas,
    coalesce(sum(custo), 0) custo,
    count(*) filter (where tipo <> 'upsell') vendas,
    count(*) filter (where tipo = 'upsell') upsells,
    coalesce(sum(valor_centavos) filter (where tipo = 'upsell'), 0) fat_upsell
  from pagos
),
ger as (
  select
    count(*) filter (where tipo <> 'upsell') gerados,
    count(*) filter (where tipo <> 'upsell' and status = 'pago') gerados_pagos,
    count(*) filter (where status = 'pendente') pend_n,
    coalesce(sum(valor_centavos) filter (where status = 'pendente'), 0) pend_v,
    count(*) filter (where status = 'expirado') exp_n,
    coalesce(sum(valor_centavos) filter (where status = 'expirado'), 0) exp_v,
    count(*) filter (where tipo <> 'upsell' and fonte = 'meta') pix_meta
  from gerados
)
select jsonb_build_object(
  'faturamento_bruto', tot.bruto,
  'taxas', tot.taxas,
  'custo_produtos', tot.custo,
  'imposto_venda', round(tot.bruto * cfg.iv / 100),
  'gasto', ins.gasto,
  'imposto_meta', round(ins.gasto * cfg.im / 100),
  'vendas', tot.vendas,
  'upsells', tot.upsells,
  'faturamento_upsell', tot.fat_upsell,
  'pix_gerados', ger.gerados,
  'pix_gerados_pagos', ger.gerados_pagos,
  'pendentes', ger.pend_n, 'pendentes_valor', ger.pend_v,
  'expirados', ger.exp_n, 'expirados_valor', ger.exp_v,
  'funil', jsonb_build_object(
    'impressoes', ins.imp, 'cliques', ins.cli, 'conversas', ins.conv, 'contatos', ct.n,
    'pix', ger.pix_meta,
    'vendas', (select count(*) from pagos where tipo <> 'upsell' and fonte = 'meta')
  ),
  'por_produto', coalesce((
    select jsonb_agg(x order by x.valor desc) from (
      select coalesce(produto_nome, 'Sem produto') nome, count(*) vendas, sum(valor_centavos) valor
      from pagos group by 1
    ) x), '[]'::jsonb),
  'por_fonte', coalesce((
    select jsonb_agg(x order by x.valor desc) from (
      select fonte, count(*) vendas, sum(valor_centavos) valor from pagos group by 1
    ) x), '[]'::jsonb),
  'por_dia_semana', (
    select jsonb_agg(coalesce(n, 0) order by d) from generate_series(0, 6) d
    left join (select extract(dow from pago_br)::int dw, count(*) n from pagos group by 1) v on v.dw = d),
  'por_hora', (
    select jsonb_agg(coalesce(n, 0) order by h) from generate_series(0, 23) h
    left join (select extract(hour from pago_br)::int hr, count(*) n from pagos group by 1) v on v.hr = h)
)
from tot, ger, ins, ct, cfg
$$;

create or replace function public.resumo_trafego(
  p_inicio date, p_fim date,
  p_conta text default null, p_fonte text default null, p_produto uuid default null, p_campanhas text[] default null
) returns jsonb
language sql stable
set search_path to 'public'
as $$ select public.resumo_trafego_de(auth.uid(), p_inicio, p_fim, p_conta, p_fonte, p_produto, p_campanhas) $$;

revoke all on function public.resumo_trafego_de(uuid, date, date, text, text, uuid, text[]) from public, anon;
grant execute on function public.resumo_trafego(date, date, text, text, uuid, text[]) to authenticated;
