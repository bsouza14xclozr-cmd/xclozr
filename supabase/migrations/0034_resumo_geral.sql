-- Menu "Resumo": vendas e atendimento do período, por dia (ou por hora) e por número/instância.

create or replace function public.resumo_geral_de(p_dono uuid, p_inicio date, p_fim date, p_numero uuid default null)
returns jsonb
language sql stable
set search_path to 'public'
as $$
with
eu as (select p_dono as uid where p_dono = auth.uid() or coalesce(auth.role(), '') = 'service_role'),
cfg as (
  select coalesce((select imposto_venda_pct from configuracoes where dono_id = (select uid from eu)), 0) iv,
         coalesce((select imposto_meta_pct from configuracoes where dono_id = (select uid from eu)), 0) im
),
por_hora as (select p_inicio = p_fim v),
ct as (
  select c.*, (c.criado_em at time zone 'America/Sao_Paulo') criado_br
  from contatos c
  where c.dono_id = (select uid from eu) and not c.simulacao
    and (p_numero is null or c.numero_id = p_numero)
),
leads as (select * from ct where criado_br::date between p_inicio and p_fim),
pagos as (
  select p.valor_centavos, p.taxa_centavos, p.tipo, coalesce(pr.custo_centavos, 0) custo, c.numero_id,
         (p.pago_em at time zone 'America/Sao_Paulo') pago_br
  from pagamentos p
  join ct c on c.id = p.contato_id
  left join produtos pr on pr.id = p.produto_id
  where p.dono_id = (select uid from eu) and not p.simulacao and p.status = 'pago'
    and (p.pago_em at time zone 'America/Sao_Paulo')::date between p_inicio and p_fim
),
gasto as (
  select coalesce(sum(gasto_centavos), 0) g from meta_insights_dia
  where dono_id = (select uid from eu) and dia between p_inicio and p_fim and p_numero is null
),
msgs as (
  select m.autor, m.contato_id, m.criado_em
  from mensagens m join ct c on c.id = m.contato_id
  where m.dono_id = (select uid from eu)
    and (m.criado_em at time zone 'America/Sao_Paulo')::date between p_inicio and p_fim
),
primeira as (
  -- tempo até a primeira resposta (robô ou humano) depois da primeira mensagem do cliente no período
  select extract(epoch from (
           select min(r.criado_em) from msgs r where r.contato_id = q.contato_id and r.autor <> 'cliente' and r.criado_em >= q.t
         ) - q.t) seg
  from (select contato_id, min(criado_em) t from msgs where autor = 'cliente' group by 1) q
),
tot as (
  select coalesce(sum(valor_centavos), 0) receita, coalesce(sum(taxa_centavos), 0) taxas, coalesce(sum(custo), 0) custo,
         count(*) filter (where tipo <> 'upsell') vendas, count(*) filter (where tipo = 'upsell') upsells
  from pagos
),
-- eixo do gráfico: horas do dia (período de 1 dia) ou dias do período
eixo as (
  select case when (select v from por_hora) then lpad(h::text, 2, '0') || 'h' else to_char(d, 'DD/MM') end rot,
         case when (select v from por_hora) then h else extract(epoch from d)::int end k
  from (select null::date d, generate_series(0, 23) h where (select v from por_hora)
        union all
        select generate_series(p_inicio, p_fim, interval '1 day')::date, null where not (select v from por_hora)) x
),
chave_pago as (
  select case when (select v from por_hora) then extract(hour from pago_br)::int else extract(epoch from pago_br::date)::int end k, *
  from pagos
),
chave_lead as (
  select case when (select v from por_hora) then extract(hour from criado_br)::int else extract(epoch from criado_br::date)::int end k
  from leads
),
instancias as (
  select n.id, coalesce(nullif(n.nome, ''), n.telefone, n.instancia) nome from numeros n where n.dono_id = (select uid from eu)
)
select jsonb_build_object(
  'vendas', jsonb_build_object(
    'leads', (select count(*) from leads),
    'receita', tot.receita,
    'vendas', tot.vendas,
    'upsells', tot.upsells,
    'investimento', round(gasto.g * (1 + cfg.im / 100)),
    'lucro', round(tot.receita - tot.taxas - tot.custo - tot.receita * cfg.iv / 100 - gasto.g * (1 + cfg.im / 100)),
    'serie', (select jsonb_agg(jsonb_build_object('rot', e.rot,
                'vendas', (select count(*) from chave_pago p where p.k = e.k and p.tipo <> 'upsell'),
                'receita', (select coalesce(sum(valor_centavos), 0) from chave_pago p where p.k = e.k)) order by e.k) from eixo e),
    'por_instancia', coalesce((select jsonb_agg(x order by x.receita desc) from (
        select coalesce(i.nome, 'Sem número') nome, count(*) filter (where p.tipo <> 'upsell') vendas, sum(p.valor_centavos) receita
        from pagos p left join instancias i on i.id = p.numero_id group by 1) x), '[]'::jsonb)
  ),
  'atendimento', jsonb_build_object(
    'leads', (select count(*) from leads),
    'responderam', (select count(*) from leads where ja_respondeu),
    'conversas', (select count(distinct contato_id) from msgs),
    'msgs_cliente', (select count(*) from msgs where autor = 'cliente'),
    'msgs_robo', (select count(*) from msgs where autor = 'robo'),
    'msgs_humano', (select count(*) from msgs where autor = 'humano'),
    'com_humano', (select count(distinct contato_id) from msgs where autor = 'humano'),
    'tempo_resposta_seg', (select round(avg(seg)) from primeira where seg is not null),
    'serie', (select jsonb_agg(jsonb_build_object('rot', e.rot, 'leads', (select count(*) from chave_lead l where l.k = e.k)) order by e.k) from eixo e),
    'por_instancia', coalesce((select jsonb_agg(x order by x.leads desc) from (
        select coalesce(i.nome, 'Sem número') nome, count(*) leads from leads l left join instancias i on i.id = l.numero_id group by 1) x), '[]'::jsonb)
  )
)
from tot, gasto, cfg
$$;

create or replace function public.resumo_geral(p_inicio date, p_fim date, p_numero uuid default null)
returns jsonb
language sql stable
set search_path to 'public'
as $$ select public.resumo_geral_de(auth.uid(), p_inicio, p_fim, p_numero) $$;

revoke all on function public.resumo_geral_de(uuid, date, date, uuid) from public, anon;
grant execute on function public.resumo_geral(date, date, uuid) to authenticated;
