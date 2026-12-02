"use client";

// Teste A/B de funis: cada lead novo sorteia um funil (fixo para ele) e aqui você compara e escolhe o vencedor.
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Card } from "@/components/ui";
import { brl } from "@/lib/dinheiro";

type Funil = { id: string; nome: string; ativo: boolean; padrao: boolean };
type Teste = { id: string; nome: string; funis: string[]; pesos: number[]; ativo: boolean; vencedor: string | null; criado_em: string; encerrado_em: string | null };
type Resultado = { funil_id: string; nome: string; leads: number; responderam: number; pix: number; vendas: number; upsells: number; receita: number };

const LETRAS = ["A", "B", "C"];
const MINIMO = 100; // leads por funil para o resultado começar a valer
const selectCls = "w-full min-h-11 rounded-[10px] border border-borda bg-fundo px-3 text-sm text-texto focus:border-limao focus:outline-none";
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1).replace(".", ",")}%` : "—");

/** Chance (0–1) de o funil "b" converter melhor que o "a" (teste z de duas proporções, aproximação normal). */
function chanceMelhor(a: Resultado, b: Resultado) {
  if (!a.leads || !b.leads) return null;
  const pa = a.vendas / a.leads;
  const pb = b.vendas / b.leads;
  const se = Math.sqrt((pa * (1 - pa)) / a.leads + (pb * (1 - pb)) / b.leads);
  if (se === 0) return pa === pb ? 0.5 : pb > pa ? 1 : 0;
  const z = (pb - pa) / se;
  // CDF normal (aproximação de Abramowitz-Stegun)
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

function dias(iso: string) {
  const d = (Date.now() - new Date(iso).getTime()) / 86_400_000;
  return d < 1 ? `${Math.max(1, Math.round(d * 24))} h` : `${Math.floor(d)} dia${Math.floor(d) > 1 ? "s" : ""}`;
}

export function TesteAB() {
  const [funis, setFunis] = useState<Funil[]>([]);
  const [teste, setTeste] = useState<Teste | null | undefined>(undefined);
  const [anteriores, setAnteriores] = useState<Teste[]>([]);
  const [res, setRes] = useState<Resultado[]>([]);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [pesoA, setPesoA] = useState(50);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState(false);

  const carregar = useCallback(async () => {
    const sb = createClient();
    const [{ data: fs }, { data: ts }] = await Promise.all([
      sb.from("funis").select("id, nome, ativo, padrao").order("atualizado_em", { ascending: false }),
      sb.from("testes_ab").select("*").order("criado_em", { ascending: false }).limit(6),
    ]);
    const lista = (fs ?? []) as Funil[];
    setFunis(lista);
    const todos = (ts ?? []) as Teste[];
    const ativo = todos.find((t) => t.ativo) ?? null;
    setTeste(ativo);
    setAnteriores(todos.filter((t) => !t.ativo).slice(0, 3));
    if (ativo) {
      const { data } = await sb.rpc("resultado_teste_ab", { p_teste: ativo.id });
      setRes(((data ?? []) as Resultado[]).map((r) => ({ ...r, leads: +r.leads, responderam: +r.responderam, pix: +r.pix, vendas: +r.vendas, upsells: +r.upsells, receita: +r.receita })));
    }
    setA((x) => x || lista.find((f) => f.padrao)?.id || "");
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega ao abrir e a cada minuto
    void carregar();
    const t = setInterval(() => void carregar(), 60_000);
    return () => clearInterval(t);
  }, [carregar]);

  async function comecar() {
    if (!a || !b || a === b) return setErro("Escolha dois funis diferentes.");
    setOcupado(true);
    setErro(null);
    const sb = createClient();
    const {
      data: { user },
    } = await sb.auth.getUser();
    const nomeA = funis.find((f) => f.id === a)?.nome ?? "A";
    const nomeB = funis.find((f) => f.id === b)?.nome ?? "B";
    // os dois precisam estar ativos para o robô usá-los
    await sb.from("funis").update({ ativo: true }).in("id", [a, b]);
    const { error } = await sb.from("testes_ab").insert({ dono_id: user?.id, nome: `${nomeA} × ${nomeB}`, funis: [a, b], pesos: [pesoA, 100 - pesoA] });
    setOcupado(false);
    if (error) return setErro(error.message.includes("testes_ab_um_ativo") ? "Já existe um teste rodando." : "Não consegui começar o teste.");
    setAberto(false);
    void carregar();
  }

  async function encerrar(vencedor: string | null) {
    if (!teste) return;
    const nome = vencedor ? funis.find((f) => f.id === vencedor)?.nome : null;
    if (!confirm(vencedor ? `Encerrar o teste e deixar "${nome}" como funil padrão para todos os leads novos?` : "Encerrar o teste sem escolher vencedor? O funil padrão continua o mesmo.")) return;
    setOcupado(true);
    const sb = createClient();
    if (vencedor) {
      await sb.from("funis").update({ padrao: false }).neq("id", vencedor);
      await sb.from("funis").update({ padrao: true, ativo: true }).eq("id", vencedor);
    }
    await sb.from("testes_ab").update({ ativo: false, vencedor, encerrado_em: new Date().toISOString() }).eq("id", teste.id);
    setOcupado(false);
    setRes([]);
    void carregar();
  }

  if (teste === undefined) return null;

  /* ---------------- sem teste rodando ---------------- */
  if (!teste)
    return (
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-base font-semibold">🧪 Teste A/B de funis</h2>
            <p className="text-sm text-suave">Divida os leads novos entre dois funis e veja qual vende mais antes de trocar de vez.</p>
          </div>
          {!aberto && (
            <button type="button" onClick={() => setAberto(true)} className="min-h-11 rounded-[10px] bg-limao px-5 text-sm font-bold text-fundo hover:brightness-110">
              Criar teste A/B
            </button>
          )}
        </div>
        {aberto && (
          <div className="flex flex-col gap-4 rounded-xl border border-borda bg-fundo p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-[13px] text-suave">
                Funil A (o atual)
                <select className={selectCls} value={a} onChange={(e) => setA(e.target.value)}>
                  <option value="">Escolha…</option>
                  {funis.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.nome}
                      {f.padrao ? " (padrão)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-[13px] text-suave">
                Funil B (o desafiante)
                <select className={selectCls} value={b} onChange={(e) => setB(e.target.value)}>
                  <option value="">Escolha…</option>
                  {funis
                    .filter((f) => f.id !== a)
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.nome}
                        {f.ativo ? "" : " (desligado: será ligado)"}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <label className="flex flex-col gap-2 text-[13px] text-suave">
              Divisão dos leads: <b className="text-texto">A {pesoA}% · B {100 - pesoA}%</b>
              <input type="range" min={10} max={90} step={5} value={pesoA} onChange={(e) => setPesoA(Number(e.target.value))} className="accent-[#5ed98c]" />
            </label>
            <ul className="list-disc pl-5 text-xs text-suave">
              <li>Só entram leads que chegarem depois de começar. Cada lead fica sempre no mesmo funil.</li>
              <li>Regras de entrada por anúncio, campanha ou palavra-chave continuam valendo antes do sorteio.</li>
              <li>Para o resultado valer, espere pelo menos {MINIMO} leads em cada funil.</li>
            </ul>
            {erro && <p className="text-sm text-vermelho">{erro}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={ocupado} onClick={() => void comecar()} className="min-h-11 rounded-[10px] bg-limao px-5 text-sm font-bold text-fundo hover:brightness-110 disabled:opacity-60">
                {ocupado ? "Começando…" : "▶ Começar teste"}
              </button>
              <button type="button" onClick={() => setAberto(false)} className="min-h-11 rounded-[10px] border border-borda px-4 text-sm hover:bg-elevado">
                Cancelar
              </button>
            </div>
          </div>
        )}
        {anteriores.length > 0 && (
          <ul className="flex flex-col gap-1 text-xs text-suave">
            {anteriores.map((t) => (
              <li key={t.id}>
                Teste anterior: {t.nome} — {t.vencedor ? `vencedor: ${funis.find((f) => f.id === t.vencedor)?.nome ?? "funil apagado"}` : "encerrado sem vencedor"}
              </li>
            ))}
          </ul>
        )}
      </Card>
    );

  /* ---------------- teste rodando ---------------- */
  const [ra, rb] = [res.find((r) => r.funil_id === teste.funis[0]), res.find((r) => r.funil_id === teste.funis[1])];
  const chanceB = ra && rb ? chanceMelhor(ra, rb) : null;
  const poucos = res.some((r) => r.leads < MINIMO);
  const lider = ra && rb && chanceB !== null ? (chanceB >= 0.5 ? rb : ra) : null;
  const confianca = chanceB === null ? null : Math.max(chanceB, 1 - chanceB);
  let veredito: string;
  if (!ra || !rb || ra.leads + rb.leads === 0) veredito = "Aguardando os primeiros leads.";
  else if (poucos) veredito = `Ainda cedo: espere ${MINIMO} leads em cada funil (faltam ${Math.max(0, MINIMO - Math.min(ra.leads, rb.leads))}). Por enquanto ${lider?.nome ?? "—"} está na frente.`;
  else if (confianca !== null && confianca >= 0.95) veredito = `🏆 ${lider?.nome} converte melhor, com ${Math.round(confianca * 100)}% de confiança. Pode encerrar e usar ele.`;
  else veredito = `${lider?.nome} está na frente, mas com ${Math.round((confianca ?? 0) * 100)}% de confiança. Deixe rodar mais um pouco (o ideal é 95%).`;

  const linhas: { nome: string; v: (r: Resultado) => string; destaque?: (r: Resultado) => number }[] = [
    { nome: "Leads", v: (r) => r.leads.toLocaleString("pt-BR") },
    { nome: "Responderam", v: (r) => `${r.responderam} · ${pct(r.responderam, r.leads)}`, destaque: (r) => (r.leads ? r.responderam / r.leads : 0) },
    { nome: "Geraram Pix", v: (r) => `${r.pix} · ${pct(r.pix, r.leads)}`, destaque: (r) => (r.leads ? r.pix / r.leads : 0) },
    { nome: "Vendas", v: (r) => r.vendas.toLocaleString("pt-BR") },
    { nome: "Conversão (vendas ÷ leads)", v: (r) => pct(r.vendas, r.leads), destaque: (r) => (r.leads ? r.vendas / r.leads : 0) },
    { nome: "Pix pagos (vendas ÷ Pix)", v: (r) => pct(r.vendas, r.pix), destaque: (r) => (r.pix ? r.vendas / r.pix : 0) },
    { nome: "Upsells", v: (r) => r.upsells.toLocaleString("pt-BR") },
    { nome: "Receita", v: (r) => brl(r.receita) },
    { nome: "Receita por lead", v: (r) => (r.leads ? brl(Math.round(r.receita / r.leads)) : "—"), destaque: (r) => (r.leads ? r.receita / r.leads : 0) },
  ];
  const ordem = teste.funis.map((id) => res.find((r) => r.funil_id === id)).filter(Boolean) as Resultado[];

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            🧪 Teste A/B rodando
            <span className="rounded-full bg-limao-escuro px-2.5 py-0.5 text-xs font-bold text-limao">há {dias(teste.criado_em)}</span>
          </h2>
          <p className="text-sm text-suave">
            Divisão: {teste.funis.map((_, i) => `${LETRAS[i]} ${teste.pesos[i]}%`).join(" · ")}
          </p>
        </div>
        <button type="button" disabled={ocupado} onClick={() => void encerrar(null)} className="min-h-10 rounded-[10px] border border-borda px-4 text-sm hover:border-vermelho/60 hover:text-vermelho disabled:opacity-60">
          Encerrar sem vencedor
        </button>
      </div>

      <p className={`rounded-xl border px-4 py-3 text-sm ${!poucos && (confianca ?? 0) >= 0.95 ? "border-limao/40 bg-limao-escuro text-limao" : "border-borda bg-fundo"}`}>{veredito}</p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="border-b border-borda text-left text-xs text-suave">
              <th className="py-2 pr-3 font-normal">Métrica</th>
              {ordem.map((r, i) => (
                <th key={r.funil_id} className="py-2 pr-3 font-semibold text-texto">
                  <span className="mr-1.5 rounded-md bg-elevado px-1.5 py-0.5 text-xs">{LETRAS[i]}</span>
                  {r.nome}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => {
              const melhor = l.destaque && ordem.length > 1 ? Math.max(...ordem.map(l.destaque)) : null;
              return (
                <tr key={l.nome} className="border-b border-borda/60">
                  <td className="py-2.5 pr-3 text-suave">{l.nome}</td>
                  {ordem.map((r) => (
                    <td key={r.funil_id} className={`py-2.5 pr-3 tabular-nums ${melhor !== null && melhor > 0 && l.destaque!(r) === melhor ? "font-bold text-limao" : ""}`}>
                      {l.v(r)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap gap-2">
        {ordem.map((r, i) => (
          <button
            key={r.funil_id}
            type="button"
            disabled={ocupado}
            onClick={() => void encerrar(r.funil_id)}
            className={`min-h-11 rounded-[10px] px-4 text-sm disabled:opacity-60 ${lider?.funil_id === r.funil_id && !poucos ? "bg-limao font-bold text-fundo hover:brightness-110" : "border border-borda hover:bg-elevado"}`}
          >
            🏆 Encerrar e usar {LETRAS[i]}
          </button>
        ))}
      </div>
    </Card>
  );
}
