/**
 * XClozr — cérebro do funil.
 * Executa o desenho feito no editor, bloco por bloco, para um contato.
 * Não depende de Deno nem de Supabase diretamente: recebe um "Store" (banco) e um "Envio" (WhatsApp),
 * o que permite testar tudo com dados em memória.
 */

/* ------------------------------------------------------------------ */
/* Tipos                                                               */
/* ------------------------------------------------------------------ */

export type Config = Record<string, any>;
export type No = { id: string; data: { tipo: string; config: Config } };
export type Ligacao = { source: string; sourceHandle?: string | null; target: string };
export type Grafo = { nodes: No[]; edges: Ligacao[] };
export type Funil = { id: string; grafo: Grafo; ativo?: boolean };

export type Aguardando = {
  bloco: string;
  tipo: "pergunta" | "menu" | "objecoes" | "upsell" | "esperar" | "ia";
  token: string;
  tentativas: number;
  cancelaSeResponder?: boolean;
  /** já mandou o empurrãozinho para "amém/🙏" neste bloco */
  reacoes?: number;
  atendente?: number; // objeções aberta pelo Atendente IA logo na 1ª mensagem
  /** já mandou a resposta padrão ("não entendi") neste bloco */
  padrao?: number;
  /** já pediu uma vez para responder curtinho (resposta longa numa pergunta curta) */
  longos?: number;
};
export type PixAtivo = { bloco: string; pagamento_id: string; funil_id: string; tipo?: "principal" | "upsell"; bump?: string | null };

export type Contato = {
  id: string;
  dono_id: string;
  telefone: string;
  nome: string | null;
  funil_id: string | null;
  bloco_atual: string | null;
  aguardando: Aguardando | null;
  pix_ativo: PixAtivo | null;
  finalizado: boolean;
  ja_respondeu: boolean;
  robo_ativo: boolean;
  campos: Record<string, string>;
  etiquetas: string[];
  kanban_coluna_id: string | null;
  anuncio_codigo: string | null;
  simulacao: boolean;
};

export type Produto = {
  id: string;
  nome: string;
  preco_centavos: number;
  entrega_tipo: "link" | "arquivo" | "codigo";
  entrega_conteudo: string | null;
  mensagem_entrega: string | null;
  bonus?: { nome?: string; url: string }[] | null;
};

/** O que o cliente recebe de um produto: o conteúdo principal e, depois, cada arquivo bônus. */
export function saidasDoProduto(p: Produto, esperaMs = 1000): Saida[] {
  const s: Saida[] = [];
  if (p.entrega_conteudo) {
    s.push(p.entrega_tipo === "arquivo" ? { tipo: "arquivo", url: p.entrega_conteudo, nome: p.nome, esperaMs } : { tipo: "texto", texto: p.entrega_conteudo, esperaMs });
  }
  for (const b of Array.isArray(p.bonus) ? p.bonus : []) {
    if (b?.url) s.push({ tipo: "arquivo", url: b.url, nome: b.nome || "Bônus", esperaMs: 2500 });
  }
  return s;
}

export type Evento = "novo_contato" | "respondeu" | "pix_gerado" | "pagou" | "pix_expirou" | "upsell_aceito" | "humano";

export type Saida =
  | { tipo: "texto"; texto: string; esperaMs: number }
  | { tipo: "imagem" | "video"; url: string; legenda: string; esperaMs: number }
  | { tipo: "audio"; url: string; esperaMs: number }
  | { tipo: "arquivo"; url: string; nome: string; esperaMs: number }
  /** mensagem com botão nativo "Copiar código" (Evolution sendButtons) */
  | { tipo: "botao_copiar"; titulo: string; texto: string; codigo: string; rotulo: string; rodape?: string; esperaMs: number }
  | { tipo: "botao_pix"; titulo: string; texto: string; chave: string; tipoChave: TipoChave; nome: string; rodape?: string; valorCentavos?: number; esperaMs: number }
  /** pergunta com botões de resposta (API oficial: botões até 3 / lista até 10; Evolution: opções numeradas no texto) */
  | { tipo: "botoes"; texto: string; botoes: string[]; esperaMs: number };

export type PatchContato = Partial<Omit<Contato, "id" | "dono_id" | "telefone" | "simulacao">>;

export interface Store {
  agora(): Date;
  funil(id: string): Promise<Funil | null>;
  produto(id: string): Promise<Produto | null>;
  colunaDoEvento(donoId: string, evento: Evento): Promise<string | null>;
  atualizarContato(c: Contato, patch: PatchContato): Promise<void>;
  agendar(c: Contato, tipo: string, executarEm: Date, dados: Record<string, unknown>): Promise<void>;
  cancelarAgendamentos(c: Contato, tipos?: string[]): Promise<void>;
  registrarExecucao(c: Contato, funilId: string, blocoId: string, saida: string | null): Promise<void>;
  registrarMensagemRobo(c: Contato, s: Saida): Promise<void>;
  /** manual: Pix pela chave (outro banco), sem cobrança no gateway: só registra o pagamento pendente. */
  criarPix(c: Contato, produto: Produto, expiraMin: number, tipo: "principal" | "upsell", manual?: boolean): Promise<{ id: string; copiaCola: string; qrBase64?: string | null; link?: string | null }>;
  pagamentoPendente(c: Contato): Promise<boolean>;
  jaComprou(c: Contato): Promise<boolean>;
  marcarPixExpirado(pagamentoId: string): Promise<void>;
  avisarDono(c: Contato, texto: string): Promise<void>;
}

export interface Envio {
  enviar(c: Contato, s: Saida): Promise<void>;
  /** true quando o contato está num número da API oficial da Meta */
  ehOficial?(c: Contato): Promise<boolean>;
}

export type RespostaIA = { resposta: string; concluido: boolean } | { erro: string };
export type Ctx = { store: Store; envio: Envio; log?: (m: string) => void; ia?: (c: Contato, cfg: Config) => Promise<RespostaIA>; voz?: (c: Contato, texto: string) => Promise<string | null> };

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

const MAX_PASSOS = 60;

export function normalizar(s: string) {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** "quero, pix, bora" → ["quero","pix","bora"] */
export function palavras(lista: string | undefined | null) {
  return (lista ?? "")
    .split(",")
    .map((p) => normalizar(p))
    .filter(Boolean);
}

/** A mensagem contém alguma das palavras (como palavra inteira ou expressão). */
export function contemAlguma(texto: string, lista: string[]) {
  const t = ` ${normalizar(texto).replace(/[^\p{L}\p{N}\s]/gu, " ")} `;
  return lista.some((p) => t.includes(` ${p} `) || (p.includes(" ") && t.includes(p)));
}

/** "não quero", "nao", "n", "agora não"… → o cliente está recusando (não conta como compra). */
export function negou(texto: string) {
  const t = ` ${normalizar(texto).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ")} `;
  return / (nao|naum|naon|nao quero|n|nem|nunca|jamais|dispenso|sem interesse) /.test(t);
}

/** "quero saber", "queria ver", "como funciona", "?"… → é pergunta, não pedido de compra. */
export function querInformacao(texto: string) {
  const t = ` ${normalizar(texto).replace(/[^\p{L}\p{N}\s?]/gu, " ").replace(/\s+/g, " ")} `;
  return /\?/.test(t) || / (quero|queria|gostaria de|preciso) (saber|entender|ver|conhecer|mais informac|informac|detalhes)/.test(t) || / (como funciona|o que vem|o que e|mais info|me explica|explica melhor) /.test(t);
}

const ACEITES = ["sim", "quero", "pode", "manda", "mande", "bora", "aceito", "claro", "ok", "combinado", "fechado", "beleza", "blz", "positivo", "vamos", "vamo", "desejo", "gostaria", "fechou", "pode ser", "pode mandar", "quero sim", "manda sim", "pode enviar", "envia", "envie", "uhum", "s"];

/** "simmm" → "sim", "querooo" → "quero" (letras repetidas do jeito que se digita no WhatsApp). */
export function semRepeticao(t: string) {
  return normalizar(t).replace(/([a-z])\1{2,}/g, "$1").replace(/([a-z])\1(?=\b)/g, "$1");
}

/** A mensagem é um "sim, quero" de verdade? (para a IA não fechar venda com pergunta ou comentário) */
export function aceitou(texto: string, extras: string[] = []) {
  if (negou(texto) || querInformacao(texto)) return false;
  const t = semRepeticao(texto).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  if (!t || t.split(" ").length > 12) return false; // texto longo = conversa, não aceite
  return contemAlguma(t, [...ACEITES, ...extras.map(semRepeticao)]);
}

/** "eu quero", "quero sim, pode gerar", "manda o pix" → compra direta; "quero a placa pra foto" (fala de outra coisa) → não. */
export function pedidoCurtoDeCompra(texto: string) {
  const t = semRepeticao(texto).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  if (!t) return false;
  if (/\b(pix|kit|comprar|compro|garantir|pagar|pagamento|gera|gerar|manda|mande|pode)\b/.test(t)) return true;
  return t.split(" ").length <= 4;
}

/** "amém", "🙏", "glória", "obrigado", "isso", "." … → reação, não pergunta nem compra. */
export function ehReacao(texto: string) {
  const t = normalizar(texto).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  if (!t) return true; // só emoji / pontuação
  return /^(amem|amen|amem amem|gloria( a deus)?|aleluia|deus (e bom|abencoe|te abencoe)|obrigad[oa]|obg|valeu|vlw|isso|isso mesmo|show|top|legal|entendi|ah ta|ata|blz|beleza|massa|perfeito|otimo|ok ok|kk+|haha+|rs+|hum+|hmm+)( [a-z]+)?$/.test(t);
}

function brl(centavos: number) {
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** Primeiro nome apresentável: "MATHEUS" → "Matheus"; nomes de usuário ("katarinasantiagobarbosa", "joao_123") → "". */
export function primeiroNome(n: string | null) {
  const bruto = (n ?? "").trim();
  if (!bruto) return "";
  const p = bruto.split(/\s+/)[0].replace(/[^\p{L}'-]/gu, "");
  if (!p || p.length < 2) return "";
  if (/[\d_@.]/.test(bruto.split(/\s+/)[0])) return "";
  if (!/\s/.test(bruto) && p.length > 12) return ""; // parece login colado, não nome
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

export function preencher(texto: string, c: Contato, extra: Record<string, string> = {}) {
  const vars: Record<string, string> = {
    ...c.campos,
    nome: primeiroNome(c.nome) || primeiroNome(c.campos.nome ?? null) || "",
    nome_completo: c.nome ?? c.campos.nome ?? "",
    telefone: c.telefone,
    ...extra,
  };
  return (texto ?? "")
    .replace(/\{([a-z0-9_]+)\}/gi, (m, k: string) => (k.toLowerCase() in vars ? vars[k.toLowerCase()] : m))
    .replace(/ {2,}/g, " ")
    // sem nome: "Graça e paz, !" → "Graça e paz!" · ", imagina…" → "Imagina…"
    .replace(/[ \t]*,[ \t]*([!?.])/g, "$1")
    .replace(/(^|\n)[ \t]*,[ \t]*(\p{L})/gu, (_m, ini: string, l: string) => ini + l.toUpperCase());
}

function token() {
  return Math.random().toString(36).slice(2, 10);
}

function minutos(n: unknown, padrao: number) {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v : padrao;
}

/** Se o fim da espera cair entre 21h e 8h (horário de Brasília), empurra para 8h–8h30 do dia seguinte. */
export function ajustarParaDia(agora: Date, min: number, inicio = 8, fim = 21) {
  const alvo = addMin(agora, min);
  const br = new Date(alvo.getTime() - 3 * 3_600_000); // UTC-3
  const h = br.getUTCHours();
  if (h >= inicio && h < fim) return min;
  const dia = new Date(br);
  if (h >= fim) dia.setUTCDate(dia.getUTCDate() + 1);
  dia.setUTCHours(inicio, Math.floor(Math.random() * 30), 0, 0);
  return Math.max(min, (dia.getTime() + 3 * 3_600_000 - agora.getTime()) / 60_000);
}

function addMin(d: Date, min: number) {
  return new Date(d.getTime() + min * 60_000);
}

function no(f: Funil, id: string) {
  return f.grafo.nodes.find((n) => n.id === id) ?? null;
}

function proximo(f: Funil, blocoId: string, saida: string) {
  const e = f.grafo.edges.find((x) => x.source === blocoId && (x.sourceHandle ?? "seguir") === saida);
  return e?.target ?? null;
}

/* ------------------------------------------------------------------ */
/* Eventos do CRM                                                      */
/* ------------------------------------------------------------------ */

export async function evento(ctx: Ctx, c: Contato, ev: Evento) {
  const coluna = await ctx.store.colunaDoEvento(c.dono_id, ev);
  if (coluna && coluna !== c.kanban_coluna_id) await patch(ctx, c, { kanban_coluna_id: coluna });
}

async function patch(ctx: Ctx, c: Contato, p: PatchContato) {
  Object.assign(c, p);
  await ctx.store.atualizarContato(c, p);
}

async function enviar(ctx: Ctx, c: Contato, s: Saida) {
  await ctx.envio.enviar(c, s);
  await ctx.store.registrarMensagemRobo(c, s);
}

/** Pergunta com opções: na API oficial vira botões (até 3) ou lista (até 10); na Evolution, opções numeradas. */
async function enviarMenu(ctx: Ctx, c: Contato, texto: string, opcoes: string[], esperaMs = 1500) {
  const t = preencher(texto, c).trim();
  const ops = opcoes.map((o) => preencher(String(o), c).trim()).filter(Boolean);
  if (!ops.length) return enviarTexto(ctx, c, t, esperaMs);
  if (ops.length <= 10 && (await ctx.envio.ehOficial?.(c))) return enviar(ctx, c, { tipo: "botoes", texto: t || "Escolha uma opção 👇", botoes: ops, esperaMs });
  const linhas = ops.map((o, i) => `*${i + 1}.* ${o}`).join("\n");
  await enviarTexto(ctx, c, [t, linhas].filter(Boolean).join("\n\n"), esperaMs);
}

async function enviarTexto(ctx: Ctx, c: Contato, texto: string, esperaMs = 1500) {
  const t = preencher(texto, c).trim();
  if (t) await enviar(ctx, c, { tipo: "texto", texto: t, esperaMs });
}

/* ------------------------------------------------------------------ */
/* Execução                                                            */
/* ------------------------------------------------------------------ */

async function enviarRespostaIA(ctx: Ctx, c: Contato, texto: string, dividir: boolean) {
  const partes = dividir ? texto.split(/\n{2,}/).map((x) => x.trim()).filter(Boolean).slice(0, 4) : [texto.trim()];
  for (const p of partes) await enviar(ctx, c, { tipo: "texto", texto: p, esperaMs: Math.min(6000, 900 + p.length * 35) });
}

export type TipoChave = "email" | "cpf" | "cnpj" | "phone" | "random";
/** Descobre o tipo da chave Pix pelo formato. */
export function tipoDaChave(chave: string): TipoChave {
  const k = chave.trim();
  if (/@/.test(k)) return "email";
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k)) return "random";
  const d = k.replace(/\D/g, "");
  if (/^\+/.test(k) || (d.length >= 12 && d.startsWith("55"))) return "phone";
  if (d.length === 14) return "cnpj";
  if (d.length === 11 && /[.-]/.test(k)) return "cpf";
  return d.length === 11 ? "cpf" : "random";
}
const NOME_TIPO_CHAVE: Record<TipoChave, string> = { email: "e-mail", cpf: "CPF", cnpj: "CNPJ", phone: "celular", random: "aleatória" };
export const MSG_COMPROVANTE = "Conseguiu fazer o Pix? 🙏 Se já pagou, me manda o print do comprovante aqui que eu já te libero o material!";

type Resultado = { saida: string } | { espera: Aguardando } | { parar: true; finalizar?: boolean };

/** Começa (ou recomeça) o funil do contato a partir do Início. */
/** Bloco de conversa que o Atendente IA usa quando atende desde a 1ª mensagem (objeções com IA). */
export function blocoAtendente(funil: Funil): No | null {
  const inicio = funil.grafo.nodes.find((n) => n.data.tipo === "inicio");
  if (!inicio?.data.config?.atendenteIA) return null;
  const objs = funil.grafo.nodes.filter((n) => n.data.tipo === "objecoes");
  return objs.find((n) => n.data.config?.iaLigada) ?? objs[0] ?? null;
}

export async function iniciar(ctx: Ctx, c: Contato, funil: Funil, primeiraMensagem = "") {
  await ctx.store.cancelarAgendamentos(c);
  await patch(ctx, c, { funil_id: funil.id, aguardando: null, bloco_atual: null, finalizado: false });
  const inicio = funil.grafo.nodes.find((n) => n.data.tipo === "inicio");
  // Atendente IA ligado: pula o roteiro de abertura e a IA já responde o que o cliente escreveu
  const atend = primeiraMensagem.trim() && ctx.ia ? blocoAtendente(funil) : null;
  if (inicio && atend) {
    await ctx.store.registrarExecucao(c, funil.id, inicio.id, "atendente");
    await patch(ctx, c, { bloco_atual: atend.id });
    const r = await esperarResposta(ctx, c, atend, "objecoes", minutos(atend.data.config?.esperarMin, 120), { atendente: 1 });
    if ("espera" in r) await patch(ctx, c, { aguardando: r.espera });
    await receberMensagem(ctx, c, async () => funil, primeiraMensagem);
    return;
  }
  const primeiro = inicio ? proximo(funil, inicio.id, "seguir") : null;
  if (inicio) await ctx.store.registrarExecucao(c, funil.id, inicio.id, "seguir");
  if (!primeiro) {
    await patch(ctx, c, { finalizado: true });
    return;
  }
  await executarDesde(ctx, c, funil, primeiro, "");
}

/** Anda pelo funil a partir de um bloco até precisar esperar ou acabar. */
/** Tempo máximo de uma rodada seguida do funil. A função do servidor é encerrada por volta de 1,5 a 2 min;
 *  passando disso, a rodada para entre dois blocos e o relógio continua dali em seguida. */
const RODADA_MS = 55_000;

export async function executarDesde(ctx: Ctx, c: Contato, funilInicial: Funil, blocoId: string | null, ultimaMensagem: string) {
  let funil = funilInicial;
  let atual = blocoId;
  const inicio = Date.now();
  for (let passo = 0; atual && passo < MAX_PASSOS; passo++) {
    const n = no(funil, atual);
    if (!n) break;
    if (passo > 0 && Date.now() - inicio > RODADA_MS) {
      const t = token();
      await patch(ctx, c, { bloco_atual: n.id, aguardando: { bloco: n.id, tipo: "esperar", token: t, tentativas: 0, cancelaSeResponder: false } });
      await ctx.store.agendar(c, "continuar", ctx.store.agora(), { bloco: n.id, token: t, funil_id: funil.id });
      ctx.log?.(`rodada longa: continua no bloco ${n.id} pelo relógio`);
      return;
    }
    await patch(ctx, c, { bloco_atual: n.id, aguardando: null });
    const r = await executarBloco(ctx, c, funil, n, ultimaMensagem);

    if ("espera" in r) {
      await patch(ctx, c, { aguardando: r.espera });
      await usarPendentes(ctx, c, funil, n, r.espera);
      return;
    }
    if ("parar" in r) {
      if (r.finalizar) await patch(ctx, c, { finalizado: true, aguardando: null });
      return;
    }
    await ctx.store.registrarExecucao(c, funil.id, n.id, r.saida);

    // "Ir para outro funil" troca o funil e continua do Início dele
    if (r.saida === "__trocar_funil__") {
      const novo = await ctx.store.funil(String(n.data.config.funilId ?? ""));
      if (!novo) break;
      funil = novo;
      await patch(ctx, c, { funil_id: novo.id });
      const ini = novo.grafo.nodes.find((x) => x.data.tipo === "inicio");
      atual = ini ? proximo(novo, ini.id, "seguir") : null;
      continue;
    }
    atual = proximo(funil, n.id, r.saida);
  }
  // acabou o caminho
  await patch(ctx, c, { finalizado: true, aguardando: null });
}

async function esperarResposta(ctx: Ctx, c: Contato, n: No, tipo: Aguardando["tipo"], esperarMin: number, extra: Partial<Aguardando> = {}): Promise<Resultado> {
  const t = token();
  await ctx.store.cancelarAgendamentos(c, ["timeout", "esperar"]);
  await ctx.store.agendar(c, tipo === "esperar" ? "esperar" : "timeout", addMin(ctx.store.agora(), esperarMin), { bloco: n.id, token: t });
  return { espera: { bloco: n.id, tipo, token: t, tentativas: 0, ...extra } };
}

async function executarBloco(ctx: Ctx, c: Contato, funil: Funil, n: No, ultimaMensagem: string): Promise<Resultado> {
  const cfg = n.data.config ?? {};
  ctx.log?.(`bloco ${n.data.tipo} (${n.id})`);

  switch (n.data.tipo) {
    case "inicio":
      return { saida: "seguir" };

    case "mensagem": {
      let espera = 1200;
      for (const item of (cfg.itens ?? []) as any[]) {
        if (item.tipo === "espera") {
          espera = Math.max(0, Number(item.segundos) || 0) * 1000;
          continue;
        }
        if (item.tipo === "texto") {
          const t = preencher(item.texto ?? "", c).trim();
          if (t) await enviar(ctx, c, { tipo: "texto", texto: t, esperaMs: espera });
        } else if ((item.tipo === "imagem" || item.tipo === "video" || item.tipo === "audio") && item.url) {
          // mídia que falhar (link quebrado, formato) não trava o funil: avisa você e segue para o próximo item
          const s: Saida = item.tipo === "audio" ? { tipo: "audio", url: item.url, esperaMs: espera } : { tipo: item.tipo, url: item.url, legenda: preencher(item.legenda ?? "", c), esperaMs: espera };
          try {
            await enviar(ctx, c, s);
          } catch (e) {
            ctx.log?.(`mídia do bloco ${n.id} falhou: ${(e as Error).message}`);
            await ctx.store.avisarDono(c, `Uma ${item.tipo === "imagem" ? "imagem" : item.tipo === "video" ? "vídeo" : "mídia de áudio"} do bloco “${n.id}” não foi enviada para {nome} (${(e as Error).message.slice(0, 120)}). O funil seguiu sem ela.`.replace("{nome}", c.nome ?? "o cliente"));
          }
        } else if (item.tipo === "voz") {
          // áudio com a voz clonada do dono; se falhar, manda o mesmo texto escrito (a conversa não trava)
          const t = preencher(item.texto ?? "", c).trim();
          if (t) {
            let url: string | null = null;
            try {
              url = ctx.voz ? await ctx.voz(c, t) : null;
            } catch (e) {
              ctx.log?.(`voz clonada falhou: ${(e as Error).message}`);
            }
            // sem voz (créditos, erro): usa o áudio gravado de reserva, se o bloco tiver
            if (!url && typeof item.urlReserva === "string" && item.urlReserva) url = item.urlReserva;
            if (url) await enviar(ctx, c, { tipo: "audio", url, esperaMs: espera });
            else {
              // sem áudio: manda escrito, sem as etiquetas de emoção ([risos]…)
              const escrito = t.replace(/\[[^\]\n]{1,40}\]\s*/g, "").replace(/[ \t]{2,}/g, " ").trim();
              if (escrito) await enviar(ctx, c, { tipo: "texto", texto: escrito, esperaMs: espera });
            }
          }
        } else if (item.tipo === "arquivo" && item.url) {
          await enviar(ctx, c, { tipo: "arquivo", url: item.url, nome: item.nome || "arquivo", esperaMs: espera });
        }
        espera = 1200;
      }
      return { saida: "seguir" };
    }

    case "pergunta": {
      // o cliente já mandou esta resposta antes (ex.: a história no lugar do SIM): não pergunta de novo
      const chave = String(cfg.salvarEm ?? "").trim();
      const jaTem = chave ? String(c.campos[chave] ?? "").trim() : "";
      if (chave && c.campos[`__adiantado_${chave}`] && jaTem.split(/\s+/).filter(Boolean).length >= 15) {
        const campos = { ...c.campos };
        delete campos[`__adiantado_${chave}`];
        await patch(ctx, c, { campos });
        return { saida: "respondeu" };
      }
      await enviarTexto(ctx, c, cfg.texto ?? "");
      return esperarResposta(ctx, c, n, "pergunta", minutos(cfg.esperarMin, 60));
    }

    case "menu": {
      const opcoes = (cfg.opcoes ?? []) as string[];
      await enviarMenu(ctx, c, String(cfg.texto ?? ""), opcoes);
      return esperarResposta(ctx, c, n, "menu", minutos(cfg.esperarMin, 60));
    }

    case "objecoes":
      // não envia nada ao entrar: fica ouvindo o cliente (normalmente vem logo depois da oferta)
      return esperarResposta(ctx, c, n, "objecoes", minutos(cfg.esperarMin, 120));

    case "upsell":
      await enviarTexto(ctx, c, cfg.texto ?? "");
      return esperarResposta(ctx, c, n, "upsell", minutos(cfg.esperarMin, 30));

    // Order bump (antes do Pix: "leva junto?") e Downsell (oferta mais barata para quem recusou)
    case "orderbump":
    case "downsell": {
      const oferta = cfg.produtoId ? await ctx.store.produto(String(cfg.produtoId)) : null;
      const extra: Record<string, string> = oferta ? { produto: oferta.nome, preco: brl(oferta.preco_centavos) } : {};
      if (n.data.tipo === "orderbump") {
        // tira um bump antigo antes de oferecer de novo
        if (c.campos.__bump) {
          const campos = { ...c.campos };
          delete campos.__bump;
          await patch(ctx, c, { campos });
        }
      }
      await enviarTexto(ctx, c, preencher(cfg.texto ?? "", c, extra));
      return esperarResposta(ctx, c, n, "upsell", minutos(cfg.esperarMin, 15));
    }

    case "esperar": {
      const mult: Record<string, number> = { segundos: 1 / 60, minutos: 1, horas: 60, dias: 1440 };
      let min = (Number(cfg.quantidade) || 1) * (mult[cfg.unidade] ?? 1);
      if (cfg.soDeDia) min = ajustarParaDia(ctx.store.agora(), min);
      return esperarResposta(ctx, c, n, "esperar", min, { cancelaSeResponder: Boolean(cfg.cancelaSeResponder) });
    }

    case "condicao": {
      const regras = (cfg.regras ?? []) as any[];
      if (!regras.length) return { saida: "sim" };
      const resultados = await Promise.all(regras.map((r) => avaliarRegra(ctx, c, r, ultimaMensagem)));
      const ok = cfg.logica === "qualquer" ? resultados.some(Boolean) : resultados.every(Boolean);
      return { saida: ok ? "sim" : "nao" };
    }

    case "acao": {
      for (const a of (cfg.acoes ?? []) as any[]) {
        const valor = preencher(String(a.valor ?? ""), c).trim();
        switch (a.tipo) {
          case "etiqueta_add":
            if (valor && !c.etiquetas.includes(valor)) await patch(ctx, c, { etiquetas: [...c.etiquetas, valor] });
            break;
          case "etiqueta_remover":
            if (valor) await patch(ctx, c, { etiquetas: c.etiquetas.filter((e) => e !== valor) });
            break;
          case "campo_definir":
            if (valor) await patch(ctx, c, { campos: { ...c.campos, [valor]: preencher(String(a.valor2 ?? ""), c) } });
            break;
          case "campo_limpar":
            if (valor) {
              const campos = { ...c.campos };
              delete campos[valor];
              await patch(ctx, c, { campos });
            }
            break;
          case "kanban_mover":
            if (a.valor) await patch(ctx, c, { kanban_coluna_id: String(a.valor) });
            break;
          case "pausar_robo":
            await patch(ctx, c, { robo_ativo: false });
            break;
          case "notificar":
            await ctx.store.avisarDono(c, valor || `Aviso do funil sobre ${c.nome ?? c.telefone}`);
            break;
          case "encerrar":
            await ctx.store.registrarExecucao(c, funil.id, n.id, "encerrar");
            return { parar: true, finalizar: true };
        }
      }
      return { saida: "seguir" };
    }

    case "randomizador": {
      const opcoes = (cfg.opcoes ?? []) as string[];
      if (!opcoes.length) return { saida: "seguir" };
      const brutos = opcoes.map((_, i) => Math.max(0, Number((cfg.pesos ?? [])[i]) || 0));
      const pesos = brutos.some((p) => p > 0) ? brutos : opcoes.map(() => 1);
      let sorteio = Math.random() * pesos.reduce((a, b) => a + b, 0);
      for (let i = 0; i < opcoes.length; i++) {
        sorteio -= pesos[i];
        if (sorteio < 0) return { saida: `caminho_${i}` };
      }
      return { saida: `caminho_${opcoes.length - 1}` };
    }

    case "ir_funil":
      return cfg.funilId ? { saida: "__trocar_funil__" } : { parar: true, finalizar: true };

    case "humano":
      await enviarTexto(ctx, c, cfg.texto ?? "");
      await patch(ctx, c, { robo_ativo: false });
      await ctx.store.avisarDono(c, preencher(cfg.aviso || "Cliente {nome} ({telefone}) pediu atendimento humano.", c));
      await evento(ctx, c, "humano");
      await ctx.store.registrarExecucao(c, funil.id, n.id, null);
      return { parar: true, finalizar: true };

    case "pix": {
      const produto = cfg.produtoId ? await ctx.store.produto(String(cfg.produtoId)) : null;
      if (!produto) {
        ctx.log?.("bloco Pix sem produto");
        await ctx.store.avisarDono(c, "O funil chegou num bloco Pix sem produto escolhido e parou. Abra o funil e selecione o produto no bloco Pix.");
        return { parar: true, finalizar: true };
      }
      const anterior = no(funil, (funil.grafo.edges.find((e) => e.target === n.id)?.source) ?? "");
      const tipoPix = anterior?.data.tipo === "upsell" ? "upsell" : "principal";
      const expira = minutos(cfg.expiraMin, 1440);
      // order bump aceito antes deste Pix: soma no mesmo Pix (vale também para o Pix gerado de novo depois de expirar)
      const bumpId = tipoPix === "principal" && c.campos.__bump ? String(c.campos.__bump) : null;
      const bump = bumpId && bumpId !== produto.id ? await ctx.store.produto(bumpId) : null;
      const cobrado: Produto = bump ? { ...produto, nome: `${produto.nome} + ${bump.nome}`, preco_centavos: produto.preco_centavos + bump.preco_centavos } : produto;
      // dois jeitos de cobrar: "asaas" (copia e cola, confirma sozinho) ou "chave" (botão de Pix do WhatsApp com a sua chave de outro banco; a IA confere o comprovante)
      const chaveWpp = String(cfg.chaveWhatsApp ?? "").trim();
      const modoChave = cfg.modoPix === "chave" && Boolean(chaveWpp);
      let pix: Awaited<ReturnType<Store["criarPix"]>>;
      try {
        pix = await ctx.store.criarPix(c, cobrado, expira, tipoPix, modoChave);
      } catch (e) {
        // não deixa o cliente sem resposta: avisa, passa para humano e alerta o dono
        ctx.log?.(`falha ao gerar Pix: ${(e as Error).message}`);
        await enviarTexto(ctx, c, "Só um instante, já te mando o Pix 🙏");
        await patch(ctx, c, { robo_ativo: false });
        await ctx.store.avisarDono(
          c,
          `Não consegui gerar o Pix de ${brl(cobrado.preco_centavos)} para {nome} ({telefone}): ${(e as Error).message}. O robô pausou nessa conversa — mande o Pix manualmente em Conversas.`.replace("{nome}", c.nome ?? "o cliente").replace("{telefone}", c.telefone),
        );
        return { parar: true, finalizar: true };
      }
      await enviarTexto(ctx, c, preencher(cfg.texto || "Aqui está o seu Pix de {preco} 👇", c, { produto: cobrado.nome, preco: brl(cobrado.preco_centavos) }));
      if (modoChave && cfg.botaoPix === false && (await ctx.envio.ehOficial?.(c))) {
        // API oficial: cartão de pedido com o botão "Copiar código Pix" (copia e cola montado com a chave e o valor)
        await enviar(ctx, c, {
          tipo: "botao_pix",
          titulo: `💠 Pix de ${brl(cobrado.preco_centavos)}`,
          texto: `${cobrado.nome} · valor: ${brl(cobrado.preco_centavos)}`,
          chave: chaveWpp,
          tipoChave: tipoDaChave(chaveWpp),
          nome: String(cfg.nomeRecebedor || cobrado.nome).slice(0, 25),
          rodape: "Depois de pagar, me manda o comprovante aqui 🙏",
          valorCentavos: cobrado.preco_centavos,
          esperaMs: 1200,
        });
        await patch(ctx, c, { campos: { ...c.campos, __chave_pix: ctx.store.agora().toISOString(), __chave_pix_valor: chaveWpp, __pediu_comprovante: "" } });
      } else if (modoChave && cfg.botaoPix === false) {
        // só a chave escrita, numa mensagem sozinha (fácil de copiar). O botão do WhatsApp só aparece para quem tem o número salvo.
        await enviar(ctx, c, { tipo: "texto", texto: chaveWpp, esperaMs: 1200 });
        await patch(ctx, c, { campos: { ...c.campos, __chave_pix: ctx.store.agora().toISOString(), __chave_pix_valor: chaveWpp, __pediu_comprovante: "" } });
      } else if (modoChave) {
        try {
          const saidaPix: Saida = {
            tipo: "botao_pix",
            titulo: `💠 Pix de ${brl(cobrado.preco_centavos)}`,
            texto: `${cobrado.nome} · valor: ${brl(cobrado.preco_centavos)}`,
            chave: chaveWpp,
            tipoChave: tipoDaChave(chaveWpp),
            nome: String(cfg.nomeRecebedor || cobrado.nome).slice(0, 25),
            rodape: "Depois de pagar, me manda o comprovante aqui 🙏",
            valorCentavos: cobrado.preco_centavos, // API oficial: vira um Pix copia e cola com valor e o botão "Copiar código Pix"
            esperaMs: 800,
          };
          await enviar(ctx, c, saidaPix);
          const botaoGarantido = (saidaPix as { botaoGarantido?: boolean }).botaoGarantido === true;
          // o WhatsApp não mostra o botão em todo celular (e não avisa quando some): a chave vai escrita também
          // (menos na API oficial, onde o cartão de pedido sempre aparece)
          if (cfg.chaveEmTexto !== false && !botaoGarantido) await enviar(ctx, c, { tipo: "texto", texto: `Se o botão não aparecer aí, a chave Pix (${NOME_TIPO_CHAVE[tipoDaChave(chaveWpp)]}) é:`, esperaMs: 1500 });
          if (cfg.chaveEmTexto !== false && !botaoGarantido) await enviar(ctx, c, { tipo: "texto", texto: chaveWpp, esperaMs: 900 });
        } catch (e) {
          // botão não saiu: manda a chave escrita
          ctx.log?.(`botão de Pix do WhatsApp falhou, mandando a chave em texto: ${(e as Error).message}`);
          await enviar(ctx, c, { tipo: "texto", texto: `Chave Pix (${NOME_TIPO_CHAVE[tipoDaChave(chaveWpp)]}) para pagar *${brl(cobrado.preco_centavos)}* 👇`, esperaMs: 800 });
          await enviar(ctx, c, { tipo: "texto", texto: chaveWpp, esperaMs: 900 });
        }
        await patch(ctx, c, { campos: { ...c.campos, __chave_pix: ctx.store.agora().toISOString(), __chave_pix_valor: chaveWpp, __pediu_comprovante: "" } });
      } else if (pix.link) {
        // gateway de link (LivePix): a página tem o Pix copia e cola e o QR Code
        await enviar(ctx, c, { tipo: "texto", texto: `👉 Toque no link para abrir o Pix (o código *copia e cola* e o QR Code estão lá):\n${pix.link}`, esperaMs: 800 });
      } else {
        let foiBotao = false;
        let botaoGarantido = false;
        if (cfg.botaoCopiar) {
          // botão "📋 Copiar código Pix": o cliente toca e cola no banco (o código é o mesmo do gateway, a confirmação continua automática)
          try {
            const saidaBotao: Saida = {
              tipo: "botao_copiar",
              titulo: `💠 Pix de ${brl(cobrado.preco_centavos)}`,
              texto: cobrado.nome,
              codigo: pix.copiaCola,
              rotulo: "Copiar código Pix",
              rodape: "Toque no botão, abra o app do banco e cole em Pix copia e cola",
              esperaMs: 800,
            };
            await enviar(ctx, c, saidaBotao);
            foiBotao = true;
            botaoGarantido = (saidaBotao as { botaoGarantido?: boolean }).botaoGarantido === true;
          } catch (e) {
            ctx.log?.(`botão do Pix falhou, mandando só o código: ${(e as Error).message}`);
          }
        }
        // o código em texto vai sempre (ou como reserva, se o botão não aparecer no aparelho do cliente)
        // (na API oficial o cartão sempre aparece: aí não repete o código)
        if (!foiBotao || (cfg.codigoTambem !== false && !botaoGarantido)) await enviar(ctx, c, { tipo: "texto", texto: pix.copiaCola, esperaMs: foiBotao ? 1200 : 800 });
        // QR Code (para quem paga por outro aparelho ou prefere escanear): se a imagem falhar, o copia e cola já foi
        if (cfg.enviarQr && pix.qrBase64) {
          try {
            await enviar(ctx, c, { tipo: "imagem", url: pix.qrBase64, legenda: "Ou escaneie o QR Code 👆", esperaMs: 1200 });
          } catch (e) {
            ctx.log?.(`QR Code do Pix não foi: ${(e as Error).message}`);
          }
        }
      }
      await patch(ctx, c, { pix_ativo: { bloco: n.id, pagamento_id: pix.id, funil_id: funil.id, tipo: tipoPix, bump: bump?.id ?? null } });
      await ctx.store.cancelarAgendamentos(c, ["pix_nao_pagou", "pix_expirou"]);
      await ctx.store.agendar(c, "pix_nao_pagou", addMin(ctx.store.agora(), minutos(cfg.esperarMin, 15)), { bloco: n.id, pagamento_id: pix.id });
      await ctx.store.agendar(c, "pix_expirou", addMin(ctx.store.agora(), expira), { bloco: n.id, pagamento_id: pix.id });
      // no upsell o cliente já comprou: não volta para a coluna "Pix gerado"
      if (tipoPix === "principal") await evento(ctx, c, "pix_gerado");
      await ctx.store.registrarExecucao(c, funil.id, n.id, null);
      // fica parado esperando o pagamento (ou os lembretes)
      return { parar: true };
    }

    case "entregar": {
      const produto = cfg.produtoId ? await ctx.store.produto(String(cfg.produtoId)) : null;
      const texto = cfg.texto || produto?.mensagem_entrega || "Pagamento confirmado! ✅";
      await enviarTexto(ctx, c, preencher(texto, c, produto ? { produto: produto.nome, preco: brl(produto.preco_centavos) } : {}));
      if (produto) for (const s of saidasDoProduto(produto)) await enviar(ctx, c, s);
      return { saida: "seguir" };
    }

    case "integracao": {
      try {
        const headers = cfg.headers ? JSON.parse(preencher(cfg.headers, c)) : {};
        const corpo = cfg.corpo ? preencher(cfg.corpo, c) : undefined;
        const metodo = String(cfg.metodo || "POST").toUpperCase();
        if (!String(cfg.url || "").startsWith("https://")) return { saida: "erro" };
        const r = await fetch(preencher(cfg.url, c), {
          method: metodo,
          headers: { "content-type": "application/json", ...headers },
          body: metodo === "GET" ? undefined : corpo,
        });
        const txt = (await r.text()).slice(0, 2000);
        if (cfg.salvarEm) await patch(ctx, c, { campos: { ...c.campos, [cfg.salvarEm]: txt } });
        return { saida: r.ok ? "sucesso" : "erro" };
      } catch {
        return { saida: "erro" };
      }
    }

    case "ia": {
      if (!ctx.ia) return { saida: "limite" };
      const r = await ctx.ia(c, cfg);
      if ("erro" in r) {
        await ctx.store.avisarDono(c, `${r.erro} O funil seguiu pela saída “Limite”.`);
        return { saida: "limite" };
      }
      await enviarRespostaIA(ctx, c, r.resposta, Boolean(cfg.dividir));
      if (r.concluido) return { saida: "concluiu" };
      if (minutos(cfg.maxRespostas, 10) <= 1) return { saida: "limite" };
      await ctx.store.cancelarAgendamentos(c, ["timeout", "esperar"]);
      return { espera: { bloco: n.id, tipo: "ia", token: token(), tentativas: 1 } };
    }

    default:
      return { saida: "seguir" };
  }
}

async function avaliarRegra(ctx: Ctx, c: Contato, r: any, ultimaMensagem: string): Promise<boolean> {
  const valor = String(r.valor ?? "");
  switch (r.tipo) {
    case "mensagem": {
      const lista = palavras(valor);
      const msg = normalizar(ultimaMensagem);
      if (r.operador === "igual") return lista.includes(msg);
      if (r.operador === "diferente") return !lista.includes(msg);
      if (r.operador === "nao_contem") return !contemAlguma(ultimaMensagem, lista);
      return contemAlguma(ultimaMensagem, lista);
    }
    case "etiqueta": {
      const tem = c.etiquetas.some((e) => normalizar(e) === normalizar(valor));
      return r.operador === "nao_tem" ? !tem : tem;
    }
    case "campo": {
      const v = c.campos[valor];
      if (r.operador === "preenchido") return Boolean(v && String(v).trim());
      if (r.operador === "vazio") return !v || !String(v).trim();
      if (r.operador === "contem") return normalizar(String(v ?? "")).includes(normalizar(String(r.valor2 ?? "")));
      return normalizar(String(v ?? "")) === normalizar(String(r.valor2 ?? ""));
    }
    case "horario": {
      const agora = horaBrasilia(ctx.store.agora());
      const ini = paraMin(valor);
      const fim = paraMin(String(r.valor2 ?? ""));
      if (ini === null || fim === null) return false;
      const dentro = ini <= fim ? agora >= ini && agora < fim : agora >= ini || agora < fim;
      return r.operador === "fora" ? !dentro : dentro;
    }
    case "dia_semana": {
      const dias = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"];
      const hoje = dias[diaBrasilia(ctx.store.agora())];
      const lista = palavras(valor).map((d) => d.slice(0, 3));
      const e = lista.includes(hoje);
      return r.operador === "nao_e" ? !e : e;
    }
    case "ja_comprou": {
      const sim = await ctx.store.jaComprou(c);
      return r.operador === "nao" ? !sim : sim;
    }
    case "pix_pendente": {
      const sim = await ctx.store.pagamentoPendente(c);
      return r.operador === "nao" ? !sim : sim;
    }
    case "anuncio": {
      const e = normalizar(c.anuncio_codigo ?? "") === normalizar(valor);
      return r.operador === "nao_e" ? !e : e;
    }
    default:
      return false;
  }
}

function paraMin(hhmm: string) {
  const m = hhmm.match(/^(\d{1,2}):?(\d{2})?$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2] ?? 0);
}
function horaBrasilia(d: Date) {
  const b = new Date(d.getTime() - 3 * 3600_000);
  return b.getUTCHours() * 60 + b.getUTCMinutes();
}
function diaBrasilia(d: Date) {
  return new Date(d.getTime() - 3 * 3600_000).getUTCDay();
}

/* ------------------------------------------------------------------ */
/* Entradas do motor                                                   */
/* ------------------------------------------------------------------ */

/** Cliente mandou uma mensagem. */
export type OpcoesMensagem = {
  /** a mensagem chegou enquanto o robô ainda mandava a sequência anterior (provavelmente era sobre o passo de antes) */
  atrasada?: boolean;
};

export async function receberMensagem(ctx: Ctx, c: Contato, funilPadrao: () => Promise<Funil | null>, texto: string, op: OpcoesMensagem = {}) {
  if (!c.ja_respondeu && (c.bloco_atual || c.finalizado)) {
    await patch(ctx, c, { ja_respondeu: true });
    await evento(ctx, c, "respondeu");
  }
  if (!c.robo_ativo) return;

  // primeira mensagem (ou funil ainda não começou)
  if (!c.funil_id || (!c.bloco_atual && !c.finalizado)) {
    const f = (c.funil_id && (await ctx.store.funil(c.funil_id))) || (await funilPadrao());
    if (f) await iniciar(ctx, c, f, op.atrasada ? "" : texto);
    return;
  }

  // funil terminou e o cliente voltou a falar: recomeça se ele ainda não comprou
  // ou se o funil dele foi pausado/apagado (você trocou de funil)
  if (c.finalizado && !c.aguardando && !c.pix_ativo) {
    const atual = await ctx.store.funil(c.funil_id);
    if (!atual || atual.ativo === false || !(await ctx.store.jaComprou(c))) {
      const f = await funilPadrao();
      if (f) await iniciar(ctx, c, f, texto);
      return;
    }
  }

  const funil = await ctx.store.funil(c.funil_id);
  if (!funil) return;
  const ag = c.aguardando;
  // chegou enquanto o robô ainda mandava a apresentação (sem pergunta esperando): guarda para responder
  // assim que o robô parar numa pergunta (antes, a mensagem era descartada e o cliente ficava sem resposta)
  if (op.atrasada && !c.pix_ativo && !c.finalizado && (!ag || (ag.tipo === "esperar" && !ag.cancelaSeResponder))) {
    await guardarPendente(ctx, c, texto);
    return;
  }
  if (!ag) {
    // aguardando o pagamento do Pix: responde a dúvida em vez de ficar mudo
    if (c.pix_ativo && !op.atrasada) await duvidaComPixAberto(ctx, c, funil, texto);
    // já comprou e o funil acabou: ninguém pode ficar sem resposta (pedido de ajuste, outra música, reclamação)
    else if (!c.pix_ativo && !op.atrasada) await mensagemPosVenda(ctx, c, texto);
    return;
  }
  const n = no(funil, ag.bloco);
  if (!n) return;
  const cfg = n.data.config ?? {};

  const seguir = async (saida: string) => {
    await ctx.store.cancelarAgendamentos(c, ["timeout", "esperar"]);
    await ctx.store.registrarExecucao(c, funil.id, n.id, saida);
    await patch(ctx, c, { aguardando: null });
    await executarDesde(ctx, c, funil, proximo(funil, n.id, saida), texto);
  };
  const repetir = async (msg: string, extra: Partial<Aguardando> = {}) => {
    await enviarTexto(ctx, c, msg);
    await patch(ctx, c, { aguardando: { ...ag, ...extra, tentativas: ag.tentativas + 1 } });
  };

  switch (ag.tipo) {
    case "pergunta": {
      const tipo = cfg.tipoResposta ?? "texto";
      const t = texto.trim();
      const valido =
        tipo === "qualquer" ||
        (tipo === "numero" && /\d/.test(t)) ||
        (tipo === "email" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) ||
        (tipo === "texto" && t.length > 0);
      // áudio/figurinha/imagem numa pergunta de texto: o robô não ouve áudio, pede por escrito (não salva "[áudio]" como resposta)
      // pergunta que recebe fotos (ex.: videoclipe): conta as fotos, confirma só a primeira e segue esperando o texto final
      if (cfg.aceitaMidia && /^\[(imagem|arquivo)\]$/.test(t)) {
        const qtd = Number(c.campos.__midias ?? 0) + 1;
        await patch(ctx, c, { campos: { ...c.campos, __midias: String(qtd) } });
        if (qtd === 1) await enviarTexto(ctx, c, String(cfg.msgMidia || "📸 Recebi! Pode mandar as outras. Quando terminar, me escreve aqui embaixo 👇"));
        return;
      }
      if (tipo === "texto" && /^\[(áudio|imagem|figurinha|arquivo)\]$/.test(t)) {
        if (!op.atrasada)
          await enviarTexto(ctx, c, t === "[áudio]" ? "Ops, por aqui eu não consigo ouvir áudio 😅 Pode me escrever? Nem que seja curtinho 🙏" : "Pode me responder escrevendo, por favor? 🙏");
        return;
      }
      // pergunta de nome (ex.: "para quem é a música?") respondida com "sim"/"ok": não é nome, pergunta de novo
      if (/(^|_)(para|nome)$/i.test(String(cfg.salvarEm ?? "")) && /^(sim|s|n[aã]o|ok|quero|pode|claro|isso|bora|vamos|oi|ol[aá])\b[\s!.,🙏❤️😊🥹]*$/i.test(t)) {
        await repetir("Me diz o *nome* da pessoa que vai receber a música, por favor 😊");
        return;
      }
      const palavrasT = t.split(/\s+/).filter(Boolean).length;
      const longo = tipo === "texto" && Number(cfg.maxPalavras) > 0 && palavrasT > Number(cfg.maxPalavras);
      // chegou enquanto o robô ainda mandava a pergunta: foi escrita ANTES de ver a pergunta, então não é a resposta dela
      // (ex.: cliente repetiu "1" do menu e o "1" virava o nome). Texto longo vai pro campo da história, se configurado.
      if (op.atrasada) {
        if (longo && cfg.adiantarPara) await guardarAdiantado(ctx, c, String(cfg.adiantarPara), t);
        return;
      }
      // texto longo numa pergunta curta (nome, ritmo, voz): é a história adiantada, não a resposta
      // (só uma vez: se o cliente responder longo de novo, aceita como resposta e segue — nada de ficar em loop)
      if (longo && !ag.longos) {
        if (cfg.adiantarPara) {
          await guardarAdiantado(ctx, c, String(cfg.adiantarPara), t);
          await enviarTexto(ctx, c, `Anotei isso pra usar na música 📝\nAgora me diz só: ${preencher(String(cfg.texto ?? ""), c)}`);
        } else await enviarTexto(ctx, c, `Me responde só isso, bem curtinho 🙏\n${preencher(String(cfg.texto ?? ""), c)}`);
        await patch(ctx, c, { aguardando: { ...ag, longos: 1 } });
        return;
      }
      if (longo && cfg.adiantarPara) await guardarAdiantado(ctx, c, String(cfg.adiantarPara), t);
      // "ok", "👍", "amém" numa pergunta de texto não é resposta: repete a pergunta uma vez
      if (tipo === "texto" && !op.atrasada && ehReacao(t) && !ag.reacoes) {
        await enviarTexto(ctx, c, preencher(String(cfg.texto ?? ""), c));
        await patch(ctx, c, { aguardando: { ...ag, reacoes: 1 } });
        return;
      }
      // dúvida/objeção no meio das perguntas ("é golpe?", "demora quanto?"): responde e repete a pergunta, sem salvar como resposta
      if (tipo === "texto" && !op.atrasada && cfg.aceitaDuvida !== false && ehDuvidaNoMeio(t) && Number(c.campos.__duvidas ?? 0) < 5) {
        await responderDuvidaNoMeio(ctx, c, funil, texto, preencher(String(cfg.texto ?? ""), c));
        return;
      }
      if (valido) {
        if (cfg.salvarEm) {
          const chave = String(cfg.salvarEm);
          // se o cliente já tinha adiantado parte deste campo (ex.: a história), junta as duas partes
          const antes = c.campos[`__adiantado_${chave}`] ? String(c.campos[chave] ?? "").trim() : "";
          // pergunta de nome: "o nome dela é Ana", "Júlio, e meu nome é Maria" → "Ana", "Júlio"
          const resposta = /(^|_)(para|nome)$/i.test(chave) ? limparNome(t) : t;
          const valor = juntarTexto(antes, resposta);
          const campos: Record<string, string> = { ...c.campos, [chave]: valor };
          delete campos[`__adiantado_${chave}`];
          const extra: PatchContato = { campos };
          if (chave === "nome") extra.nome = t;
          await patch(ctx, c, extra);
        }
        return seguir("respondeu");
      }
      if (ag.tentativas + 1 >= minutos(cfg.tentativas, 2)) return seguir("invalida");
      return repetir(cfg.msgInvalida || "Não entendi, pode responder de novo?");
    }

    case "menu": {
      const opcoes = (cfg.opcoes ?? []) as string[];
      const num = texto.match(/\d+/);
      let i = num ? Number(num[0]) - 1 : -1;
      if (!(i >= 0 && i < opcoes.length)) i = opcaoDoTexto(texto, opcoes);
      if (i < 0) i = opcaoPorPalavra(texto, opcoes);
      const longoMenu = Number(cfg.maxPalavras) > 0 && texto.trim().split(/\s+/).filter(Boolean).length > Number(cfg.maxPalavras);
      // texto longo no menu (ex.: a história escrita antes da hora): guarda pra depois e não confunde com a escolha
      if (longoMenu && cfg.adiantarPara) {
        await guardarAdiantado(ctx, c, String(cfg.adiantarPara), texto.trim());
        // mandou a história em vez de responder SIM: já é um sim, segue pela opção configurada (ex.: "SIM")
        const segue = cfg.longoSegue === "" || cfg.longoSegue == null ? -1 : Number(cfg.longoSegue);
        if (segue >= 0 && segue < opcoes.length) {
          if (cfg.msgLongo) await enviarTexto(ctx, c, String(cfg.msgLongo));
          return seguir(`opcao_${segue}`);
        }
        if (op.atrasada) return;
        await enviarMenu(ctx, c, `Anotei isso pra usar na música 📝\n\n${String(cfg.texto ?? "")}`, opcoes);
        return;
      }
      if (i >= 0) return seguir(`opcao_${i}`);
      if (op.atrasada) return; // falou enquanto o robô ainda mandava a pergunta
      if (ehDuvidaNoMeio(texto) && Number(c.campos.__duvidas ?? 0) < 5) {
        await responderDuvidaNoMeio(ctx, c, funil, texto, String(cfg.texto ?? ""), opcoes);
        return;
      }
      // já repetiu as opções uma vez: não insiste nem segue sozinho; se não escolher, o "Não respondeu" (lembretes) age no tempo dele
      if (ag.tentativas >= 1) return;
      const botoes = await ctx.envio.ehOficial?.(c);
      const lista = opcoes.map((o, k) => `*${k + 1}.* ${o}`).join("\n");
      if (botoes) {
        await enviarMenu(ctx, c, ehReacao(texto) ? "🙏 Só pra eu te mostrar o certo, toca numa opção:" : String(cfg.msgInvalida || "Toca numa das opções aqui embaixo 🙂"), opcoes);
        await patch(ctx, c, { aguardando: { ...ag, tentativas: ag.tentativas + 1 } });
        return;
      }
      return repetir(ehReacao(texto) ? `🙏 Só pra eu te mostrar o certo, me conta: é pra onde?\n\n${lista}` : cfg.msgInvalida || `Me responde com o número da opção, tá? 🙂\n\n${lista}`);
    }

    case "objecoes": {
      const pergunta = querInformacao(texto);
      // Atendente IA na 1ª mensagem: a do anúncio vem pronta ("Quero o caderno fácil"), então a IA sempre explica antes de oferecer o Pix
      const primeiraDoAtendente = Boolean(ag.atendente) && ag.tentativas === 0 && Boolean(ctx.ia);
      const temIA = Boolean((cfg.iaLigada || ag.atendente) && ctx.ia);
      // "só tenho dinheiro amanhã": combina e agenda o lembrete para as 9h do dia seguinte
      if (!op.atrasada && (await combinarDepois(ctx, c, funil, texto, cfg))) {
        // não manda o "ficou alguma dúvida?" antes da hora combinada
        await ctx.store.cancelarAgendamentos(c, ["timeout"]);
        await patch(ctx, c, { aguardando: { ...ag, tentativas: ag.tentativas + 1 } });
        return;
      }
      // mandou a história (texto longo) em vez de responder SIM: já é um sim — guarda a história e segue para "comprar"
      const palavrasHist = texto.trim().split(/\s+/).filter(Boolean).length;
      if (cfg.adiantarPara && Number(cfg.maxPalavras) > 0 && palavrasHist > Number(cfg.maxPalavras)) {
        await guardarAdiantado(ctx, c, String(cfg.adiantarPara), texto.trim());
        if (cfg.msgLongo) await enviarTexto(ctx, c, String(cfg.msgLongo));
        return seguir("comprar");
      }
      if (
        !primeiraDoAtendente &&
        !negou(texto) &&
        !pergunta &&
        (contemAlguma(texto, palavras(cfg.palavrasCompra)) || contemAlguma(semRepeticao(texto), palavras(cfg.palavrasCompra))) &&
        // com IA, frase longa com "quero" pode ser outra coisa ("quero a placa para tirar foto"): a IA decide
        (!temIA || pedidoCurtoDeCompra(texto))
      )
        return seguir("comprar");
      const obj = ((cfg.objecoes ?? []) as { palavras: string; resposta: string }[]).find((o) => contemAlguma(texto, palavras(o.palavras)));
      // com o Atendente IA, a IA responde (as respostas prontas por palavra-chave erravam o contexto)
      if (obj?.resposta && !ag.atendente) return repetir(obj.resposta);
      // com o Atendente IA, "oi"/"👍" também vai para a IA (ela conduz a conversa desde o começo)
      const reacao = !(ag.atendente && ctx.ia) && ehReacao(texto);
      // mensagem que chegou no meio da sequência e não diz nada novo: não responde fora de hora
      if (op.atrasada && (reacao || normalizar(texto).length < 15)) return;
      if (reacao) {
        if (ag.reacoes) return; // já deu o empurrãozinho: não fica repetindo
        return repetir(cfg.msgReacao || "🙏🙏 Quer que eu já gere seu Pix pra você receber agora?", { reacoes: 1 });
      }
      // a IA entende o que o cliente disse e responde de verdade
      if ((cfg.iaLigada || ag.atendente) && ctx.ia) {
        const r = await ctx.ia(c, configIAObjecoes(cfg, Boolean(ag.atendente)));
        if (!("erro" in r)) {
          await enviarRespostaIA(ctx, c, r.resposta, Boolean(ag.atendente));
          // a IA só fecha a venda se a mensagem do cliente for um aceite claro (pergunta/comentário nunca fecha)
          if (r.concluido && !primeiraDoAtendente && aceitou(texto, palavras(cfg.palavrasCompra))) return seguir("comprar");
          await patch(ctx, c, { aguardando: { ...ag, tentativas: ag.tentativas + 1 } });
          return;
        }
        ctx.log?.(`IA nas objeções falhou: ${r.erro}`);
      }
      if (cfg.naoEntendeu && !ag.padrao) return repetir(cfg.naoEntendeu, { padrao: 1 });
      return;
    }

    case "upsell": {
      const aceitou = !negou(texto) && contemAlguma(texto, palavras(cfg.palavrasSim));
      if (n.data.tipo === "orderbump" && aceitou && cfg.produtoId) await patch(ctx, c, { campos: { ...c.campos, __bump: String(cfg.produtoId) } });
      return seguir(aceitou ? "aceitou" : "recusou");
    }

    case "esperar":
      if (ag.cancelaSeResponder) return seguir("seguir");
      // o robô está esperando algo (ex.: a prévia ficar pronta): pergunta não fica sem resposta
      if (ehReacao(texto)) return;
      if ((/\?/.test(texto) || ehDuvidaNoMeio(texto)) && Number(c.campos.__duvidas ?? 0) < 6) {
        await responderDuvidaNoMeio(ctx, c, funil, texto, "");
        return;
      }
      await guardarPendente(ctx, c, texto);
      return;

    case "ia": {
      if (!ctx.ia) return seguir("limite");
      const r = await ctx.ia(c, cfg);
      if ("erro" in r) {
        await ctx.store.avisarDono(c, `${r.erro} O funil seguiu pela saída “Limite”.`);
        return seguir("limite");
      }
      await enviarRespostaIA(ctx, c, r.resposta, Boolean(cfg.dividir));
      if (r.concluido) return seguir("concluiu");
      if (ag.tentativas + 1 >= minutos(cfg.maxRespostas, 10)) return seguir("limite");
      await patch(ctx, c, { aguardando: { ...ag, tentativas: ag.tentativas + 1 } });
      return;
    }
  }
}

/** Uma tarefa com hora marcada venceu. */
export async function executarAgendamento(ctx: Ctx, c: Contato, tipo: string, dados: Record<string, any>) {
  if (!c.funil_id && !dados.funil_id) return;

  // continuação de uma rodada que passou do tempo (ver RODADA_MS)
  if (tipo === "continuar") {
    if (!c.aguardando || c.aguardando.token !== dados.token || !c.robo_ativo) return;
    const funil = await ctx.store.funil(String(dados.funil_id ?? c.funil_id));
    if (!funil) return;
    await patch(ctx, c, { aguardando: null });
    await executarDesde(ctx, c, funil, String(dados.bloco), "");
    return;
  }

  // lembrete combinado ("só tenho dinheiro amanhã")
  if (tipo === "lembrete_amanha") {
    if (!c.robo_ativo || (await ctx.store.jaComprou(c))) return;
    const nome = c.nome ? `, ${c.nome.split(" ")[0]}` : "";
    // __chave_pix guarda QUANDO a chave foi enviada (data); o valor da chave fica em __chave_pix_valor
    const chave = c.pix_ativo ? String(c.campos.__chave_pix_valor ?? "") : "";
    const padrao = chave
      ? `Bom dia${nome}! ☀️💛 Passando como a gente combinou ontem.\n\nSe já puder, é só fazer o Pix na chave:\n${chave}\n\nPagou, me manda o print do comprovante que eu te envio na hora! 🥰`
      : `Bom dia${nome}! ☀️💛 Passando como a gente combinou ontem. Quer que eu te mande o Pix agora pra você garantir o seu?`;
    const msg = typeof dados.msg === "string" && dados.msg ? preencher(dados.msg.replace("{, nome}", nome).replace("{chave}", chave), c) : padrao;
    await enviarTexto(ctx, c, msg);
    return;
  }

  if (tipo === "pix_nao_pagou" || tipo === "pix_expirou") {
    if (!c.pix_ativo || c.pix_ativo.pagamento_id !== dados.pagamento_id) return; // já pagou ou outro Pix
    const funil = await ctx.store.funil(c.pix_ativo.funil_id);
    if (!funil) return;
    if (tipo === "pix_expirou") {
      await ctx.store.marcarPixExpirado(dados.pagamento_id);
      await ctx.store.cancelarAgendamentos(c);
      await patch(ctx, c, { pix_ativo: null });
      await evento(ctx, c, "pix_expirou");
    }
    if (!c.robo_ativo) return;
    // já combinou de pagar amanhã: não cobra antes da hora (o lembrete das 9h cuida)
    if (tipo === "pix_nao_pagou" && c.campos.__amanha) return;
    // Pix pela chave do WhatsApp: antes dos lembretes, pede o comprovante (a IA confere quando chegar)
    if (tipo === "pix_nao_pagou" && c.campos.__chave_pix && !c.campos.__pediu_comprovante) {
      const cfgPix = no(funil, dados.bloco)?.data.config ?? {};
      await patch(ctx, c, { campos: { ...c.campos, __pediu_comprovante: "1" } });
      await enviarTexto(ctx, c, preencher(String(cfgPix.msgComprovante || MSG_COMPROVANTE), c));
      await ctx.store.agendar(c, "pix_nao_pagou", addMin(ctx.store.agora(), minutos(cfgPix.esperarComprovanteMin, 30)), dados);
      return;
    }
    const saida = tipo === "pix_expirou" ? "expirou" : "nao_pagou";
    await ctx.store.registrarExecucao(c, funil.id, dados.bloco, saida);
    await executarDesde(ctx, c, funil, proximo(funil, dados.bloco, saida), "");
    return;
  }

  // timeout / esperar: só vale se o contato ainda estiver parado no mesmo bloco
  const ag = c.aguardando;
  if (!ag || ag.bloco !== dados.bloco || ag.token !== dados.token || !c.funil_id) return;
  const funil = await ctx.store.funil(c.funil_id);
  if (!funil || !c.robo_ativo) return;
  const saida = tipo === "esperar" ? "seguir" : "sem_resposta";
  await ctx.store.registrarExecucao(c, funil.id, ag.bloco, saida);
  await patch(ctx, c, { aguardando: null });
  await executarDesde(ctx, c, funil, proximo(funil, ag.bloco, saida), "");
}

/** O gateway confirmou o pagamento. */
export async function pixPago(ctx: Ctx, c: Contato, pagamentoId: string) {
  const ativo = c.pix_ativo;
  await evento(ctx, c, ativo?.pagamento_id === pagamentoId && ativo.tipo === "upsell" ? "upsell_aceito" : "pagou");
  if (!ativo || ativo.pagamento_id !== pagamentoId) return;
  await ctx.store.cancelarAgendamentos(c);
  // pagou: a conversa deixa de estar "esperando comprovante da chave"
  const camposPago = { ...c.campos };
  delete camposPago.__chave_pix;
  delete camposPago.__chave_pix_valor;
  delete camposPago.__pediu_comprovante;
  await patch(ctx, c, { pix_ativo: null, aguardando: null, finalizado: false, campos: camposPago });
  const funil = await ctx.store.funil(ativo.funil_id);
  if (!funil) return;
  await patch(ctx, c, { funil_id: funil.id });
  await ctx.store.registrarExecucao(c, funil.id, ativo.bloco, "pagou");
  if (c.campos.__bump && ativo.tipo !== "upsell") {
    const campos = { ...c.campos };
    delete campos.__bump;
    await patch(ctx, c, { campos });
  }
  // entrega o order bump junto (o resto do funil entrega o produto principal)
  if (ativo.bump) {
    const bump = await ctx.store.produto(ativo.bump);
    if (bump) {
      await enviarTexto(ctx, c, preencher(bump.mensagem_entrega || "🎁 E aqui está o {produto} que você levou junto:", c, { produto: bump.nome, preco: brl(bump.preco_centavos) }));
      for (const s of saidasDoProduto(bump)) await enviar(ctx, c, s);
    }
  }
  await executarDesde(ctx, c, funil, proximo(funil, ativo.bloco, "pagou"), "");
}


/* ------------------------------------------------------------------ */
/* Conversa mais esperta                                               */
/* ------------------------------------------------------------------ */

const PALAVRAS_VAZIAS = new Set(["na", "no", "em", "de", "do", "da", "pra", "para", "com", "o", "a", "os", "as", "um", "uma", "e", "ou", "meu", "minha"]);

/** "igreja" acha "Na igreja"; "grupo" acha "Na célula / grupo". */
/** Qual opção o cliente escolheu pelo texto (ou pelo botão tocado): igual → palavra inteira → sim/não. */
export function opcaoDoTexto(texto: string, opcoes: string[]) {
  const limpa = (x: string) => normalizar(x).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  const t = limpa(texto);
  if (!t) return -1;
  const ops = opcoes.map(limpa);
  let i = ops.findIndex((o) => o && o === t);
  if (i >= 0) return i;
  i = ops.findIndex((o) => o && ` ${t} `.includes(` ${o} `));
  if (i >= 0) return i;
  // botões tipo "SIM" / "NÃO GOSTEI": entende respostas de sim e de não escritas de outro jeito
  const iSim = ops.findIndex((o) => /^(sim|quero|gostei|amei)\b/.test(o));
  const iNao = ops.findIndex((o) => /^(nao|não)\b/.test(o));
  const nao = /^(nao|não|n|nop|nem)\b|\bnao gostei\b|\bnao curti\b|\bnao quero\b/.test(t);
  if (nao && iNao >= 0) return iNao;
  const sim = !nao && /^(sim|s|quero|gostei|amei|adorei|pode|claro|bora|isso|perfeito|lindo|linda|maravilhos[ao])\b/.test(t);
  if (sim && iSim >= 0) return iSim;
  return -1;
}

export function opcaoPorPalavra(texto: string, opcoes: string[]) {
  const t = ` ${normalizar(texto).replace(/[^\p{L}\p{N}\s]/gu, " ")} `;
  const achadas = opcoes
    .map((o, i) => ({ i, hits: normalizar(o).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length >= 4 && !PALAVRAS_VAZIAS.has(w)).filter((w) => t.includes(` ${w} `) || t.includes(` ${w.slice(0, -1)} `)).length }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits);
  return achadas.length && (achadas.length === 1 || achadas[0].hits > achadas[1].hits) ? achadas[0].i : -1;
}

function configIAObjecoes(cfg: Config, atendente = false): Config {
  const base = cfg.iaInstrucoes || "Você é a pessoa que vende este produto no WhatsApp: simpática, acolhedora e direta.";
  if (atendente) {
    return {
      estilo: "whatsapp",
      instrucoes: [
        base,
        "Você é especialista em vendas pelo WhatsApp e em conversão: seu trabalho é levar o cliente do \"oi\" até o Pix pago, com carinho, sem enrolar e sem ser chato.",
        "Você atende este cliente desde a primeira mensagem (ele veio do anúncio). A primeira mensagem dele costuma ser automática do anúncio (ex.: \"Quero o caderno fácil\", \"Olá\"): NÃO trate como compra.",
        "ROTEIRO (cada etapa é UMA resposta sua; o produto é barato, então o preço tem de aparecer cedo):",
        "1) Primeira resposta: cumprimente com carinho, no tom das instruções do vendedor, e faça UMA pergunta curta que ajude a entender para que/para quem a pessoa quer o produto (pense no que faz sentido para ESTE produto). Ainda sem preço.",
        "2) Quando ela responder, numa resposta só: conecte com o que ela disse em 1 frase, mostre o produto numa lista curta com ✅ (só o que está nas INFORMAÇÕES DO PRODUTO), dê o PREÇO e como recebe (de acordo com as informações), e TERMINE com a pergunta de fechamento, por exemplo: \"Quer que eu já gere o seu Pix pra você receber agora? 😊\".",
        "3) Se a pessoa disser que quer (sim, quero, pode, manda, bora…), isso é a compra: confirme em poucas palavras.",
        "REGRA DE OURO: toda resposta sua termina com uma pergunta que leva para a próxima etapa. Depois que o preço já apareceu, termine com a pergunta de fechamento (varie as palavras: \"Posso gerar o seu Pix?\", \"Vamos garantir o seu?\", \"Te mando o Pix agora?\"). Nunca termine uma resposta só informando, sem pergunta.",
        "Se o cliente pular etapas (perguntar o preço, pedir o Pix, fazer uma pergunta), responda o que ele perguntou em 1 ou 2 frases e já feche com a pergunta da etapa seguinte. Pediu o preço logo de cara? Dê o preço, diga o que vem no produto em 1 linha e feche.",
        "Objeções: acolha em 1 frase, responda com um benefício real do produto (o que está nas informações: por exemplo, quanto rende, para quem serve, como é fácil de usar, que chega na hora) e feche de novo com uma pergunta leve. Se ele disser que está sem dinheiro agora, acolha, diga que fica guardado pra quando puder e pergunte se pode te chamar depois; nesse caso não peça o Pix na mesma mensagem.",
        "Se ele recusar claramente (não quero, agora não), agradeça com carinho e não insista na mesma conversa.",
        "Mensagens curtas, linguagem simples e acolhedora, no máximo 1 ou 2 emojis por mensagem. Não invente nada que não esteja nas INFORMAÇÕES DO PRODUTO: use SÓ o preço escrito lá (nunca crie preço riscado, \"de/por\", desconto ou promoção que não esteja escrito), nem bônus, reembolso ou prazos.",
      ].join("\n"),
      conhecimento: cfg.iaConhecimento || "",
      objetivo: "o cliente dizer claramente que quer comprar (ex.: \"sim\", \"quero\", \"pode mandar\", \"combinado\") depois de conhecer o produto. Pergunta, dúvida, comentário ou informação sobre ele NUNCA é aceite: nesses casos responda e continue a conversa, com concluido false",
    };
  }
  return {
    instrucoes: [
      base,
      "Você está no meio da venda: o cliente já viu o produto e o preço. Responda exatamente o que ele disse, com naturalidade.",
      "Se fizer sentido, termine com uma pergunta curta convidando a gerar o Pix (sem repetir a mesma frase de antes).",
      "Se o cliente só comentou algo (um plano, uma ideia), valide e conecte com o produto.",
    ].join("\n"),
    conhecimento: cfg.iaConhecimento || "",
    objetivo: "o cliente dizer claramente que quer (ex.: \"sim\", \"quero\", \"pode mandar\", \"combinado\"). Pergunta, dúvida, comentário ou informação sobre ele NUNCA é aceite: nesses casos responda e pergunte se ele quer, com concluido false",
  };
}

/** Cliente escreveu com o Pix já enviado (sem bloco esperando resposta): tira a dúvida e lembra do Pix. */
/* ---------------- "Só tenho dinheiro amanhã" ---------------- */
const RE_DEPOIS = /\b(amanha|dia do pagamento|quando (eu )?receber|depois do pagamento|semana que vem|segunda|terca|quarta|quinta|sexta|sabado|domingo|fim do mes|mes que vem|no dia \d+)\b/;
/** O cliente disse que só consegue pagar depois (amanhã, quando receber...). */
export function adiaPagamento(texto: string) {
  const t = normalizar(texto);
  // "não vou conseguir hoje", "hoje não dá"
  if (/\bhoje\b/.test(t) && /\bnao\b/.test(t) && !/nao (quero|tenho interesse)/.test(t)) return true;
  if (!RE_DEPOIS.test(t)) return false;
  // "chega amanhã?" é dúvida de prazo, não adiamento
  return !/\?\s*$/.test(texto.trim()) || /so (tenho|consigo|posso)|nao (tenho|consigo|posso)|sem dinheiro|pagar/.test(t);
}
/** Próximas 9h no horário de Brasília (UTC-3), no dia seguinte. */
export function amanhaNove(agora: Date) {
  const br = new Date(agora.getTime() - 3 * 3600_000);
  return new Date(Date.UTC(br.getUTCFullYear(), br.getUTCMonth(), br.getUTCDate() + 1, 12, 0, 0));
}
/** Combina de chamar amanhã cedo e agenda o lembrete (uma vez por contato). */
async function combinarDepois(ctx: Ctx, c: Contato, funil: Funil, texto: string, cfg: Record<string, any>) {
  if (!adiaPagamento(texto) || c.campos.__amanha) return false;
  // API oficial: mensagem livre só vale até 24h depois da última do cliente; nunca agenda além de 23h
  const agora = ctx.store.agora();
  const nove = amanhaNove(agora);
  const limite = new Date(agora.getTime() + 23 * 3600_000);
  const quando = nove > limite ? limite : nove;
  await patch(ctx, c, { campos: { ...c.campos, __amanha: quando.toISOString() } });
  const msg = String(cfg.msgAmanha || "Combinado{, nome}! 💛 Sem problema nenhum. Amanhã de manhã eu te chamo aqui pra você garantir o seu, tá bom? O valor continua o mesmo 😊");
  await enviarTexto(ctx, c, preencher(msg.replace("{, nome}", c.nome ? `, ${c.nome.split(" ")[0]}` : ""), c));
  await ctx.store.agendar(c, "lembrete_amanha", quando, { funil_id: funil.id, msg: cfg.msgLembreteAmanha ?? null });
  return true;
}

/** Guarda um texto que o cliente mandou antes da hora (ex.: a história) no campo certo, sem repetir o mesmo texto. */
/** "o nome dela é Ana", "Júlio, e meu nome é Maria", "Eu sou Reginaldo" → só o nome. */
export function limparNome(t: string) {
  let s = t.trim().replace(/[.!…]+$/, "").trim();
  s = s.replace(/^(o|a)?\s*nome\s+(dela|dele|da pessoa|do|da)?\s*(é|e|eh)\s+/i, "");
  s = s.replace(/^(ela|ele)?\s*se\s+chama\s+/i, "");
  s = s.replace(/^(eu\s+)?sou\s+(o|a)?\s*/i, "");
  s = s.replace(/^(é|e|eh)\s+(o|a)\s+/i, "");
  s = s.split(/\s*,?\s+e\s+(o\s+)?meu\s+nome\b|\s*,\s*(meu nome|eu sou|sou)\b/i)[0];
  s = s.trim().replace(/[,;]+$/, "").trim();
  return s.length >= 2 ? s : t.trim();
}

/** Mensagem que chegou no meio da apresentação: fica guardada (até 30 min) para o robô responder na próxima pergunta. */
async function guardarPendente(ctx: Ctx, c: Contato, texto: string) {
  const t = texto.trim();
  if (!t || ehReacao(t) || /^\[(figurinha)\]$/.test(t)) return;
  let lista: { t: string; em: string }[] = [];
  try { lista = JSON.parse(String(c.campos.__pendentes ?? "[]")); } catch { lista = []; }
  if (lista.some((x) => x.t === t)) return;
  lista.push({ t: t.slice(0, 1500), em: ctx.store.agora().toISOString() });
  await patch(ctx, c, { campos: { ...c.campos, __pendentes: JSON.stringify(lista.slice(-5)) } });
}

/** O robô parou numa pergunta: responde agora o que o cliente tinha escrito durante a apresentação. */
async function usarPendentes(ctx: Ctx, c: Contato, funil: Funil, n: No, espera: Aguardando) {
  if (!c.campos.__pendentes) return;
  let lista: { t: string; em: string }[] = [];
  try { lista = JSON.parse(String(c.campos.__pendentes)); } catch { lista = []; }
  const campos = { ...c.campos };
  delete campos.__pendentes;
  await patch(ctx, c, { campos });
  const limite = ctx.store.agora().getTime() - 30 * 60_000;
  const textos = lista.filter((x) => new Date(x.em).getTime() >= limite).map((x) => x.t).filter((x) => !/^\[(imagem|arquivo)\]$/.test(x));
  if (!textos.length) return;
  const junto = textos.join("\n");
  if (espera.tipo === "objecoes" || espera.tipo === "menu") {
    // ex.: "Minha filha 15 anos" mandado durante a apresentação = já é um sim / uma dúvida para responder
    await receberMensagem(ctx, c, async () => funil, junto);
    return;
  }
  // numa pergunta: o que ele escreveu antes vira parte da história (não é a resposta desta pergunta)
  const adiantar = String(n.data.config?.adiantarPara ?? "");
  if (adiantar && junto.split(/\s+/).length >= 4) await guardarAdiantado(ctx, c, adiantar, junto);
}

async function guardarAdiantado(ctx: Ctx, c: Contato, campo: string, texto: string) {
  const atual = String(c.campos[campo] ?? "").trim();
  const novo = juntarTexto(atual, texto);
  if (novo === atual) return;
  await patch(ctx, c, { campos: { ...c.campos, [campo]: novo, [`__adiantado_${campo}`]: "1" } });
}

/** Junta partes de um texto (ex.: a história): ignora repetição e, se o cliente reenviou a mesma parte editada, fica com a versão nova. */
export function juntarTexto(antes: string, novo: string) {
  const a = antes.trim();
  const n = novo.trim();
  if (!a) return n;
  if (!n || a.includes(n)) return a;
  const chave = (x: string) => normalizar(x).replace(/\s+/g, " ").slice(0, 40);
  const partes = a.split(/\n{2,}/);
  const i = partes.findIndex((p) => chave(p) === chave(n) || chave(n).startsWith(chave(p).slice(0, 25)));
  if (i >= 0) {
    partes[i] = n.length >= partes[i].length ? n : partes[i];
    return partes.join("\n\n");
  }
  return `${a}\n\n${n}`;
}

/** Pergunta ou objeção curta no meio do atendimento (antes do Pix). Texto longo (história, detalhes) não conta. */
export function ehDuvidaNoMeio(texto: string) {
  const t = normalizar(texto);
  if (t.split(/\s+/).filter(Boolean).length > 25) return false;
  if (querInformacao(texto)) return true;
  return /\b(golpe|confiavel|confiar|seguro|garantia|vou pensar|pensar melhor|depois eu vejo|depois vejo|ta caro|muito caro|caro demais|nao sei se)\b/.test(t);
}

/** Responde a dúvida (resposta pronta das Objeções, ou IA) sem oferecer Pix, e repete a pergunta em aberto. */
async function responderDuvidaNoMeio(ctx: Ctx, c: Contato, funil: Funil, texto: string, retomar: string, opcoes?: string[]) {
  const usos = Number(c.campos.__duvidas ?? 0);
  await patch(ctx, c, { campos: { ...c.campos, __duvidas: String(usos + 1) } });
  const obj = funil.grafo.nodes.find((n) => n.data.tipo === "objecoes")?.data.config ?? {};
  let respondeu = false;
  const pronta = ((obj.objecoes ?? []) as { palavras: string; resposta: string }[]).find((o) => contemAlguma(texto, palavras(o.palavras)))?.resposta;
  if (pronta) {
    await enviarTexto(ctx, c, preencher(pronta.replace(/\s*(Posso (gerar|te mandar)[^?]*\?)\s*$/i, ""), c));
    respondeu = true;
  } else if (obj.iaLigada && ctx.ia) {
    const r = await ctx.ia(c, {
      instrucoes: [
        obj.iaInstrucoes || "Você é a pessoa que atende este produto no WhatsApp: simpática, acolhedora e direta.",
        "MOMENTO: você está no meio do atendimento, coletando as informações do pedido. O cliente AINDA NÃO pediu para pagar.",
        "Responda SÓ a dúvida ou objeção dele, com sinceridade, em 1 a 3 frases curtas. Não invente nada fora das INFORMAÇÕES DO PRODUTO.",
        "PROIBIDO: oferecer Pix, falar em pagamento, gerar Pix, mandar chave ou pedir comprovante. Não termine com pergunta: a próxima pergunta do atendimento é enviada logo depois.",
      ].join("\n"),
      conhecimento: obj.iaConhecimento || "",
      objetivo: "tirar a dúvida do cliente para ele continuar o pedido",
    });
    if (!("erro" in r)) {
      await enviarRespostaIA(ctx, c, r.resposta, false);
      respondeu = true;
    } else ctx.log?.(`IA (dúvida no meio) falhou: ${r.erro}`);
  }
  if (!respondeu) await enviarTexto(ctx, c, "Boa pergunta! 😊 Já te explico tudo direitinho por aqui.");
  if (opcoes?.length) await enviarMenu(ctx, c, `Pra gente continuar 👇\n${retomar}`, opcoes);
  else if (retomar.trim()) await enviarTexto(ctx, c, `Pra gente continuar 👇\n${retomar}`);
}

/** Pedido de detalhe/mudança na música depois da prévia: guarda para refazer a letra quando pagar. */
async function guardarAjusteMusica(ctx: Ctx, c: Contato, texto: string) {
  const t = texto.trim();
  if (!c.campos.musica_previa || /^\[/.test(t) || t.split(/\s+/).filter(Boolean).length < 6) return;
  const antes = String(c.campos.m1_ajuste ?? "");
  if (antes.includes(t)) return;
  await patch(ctx, c, { campos: { ...c.campos, m1_ajuste: `${antes}${antes ? "\n" : ""}${t}`.slice(-3000) } });
}

/** Avisa você (no máximo a cada 20 min por cliente) que alguém falou e o robô não tem como responder sozinho. */
async function avisarSemResposta(ctx: Ctx, c: Contato, texto: string, onde: string) {
  const ultimo = Number(c.campos.__aviso_sem_resp ?? 0);
  if (Date.now() - ultimo < 20 * 60_000) return;
  await patch(ctx, c, { campos: { ...c.campos, __aviso_sem_resp: String(Date.now()) } });
  await ctx.store.avisarDono(c, `💬 ${c.nome ?? c.telefone} precisa de você (${onde}): “${texto.slice(0, 300)}”. Responda em Conversas.`);
}

/** Cliente que já comprou voltou a falar. */
async function mensagemPosVenda(ctx: Ctx, c: Contato, texto: string) {
  if (ehReacao(texto)) return;
  const hoje = new Date().toISOString().slice(0, 10);
  if (c.campos.__pos_venda_dia !== hoje && !/^\[(figurinha)\]$/.test(texto.trim())) {
    await patch(ctx, c, { campos: { ...c.campos, __pos_venda_dia: hoje } });
    await enviarTexto(ctx, c, "Recebi sua mensagem! 💛 Já vou ver isso pessoalmente e te respondo aqui rapidinho 🙏");
  }
  await avisarSemResposta(ctx, c, texto, "já comprou e mandou mensagem depois da entrega");
}

const NAO_GOSTOU = /n[aã]o\s+(gostei|curti|amei|ficou\s+(bo[am]|legal|bonit[ao])|era\s+(isso|assim)|é\s+(isso|o\s+que)|combin)|ficou\s+(ruim|feio|estranh)|n[aã]o\s+me\s+agradou|detestei|odiei|horr[ií]vel|n[aã]o\s+parece|muda(r)?\s+(o\s+)?(estilo|ritmo|voz)|outra\s+(vers[aã]o|pr[eé]via|m[uú]sica)|refaz|fazer\s+de\s+novo/i;
const MAX_REFAZER = 2;

/** Cliente ouviu a prévia e não gostou: pergunta o que quer diferente e gera outra prévia (até 2 vezes). */
async function naoGostouDaPrevia(ctx: Ctx, c: Contato, funil: Funil, texto: string): Promise<boolean> {
  const t = texto.trim();
  if (!c.campos.musica_previa || /^\[/.test(t)) return false;
  const esperando = c.campos.__refazer_pedir === "1";
  if (!esperando && !NAO_GOSTOU.test(t)) return false;
  const feitos = Number(c.campos.__refazer_qtd ?? 0);
  if (feitos >= MAX_REFAZER) {
    if (esperando) await patch(ctx, c, { campos: { ...c.campos, __refazer_pedir: "" } });
    await enviarTexto(ctx, c, "Entendi! 🙏 Vou ver pessoalmente o que dá pra ajustar e já te respondo aqui 💛");
    await avisarSemResposta(ctx, c, t, "não gostou da prévia e já foram feitas outras 2");
    return true;
  }
  const palavrasT = t.split(/\s+/).filter(Boolean).length;
  // só disse "não gostei": pergunta o que mudar antes de gastar outra geração
  if (!esperando && palavrasT < 7) {
    await patch(ctx, c, { campos: { ...c.campos, __refazer_pedir: "1" } });
    await enviarTexto(ctx, c, "Poxa, obrigado por falar! 🙏 Me conta o que você quer diferente: o ritmo, a voz, ou alguma parte da história que faltou? Aí eu faço *outra prévia* pra você 💛");
    return true;
  }
  if (esperando && palavrasT < 2) return false;
  const no = funil.grafo.nodes.find((n) => /acao=previa/.test(String(n.data.config?.url ?? "")));
  if (!no) return false;
  let depois = "";
  try { depois = String(JSON.parse(String(no.data.config?.corpo ?? "{}")).depois ?? ""); } catch (_) { /* sem continuação */ }
  await patch(ctx, c, { campos: { ...c.campos, __refazer_pedir: "", __refazer_qtd: String(feitos + 1), m1_ajuste: t.slice(0, 1500) } });
  await enviarTexto(ctx, c, "Perfeito, anotei! ✍️ Já estou fazendo outra prévia do jeitinho que você pediu. Em poucos minutos chega aqui 🎶");
  try {
    const r = await fetch(preencher(String(no.data.config?.url), c), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ telefone: c.telefone, depois, refazer: true }),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  } catch (e) {
    await ctx.store.avisarDono(c, `⚠️ Não consegui gerar a nova prévia de ${c.nome ?? c.telefone}: ${(e as Error).message}`);
  }
  return true;
}

async function duvidaComPixAberto(ctx: Ctx, c: Contato, funil: Funil, texto: string) {
  if (ehReacao(texto)) return;
  const cfgObj = funil.grafo.nodes.find((n) => n.data.tipo === "objecoes")?.data.config ?? {};
  if (await combinarDepois(ctx, c, funil, texto, cfgObj)) return;
  if (await naoGostouDaPrevia(ctx, c, funil, texto)) return;
  await guardarAjusteMusica(ctx, c, texto);
  const usos = Number(c.campos.__ia_pix ?? 0);
  if (usos >= 6) {
    // não vira bate-papo infinito, mas também não some: responde uma vez e chama você
    if (!c.campos.__ia_pix_aviso) {
      await patch(ctx, c, { campos: { ...c.campos, __ia_pix_aviso: "1" } });
      await enviarTexto(ctx, c, "Recebi tudinho! 🙏 Vou ver isso pessoalmente e já te respondo aqui 💛");
    }
    await avisarSemResposta(ctx, c, texto, "com Pix aberto (a IA já respondeu 6 vezes)");
    return;
  }
  await patch(ctx, c, { campos: { ...c.campos, __ia_pix: String(usos + 1) } });
  const obj = funil.grafo.nodes.find((n) => n.data.tipo === "objecoes")?.data.config ?? {};
  const resposta = ((obj.objecoes ?? []) as { palavras: string; resposta: string }[]).find((o) => contemAlguma(texto, palavras(o.palavras)))?.resposta;
  if (resposta) {
    await enviarTexto(ctx, c, resposta.replace(/\s*Posso gerar seu Pix\??/i, " Seu Pix está aqui em cima 👆"));
    return;
  }
  if (obj.iaLigada && ctx.ia) {
    const base = configIAObjecoes(obj);
    const r = await ctx.ia(c, {
      ...base,
      instrucoes: obj.contraEntrega
        ? `${base.instrucoes}\nCONTRA ENTREGA: o cliente JÁ RECEBEU o produto aqui na conversa e combinou de pagar depois de conferir. O Pix JÁ FOI ENVIADO e está acima (código copia e cola). Não diga que vai gerar outro nem que o produto vai chegar. Responda a dúvida com gentileza e lembre do combinado: é só copiar o código do Pix aí em cima e pagar agora, leva 1 minutinho. NUNCA dê prazo nem diga \"quando puder\", \"sem pressa\" ou que o Pix vale por dias: incentive a pagar agora, com carinho e sem ser agressivo. Se disser que já pagou, agradeça e diga que a confirmação é automática.`
        : c.campos.__chave_pix
        ? `${base.instrucoes}\nA CHAVE Pix (e-mail) JÁ FOI ENVIADA e está acima na conversa. Não diga que vai gerar outra e não chame de "código". Responda a dúvida e, se fizer sentido, lembre que é só copiar a chave Pix aí em cima, pagar no app do banco e mandar o print do comprovante aqui.`
        : `${base.instrucoes}\nO Pix JÁ FOI ENVIADO e está acima na conversa (código copia e cola). Não diga que vai gerar outro. Responda a dúvida e, se fizer sentido, lembre que é só copiar o código do Pix aí em cima e que o produto chega sozinho assim que o pagamento cair. Se disser que já pagou, diga que a confirmação é automática e chega em instantes.`,
      objetivo: "tirar a dúvida e o cliente pagar o Pix que já está na conversa",
    });
    if (!("erro" in r)) {
      await enviarRespostaIA(ctx, c, r.resposta, false);
      return;
    }
    ctx.log?.(`IA com Pix aberto falhou: ${r.erro}`);
  }
  if (usos === 0)
    await enviarTexto(
      ctx,
      c,
      obj.contraEntrega
        ? "O Pix está aqui em cima 👆 É só copiar o código e colar no app do banco, leva 1 minutinho. Consegue fazer agora? 🙏"
        : c.campos.__chave_pix
        ? "A chave Pix está aqui em cima 👆 É só copiar, pagar no app do banco e me mandar o print do comprovante 🙌"
        : "Seu Pix está aqui em cima 👆 É só copiar o código e colar no app do banco. Assim que cair, te mando tudo na hora 🙌",
    );
}
