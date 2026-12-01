"use client";

// Resumo do tráfego no estilo Utmify: filtros no topo, cartões de dinheiro, vendas por produto/fonte,
// aprovação do Pix, funil de conversão e vendas por dia da semana e por horário.
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { brl } from "@/lib/dinheiro";
import { PERIODOS, resumo, type FiltrosResumo, type Periodo, type ResumoDados, type StatusMeta } from "./api";

const div = (a: number, b: number) => (b > 0 ? a / b : null);
const pct = (v: number | null) => (v === null ? "N/A" : `${(v * 100).toFixed(1).replace(".", ",")}%`);
const vezes = (v: number | null) => (v === null ? "N/A" : v.toFixed(2).replace(".", ","));
const dinheiro = (v: number) => brl(Math.round(v));
const CORES = ["#5ed98c", "#4f7cff", "#f5b041", "#e05d6f", "#a97cff", "#8b8fa3"];
const selectCls =
  "w-full min-h-11 rounded-[10px] border border-borda bg-fundo px-3 text-sm text-texto focus:border-limao focus:outline-none";

type Tom = "bom" | "ruim" | "neutro";
const tomDe = (v: number | null): Tom => (v === null || v === 0 ? "neutro" : v > 0 ? "bom" : "ruim");

function Bloco({ titulo, dica, children, className = "" }: { titulo: string; dica: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`flex flex-col gap-3 rounded-2xl border border-borda bg-cartao p-4 ${className}`}>
      <span className="flex items-center justify-between text-[13px] text-suave">
        {titulo}
        <span className="cursor-help text-xs" title={dica} aria-label={dica}>
          ⓘ
        </span>
      </span>
      {children}
    </div>
  );
}

function Kpi({ nome, valor, dica, tom = "neutro", sub }: { nome: string; valor: string; dica: string; tom?: Tom; sub?: string }) {
  const cor = tom === "bom" ? "text-limao" : tom === "ruim" ? "text-vermelho" : "text-texto";
  return (
    <div className="flex flex-col gap-1.5 rounded-2xl border border-borda bg-cartao p-4">
      <span className={`flex items-center justify-between text-[13px] ${tom === "neutro" ? "text-suave" : cor}`}>
        {nome}
        <span className="cursor-help text-xs text-suave" title={dica} aria-label={dica}>
          ⓘ
        </span>
      </span>
      <span className={`text-xl font-bold tabular-nums ${cor}`}>{valor}</span>
      {sub && <span className="text-xs text-suave">{sub}</span>}
    </div>
  );
}

/** Rosca com legenda (vendas por produto). */
function Rosca({ fatias }: { fatias: { nome: string; v: number; valor: number }[] }) {
  const total = fatias.reduce((s, f) => s + f.v, 0);
  const R = 52;
  const C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4">
      <svg viewBox="0 0 140 140" className="h-40 w-40 shrink-0" role="img" aria-label={`Total de ${total} vendas`}>
        <circle cx="70" cy="70" r={R} fill="none" stroke="var(--color-elevado, #23262e)" strokeWidth="18" />
        {total > 0 &&
          fatias.map((f, i) => {
            const parte = (f.v / total) * C;
            const el = (
              <circle
                key={f.nome}
                cx="70"
                cy="70"
                r={R}
                fill="none"
                stroke={CORES[i % CORES.length]}
                strokeWidth="18"
                strokeDasharray={`${parte} ${C - parte}`}
                strokeDashoffset={-acc}
                transform="rotate(-90 70 70)"
              />
            );
            acc += parte;
            return el;
          })}
        <text x="70" y="64" textAnchor="middle" className="fill-current text-suave" fontSize="11">
          Total
        </text>
        <text x="70" y="85" textAnchor="middle" className="fill-current" fontSize="22" fontWeight="700">
          {total}
        </text>
      </svg>
      <ul className="flex w-full flex-col gap-2 text-xs">
        {total === 0 && <li className="text-center text-suave">Nenhuma venda por aqui</li>}
        {fatias.map((f, i) => (
          <li key={f.nome} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: CORES[i % CORES.length] }} />
            <span className="truncate" title={f.nome}>
              {f.nome}
            </span>
            <span className="ml-auto shrink-0 tabular-nums text-suave">
              {dinheiro(f.valor)} · {Math.round((f.v / total) * 100)}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Lista com barras horizontais (vendas por fonte). */
function Barras({ itens }: { itens: { nome: string; valor: number; extra: string }[] }) {
  const total = itens.reduce((s, i) => s + i.valor, 0);
  if (!total) return <p className="py-6 text-center text-sm text-suave">Nenhuma venda por aqui</p>;
  return (
    <ul className="flex flex-col gap-3">
      {itens.map((it, i) => (
        <li key={it.nome} className="flex flex-col gap-1.5">
          <span className="flex items-center justify-between text-sm">
            <span>{it.nome}</span>
            <span className="tabular-nums text-suave">
              {dinheiro(it.valor)} · {Math.round((it.valor / total) * 100)}%
            </span>
          </span>
          <span className="h-2 overflow-hidden rounded-full bg-elevado">
            <span className="block h-full rounded-full" style={{ width: `${(it.valor / total) * 100}%`, background: CORES[i % CORES.length] }} />
          </span>
          <span className="text-xs text-suave">{it.extra}</span>
        </li>
      ))}
    </ul>
  );
}

/** Anel de porcentagem (aprovação do Pix). */
function Anel({ v }: { v: number | null }) {
  const R = 40;
  const C = 2 * Math.PI * R;
  const p = v ?? 0;
  return (
    <svg viewBox="0 0 100 100" className="h-28 w-28" role="img" aria-label={`Aprovação ${pct(v)}`}>
      <circle cx="50" cy="50" r={R} fill="none" stroke="var(--color-elevado, #23262e)" strokeWidth="10" />
      <circle cx="50" cy="50" r={R} fill="none" stroke="#5ed98c" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${p * C} ${C}`} transform="rotate(-90 50 50)" />
      <text x="50" y="55" textAnchor="middle" className="fill-current" fontSize="16" fontWeight="700">
        {pct(v)}
      </text>
    </svg>
  );
}

/** Funil de conversão em faixas (impressões → vendas). */
function Funil({ f }: { f: ResumoDados["funil"] }) {
  const etapas = [
    { nome: "Impressões", v: f.impressoes },
    { nome: "Cliques", v: f.cliques },
    { nome: "Conversas", v: f.conversas || f.contatos },
    { nome: "Pix gerados", v: f.pix },
    { nome: "Vendas", v: f.vendas },
  ];
  const base = etapas[1].v || etapas[2].v || 1;
  return (
    <div className="grid grid-cols-5 gap-1.5">
      {etapas.map((e, i) => {
        const anterior = i === 0 ? null : etapas[i - 1].v;
        const taxa = i === 0 ? null : div(e.v, anterior ?? 0);
        const altura = i === 0 ? 100 : Math.max(8, Math.min(100, (e.v / base) * 100));
        return (
          <div key={e.nome} className="flex flex-col items-center gap-1.5 text-center">
            <span className="text-[11px] text-suave">{e.nome}</span>
            <div className="flex h-32 w-full items-end overflow-hidden rounded-lg bg-elevado">
              <div
                className="w-full rounded-lg"
                style={{ height: `${altura}%`, background: `linear-gradient(180deg, ${CORES[(i + 1) % CORES.length]}, ${CORES[(i + 2) % CORES.length]}88)` }}
              />
            </div>
            <span className="text-sm font-bold tabular-nums">{e.v.toLocaleString("pt-BR")}</span>
            <span className="text-[11px] tabular-nums text-suave">{taxa === null ? "100%" : pct(taxa)}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Colunas verticais (vendas por dia da semana / por hora). */
function Colunas({ valores, rotulos, destaque }: { valores: number[]; rotulos: string[]; destaque?: boolean }) {
  const max = Math.max(...valores, 0);
  const total = valores.reduce((s, v) => s + v, 0);
  if (!total) return <p className="py-6 text-center text-sm text-suave">Nenhuma venda por aqui</p>;
  return (
    <div className="flex h-40 items-end gap-1">
      {valores.map((v, i) => (
        <div key={rotulos[i]} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${rotulos[i]}: ${v} venda${v === 1 ? "" : "s"}`}>
          {v > 0 && <span className="text-[10px] tabular-nums text-suave">{destaque ? `${Math.round((v / total) * 100)}%` : v}</span>}
          <div className="w-full rounded-t-md bg-[#4f7cff]" style={{ height: `${max ? Math.max(3, (v / max) * 100) : 0}%`, opacity: v ? 1 : 0.25 }} />
          <span className="text-[10px] text-suave">{rotulos[i]}</span>
        </div>
      ))}
    </div>
  );
}

const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const HORAS = Array.from({ length: 24 }, (_, h) => String(h));

export function ResumoTrafego({
  status,
  campanhasMarcadas,
  atualizado,
  sincronizando,
  onAtualizar,
  versao,
}: {
  status: StatusMeta;
  campanhasMarcadas: string[];
  atualizado: string;
  sincronizando: boolean;
  onAtualizar: () => void;
  /** muda depois de cada sincronização para recarregar */
  versao: number;
}) {
  const [f, setF] = useState<FiltrosResumo>({ periodo: "hoje", conta: "", fonte: "", produto: "" });
  const [dados, setDados] = useState<ResumoDados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [produtos, setProdutos] = useState<{ id: string; nome: string }[]>([]);

  useEffect(() => {
    void createClient()
      .from("produtos")
      .select("id, nome")
      .order("criado_em", { ascending: false })
      .then(({ data }) => setProdutos((data ?? []) as { id: string; nome: string }[]));
  }, []);

  const carregar = useCallback(async () => {
    try {
      setErro(null);
      setDados(await resumo(f, campanhasMarcadas));
    } catch {
      setErro("Não consegui carregar o resumo.");
    }
  }, [f, campanhasMarcadas]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- recarrega ao mudar filtros ou depois de sincronizar
    void carregar();
  }, [carregar, versao]);

  const d = dados;
  const custoAnuncio = d ? d.gasto + d.imposto_meta : 0;
  const liquido = d ? d.faturamento_bruto - d.taxas : 0;
  const lucro = d ? d.faturamento_bruto - d.taxas - d.custo_produtos - d.imposto_venda - custoAnuncio : 0;
  const roas = d ? div(d.faturamento_bruto, custoAnuncio) : null;
  const roi = d ? div(lucro, custoAnuncio) : null;
  const margem = d ? div(lucro, d.faturamento_bruto) : null;
  const aprovacao = d ? div(d.pix_gerados_pagos, d.pix_gerados) : null;
  const pedidos = d ? d.vendas + d.upsells : 0;

  return (
    <section className="flex flex-col gap-3" aria-label="Resumo">
      {/* cabeçalho com filtros */}
      <div className="flex flex-col gap-4 rounded-2xl border border-borda bg-cartao p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-base font-semibold">Resumo</h2>
          {campanhasMarcadas.length > 0 && (
            <span className="rounded-full bg-elevado px-2.5 py-0.5 text-xs text-suave">
              das {campanhasMarcadas.length} campanha{campanhasMarcadas.length > 1 ? "s" : ""} marcada{campanhasMarcadas.length > 1 ? "s" : ""}
            </span>
          )}
          <span className="ml-auto text-xs text-suave">Atualizado {atualizado}</span>
          <button
            type="button"
            onClick={onAtualizar}
            disabled={sincronizando}
            className="min-h-10 rounded-[10px] bg-limao px-5 text-sm font-bold text-fundo hover:brightness-110 disabled:opacity-60"
          >
            {sincronizando ? "Atualizando…" : "Atualizar"}
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1.5 text-[13px] text-suave">
            Período de visualização
            <select className={selectCls} value={f.periodo} onChange={(e) => setF({ ...f, periodo: e.target.value as Periodo })}>
              {PERIODOS.map((p) => (
                <option key={p.v} value={p.v}>
                  {p.nome}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] text-suave">
            Conta de anúncio
            <select className={selectCls} value={f.conta} onChange={(e) => setF({ ...f, conta: e.target.value })}>
              <option value="">Qualquer</option>
              {status.contas
                .filter((c) => status.escolhidas.includes(c.id))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                  </option>
                ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] text-suave">
            Fonte de tráfego
            <select className={selectCls} value={f.fonte} onChange={(e) => setF({ ...f, fonte: e.target.value as FiltrosResumo["fonte"] })}>
              <option value="">Qualquer</option>
              <option value="meta">Meta Ads</option>
              <option value="organico">Orgânico / direto</option>
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] text-suave">
            Produto
            <select className={selectCls} value={f.produto} onChange={(e) => setF({ ...f, produto: e.target.value })}>
              <option value="">Qualquer</option>
              {produtos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {erro && <p className="text-sm text-vermelho">{erro}</p>}
      {!d && !erro && <p className="text-sm text-suave">Carregando…</p>}

      {d && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi nome="Faturamento líquido" valor={dinheiro(liquido)} dica="Tudo que foi pago (produto + upsell) menos a taxa do gateway" />
            <Kpi nome="Gastos com anúncios" valor={dinheiro(custoAnuncio)} dica="Gasto no Meta + imposto do Meta configurado em ⚙" />
            <Kpi nome="ROAS" valor={vezes(roas)} dica="Faturamento ÷ gasto com anúncio" tom={roas === null ? "neutro" : roas >= 1 ? "bom" : "ruim"} />
            <Kpi nome="Lucro" valor={dinheiro(lucro)} dica="Faturamento − gasto − imposto do Meta − taxas − custo de produto − imposto sobre venda" tom={tomDe(lucro)} />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Bloco titulo="Vendas por produto" dica="Pix pagos no período, por produto (inclui upsell)" className="lg:row-span-3">
              <Rosca fatias={d.por_produto.map((p) => ({ nome: p.nome, v: Number(p.vendas), valor: Number(p.valor) }))} />
            </Bloco>
            <Kpi nome="Vendas pendentes" valor={dinheiro(d.pendentes_valor)} sub={`${d.pendentes} Pix aguardando pagamento`} dica="Pix gerados no período que ainda não foram pagos (o robô segue cobrando)" />
            <Kpi nome="ROI" valor={pct(roi)} dica="Lucro ÷ gasto com anúncio" tom={tomDe(roi)} />
            <Kpi nome="Custos de produto" valor={dinheiro(d.custo_produtos)} dica="Custo cadastrado em cada produto × vendas" />
            <Kpi nome="Vendas aprovadas" valor={pedidos.toLocaleString("pt-BR")} sub={`${d.vendas} produto · ${d.upsells} upsell`} dica="Pix pagos no período" />
            <Kpi nome="Margem" valor={pct(margem)} dica="Lucro ÷ faturamento" tom={tomDe(margem)} />
            <Kpi nome="Faturamento bruto" valor={dinheiro(d.faturamento_bruto)} dica="Soma de todos os Pix pagos, antes das taxas" />
            <Kpi nome="Pix expirados" valor={dinheiro(d.expirados_valor)} sub={`${d.expirados} Pix venceram sem pagar`} dica="Pix gerados no período que venceram sem pagamento" tom={d.expirados ? "ruim" : "neutro"} />
            <Kpi nome="Imposto" valor={dinheiro(d.imposto_venda + d.imposto_meta)} dica="Imposto sobre venda + imposto do Meta (configurados em ⚙)" />
            <Kpi nome="Taxas" valor={dinheiro(d.taxas)} dica="Taxas do gateway de pagamento" />
            <Kpi nome="Ticket médio (ARPU)" valor={d.vendas ? dinheiro(d.faturamento_bruto / d.vendas) : "N/A"} dica="Faturamento ÷ vendas (com upsell)" />
            <Kpi nome="Custo por venda (CPA)" valor={d.vendas ? dinheiro(custoAnuncio / d.vendas) : "N/A"} dica="Gasto com anúncio ÷ vendas" />
          </div>

          <div className="grid gap-3 lg:grid-cols-3">
            <Bloco titulo="Vendas por fonte" dica="De onde vieram as vendas pagas: anúncio do Meta ou orgânico/direto">
              <Barras
                itens={d.por_fonte.map((x) => ({
                  nome: x.fonte === "meta" ? "Meta Ads" : "Orgânico / direto",
                  valor: Number(x.valor),
                  extra: `${x.vendas} venda${Number(x.vendas) === 1 ? "" : "s"}`,
                }))}
              />
            </Bloco>
            <Bloco titulo="Taxa de aprovação do Pix" dica="Pix do produto principal gerados no período que já foram pagos">
              <div className="flex flex-1 items-center justify-center gap-5">
                <Anel v={aprovacao} />
                <div className="flex flex-col gap-1 text-sm">
                  <span>
                    <b className="tabular-nums">{d.pix_gerados_pagos}</b> <span className="text-suave">pagos</span>
                  </span>
                  <span>
                    <b className="tabular-nums">{d.pix_gerados}</b> <span className="text-suave">gerados</span>
                  </span>
                </div>
              </div>
            </Bloco>
            <Bloco titulo="Funil de conversão (Meta Ads)" dica="Do anúncio até a venda. A % de cada etapa é sobre a etapa anterior">
              <Funil f={d.funil} />
            </Bloco>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <Bloco titulo="Vendas por dia da semana" dica="Em que dia as vendas foram pagas (horário de Brasília)">
              <Colunas valores={d.por_dia_semana} rotulos={DIAS} destaque />
            </Bloco>
            <Bloco titulo="Vendas por horário" dica="Em que hora as vendas foram pagas (horário de Brasília)">
              <Colunas valores={d.por_hora} rotulos={HORAS} />
            </Bloco>
          </div>
        </>
      )}
    </section>
  );
}
