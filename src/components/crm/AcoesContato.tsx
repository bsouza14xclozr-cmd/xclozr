"use client";

// Ações perigosas/especiais de um contato: reiniciar o fluxo, apagar a conversa e excluir o lead.
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { blocoDe } from "@/lib/funil/blocos";

type FunilOpcao = { id: string; nome: string; ativo: boolean };

async function lerErro(error: unknown) {
  try {
    const ctx = (error as { context?: Response }).context;
    if (ctx?.status === 404) return { semRota: true, msg: "" };
    const j = await ctx?.json();
    return { semRota: false, msg: String(j?.erro ?? "") };
  } catch {
    return { semRota: false, msg: "" };
  }
}

/** Reinicia o fluxo: zera o funil do contato e manda a 1ª mensagem agora (ou na próxima mensagem do cliente). */
export async function reiniciarFluxo(contatoId: string, funilId: string | null, agora: boolean): Promise<string> {
  const supabase = createClient();
  const { data, error } = await supabase.functions.invoke("motor/reiniciar", { body: { contato_id: contatoId, funil_id: funilId, agora } });
  if (!error) {
    const r = data as { iniciado?: boolean; aviso?: string };
    if (r.aviso) return r.aviso;
    return r.iniciado ? "Fluxo reiniciado! O robô já mandou a primeira mensagem." : "Fluxo reiniciado! Ele começa do zero quando o cliente mandar a próxima mensagem.";
  }
  const { semRota, msg } = await lerErro(error);
  if (!semRota) throw new Error(msg || "Não consegui reiniciar o fluxo.");
  // robô ainda sem a rota nova: zera pelo próprio painel (começa na próxima mensagem do cliente)
  const { error: e2 } = await supabase
    .from("contatos")
    .update({ funil_id: funilId, bloco_atual: null, aguardando: null, finalizado: false, pix_ativo: null, robo_ativo: true, robo_retomar_em: null })
    .eq("id", contatoId);
  if (e2) throw new Error("Não consegui reiniciar o fluxo.");
  return "Fluxo reiniciado! Ele começa do zero quando o cliente mandar a próxima mensagem.";
}

type No = { id: string; data: { tipo: string; config?: Record<string, unknown> } };
type Grafo = { nodes: No[]; edges: { source: string; target: string }[] };
type BlocoOpcao = { id: string; rotulo: string };

/** Blocos do funil na ordem do fluxo (a partir do Início), com um resumo do que cada um faz. */
export function blocosEmOrdem(grafo: Grafo | null | undefined): BlocoOpcao[] {
  if (!grafo?.nodes?.length) return [];
  const porId = new Map(grafo.nodes.map((n) => [n.id, n]));
  const ordem: string[] = [];
  const fila = grafo.nodes.filter((n) => n.data?.tipo === "inicio").map((n) => n.id);
  const visto = new Set<string>(fila);
  while (fila.length) {
    const id = fila.shift()!;
    ordem.push(id);
    for (const e of grafo.edges ?? []) if (e.source === id && !visto.has(e.target) && porId.has(e.target)) {
      visto.add(e.target);
      fila.push(e.target);
    }
  }
  for (const n of grafo.nodes) if (!visto.has(n.id)) ordem.push(n.id); // blocos soltos vão no fim
  return ordem
    .map((id) => porId.get(id)!)
    .filter((n) => n.data?.tipo !== "inicio")
    .map((n) => {
      const def = blocoDe(n.data.tipo);
      let resumo = "";
      try {
        resumo = def.resumo(n.data.config ?? {}) || "";
      } catch {
        resumo = "";
      }
      resumo = resumo.replace(/\s+/g, " ").trim();
      return { id: n.id, rotulo: `${def.nome}${resumo ? ` — ${resumo.slice(0, 70)}${resumo.length > 70 ? "…" : ""}` : ""}` };
    });
}

/** Roda o funil a partir de um bloco escolhido (mantém as respostas que o cliente já deu). */
export async function rodarBloco(contatoId: string, funilId: string, blocoId: string): Promise<string> {
  const { error } = await createClient().functions.invoke("motor/reiniciar", { body: { contato_id: contatoId, funil_id: funilId, bloco_id: blocoId } });
  if (!error) return "Pronto! O robô rodou esse bloco e segue o funil a partir dele.";
  const { msg } = await lerErro(error);
  throw new Error(msg || "Não consegui rodar esse bloco.");
}

/** "Pagamento caiu": você conferiu o Pix no banco. Marca como pago e o robô entrega (segue a saída "pagou" do funil). */
export async function pagamentoCaiu(contatoId: string): Promise<string> {
  const { error } = await createClient().functions.invoke("motor/confirmar-pagamento", { body: { contato_id: contatoId } });
  if (!error) return "Pagamento confirmado! O robô já está entregando o produto.";
  const { msg } = await lerErro(error);
  throw new Error(msg || "Não consegui confirmar o pagamento.");
}

/** Apaga só as mensagens (o lead continua no CRM). */
export async function apagarConversa(contatoId: string) {
  const { error } = await createClient().from("mensagens").delete().eq("contato_id", contatoId);
  if (error) throw new Error("Não consegui apagar a conversa.");
}

/** Exclui o lead e tudo dele (mensagens, Pix, histórico). Pergunta antes. Devolve true se excluiu. */
export async function excluirLead(contatoId: string, nome: string) {
  const supabase = createClient();
  const { count } = await supabase.from("pagamentos").select("id", { count: "exact", head: true }).eq("contato_id", contatoId).eq("status", "pago");
  const aviso =
    (count ?? 0) > 0
      ? `Excluir ${nome}? Esse cliente tem ${count} compra(s) paga(s): elas vão sumir dos seus relatórios de vendas e de lucro. Isso não pode ser desfeito.`
      : `Excluir ${nome}? A conversa, os Pix e o histórico dele somem do XClozr. Isso não pode ser desfeito.`;
  if (!window.confirm(aviso)) return false;
  const { error } = await supabase.from("contatos").delete().eq("id", contatoId);
  if (error) throw new Error("Não consegui excluir o lead.");
  return true;
}

/** Exclui vários leads de uma vez. Pergunta antes. Devolve quantos excluiu (0 se cancelou). */
export async function excluirLeads(ids: string[]) {
  if (!ids.length) return 0;
  const supabase = createClient();
  let compras = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const { count } = await supabase.from("pagamentos").select("id", { count: "exact", head: true }).in("contato_id", ids.slice(i, i + 100)).eq("status", "pago");
    compras += count ?? 0;
  }
  const qtd = ids.length === 1 ? "1 lead" : `${ids.length} leads`;
  const aviso =
    compras > 0
      ? `Excluir ${qtd}? Entre eles há ${compras} compra(s) paga(s): elas vão sumir dos seus relatórios de vendas e de lucro. Conversas, Pix e histórico também somem. Isso não pode ser desfeito.`
      : `Excluir ${qtd}? As conversas, os Pix e o histórico deles somem do XClozr. Isso não pode ser desfeito.`;
  if (!window.confirm(aviso)) return 0;
  for (let i = 0; i < ids.length; i += 100) {
    const { error } = await supabase.from("contatos").delete().in("id", ids.slice(i, i + 100));
    if (error) throw new Error("Não consegui excluir todos os leads. Atualize a página e confira.");
  }
  return ids.length;
}

/** Bloco de ações para a ficha do contato e para a tela de Conversas. */
export function AcoesContato({
  contatoId,
  nome,
  funilAtual,
  onConversaApagada,
  onExcluido,
  compacto = false,
}: {
  contatoId: string;
  nome: string;
  funilAtual?: string | null;
  onConversaApagada?: () => void;
  onExcluido?: () => void;
  compacto?: boolean;
}) {
  const [funis, setFunis] = useState<FunilOpcao[]>([]);
  const [abrirReinicio, setAbrirReinicio] = useState(false);
  const [abrirBloco, setAbrirBloco] = useState(false);
  const [funilBloco, setFunilBloco] = useState<string>(funilAtual ?? "");
  const [blocos, setBlocos] = useState<BlocoOpcao[]>([]);
  const [bloco, setBloco] = useState("");
  const [funil, setFunil] = useState<string>(funilAtual ?? "");
  const [agora, setAgora] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const [pixAberto, setPixAberto] = useState(false);

  useEffect(() => {
    // tem Pix gerado e ainda não pago (pendente ou vencido)? mostra o botão "Pagamento caiu"
    let vivo = true;
    void createClient()
      .from("pagamentos")
      .select("status")
      .eq("contato_id", contatoId)
      .order("criado_em", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => vivo && setPixAberto(data?.status === "pendente" || data?.status === "expirado"));
    return () => {
      vivo = false;
    };
  }, [contatoId]);

  useEffect(() => {
    // funil em que a conversa está agora (para já abrir com ele escolhido)
    if (!abrirBloco || funilBloco) return;
    void createClient()
      .from("contatos")
      .select("funil_id")
      .eq("id", contatoId)
      .maybeSingle()
      .then(({ data }) => data?.funil_id && setFunilBloco(String(data.funil_id)));
  }, [abrirBloco, funilBloco, contatoId]);

  useEffect(() => {
    if (!abrirBloco || !funilBloco) return;
    let vivo = true;
    void createClient()
      .from("funis")
      .select("grafo")
      .eq("id", funilBloco)
      .maybeSingle()
      .then(({ data }) => {
        if (!vivo) return;
        setBlocos(blocosEmOrdem(data?.grafo as Grafo));
        setBloco("");
      });
    return () => {
      vivo = false;
    };
  }, [abrirBloco, funilBloco]);

  useEffect(() => {
    if (!(abrirReinicio || abrirBloco) || funis.length) return;
    void createClient()
      .from("funis")
      .select("id, nome, ativo")
      .order("criado_em", { ascending: false })
      .then(({ data }) => setFunis((data ?? []) as FunilOpcao[]));
  }, [abrirReinicio, abrirBloco, funis.length]);

  async function rodar(fn: () => Promise<string | void>) {
    setMsg(null);
    setOcupado(true);
    try {
      const t = await fn();
      if (t) setMsg({ ok: true, texto: t });
    } catch (e) {
      setMsg({ ok: false, texto: (e as Error).message });
    } finally {
      setOcupado(false);
    }
  }

  const botao = "min-h-10 rounded-[10px] border px-3 text-sm font-medium disabled:opacity-60";
  return (
    <div className="flex flex-col gap-2">
      {!compacto && <span className="text-[13px] font-medium">Ações</span>}
      <div className="flex flex-wrap gap-2">
        {pixAberto && (
          <button
            type="button"
            disabled={ocupado}
            title="Você conferiu no banco que o Pix chegou: o robô marca como pago e entrega"
            onClick={() =>
              void rodar(async () => {
                if (!window.confirm(`Confirmar que o Pix de ${nome} caiu na sua conta? O robô marca como pago e entrega o produto.`)) return;
                const t = await pagamentoCaiu(contatoId);
                setPixAberto(false);
                return t;
              })
            }
            className={`${botao} border-limao bg-limao font-semibold text-black hover:opacity-90`}
          >
            ✅ Pagamento caiu — entregar
          </button>
        )}
        <button type="button" disabled={ocupado} onClick={() => setAbrirReinicio((v) => !v)} className={`${botao} border-limao/50 text-limao hover:bg-limao/10`}>
          ↻ Reiniciar fluxo
        </button>
        <button type="button" disabled={ocupado} onClick={() => setAbrirBloco((v) => !v)} className={`${botao} border-azul/50 text-azul hover:bg-azul/10`}>
          ▶ Rodar parte do funil
        </button>
        <button
          type="button"
          disabled={ocupado}
          onClick={() =>
            void rodar(async () => {
              if (!window.confirm(`Apagar todas as mensagens da conversa com ${nome}? O lead continua no CRM.`)) return;
              await apagarConversa(contatoId);
              onConversaApagada?.();
              return "Conversa apagada.";
            })
          }
          className={`${botao} border-borda text-suave hover:bg-elevado hover:text-texto`}
        >
          Apagar conversa
        </button>
        <button
          type="button"
          disabled={ocupado}
          onClick={() =>
            void rodar(async () => {
              if (await excluirLead(contatoId, nome)) onExcluido?.();
            })
          }
          className={`${botao} border-vermelho/50 text-vermelho hover:bg-vermelho/10`}
        >
          Excluir lead
        </button>
      </div>

      {abrirReinicio && (
        <div className="flex flex-col gap-2 rounded-xl border border-borda bg-fundo p-3 text-sm">
          <label htmlFor={`reinicio-funil-${contatoId}`} className="text-xs text-suave">
            Começar de novo no funil
          </label>
          <select id={`reinicio-funil-${contatoId}`} className="min-h-10 rounded-[10px] border border-borda bg-fundo px-3 text-sm" value={funil} onChange={(e) => setFunil(e.target.value)}>
            <option value="">Funil padrão (o do anúncio ou o funil ativo)</option>
            {funis.map((f) => (
              <option key={f.id} value={f.id}>
                {f.nome}
                {f.ativo ? "" : " (pausado)"}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-xs text-suave">
            <input type="checkbox" className="h-4 w-4 accent-limao" checked={agora} onChange={(e) => setAgora(e.target.checked)} />
            Mandar a primeira mensagem agora (senão começa quando o cliente escrever)
          </label>
          <p className="text-xs text-suave">O Pix pendente e os lembretes do fluxo antigo são cancelados e o robô volta a atender.</p>
          <button
            type="button"
            disabled={ocupado}
            onClick={() =>
              void rodar(async () => {
                const t = await reiniciarFluxo(contatoId, funil || null, agora);
                setAbrirReinicio(false);
                return t;
              })
            }
            className="min-h-10 self-start rounded-[10px] bg-limao px-4 text-sm font-bold text-fundo hover:brightness-110 disabled:opacity-60"
          >
            {ocupado ? "Reiniciando…" : "Reiniciar agora"}
          </button>
        </div>
      )}
      {abrirBloco && (
        <div className="flex flex-col gap-2 rounded-xl border border-borda bg-fundo p-3 text-sm">
          <label htmlFor={`bloco-funil-${contatoId}`} className="text-xs text-suave">
            Funil
          </label>
          <select id={`bloco-funil-${contatoId}`} className="min-h-10 rounded-[10px] border border-borda bg-fundo px-3 text-sm" value={funilBloco} onChange={(e) => setFunilBloco(e.target.value)}>
            <option value="">Escolha o funil…</option>
            {funis.map((f) => (
              <option key={f.id} value={f.id}>
                {f.nome}
                {f.ativo ? "" : " (pausado)"}
              </option>
            ))}
          </select>
          <label htmlFor={`bloco-id-${contatoId}`} className="text-xs text-suave">
            Começar a partir do bloco
          </label>
          <select id={`bloco-id-${contatoId}`} disabled={!funilBloco || !blocos.length} className="min-h-10 rounded-[10px] border border-borda bg-fundo px-3 text-sm disabled:opacity-60" value={bloco} onChange={(e) => setBloco(e.target.value)}>
            <option value="">{funilBloco ? (blocos.length ? "Escolha o bloco…" : "Carregando blocos…") : "Escolha o funil primeiro"}</option>
            {blocos.map((b, i) => (
              <option key={b.id} value={b.id}>
                {i + 1}. {b.rotulo}
              </option>
            ))}
          </select>
          <p className="text-xs text-suave">O robô manda esse bloco agora e continua o funil dali. As respostas que o cliente já deu continuam guardadas; Pix pendente e lembretes antigos são cancelados.</p>
          <button
            type="button"
            disabled={ocupado || !funilBloco || !bloco}
            onClick={() =>
              void rodar(async () => {
                const b = blocos.find((x) => x.id === bloco);
                if (!window.confirm(`Rodar agora para ${nome} a partir de: ${b?.rotulo ?? bloco}?`)) return;
                if (
                  pixAberto &&
                  !window.confirm(`${nome} tem um Pix em aberto. Rodar outra parte do funil CANCELA esse Pix.\n\nSe o cliente já pagou, use o botão "✅ Pagamento caiu — entregar".\n\nRodar mesmo assim?`)
                )
                  return;
                const t = await rodarBloco(contatoId, funilBloco, bloco);
                setAbrirBloco(false);
                return t;
              })
            }
            className="min-h-10 self-start rounded-[10px] bg-azul px-4 text-sm font-bold text-fundo hover:brightness-110 disabled:opacity-60"
          >
            {ocupado ? "Rodando…" : "Rodar a partir daqui"}
          </button>
        </div>
      )}
      {msg && <p className={`text-sm ${msg.ok ? "text-limao" : "text-vermelho"}`}>{msg.texto}</p>}
    </div>
  );
}
