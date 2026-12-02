"use client";

// Menu "Resumo": visão rápida de Vendas e Atendimento (cartões com ícone, vendas por período e por instância)
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { brl } from "@/lib/dinheiro";
import { intervaloDias, type Periodo } from "@/modulos/trafego/api";

type Instancia = { nome: string; vendas?: number; receita?: number; leads?: number };
type Dados = {
  vendas: {
    leads: number;
    receita: number;
    vendas: number;
    upsells: number;
    investimento: number;
    lucro: number;
    serie: { rot: string; vendas: number; receita: number }[];
    por_instancia: Instancia[];
  };
  atendimento: {
    leads: number;
    responderam: number;
    conversas: number;
    msgs_cliente: number;
    msgs_robo: number;
    msgs_humano: number;
    com_humano: number;
    tempo_resposta_seg: number | null;
    serie: { rot: string; leads: number }[];
    por_instancia: Instancia[];
  };
};

const PERIODOS: { v: Periodo; nome: string }[] = [
  { v: "hoje", nome: "Hoje" },
  { v: "ontem", nome: "Ontem" },
  { v: "7d", nome: "7 dias" },
  { v: "30d", nome: "30 dias" },
  { v: "mes", nome: "Mês" },
];

const ROXO = "#8b5cf6";
const num = (v: number) => v.toLocaleString("pt-BR");
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(2).replace(".", ",")}%` : "—");
const nomeInstancia = (n: string) => (n === "Sem número" ? "Número removido" : n);
function duracao(seg: number | null) {
  if (seg === null) return "—";
  if (seg < 60) return `${seg}s`;
  if (seg < 3600) return `${Math.round(seg / 60)} min`;
  return `${(seg / 3600).toFixed(1).replace(".", ",")} h`;
}

/* ----------------------------- ícones ----------------------------- */
const ip = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
const I = {
  lead: (
    <svg {...ip}>
      <circle cx="9" cy="8" r="4" />
      <path d="M2 21a7 7 0 0 1 14 0M19 8v6M16 11h6" />
    </svg>
  ),
  dinheiro: (
    <svg {...ip}>
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  ),
  ticket: (
    <svg {...ip}>
      <path d="M3 17l6-6 4 4 8-8M15 7h6v6" />
    </svg>
  ),
  sacola: (
    <svg {...ip}>
      <path d="M5 8h14l-1 13H6L5 8z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
    </svg>
  ),
  megafone: (
    <svg {...ip}>
      <path d="M3 11v2a1 1 0 0 0 1 1h3l6 5V5L7 10H4a1 1 0 0 0-1 1zM17 8a5 5 0 0 1 0 8" />
    </svg>
  ),
  carteira: (
    <svg {...ip}>
      <rect x="3" y="6" width="18" height="14" rx="2" />
      <path d="M16 13h2M3 10h18" />
    </svg>
  ),
  raio: (
    <svg {...ip}>
      <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
    </svg>
  ),
  porcento: (
    <svg {...ip}>
      <path d="M19 5L5 19" />
      <circle cx="7" cy="7" r="2" />
      <circle cx="17" cy="17" r="2" />
    </svg>
  ),
  balao: (
    <svg {...ip}>
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
    </svg>
  ),
  relogio: (
    <svg {...ip}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  robo: (
    <svg {...ip}>
      <rect x="4" y="8" width="16" height="12" rx="3" />
      <path d="M12 4v4M9 13h.01M15 13h.01" />
    </svg>
  ),
  pessoa: (
    <svg {...ip}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  ),
  check: (
    <svg {...ip}>
      <path d="M20 6L9 17l-5-5" />
    </svg>
  ),
  filtro: (
    <svg {...ip}>
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="18" cy="18" r="2" />
    </svg>
  ),
};

/* ---------------------------- componentes ---------------------------- */
function Kpi({ icone, cor, nome, valor, tom }: { icone: ReactNode; cor: string; nome: string; valor: string; tom?: "verde" | "vermelho" | "roxo" }) {
  const corValor = tom === "verde" ? "text-[#1fbf7a]" : tom === "vermelho" ? "text-[#ff4d4d]" : tom === "roxo" ? "text-[#a78bfa]" : "text-texto";
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-2xl border border-borda bg-gradient-to-br from-cartao to-fundo p-2.5 sm:gap-3 sm:p-3.5">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-white sm:h-11 sm:w-11 [&>svg]:h-[18px] [&>svg]:w-[18px] sm:[&>svg]:h-5 sm:[&>svg]:w-5" style={{ background: cor }}>
        {icone}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-[11.5px] leading-tight text-suave sm:truncate sm:text-[13px]">{nome}</span>
        <span className={`whitespace-nowrap text-[14px] font-bold tracking-tight tabular-nums sm:text-xl sm:tracking-normal ${corValor}`}>{valor}</span>
      </span>
    </div>
  );
}

function Painel({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-4 overflow-hidden rounded-3xl border border-borda bg-cartao p-4 sm:p-5">
      <h2 className="flex items-center gap-3 text-lg font-semibold">
        <span className="h-6 w-1.5 rounded-full" style={{ background: `linear-gradient(180deg, ${ROXO}, #c084fc)` }} />
        {titulo}
      </h2>
      {children}
    </section>
  );
}

/** Curva suave (Catmull-Rom → Bézier). */
function caminho(pts: [number, number][], minY: number, maxY: number) {
  const cl = (y: number) => Math.min(maxY, Math.max(minY, y));
  if (pts.length < 2) return "";
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, cl(p1[1] + (p2[1] - p0[1]) / 6)];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, cl(p2[1] - (p3[1] - p1[1]) / 6)];
    d += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}`;
  }
  return d;
}

/** Largura real do contêiner, para o gráfico não esticar o texto. */
function useLargura() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function GraficoLinha(props: { pontos: { rot: string; v: number }[]; formatar: (v: number) => string }) {
  const [ref, w] = useLargura();
  return (
    <div ref={ref} className="w-full min-w-0">
      {w > 0 && <LinhaSvg {...props} W={w} />}
    </div>
  );
}

function LinhaSvg({ pontos, formatar, W }: { pontos: { rot: string; v: number }[]; formatar: (v: number) => string; W: number }) {
  const H = W < 500 ? 200 : 250;
  const esq = 8;
  const dir = 52;
  const topo = 14;
  const base = 26;
  const max = Math.max(...pontos.map((p) => p.v), 0);
  if (!pontos.length || max === 0) return <p className="py-10 text-center text-sm text-suave">Nenhum dado no período</p>;
  const teto = max * 1.15;
  const x = (i: number) => esq + (pontos.length === 1 ? 0 : (i / (pontos.length - 1)) * (W - esq - dir));
  const y = (v: number) => topo + (1 - v / teto) * (H - topo - base);
  const pts = pontos.map((p, i) => [x(i), y(p.v)] as [number, number]);
  const linha = caminho(pts, topo, H - base);
  const area = `${linha} L${pts[pts.length - 1][0]},${H - base} L${pts[0][0]},${H - base} Z`;
  const marcas = [0, 0.33, 0.66, 1].map((f) => teto * f);
  const passo = Math.max(1, Math.ceil(pontos.length / Math.max(3, Math.floor((W - dir) / 60))));
  const mostrarPontos = pontos.length <= 31;

  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block" role="img" aria-label="Gráfico por período">
      <defs>
        <linearGradient id="areaRoxa" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={ROXO} stopOpacity="0.35" />
          <stop offset="100%" stopColor={ROXO} stopOpacity="0" />
        </linearGradient>
      </defs>
      {marcas.map((m) => (
        <g key={m}>
          <line x1={esq} x2={W - dir} y1={y(m)} y2={y(m)} stroke="#262b35" strokeWidth="1" />
          <text x={W - dir + 6} y={y(m) + 4} fontSize="11" className="fill-current text-suave">
            {formatar(m)}
          </text>
        </g>
      ))}
      <path d={area} fill="url(#areaRoxa)" />
      <path d={linha} fill="none" stroke={ROXO} strokeWidth="3.5" strokeLinecap="round" />
      {mostrarPontos &&
        pts.map(([px, py], i) =>
          pontos[i].v > 0 ? (
            <circle key={pontos[i].rot} cx={px} cy={py} r="4.5" fill="#e879f9" stroke="#14171d" strokeWidth="1.5">
              <title>{`${pontos[i].rot}: ${formatar(pontos[i].v)}`}</title>
            </circle>
          ) : null,
        )}
      {pontos.map((p, i) =>
        i % passo === 0 || i === pontos.length - 1 ? (
          <text key={p.rot} x={x(i)} y={H - 6} fontSize="11" textAnchor={i === 0 ? "start" : i === pontos.length - 1 ? "end" : "middle"} className="fill-current text-suave">
            {p.rot}
          </text>
        ) : null,
      )}
    </svg>
  );
}

function GraficoBarras({ itens, formatar }: { itens: { nome: string; v: number }[]; formatar: (v: number) => string }) {
  const max = Math.max(...itens.map((i) => i.v), 0);
  if (!itens.length || max === 0) return <p className="py-10 text-center text-sm text-suave">Nenhum dado no período</p>;
  return (
    <div className="flex h-56 min-w-0 items-end gap-2 overflow-x-auto pb-1 sm:gap-3">
      {itens.map((it) => (
        <div key={it.nome} className="flex h-full min-w-12 flex-1 flex-col items-center justify-end gap-1.5" title={`${it.nome}: ${formatar(it.v)}`}>
          <span className="text-xs font-semibold tabular-nums">{formatar(it.v)}</span>
          <div className="w-full max-w-12 rounded-t-full rounded-b-md bg-[#2563eb]" style={{ height: `${Math.max(6, (it.v / max) * 100)}%` }} />
          <span className="w-full truncate text-center text-[11px] text-suave">{it.nome}</span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------ página ------------------------------ */
export function ResumoCliente() {
  const [aba, setAba] = useState<"vendas" | "atendimento">("vendas");
  const [periodo, setPeriodo] = useState<Periodo>("mes");
  const [numero, setNumero] = useState("");
  const [verFiltros, setVerFiltros] = useState(false);
  const [numeros, setNumeros] = useState<{ id: string; nome: string }[]>([]);
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    void createClient()
      .from("numeros")
      .select("id, nome, telefone")
      .order("criado_em")
      .then(({ data }) => setNumeros(((data ?? []) as { id: string; nome: string | null; telefone: string | null }[]).map((n) => ({ id: n.id, nome: n.nome || n.telefone || "Número" }))));
  }, []);

  const carregar = useCallback(async () => {
    const [ini, fim] = intervaloDias(periodo);
    const { data, error } = await createClient().rpc("resumo_geral", { p_inicio: ini, p_fim: fim, p_numero: numero || null });
    if (error) setErro("Não consegui carregar o resumo.");
    else {
      setErro(null);
      setDados(data as Dados);
    }
  }, [periodo, numero]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega ao abrir e ao trocar filtros
    void carregar();
    const t = setInterval(() => void carregar(), 60_000);
    return () => clearInterval(t);
  }, [carregar]);

  const v = dados?.vendas;
  const a = dados?.atendimento;
  const roas = v && v.investimento > 0 ? (v.receita / v.investimento).toFixed(2).replace(".", ",") : "—";
  const ticket = v && v.vendas > 0 ? brl(Math.round(v.receita / v.vendas)) : "—";

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      {/* abas */}
      <div className="grid min-w-0 grid-cols-2 gap-1 rounded-2xl border border-borda bg-cartao p-1.5" role="tablist" aria-label="Resumo">
        {(
          [
            { v: "vendas", nome: "Vendas", icone: I.sacola },
            { v: "atendimento", nome: "Atendimento", icone: I.balao },
          ] as const
        ).map((t) => (
          <button
            key={t.v}
            type="button"
            role="tab"
            aria-selected={aba === t.v}
            onClick={() => setAba(t.v)}
            className={`flex min-h-12 items-center justify-center gap-2 rounded-xl text-base font-medium transition ${
              aba === t.v ? "text-white shadow-lg" : "text-texto/90 hover:bg-elevado"
            }`}
            style={aba === t.v ? { background: `linear-gradient(135deg, ${ROXO}, #a78bfa)` } : undefined}
          >
            {t.icone}
            {t.nome}
          </button>
        ))}
      </div>

      {/* período e filtros */}
      <div className="flex min-w-0 items-center justify-end gap-2">
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto rounded-full border border-borda bg-cartao p-1 sm:flex-none">
          {PERIODOS.map((p) => (
            <button
              key={p.v}
              type="button"
              onClick={() => setPeriodo(p.v)}
              className={`min-h-9 shrink-0 rounded-full px-2.5 text-[13px] sm:px-3.5 sm:text-sm ${periodo === p.v ? "bg-elevado font-semibold text-texto" : "text-suave hover:text-texto"}`}
            >
              {p.nome}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setVerFiltros((x) => !x)}
          aria-label="Filtros"
          aria-expanded={verFiltros}
          className={`grid h-10 w-10 shrink-0 place-items-center rounded-full border sm:h-11 sm:w-11 ${numero ? "border-[#8b5cf6] text-[#a78bfa]" : "border-borda text-texto"} bg-cartao hover:bg-elevado`}
        >
          {I.filtro}
        </button>
      </div>
      {verFiltros && (
        <label className="flex flex-col gap-1.5 self-end text-[13px] text-suave sm:w-72">
          Instância (número do WhatsApp)
          <select
            value={numero}
            onChange={(e) => setNumero(e.target.value)}
            className="min-h-11 rounded-[10px] border border-borda bg-fundo px-3 text-sm text-texto focus:border-[#8b5cf6] focus:outline-none"
          >
            <option value="">Todas</option>
            {numeros.map((n) => (
              <option key={n.id} value={n.id}>
                {n.nome}
              </option>
            ))}
          </select>
        </label>
      )}

      {erro && <p className="text-sm text-vermelho">{erro}</p>}
      {!dados && !erro && <p className="text-sm text-suave">Carregando…</p>}

      {v && aba === "vendas" && (
        <>
          <div className="grid min-w-0 grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            <Kpi icone={I.lead} cor="#2563eb" nome="Novos leads" valor={num(v.leads)} />
            <Kpi icone={I.dinheiro} cor="#0f9b6c" nome="Receita" valor={brl(v.receita)} tom="verde" />
            <Kpi icone={I.ticket} cor="#7c3aed" nome="Ticket médio" valor={ticket} tom="verde" />
            <Kpi icone={I.sacola} cor="#4f46e5" nome="Vendas" valor={num(v.vendas + v.upsells)} />
            <Kpi icone={I.megafone} cor="#2563eb" nome="Investimento Meta" valor={brl(v.investimento)} tom="verde" />
            <Kpi icone={I.carteira} cor="#0f9b6c" nome="Lucro" valor={brl(v.lucro)} tom={v.lucro < 0 ? "vermelho" : "verde"} />
            <Kpi icone={I.raio} cor="#ea580c" nome="ROAS" valor={roas} />
            <Kpi icone={I.porcento} cor="#e879f9" nome="Taxa de conv." valor={pct(v.vendas, v.leads)} tom="roxo" />
          </div>
          <div className="grid min-w-0 gap-4 lg:grid-cols-5">
            <div className="min-w-0 lg:col-span-3">
              <Painel titulo="Vendas por período">
                <GraficoLinha pontos={v.serie.map((s) => ({ rot: s.rot, v: s.vendas }))} formatar={(x) => num(Math.round(x))} />
              </Painel>
            </div>
            <div className="min-w-0 lg:col-span-2">
              <Painel titulo="Vendas por instância">
                <GraficoBarras itens={v.por_instancia.map((i) => ({ nome: nomeInstancia(i.nome), v: Number(i.vendas ?? 0) }))} formatar={num} />
              </Painel>
            </div>
          </div>
          <Painel titulo="Receita por período">
            <GraficoLinha pontos={v.serie.map((s) => ({ rot: s.rot, v: s.receita }))} formatar={(x) => `R$ ${Math.round(x / 100).toLocaleString("pt-BR")}`} />
          </Painel>
        </>
      )}

      {a && aba === "atendimento" && (
        <>
          <div className="grid min-w-0 grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            <Kpi icone={I.lead} cor="#2563eb" nome="Novos leads" valor={num(a.leads)} />
            <Kpi icone={I.check} cor="#0f9b6c" nome="Responderam" valor={`${num(a.responderam)} · ${pct(a.responderam, a.leads)}`} tom="verde" />
            <Kpi icone={I.balao} cor="#4f46e5" nome="Conversas no período" valor={num(a.conversas)} />
            <Kpi icone={I.relogio} cor="#ea580c" nome="Tempo de resposta" valor={duracao(a.tempo_resposta_seg)} />
            <Kpi icone={I.balao} cor="#7c3aed" nome="Mensagens recebidas" valor={num(a.msgs_cliente)} />
            <Kpi icone={I.robo} cor="#2563eb" nome="Enviadas pelo robô" valor={num(a.msgs_robo)} />
            <Kpi icone={I.pessoa} cor="#e879f9" nome="Atendidos por humano" valor={num(a.com_humano)} tom="roxo" />
            <Kpi icone={I.pessoa} cor="#0f9b6c" nome="Mensagens do humano" valor={num(a.msgs_humano)} />
          </div>
          <div className="grid min-w-0 gap-4 lg:grid-cols-5">
            <div className="min-w-0 lg:col-span-3">
              <Painel titulo="Leads por período">
                <GraficoLinha pontos={a.serie.map((s) => ({ rot: s.rot, v: s.leads }))} formatar={(x) => num(Math.round(x))} />
              </Painel>
            </div>
            <div className="min-w-0 lg:col-span-2">
              <Painel titulo="Leads por instância">
                <GraficoBarras itens={a.por_instancia.map((i) => ({ nome: nomeInstancia(i.nome), v: Number(i.leads ?? 0) }))} formatar={num} />
              </Painel>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
