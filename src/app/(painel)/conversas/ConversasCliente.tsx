"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AcoesContato } from "@/components/crm/AcoesContato";
import { createClient } from "@/lib/supabase/client";
import { PageHeader } from "@/components/ui";
import { Mascote } from "@/components/Mascote";
import { BotaoAnexar, ChipAnexo, EntregarProduto, enviarAnexo, type Anexo } from "./EnviarExtras";

type Contato = {
  id: string;
  nome: string | null;
  telefone: string;
  robo_ativo: boolean;
  robo_retomar_em?: string | null;
  campos?: Record<string, string> | null;
  ultima_msg_em: string | null;
  etiquetas: string[];
  kanban_coluna_id: string | null;
  numero_id: string | null;
};

type Instancia = { id: string; nome: string; telefone: string | null; status: string };

type Mensagem = {
  id: string;
  contato_id: string;
  autor: "cliente" | "robo" | "humano";
  tipo: string;
  conteudo: string | null;
  midia_url: string | null;
  criado_em: string;
};

type Coluna = { id: string; nome: string; cor: string };

function formatarTel(t: string) {
  const d = t.replace(/\D/g, "");
  if (d.length === 13) return `(${d.slice(2, 4)}) ${d.slice(4, 9)}-${d.slice(9)}`;
  if (d.length === 12) return `(${d.slice(2, 4)}) ${d.slice(4, 8)}-${d.slice(8)}`;
  return d;
}

function hora(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  const hoje = new Date();
  return d.toDateString() === hoje.toDateString()
    ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

function previa(m?: Mensagem) {
  if (!m) return "Sem mensagens";
  const quem = m.autor === "cliente" ? "" : m.autor === "robo" ? "🤖 " : "Você: ";
  const txt = m.conteudo || (m.tipo !== "texto" ? `[${m.tipo}]` : "");
  return quem + txt;
}

/** Foto em tela cheia: clica fora ou no X (ou Esc) para fechar. */
function VerImagem({ url, onFechar }: { url: string; onFechar: () => void }) {
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && onFechar();
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [onFechar]);
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/90 p-4" onClick={onFechar} role="dialog" aria-label="Foto do cliente">
      {/* eslint-disable-next-line @next/next/no-img-element -- foto do cliente (link temporário) */}
      <img src={url} alt="foto do cliente" className="max-h-[85vh] max-w-full rounded-lg object-contain" onClick={(e) => e.stopPropagation()} />
      <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
        <a href={url} target="_blank" rel="noreferrer" className="rounded-lg bg-elevado px-3 py-1.5 text-sm">↗ Abrir em nova aba</a>
        <a href={url} download className="rounded-lg bg-elevado px-3 py-1.5 text-sm">⬇ Baixar</a>
        <button type="button" onClick={onFechar} className="rounded-lg bg-elevado px-3 py-1.5 text-sm">✕ Fechar</button>
      </div>
    </div>
  );
}

/** Imagem com miniatura clicável que abre em tela cheia. */
function ImagemClicavel({ url, alt }: { url: string; alt: string }) {
  const [aberta, setAberta] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setAberta(true)} title="Clique para ampliar" className="block cursor-zoom-in">
        {/* eslint-disable-next-line @next/next/no-img-element -- mídia da conversa */}
        <img src={url} alt={alt} className="max-h-60 rounded-lg" />
      </button>
      {aberta && <VerImagem url={url} onFechar={() => setAberta(false)} />}
    </>
  );
}

/** Mídia que o cliente mandou (áudio, foto ou arquivo): fica num bucket privado, então pede um link temporário. */
function AudioRecebido({ caminho, tipo = "audio" }: { caminho: string; tipo?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [falhou, setFalhou] = useState(false);
  useEffect(() => {
    let vivo = true;
    void createClient()
      .storage.from("recebidas")
      .createSignedUrl(caminho, 3600)
      .then(({ data, error }) => {
        if (!vivo) return;
        if (error || !data?.signedUrl) setFalhou(true);
        else setUrl(data.signedUrl);
      });
    return () => {
      vivo = false;
    };
  }, [caminho]);
  const rotulo = tipo === "imagem" ? "📷 Foto" : tipo === "arquivo" ? "📄 Arquivo" : "🎤 Áudio";
  if (falhou) return <span className="text-xs text-suave">{rotulo} (não consegui carregar)</span>;
  if (!url) return <span className="text-xs text-suave">{rotulo} carregando…</span>;
  if (tipo === "imagem") return <ImagemClicavel url={url} alt="foto do cliente" />;
  if (tipo === "arquivo")
    return (
      <a href={url} target="_blank" rel="noreferrer" className="text-azul underline">
        📄 Abrir arquivo{/\.pdf$/i.test(caminho) ? " (PDF)" : ""}
      </a>
    );
  return <audio src={url} controls preload="metadata" className="max-w-full" />;
}

const RECEBIDAS = "recebidas:";

function Bolha({ m }: { m: Mensagem }) {
  const minha = m.autor !== "cliente";
  const cor = m.autor === "cliente" ? "bg-elevado" : m.autor === "robo" ? "bg-limao-escuro" : "bg-[#10283a]";
  return (
    <div className={`flex ${minha ? "justify-end" : "justify-start"}`}>
      <div className={`flex max-w-[78%] flex-col gap-1 rounded-2xl px-3.5 py-2 text-sm ${cor} ${minha ? "rounded-br-md" : "rounded-bl-md"}`}>
        {minha && <span className={`text-[11px] font-semibold ${m.autor === "robo" ? "text-limao" : "text-azul"}`}>{m.autor === "robo" ? "Robô" : "Você"}</span>}
        {m.midia_url?.startsWith(RECEBIDAS) ? (
          <AudioRecebido caminho={m.midia_url.slice(RECEBIDAS.length)} tipo={m.tipo} />
        ) : m.midia_url && m.tipo === "imagem" ? (
          <ImagemClicavel url={m.midia_url} alt={m.conteudo ?? "imagem"} />
        ) : m.midia_url && m.tipo === "audio" ? (
          <audio src={m.midia_url} controls className="max-w-full" />
        ) : m.midia_url && m.tipo === "video" ? (
          <video src={m.midia_url} controls className="max-h-60 rounded-lg" />
        ) : m.midia_url ? (
          <a href={m.midia_url} target="_blank" rel="noreferrer" className="text-azul underline">
            {m.tipo === "arquivo" ? "📄 abrir arquivo" : `[${m.tipo}] abrir`}
          </a>
        ) : null}
        {m.conteudo && !(m.tipo === "audio" && m.conteudo === "[áudio]") && !(m.tipo === "imagem" && m.conteudo === "[imagem]") && !(m.tipo === "arquivo" && m.conteudo === "[arquivo]") && <span className="whitespace-pre-wrap break-words leading-relaxed">{m.conteudo}</span>}
        <span className="self-end text-[10px] text-suave">{hora(m.criado_em)}</span>
      </div>
    </div>
  );
}

export function ConversasCliente() {
  const [contatos, setContatos] = useState<Contato[] | null>(null);
  const [ultimas, setUltimas] = useState<Record<string, Mensagem>>({});
  const [colunas, setColunas] = useState<Coluna[]>([]);
  const [instancias, setInstancias] = useState<Instancia[]>([]);
  const [filtroNumero, setFiltroNumero] = useState("");
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [busca, setBusca] = useState("");
  const [texto, setTexto] = useState("");
  const [pausar, setPausar] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [mostrarAcoes, setMostrarAcoes] = useState(false);
  const [anexo, setAnexo] = useState<Anexo | null>(null);
  const [entregando, setEntregando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [agora, setAgora] = useState<number | null>(null);
  const fimRef = useRef<HTMLDivElement>(null);
  const selRef = useRef<string | null>(null);

  const carregarLista = useCallback(async () => {
    const supabase = createClient();
    const [c, m, k, n] = await Promise.all([
      supabase
        .from("contatos")
        .select("id, nome, telefone, robo_ativo, robo_retomar_em, campos, ultima_msg_em, etiquetas, kanban_coluna_id, numero_id")
        .eq("simulacao", false)
        .order("ultima_msg_em", { ascending: false, nullsFirst: false })
        .limit(300),
      supabase.from("mensagens").select("id, contato_id, autor, tipo, conteudo, midia_url, criado_em").order("criado_em", { ascending: false }).limit(800),
      supabase.from("kanban_colunas").select("id, nome, cor"),
      supabase.from("numeros").select("id, nome, telefone, status").order("criado_em"),
    ]);
    if (c.error) {
      setErro("Não consegui carregar as conversas.");
      return;
    }
    const ult: Record<string, Mensagem> = {};
    for (const msg of (m.data ?? []) as Mensagem[]) if (!ult[msg.contato_id]) ult[msg.contato_id] = msg;
    setUltimas(ult);
    setContatos(c.data as Contato[]);
    setColunas((k.data ?? []) as Coluna[]);
    setInstancias((n.data ?? []) as Instancia[]);
  }, []);

  const carregarThread = useCallback(async (id: string) => {
    const { data } = await createClient()
      .from("mensagens")
      .select("id, contato_id, autor, tipo, conteudo, midia_url, criado_em")
      .eq("contato_id", id)
      .order("criado_em", { ascending: true })
      .limit(500);
    if (selRef.current === id) setMensagens((data ?? []) as Mensagem[]);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega os dados ao abrir a página
    void carregarLista();
    const supabase = createClient();
    const canal = supabase
      .channel("conversas")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "mensagens" }, (payload) => {
        const m = payload.new as Mensagem;
        setUltimas((u) => ({ ...u, [m.contato_id]: m }));
        if (m.contato_id === selRef.current) setMensagens((ms) => (ms.some((x) => x.id === m.id) ? ms : [...ms, m]));
        setContatos((cs) => {
          if (!cs) return cs;
          const i = cs.findIndex((c) => c.id === m.contato_id);
          if (i < 0) {
            void carregarLista();
            return cs;
          }
          const c = { ...cs[i], ultima_msg_em: m.criado_em };
          return [c, ...cs.slice(0, i), ...cs.slice(i + 1)];
        });
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "mensagens" }, (payload) => {
        // o áudio do cliente chega como "[áudio]" e vira player quando termina de ser guardado
        const m = payload.new as Mensagem;
        if (m.contato_id === selRef.current) setMensagens((ms) => ms.map((x) => (x.id === m.id ? { ...x, ...m } : x)));
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "contatos" }, (payload) => {
        const n = payload.new as Contato & { simulacao?: boolean };
        if (n.simulacao) return;
        setContatos((cs) => cs?.map((c) => (c.id === n.id ? { ...c, robo_ativo: n.robo_ativo, robo_retomar_em: n.robo_retomar_em, campos: n.campos, nome: n.nome, etiquetas: n.etiquetas, kanban_coluna_id: n.kanban_coluna_id, numero_id: n.numero_id } : c)) ?? cs);
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(canal);
    };
  }, [carregarLista]);

  useEffect(() => {
    // relógio para o mascote saber se a conversa está "quente"
    // eslint-disable-next-line react-hooks/set-state-in-effect -- marca a hora ao abrir
    setAgora(Date.now());
    const t = setInterval(() => setAgora(Date.now()), 10_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    // link da notificação de lead novo: /conversas?c=<contato>
    const c = new URLSearchParams(window.location.search).get("c");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- conversa vinda do link
    if (c) setSelecionado(c);
  }, []);

  useEffect(() => {
    selRef.current = selecionado;
    if (selecionado) void carregarThread(selecionado);
  }, [selecionado, carregarThread]);

  useEffect(() => {
    fimRef.current?.scrollIntoView({ block: "end" });
  }, [mensagens]);

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    if (!contatos) return [];
    const porNumero = filtroNumero === "" ? contatos : contatos.filter((c) => (filtroNumero === "_sem" ? !c.numero_id || !instancias.some((i) => i.id === c.numero_id) : c.numero_id === filtroNumero));
    if (!q) return porNumero;
    return porNumero.filter((c) => (c.nome ?? "").toLowerCase().includes(q) || c.telefone.includes(q.replace(/\D/g, "") || "§"));
  }, [contatos, busca, filtroNumero, instancias]);

  const nomeInstancia = (id: string | null) => {
    const i = instancias.find((x) => x.id === id);
    return i ? i.nome || formatarTel(i.telefone ?? "") : null;
  };

  const atual = contatos?.find((c) => c.id === selecionado) ?? null;
  const ultimaMsg = mensagens[mensagens.length - 1];
  const roboTrabalhando = Boolean(atual?.robo_ativo && ultimaMsg && agora !== null && agora - new Date(ultimaMsg.criado_em).getTime() < 90_000);
  const colunaAtual = colunas.find((k) => k.id === atual?.kanban_coluna_id);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (!atual || (!texto.trim() && !anexo)) return;
    setErro(null);
    setAviso(null);
    if (anexo) {
      setEnviando(true);
      try {
        await enviarAnexo(atual.id, anexo, texto, pausar);
        setAnexo(null);
        setTexto("");
        if (pausar) setContatos((cs) => cs?.map((c) => (c.id === atual.id ? { ...c, robo_ativo: false } : c)) ?? cs);
      } catch (err) {
        setErro((err as Error).message);
      } finally {
        setEnviando(false);
      }
      return;
    }
    setEnviando(true);
    const { error } = await createClient().functions.invoke("motor/enviar", { body: { contato_id: atual.id, texto, pausar_robo: pausar } });
    setEnviando(false);
    if (error) {
      let msg = "Não consegui enviar.";
      try {
        const j = await (error as { context?: Response }).context?.json();
        if (j?.erro) msg = j.erro;
      } catch {
        /* sem corpo */
      }
      setErro(msg);
      return;
    }
    setTexto("");
    if (pausar) setContatos((cs) => cs?.map((c) => (c.id === atual.id ? { ...c, robo_ativo: false } : c)) ?? cs);
  }

  const chaveMarcada = Boolean(atual?.campos?.__chave_pix && agora !== null && agora - new Date(atual.campos.__chave_pix).getTime() < 3 * 86_400_000);

  /** "Mandei a chave Pix": o comprovante desta conversa passa a ser conferido pela IA + Asaas. */
  async function alternarChave() {
    if (!atual) return;
    const supabase = createClient();
    const { data } = await supabase.from("contatos").select("campos").eq("id", atual.id).maybeSingle();
    const campos = { ...((data?.campos as Record<string, string>) ?? {}) };
    if (chaveMarcada) delete campos.__chave_pix;
    else campos.__chave_pix = new Date().toISOString();
    setContatos((cs) => cs?.map((c) => (c.id === atual.id ? { ...c, campos } : c)) ?? cs);
    const { error } = await supabase.from("contatos").update({ campos }).eq("id", atual.id);
    if (error) setErro("Não consegui marcar a conversa.");
    else setAviso(chaveMarcada ? null : "Pronto: quando o cliente mandar o comprovante, a IA lê e o XClozr confere no Asaas antes de entregar.");
  }

  async function alternarRobo() {
    if (!atual) return;
    const novo = !atual.robo_ativo;
    setContatos((cs) => cs?.map((c) => (c.id === atual.id ? { ...c, robo_ativo: novo } : c)) ?? cs);
    setContatos((cs) => cs?.map((c) => (c.id === atual.id ? { ...c, robo_retomar_em: null } : c)) ?? cs);
    const { error } = await createClient().from("contatos").update({ robo_ativo: novo, robo_retomar_em: null }).eq("id", atual.id);
    if (error) {
      setErro("Não consegui alterar o robô dessa conversa.");
      void carregarLista();
    }
  }

  return (
    <>
      <PageHeader title="Conversas" subtitle="Acompanhe o robô vendendo ao vivo e assuma quando precisar" />

      <div className="grid h-[calc(100dvh-190px)] min-h-[480px] grid-cols-1 overflow-hidden rounded-2xl border border-borda bg-cartao md:grid-cols-[320px_1fr]">
        {/* Lista */}
        <aside className={`flex min-h-0 flex-col border-borda md:border-r ${selecionado ? "hidden md:flex" : "flex"}`}>
          <div className="flex flex-col gap-2 border-b border-borda p-3">
            {instancias.length > 0 && (
              <select
                value={filtroNumero}
                onChange={(e) => setFiltroNumero(e.target.value)}
                aria-label="Filtrar por instância"
                className="w-full min-h-10 rounded-[10px] border border-borda bg-fundo px-3 text-sm text-texto focus:border-limao focus:outline-none"
              >
                <option value="">📱 Todas as instâncias</option>
                {instancias.map((i) => (
                  <option key={i.id} value={i.id}>
                    📱 {i.nome || formatarTel(i.telefone ?? "")}
                    {i.status !== "conectado" ? " (desconectado)" : ""}
                  </option>
                ))}
                <option value="_sem">Número removido / sem número</option>
              </select>
            )}
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar nome ou telefone"
              aria-label="Buscar conversa"
              className="w-full min-h-10 rounded-[10px] border border-borda bg-fundo px-3 text-sm placeholder:text-suave/70 focus:border-limao focus:outline-none"
            />
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {contatos === null && !erro && <li className="p-4 text-sm text-suave">Carregando…</li>}
            {contatos?.length === 0 && (
              <li className="p-6 text-center text-sm text-suave">Nenhuma conversa ainda. Quando alguém mandar mensagem num chip conectado, aparece aqui na hora.</li>
            )}
            {filtrados.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setSelecionado(c.id)}
                  className={`flex w-full items-start gap-3 border-b border-borda/60 px-4 py-3 text-left hover:bg-elevado ${selecionado === c.id ? "bg-elevado" : ""}`}
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-lateral font-titulo text-sm font-bold text-limao">
                    {(c.nome ?? c.telefone).trim().charAt(0).toUpperCase()}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold">{c.nome || formatarTel(c.telefone)}</span>
                      <span className="ml-auto shrink-0 text-[11px] text-suave">{hora(ultimas[c.id]?.criado_em ?? c.ultima_msg_em)}</span>
                    </span>
                    <span className="truncate text-xs text-suave">{previa(ultimas[c.id])}</span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {instancias.length > 1 && (
                        <span className="truncate rounded-full bg-elevado px-2 py-0.5 text-[10px] text-suave">📱 {nomeInstancia(c.numero_id) ?? "número removido"}</span>
                      )}
                      {!c.robo_ativo && <span className="text-[11px] font-semibold text-laranja">Robô pausado</span>}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        {/* Conversa */}
        <section className={`min-h-0 flex-col ${selecionado ? "flex" : "hidden md:flex"}`}>
          {!atual ? (
            <div className="flex flex-1 items-center justify-center p-6 text-sm text-suave">Escolha uma conversa à esquerda.</div>
          ) : (
            <>
              <header className="flex flex-wrap items-center gap-3 border-b border-borda px-4 py-3">
                <button type="button" onClick={() => setSelecionado(null)} className="min-h-9 rounded-lg px-2 text-sm text-suave md:hidden" aria-label="Voltar">
                  ←
                </button>
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-sm font-semibold">{atual.nome || formatarTel(atual.telefone)}</span>
                  <span className="text-xs text-suave">
                    {formatarTel(atual.telefone)}
                    {` · 📱 ${nomeInstancia(atual.numero_id) ?? "número removido"}`}
                    {colunaAtual ? ` · ${colunaAtual.nome}` : ""}
                  </span>
                </div>
                {atual.etiquetas?.length > 0 && (
                  <span className="hidden flex-wrap gap-1 lg:flex">
                    {atual.etiquetas.slice(0, 3).map((t) => (
                      <span key={t} className="rounded-full bg-elevado px-2 py-0.5 text-[11px] text-suave">
                        {t}
                      </span>
                    ))}
                  </span>
                )}
                <div className="ml-auto flex items-center gap-2">
                  <button
                    type="button"
                    onClick={alternarRobo}
                    aria-pressed={atual.robo_ativo}
                    className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-xs font-semibold ${
                      atual.robo_ativo ? "border-limao/50 bg-limao-escuro text-limao" : "border-[#5a4220] bg-[#241b0e] text-laranja"
                    }`}
                  >
                    {atual.robo_ativo ? (
                      <Mascote papel="atendente" estado={roboTrabalhando ? "trabalhando" : "parado"} tamanho={26} rotulo="" />
                    ) : (
                      <span className="h-2 w-2 rounded-full bg-laranja" />
                    )}
                    {atual.robo_ativo
                      ? roboTrabalhando
                        ? "Robô atendendo agora"
                        : "Robô atendendo"
                      : atual.robo_retomar_em
                        ? `Robô pausado · volta às ${new Date(atual.robo_retomar_em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
                        : "Robô pausado"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMostrarAcoes((v) => !v)}
                    aria-expanded={mostrarAcoes}
                    className="min-h-9 rounded-lg border border-borda px-3 text-xs text-suave hover:bg-elevado hover:text-texto"
                  >
                    ⋯ Ações
                  </button>
                  <Link href="/crm/contatos" className="min-h-9 rounded-lg px-2 py-2 text-xs text-suave hover:text-texto">
                    CRM
                  </Link>
                </div>
              </header>
              {mostrarAcoes && (
                <div className="border-b border-borda bg-lateral px-4 py-3">
                  <AcoesContato
                    key={atual.id}
                    compacto
                    contatoId={atual.id}
                    nome={atual.nome || formatarTel(atual.telefone)}
                    onConversaApagada={() => {
                      setMensagens([]);
                      setUltimas((u) => {
                        const n = { ...u };
                        delete n[atual.id];
                        return n;
                      });
                    }}
                    onExcluido={() => {
                      setContatos((cs) => cs?.filter((c) => c.id !== atual.id) ?? cs);
                      setSelecionado(null);
                      setMostrarAcoes(false);
                    }}
                  />
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-y-auto bg-fundo/40 px-4 py-4">
                <div className="flex flex-col gap-2">
                  {mensagens.map((m) => (
                    <Bolha key={m.id} m={m} />
                  ))}
                  <div ref={fimRef} />
                </div>
              </div>

              <form onSubmit={enviar} className="flex flex-col gap-2 border-t border-borda p-3">
                {erro && <p className="text-sm text-vermelho">{erro}</p>}
                {aviso && <p className="text-sm text-limao">✓ {aviso}</p>}
                {entregando && (
                  <EntregarProduto
                    key={atual.id}
                    contatoId={atual.id}
                    pausar={pausar}
                    onFechar={() => setEntregando(false)}
                    onFeito={(m) => {
                      setEntregando(false);
                      setAviso(m);
                      if (pausar) setContatos((cs) => cs?.map((c) => (c.id === atual.id ? { ...c, robo_ativo: false } : c)) ?? cs);
                    }}
                  />
                )}
                {anexo && <ChipAnexo a={anexo} onRemover={() => setAnexo(null)} />}
                <div className="flex items-end gap-2">
                  <BotaoAnexar
                    desativado={enviando}
                    onErro={(m) => setErro(m)}
                    onAnexo={(a) => {
                      setErro(null);
                      setAnexo(a);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setEntregando((v) => !v)}
                    aria-expanded={entregando}
                    title="Entregar um produto agora"
                    aria-label="Entregar produto"
                    className={`min-h-11 shrink-0 rounded-[10px] border px-3 text-base hover:bg-elevado ${entregando ? "border-limao/60" : "border-borda"}`}
                  >
                    📦
                  </button>
                  <button
                    type="button"
                    onClick={() => void alternarChave()}
                    aria-pressed={chaveMarcada}
                    title={chaveMarcada ? "Conferindo comprovante (clique para desmarcar)" : "Mandei a chave Pix: conferir o comprovante automaticamente"}
                    aria-label="Mandei a chave Pix"
                    className={`min-h-11 shrink-0 rounded-[10px] border px-3 text-base hover:bg-elevado ${chaveMarcada ? "border-azul/70 bg-azul/10" : "border-borda"}`}
                  >
                    🧾
                  </button>
                  <textarea
                    value={texto}
                    onChange={(e) => setTexto(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                    rows={1}
                    placeholder={anexo ? (anexo.tipo === "imagem" || anexo.tipo === "video" ? "Legenda (opcional)…" : "Mensagem junto (opcional)…") : "Responder como você…"}
                    aria-label="Mensagem"
                    className="max-h-32 min-h-11 flex-1 resize-none rounded-[10px] border border-borda bg-fundo px-3 py-2.5 text-sm placeholder:text-suave/70 focus:border-limao focus:outline-none"
                  />
                  <button type="submit" disabled={enviando || (!texto.trim() && !anexo)} className="min-h-11 rounded-[10px] bg-limao px-5 text-sm font-bold text-fundo hover:brightness-110 disabled:opacity-50">
                    {enviando ? "…" : "Enviar"}
                  </button>
                </div>
                <label className="flex items-center gap-2 text-xs text-suave">
                  <input type="checkbox" checked={pausar} onChange={(e) => setPausar(e.target.checked)} className="accent-[#5ed98c]" />
                  Pausar o robô nesta conversa quando eu responder
                </label>
              </form>
            </>
          )}
        </section>
      </div>
    </>
  );
}
