"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Card, EmptyState, PageHeader } from "@/components/ui";

type Numero = {
  id: string;
  nome: string;
  telefone: string | null;
  status: "conectado" | "conectando" | "desconectado" | string;
  robo_ligado: boolean;
  conectado_em: string | null;
  provedor?: "evolution" | "oficial";
  funil_id?: string | null;
  qualidade?: string | null;
};

type StatusEvo = { configurada: boolean; servidor: string | null };

const inputCls =
  "w-full min-h-11 rounded-[10px] border border-borda bg-fundo px-3 text-sm text-texto placeholder:text-suave/70 focus:border-limao focus:outline-none";
const btnPrim = "min-h-11 rounded-[10px] bg-limao px-5 text-sm font-bold text-fundo hover:brightness-110 disabled:opacity-60";
const btnSec = "min-h-10 rounded-[10px] border border-borda bg-cartao px-4 text-sm text-texto hover:bg-elevado disabled:opacity-60";

async function chamar<T = Record<string, unknown>>(corpo: Record<string, unknown>): Promise<T> {
  const { data, error } = await createClient().functions.invoke("motor/numeros", { body: corpo });
  if (error) {
    let msg = "Algo deu errado.";
    try {
      const j = await (error as { context?: Response }).context?.json();
      if (j?.erro) msg = j.erro;
    } catch {
      /* sem corpo */
    }
    throw new Error(msg);
  }
  return data as T;
}

function formatarTel(t: string | null) {
  if (!t) return "—";
  const d = t.replace(/\D/g, "");
  if (d.length === 13) return `+${d.slice(0, 2)} (${d.slice(2, 4)}) ${d.slice(4, 9)}-${d.slice(9)}`;
  if (d.length === 12) return `+${d.slice(0, 2)} (${d.slice(2, 4)}) ${d.slice(4, 8)}-${d.slice(8)}`;
  return `+${d}`;
}

function StatusChip({ status }: { status: string }) {
  const s =
    status === "conectado"
      ? { t: "Conectado", c: "bg-limao-escuro text-limao", p: "bg-limao" }
      : status === "conectando"
        ? { t: "Aguardando QR", c: "bg-[#241b0e] text-laranja", p: "bg-laranja" }
        : { t: "Desconectado", c: "bg-[#2a1215] text-vermelho", p: "bg-vermelho" };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${s.c}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.p}`} />
      {s.t}
    </span>
  );
}

/* ------------------------------------------------------------------ */

function CartaoServidor({ status, onSalvo }: { status: StatusEvo | null; onSalvo: (s: StatusEvo) => void }) {
  const [editando, setEditando] = useState(false);
  const [url, setUrl] = useState("");
  const [apikey, setApikey] = useState("");
  const [estado, setEstado] = useState<"" | "salvando">("");
  const [erro, setErro] = useState<string | null>(null);

  const aberto = editando || (status !== null && !status.configurada);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setEstado("salvando");
    try {
      const r = await chamar<{ servidor: string }>({ acao: "config", url, apikey });
      setApikey("");
      setEditando(false);
      onSalvo({ configurada: true, servidor: r.servidor });
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setEstado("");
    }
  }

  if (status === null) return null;

  if (!aberto)
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-borda bg-cartao px-5 py-4 text-sm">
        <span className="h-2 w-2 rounded-full bg-limao" />
        <span className="text-suave">Servidor Evolution:</span>
        <span className="font-semibold">{status.servidor}</span>
        <button type="button" onClick={() => setEditando(true)} className="ml-auto min-h-9 rounded-lg px-2 text-xs text-suave hover:text-texto">
          Trocar servidor
        </button>
      </div>
    );

  return (
    <Card title="Ligar sua Evolution API">
      <p className="text-sm text-suave">
        Coloque o endereço público da sua Evolution e a <b className="text-texto">API key global</b> (a <code>AUTHENTICATION_API_KEY</code> do servidor). A chave fica
        guardada só no servidor do XClozr e nunca aparece de novo no navegador.
      </p>
      <form onSubmit={salvar} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="flex flex-col gap-1.5 text-[13px] text-suave">
          Endereço da Evolution
          <input className={inputCls} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://evolution.seudominio.com" required inputMode="url" autoComplete="off" />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px] text-suave">
          API key global
          <input
            className={inputCls}
            type="password"
            value={apikey}
            onChange={(e) => setApikey(e.target.value)}
            placeholder={status.configurada ? "deixe vazio para manter a atual" : "cole a chave aqui"}
            required={!status.configurada}
            autoComplete="off"
          />
        </label>
        <div className="flex gap-2">
          <button type="submit" disabled={estado === "salvando"} className={btnPrim}>
            {estado === "salvando" ? "Testando…" : "Testar e salvar"}
          </button>
          {status.configurada && (
            <button type="button" onClick={() => setEditando(false)} className={btnSec}>
              Cancelar
            </button>
          )}
        </div>
      </form>
      {erro && <p className="text-sm text-vermelho">{erro}</p>}
    </Card>
  );
}

/* ------------------------------------------------------------------ */

function JanelaQr({ numero, qrInicial, onFechar }: { numero: Numero; qrInicial: string | null; onFechar: () => void }) {
  const [qr, setQr] = useState<string | null>(qrInicial);
  const [conectado, setConectado] = useState(numero.status === "conectado");
  const [erro, setErro] = useState<string | null>(null);
  const tentativas = useRef(0);

  useEffect(() => {
    if (conectado) return;
    let vivo = true;
    const pedirQr = async () => {
      try {
        const r = await chamar<{ conectado: boolean; qr: string | null }>({ acao: "qr", numero_id: numero.id });
        if (!vivo) return;
        if (r.conectado) setConectado(true);
        else if (r.qr) setQr(r.qr);
      } catch (e) {
        if (vivo) setErro((e as Error).message);
      }
    };
    if (!qrInicial) void pedirQr();
    const estado = setInterval(async () => {
      try {
        const r = await chamar<{ status: string }>({ acao: "estado", numero_id: numero.id });
        if (vivo && r.status === "conectado") setConectado(true);
      } catch {
        /* tenta de novo */
      }
    }, 3000);
    // o QR do WhatsApp vence em ~40s: renova
    const renovar = setInterval(() => {
      tentativas.current += 1;
      if (tentativas.current <= 6) void pedirQr();
    }, 35_000);
    return () => {
      vivo = false;
      clearInterval(estado);
      clearInterval(renovar);
    };
  }, [conectado, numero.id, qrInicial]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label={`Conectar ${numero.nome}`}>
      <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-borda bg-cartao p-6 text-center">
        <h2 className="font-titulo text-xl font-bold">{conectado ? "Conectado! 🎉" : `Conectar “${numero.nome}”`}</h2>
        {conectado ? (
          <p className="text-sm text-suave">O chip está ligado ao XClozr. A partir de agora o robô responde quem mandar mensagem nesse número (se tiver um funil ativo).</p>
        ) : (
          <>
            <div className="flex h-[264px] w-[264px] items-center justify-center rounded-xl bg-white p-3">
              {qr ? (
                // eslint-disable-next-line @next/next/no-img-element -- QR em base64 vindo da Evolution
                <img src={qr} alt="QR code para conectar o WhatsApp" className="h-full w-full" />
              ) : (
                <span className="text-sm text-[#555]">{erro ? "Sem QR" : "Gerando QR…"}</span>
              )}
            </div>
            <ol className="flex flex-col gap-1 text-left text-sm text-suave">
              <li>1. Abra o WhatsApp no celular do chip</li>
              <li>2. Toque em ⋮ → Aparelhos conectados → Conectar aparelho</li>
              <li>3. Aponte a câmera para o QR acima</li>
            </ol>
            {erro && <p className="text-sm text-vermelho">{erro}</p>}
          </>
        )}
        <button type="button" onClick={onFechar} className={conectado ? btnPrim : btnSec}>
          {conectado ? "Pronto" : "Fechar"}
        </button>
      </div>
    </div>
  );
}


/* ------------------------- API oficial (Meta) ------------------------- */
function CartaoOficial({ onConectado }: { onConectado: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [info, setInfo] = useState<{ webhook: string; verify_token: string } | null>(null);
  const [f, setF] = useState({ nome: "", phone_number_id: "", waba_id: "", token: "", app_secret: "" });
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [copiado, setCopiado] = useState<string | null>(null);

  async function abrir() {
    setAberto(true);
    if (!info) chamar<{ webhook: string; verify_token: string }>({ acao: "oficial_info" }).then(setInfo).catch((e) => setErro((e as Error).message));
  }
  async function copiar(t: string, k: string) {
    await navigator.clipboard.writeText(t).catch(() => null);
    setCopiado(k);
    setTimeout(() => setCopiado(null), 1500);
  }
  async function conectar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setOk(null);
    setOcupado(true);
    try {
      const r = await chamar<{ telefone: string; nome_verificado: string | null; qualidade: string | null; assinou_webhook: boolean }>({ acao: "oficial_conectar", ...f });
      setOk(
        `Conectado: ${formatarTel(r.telefone)}${r.nome_verificado ? ` (${r.nome_verificado})` : ""}${r.qualidade ? ` · qualidade ${r.qualidade}` : ""}.${
          r.assinou_webhook ? "" : " Não consegui assinar o webhook pela conta (WABA ID): confira o passo 4."
        }`,
      );
      setF({ nome: "", phone_number_id: "", waba_id: "", token: "", app_secret: "" });
      onConectado();
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold">API oficial do WhatsApp (Meta)</h2>
          <p className="text-sm text-suave">Sem QR code e sem risco de banimento por API não oficial. Conversas que vêm de anúncio ficam grátis por até 7 dias (se o robô responder em até 24 h).</p>
        </div>
        {!aberto && (
          <button type="button" onClick={() => void abrir()} className={btnSec}>
            Conectar pela API oficial
          </button>
        )}
      </div>
      {aberto && (
        <div className="flex flex-col gap-4">
          <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-suave">
            <li>
              Em <b className="text-texto">developers.facebook.com</b>, crie um app do tipo <b className="text-texto">Empresa</b> e adicione o produto <b className="text-texto">WhatsApp</b>.
            </li>
            <li>Cadastre e verifique o número (ele não pode estar em uso no app do WhatsApp do celular).</li>
            <li>
              No Gerenciador de Negócios, crie um <b className="text-texto">usuário do sistema</b> com token permanente e as permissões <code>whatsapp_business_messaging</code> e <code>whatsapp_business_management</code>.
            </li>
            <li>
              No app, em WhatsApp → Configuração → <b className="text-texto">Webhook</b>, cole os dados abaixo e assine o campo <code>messages</code>.
            </li>
            <li>Preencha o formulário com o Phone number ID, o WhatsApp Business Account ID e o token.</li>
          </ol>
          {info && (
            <div className="grid gap-2 rounded-xl border border-borda bg-fundo p-3 text-xs">
              {(
                [
                  ["URL de retorno (Callback URL)", info.webhook, "w"],
                  ["Token de verificação (Verify token)", info.verify_token, "v"],
                ] as const
              ).map(([rot, val, k]) => (
                <div key={k} className="flex flex-wrap items-center gap-2">
                  <span className="text-suave">{rot}:</span>
                  <code className="break-all text-texto">{val}</code>
                  <button type="button" onClick={() => void copiar(val, k)} className="rounded-md border border-borda px-2 py-0.5 text-[11px] hover:bg-elevado">
                    {copiado === k ? "Copiado ✓" : "Copiar"}
                  </button>
                </div>
              ))}
            </div>
          )}
          <form onSubmit={conectar} className="grid gap-3 sm:grid-cols-2">
            <input className={inputCls} placeholder="Nome (ex.: Enem oficial)" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} aria-label="Nome do número" />
            <input className={inputCls} placeholder="Phone number ID" inputMode="numeric" required value={f.phone_number_id} onChange={(e) => setF({ ...f, phone_number_id: e.target.value })} aria-label="Phone number ID" />
            <input className={inputCls} placeholder="WhatsApp Business Account ID (WABA)" inputMode="numeric" value={f.waba_id} onChange={(e) => setF({ ...f, waba_id: e.target.value })} aria-label="WABA ID" />
            <input className={inputCls} placeholder="App secret (opcional, recomendado)" type="password" autoComplete="off" value={f.app_secret} onChange={(e) => setF({ ...f, app_secret: e.target.value })} aria-label="App secret" />
            <input className={`${inputCls} sm:col-span-2`} placeholder="Token permanente do usuário do sistema" type="password" autoComplete="off" required value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} aria-label="Token" />
            <p className="text-xs text-suave sm:col-span-2">O token e o app secret ficam guardados só no servidor e não voltam para o navegador.</p>
            {erro && <p className="text-sm text-vermelho sm:col-span-2">{erro}</p>}
            {ok && <p className="text-sm text-limao sm:col-span-2">{ok}</p>}
            <div className="flex gap-2 sm:col-span-2">
              <button type="submit" disabled={ocupado} className={btnPrim}>
                {ocupado ? "Conectando…" : "Conectar número oficial"}
              </button>
              <button type="button" onClick={() => setAberto(false)} className={btnSec}>
                Fechar
              </button>
            </div>
          </form>
          <p className="text-xs text-suave">
            Na API oficial, mensagem livre só vai até <b className="text-texto">24 h depois da última mensagem do cliente</b> (até 7 dias quando ele veio de anúncio). Lembretes depois disso e disparos para contatos antigos precisam de modelo aprovado pela Meta.
          </p>
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ */

export function NumerosCliente() {
  const [status, setStatus] = useState<StatusEvo | null>(null);
  const [numeros, setNumeros] = useState<Numero[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [novoNome, setNovoNome] = useState("");
  const [criando, setCriando] = useState(false);
  const [qrAberto, setQrAberto] = useState<{ numero: Numero; qr: string | null } | null>(null);
  const [confirmar, setConfirmar] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [funis, setFunis] = useState<{ id: string; nome: string; ativo: boolean; padrao: boolean }[]>([]);
  const [abAtivo, setAbAtivo] = useState(false);

  useEffect(() => {
    const sb = createClient();
    void sb
      .from("funis")
      .select("id, nome, ativo, padrao")
      .order("atualizado_em", { ascending: false })
      .then(({ data }) => setFunis((data ?? []) as { id: string; nome: string; ativo: boolean; padrao: boolean }[]));
    void sb
      .from("testes_ab")
      .select("id")
      .eq("ativo", true)
      .maybeSingle()
      .then(({ data }) => setAbAtivo(Boolean(data)));
  }, []);

  async function escolherFunil(n: Numero, funilId: string) {
    setErro(null);
    const sb = createClient();
    const f = funis.find((x) => x.id === funilId);
    // o robô só usa funil ativo: liga se estiver desligado
    if (f && !f.ativo) {
      await sb.from("funis").update({ ativo: true }).eq("id", f.id);
      setFunis((fs) => fs.map((x) => (x.id === f.id ? { ...x, ativo: true } : x)));
    }
    setNumeros((ns) => ns?.map((x) => (x.id === n.id ? { ...x, funil_id: funilId || null } : x)) ?? null);
    const { error } = await sb.from("numeros").update({ funil_id: funilId || null }).eq("id", n.id);
    if (error) {
      setErro("Não consegui salvar o funil desse número.");
      void carregar();
    }
  }

  const carregar = useCallback(async () => {
    const { data, error } = await createClient()
      .from("numeros")
      .select("id, nome, telefone, status, robo_ligado, conectado_em, provedor, qualidade, funil_id")
      .order("criado_em");
    if (error) setErro("Não consegui carregar os números.");
    else setNumeros(data as Numero[]);
  }, []);

  useEffect(() => {
    void carregar();
    chamar<StatusEvo>({ acao: "status" })
      .then(setStatus)
      .catch(() => setStatus({ configurada: false, servidor: null }));
    const supabase = createClient();
    const canal = supabase
      .channel("numeros")
      .on("postgres_changes", { event: "*", schema: "public", table: "numeros" }, () => void carregar())
      .subscribe();
    return () => {
      void supabase.removeChannel(canal);
    };
  }, [carregar]);

  async function criar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setCriando(true);
    try {
      const nome = novoNome.trim() || `Chip ${(numeros?.length ?? 0) + 1}`;
      const r = await chamar<{ id: string; qr: string | null }>({ acao: "criar", nome });
      setNovoNome("");
      await carregar();
      setQrAberto({ numero: { id: r.id, nome, telefone: null, status: "conectando", robo_ligado: true, conectado_em: null }, qr: r.qr });
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setCriando(false);
    }
  }

  async function acao(n: Numero, a: "desconectar" | "apagar") {
    setErro(null);
    setOcupado(n.id);
    try {
      await chamar({ acao: a, numero_id: n.id });
      setConfirmar(null);
      await carregar();
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setOcupado(null);
    }
  }

  async function alternarRobo(n: Numero) {
    setNumeros((ns) => ns?.map((x) => (x.id === n.id ? { ...x, robo_ligado: !x.robo_ligado } : x)) ?? null);
    const { error } = await createClient().from("numeros").update({ robo_ligado: !n.robo_ligado }).eq("id", n.id);
    if (error) {
      setErro("Não consegui alterar o robô desse número.");
      void carregar();
    }
  }

  const pronto = status?.configurada;

  return (
    <>
      <PageHeader title="Números de WhatsApp" subtitle="Conecte seus chips pelo QR code e escolha em quais o robô atende" />

      <CartaoServidor status={status} onSalvo={setStatus} />

      <CartaoOficial onConectado={() => void carregar()} />

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Seus números</h2>
          {pronto && (
            <form onSubmit={criar} className="flex flex-wrap gap-2">
              <input
                className={`${inputCls} w-48`}
                value={novoNome}
                onChange={(e) => setNovoNome(e.target.value)}
                placeholder="Nome do chip (opcional)"
                maxLength={60}
                aria-label="Nome do chip"
              />
              <button type="submit" disabled={criando} className={btnPrim}>
                {criando ? "Criando…" : "+ Conectar número"}
              </button>
            </form>
          )}
        </div>

        {erro && <p className="text-sm text-vermelho">{erro}</p>}

        {numeros === null && <p className="text-sm text-suave">Carregando…</p>}

        {numeros?.length === 0 && (
          <EmptyState
            title="Nenhum número conectado"
            text={pronto ? "Clique em “Conectar número”, leia o QR code com o WhatsApp do chip e pronto." : "Primeiro ligue a sua Evolution API no quadro acima."}
          />
        )}

        {numeros && numeros.length > 0 && (
          <ul className="flex flex-col divide-y divide-borda">
            {numeros.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center gap-3 py-3.5">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate text-sm font-semibold">{n.nome}</span>
                  <span className="flex flex-wrap items-center gap-2 text-xs text-suave">
                    {formatarTel(n.telefone)}
                    {n.provedor === "oficial" && <span className="rounded-full bg-[#10233f] px-2 py-0.5 text-[10px] font-semibold text-[#6ea8ff]">API oficial{n.qualidade ? ` · qualidade ${n.qualidade}` : ""}</span>}
                  </span>
                </div>
                <StatusChip status={n.status} />
                <button
                  type="button"
                  onClick={() => alternarRobo(n)}
                  aria-pressed={n.robo_ligado}
                  className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-xs font-semibold ${
                    n.robo_ligado ? "border-limao/50 bg-limao-escuro text-limao" : "border-borda bg-cartao text-suave"
                  }`}
                  title="Com o robô desligado, o chip só registra as conversas"
                >
                  <span className={`h-2 w-2 rounded-full ${n.robo_ligado ? "bg-limao" : "bg-suave"}`} />
                  {n.robo_ligado ? "Robô ligado" : "Robô desligado"}
                </button>
                <label className="flex items-center gap-1.5 text-xs text-suave">
                  <span className="sr-only">Funil deste número</span>
                  <select
                    value={n.funil_id ?? ""}
                    onChange={(e) => void escolherFunil(n, e.target.value)}
                    title="Funil que os leads novos deste número recebem"
                    className="min-h-9 max-w-[220px] rounded-lg border border-borda bg-fundo px-2 text-xs text-texto focus:border-limao focus:outline-none"
                  >
                    <option value="">🧭 Funil: {abAtivo ? "teste A/B / padrão" : "o padrão"}</option>
                    {funis.map((f) => (
                      <option key={f.id} value={f.id}>
                        🧭 {f.nome}
                        {f.padrao ? " (padrão)" : f.ativo ? "" : " (desligado)"}
                      </option>
                    ))}
                  </select>
                </label>
                {n.status !== "conectado" && n.provedor === "oficial" && (
                  <button
                    type="button"
                    disabled={ocupado === n.id}
                    onClick={async () => {
                      setOcupado(n.id);
                      await chamar({ acao: "qr", numero_id: n.id }).catch((e) => setErro((e as Error).message));
                      setOcupado(null);
                      void carregar();
                    }}
                    className={btnSec}
                  >
                    Reativar
                  </button>
                )}
                {n.status !== "conectado" && pronto && n.provedor !== "oficial" && (
                  <button type="button" onClick={() => setQrAberto({ numero: n, qr: null })} className={btnSec}>
                    Ler QR
                  </button>
                )}
                {confirmar === n.id ? (
                  <span className="flex items-center gap-1">
                    <button type="button" disabled={ocupado === n.id} onClick={() => acao(n, "apagar")} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-vermelho">
                      {ocupado === n.id ? "Apagando…" : "Confirmar remoção"}
                    </button>
                    <button type="button" onClick={() => setConfirmar(null)} className="min-h-9 rounded-lg px-2 text-xs text-suave">
                      Cancelar
                    </button>
                  </span>
                ) : (
                  <>
                    {n.status === "conectado" && (
                      <button type="button" disabled={ocupado === n.id} onClick={() => acao(n, "desconectar")} className="min-h-9 rounded-lg px-2 text-xs text-suave hover:text-texto">
                        Desconectar
                      </button>
                    )}
                    <button type="button" onClick={() => setConfirmar(n.id)} className="min-h-9 rounded-lg px-2 text-xs text-suave hover:text-vermelho">
                      Remover
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Antes de ligar o robô">
        <ul className="flex flex-col gap-2 text-sm text-suave">
          <li>• O robô responde <b className="text-texto">todo mundo</b> que mandar mensagem num chip com “Robô ligado”. Use um número só para vendas, não o seu pessoal.</li>
          <li>• Ele segue o funil marcado como <b className="text-texto">Padrão</b> (e ativo) em Funil, a não ser que o anúncio aponte outro.</li>
          <li>• Se você responder pelo celular, o robô pausa naquela conversa sozinho.</li>
        </ul>
      </Card>

      {qrAberto && <JanelaQr numero={qrAberto.numero} qrInicial={qrAberto.qr} onFechar={() => setQrAberto(null)} />}
    </>
  );
}
