/// <reference lib="deno.ns" />
// XClozr — motor do robô (Supabase Edge Function)
// Rotas:
//   POST /motor/simular     → simulador do editor de funil (usa o login do painel)
//   POST /motor/evolution   → webhook da Evolution API (?segredo=...)
//   POST /motor/relogio     → chamado pelo pg_cron a cada poucos segundos (header x-segredo)
//   GET  /motor/saude       → verificação
import { guardarAudioRecebido, guardarImagemRecebida, transcreverAudio } from "./recebidas.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import * as M from "./motor.ts";
import { CAMPOS_CONTATO, criarStore, linhaParaContato } from "./store.ts";
import { configMotor, criarEnvio, envioSimulado } from "./envio.ts";
import { assinaturaValida, credDoPhoneId, lerEntradas } from "./oficial.ts";
import { rotasNumeros } from "./numeros.ts";
import { escolherFunil, type FunilEntrada } from "./entrada.ts";
import { MARCA_CHAVE, chaveEnviada, conferirComprovante, pareceChavePix } from "./comprovante.ts";
import { MODELO_PADRAO, responderIA, testarIA, type Provedor } from "./ia.ts";
import { ETIQUETA_SAIR, ehPedidoSair, processarDisparos } from "./disparos.ts";
import { audioComVoz, narracaoComTempos } from "./voz.ts";
import { cobrancaLivePixPaga, configGateway, pagamentoLivePix, pedidoPago, pixAsaasPago, rotaGateway, type ConfigGateway } from "./gateway.ts";

const db: SupabaseClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

function json(dados: unknown, status = 200) {
  return new Response(JSON.stringify(dados), { status, headers: { ...CORS, "content-type": "application/json" } });
}

/* ------------------------------------------------------------------ */
/* Trava por contato: evita responder em dobro                         */
/* ------------------------------------------------------------------ */
async function travar(id: string) {
  const agora = new Date();
  const { data } = await db
    .from("contatos")
    .update({ processando_ate: new Date(agora.getTime() + 180_000).toISOString() })
    .eq("id", id)
    .or(`processando_ate.is.null,processando_ate.lt.${agora.toISOString()}`)
    .select("id");
  return Boolean(data?.length);
}
async function soltar(id: string) {
  await db.from("contatos").update({ processando_ate: null }).eq("id", id);
}

async function carregarContato(id: string) {
  const { data } = await db.from("contatos").select(CAMPOS_CONTATO).eq("id", id).maybeSingle();
  return data ? linhaParaContato(data) : null;
}

/** Funil do teste A/B ativo para este contato: o que ele já sorteou, ou um sorteio novo pelos pesos. */
async function funilDoTeste(donoId: string, contatoId: string): Promise<string | null> {
  const { data: t } = await db.from("testes_ab").select("id, funis, pesos, criado_em").eq("dono_id", donoId).eq("ativo", true).maybeSingle();
  const teste = t as { id: string; funis: string[]; pesos: number[]; criado_em: string } | null;
  if (!teste?.funis?.length) return null;
  const { data: ct } = await db.from("contatos").select("teste_ab_id, variante, criado_em").eq("id", contatoId).maybeSingle();
  const atual = ct as { teste_ab_id: string | null; variante: string | null; criado_em: string } | null;
  if (atual?.teste_ab_id === teste.id && atual.variante && teste.funis.includes(atual.variante)) return atual.variante;
  if (atual?.teste_ab_id && atual.teste_ab_id !== teste.id) return null; // já participou de um teste anterior: não reentra
  if (!atual || new Date(atual.criado_em) < new Date(teste.criado_em)) return null; // só leads novos entram no teste
  const pesos = teste.funis.map((_, i) => Math.max(0, Number(teste.pesos?.[i]) || 0));
  const total = pesos.reduce((a, b) => a + b, 0) || teste.funis.length;
  let sorteio = Math.random() * total;
  let escolhido = teste.funis[teste.funis.length - 1];
  for (let i = 0; i < teste.funis.length; i++) {
    sorteio -= pesos.some((p) => p > 0) ? pesos[i] : 1;
    if (sorteio < 0) {
      escolhido = teste.funis[i];
      break;
    }
  }
  await db.from("contatos").update({ teste_ab_id: teste.id, variante: escolhido }).eq("id", contatoId);
  console.log(`[motor ${donoId.slice(0, 6)}] teste A/B: funil ${escolhido.slice(0, 8)}`);
  return escolhido;
}

async function funilPadraoDe(donoId: string, contato: M.Contato, texto?: string) {
  const store = criarStore(db, donoId);
  // regras de entrada dos funis ativos: anúncio/campanha do Meta ou palavras da 1ª mensagem
  const [{ data: funis }, { data: ct }] = await Promise.all([
    db.from("funis").select("id, padrao, entrada").eq("dono_id", donoId).eq("ativo", true).order("padrao", { ascending: false }).order("atualizado_em", { ascending: false }),
    db.from("contatos").select("meta_ad_id, numero_id").eq("id", contato.id).maybeSingle(),
  ]);
  const anuncio = (ct as { meta_ad_id?: string | null } | null)?.meta_ad_id ?? null;
  const numeroId = (ct as { numero_id?: string | null } | null)?.numero_id ?? null;
  let campanha: string | null = null;
  if (anuncio) {
    const { data: ad } = await db.from("meta_anuncios").select("campanha_id").eq("dono_id", donoId).eq("id", anuncio).maybeSingle();
    campanha = (ad as { campanha_id?: string } | null)?.campanha_id ?? null;
  }
  const lista = (funis ?? []) as FunilEntrada[];
  const temRegra = lista.some((f) => f.entrada?.anuncios?.length || f.entrada?.campanhas?.length || f.entrada?.palavras?.trim());
  if (temRegra) {
    const esc = escolherFunil(lista, { anuncio, campanha, texto });
    if (esc && esc.motivo !== "padrão") {
      // teste A/B ativo que inclui o funil escolhido pela regra (ex.: 2 funis na mesma campanha):
      // o sorteio do teste decide (fica registrado e aparece no painel de Teste A/B)
      const { data: tAtivo } = await db.from("testes_ab").select("funis").eq("dono_id", donoId).eq("ativo", true).maybeSingle();
      if ((tAtivo as { funis?: string[] } | null)?.funis?.includes(esc.id)) {
        const sorteado = await funilDoTeste(donoId, contato.id);
        if (sorteado) {
          esc.id = sorteado;
          esc.motivo += " + teste A/B";
        }
      }
      const f = await store.funil(esc.id);
      if (f) {
        console.log(`[motor ${donoId.slice(0, 6)}] funil escolhido por ${esc.motivo}`);
        return f;
      }
    }
  }
  // funil escolhido para a instância (número) em que o lead chegou
  if (numeroId) {
    const { data: num } = await db.from("numeros").select("funil_id").eq("id", numeroId).maybeSingle();
    const fid = (num as { funil_id?: string | null } | null)?.funil_id;
    if (fid && lista.some((x) => x.id === fid)) {
      const f = await store.funil(fid);
      if (f) {
        console.log(`[motor ${donoId.slice(0, 6)}] funil escolhido pela instância`);
        return f;
      }
    }
  }
  // teste A/B ativo: sorteia um funil (e mantém o mesmo para o contato em todas as voltas)
  const ab = await funilDoTeste(donoId, contato.id);
  if (ab) {
    const f = await store.funil(ab);
    if (f) return f;
  }
  // código de rastreio antigo (anúncios cadastrados à mão)
  if (contato.anuncio_codigo) {
    const { data: an } = await db.from("anuncios").select("funil_id").eq("dono_id", donoId).eq("codigo_rastreio", contato.anuncio_codigo).maybeSingle();
    if (an?.funil_id) {
      const f = await store.funil(an.funil_id);
      if (f) return f;
    }
  }
  const padrao = lista.find((f) => f.padrao) ?? lista[0];
  return padrao ? store.funil(padrao.id) : null;
}

function ctxPara(donoId: string, simulacao: boolean, cfg: Record<string, string>): M.Ctx {
  const envio = simulacao ? envioSimulado : criarEnvio(db, cfg);
  return {
    store: criarStore(db, donoId),
    envio,
    log: (m) => console.log(`[motor ${donoId.slice(0, 6)}] ${m}`),
    ia: (c, cfgBloco) => responderIA(db, donoId, c, cfgBloco),
    // na API oficial a voz sai em .ogg Opus (mensagem de voz "gravada na hora"); na Evolution segue mp3
    voz: async (c, texto) => audioComVoz(db, donoId, texto, null, undefined, (await envio.ehOficial?.(c)) ? "ogg" : "mp3"),
  };
}

// Configuração do agente de IA (a chave só entra; nunca volta para o navegador)
async function rotaIA(req: Request) {
  const donoId = await usuarioDoJwt(req);
  if (!donoId) return json({ erro: "não autenticado" }, 401);
  const corpo = await req.json().catch(() => ({}));
  const acao = String(corpo.acao ?? "status");
  const { data: atual } = await db.from("ia_config").select("provedor, modelo, chave, endereco").eq("dono_id", donoId).maybeSingle();
  if (acao === "status") {
    return json({ configurada: Boolean(atual), provedor: atual?.provedor ?? null, modelo: atual?.modelo ?? null, endereco: atual?.endereco ?? null, final_chave: atual?.chave ? atual.chave.slice(-4) : null, padroes: MODELO_PADRAO });
  }
  if (acao === "apagar") {
    await db.from("ia_config").delete().eq("dono_id", donoId);
    return json({ ok: true });
  }
  if (acao === "salvar") {
    const provedor = String(corpo.provedor ?? "") as Provedor;
    if (!["openai", "anthropic", "gemini"].includes(provedor)) return json({ erro: "Escolha a IA." }, 400);
    const modelo = String(corpo.modelo ?? "").trim() || MODELO_PADRAO[provedor];
    const chave = String(corpo.chave ?? "").trim() || (atual?.provedor === provedor ? atual.chave : "");
    if (!chave) return json({ erro: "Cole a chave de API." }, 400);
    // endereço próprio (gateway compatível com a API do Claude ou da OpenAI); vazio = oficial
    let endereco: string | null = String(corpo.endereco ?? "").trim().replace(/\/+$/, "") || null;
    if (provedor === "gemini") endereco = null;
    if (endereco) {
      let u: URL;
      try {
        u = new URL(endereco);
      } catch {
        return json({ erro: "Endereço da API inválido. Ex.: https://api.exemplo.com" }, 400);
      }
      if (u.protocol !== "https:" || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname)) return json({ erro: "O endereço precisa ser https e público." }, 400);
    }
    try {
      await testarIA({ provedor, modelo, chave, endereco });
    } catch (e) {
      return json({ erro: `${endereco ? `O endereço ${new URL(endereco).host}` : `A ${provedor === "openai" ? "OpenAI" : provedor === "anthropic" ? "Anthropic" : "Google"}`} recusou: ${(e as Error).message}`.slice(0, 300) }, 400);
    }
    const { error } = await db.from("ia_config").upsert({ dono_id: donoId, provedor, modelo, chave, endereco, atualizado_em: new Date().toISOString() });
    if (error) return json({ erro: "Não consegui salvar." }, 500);
    return json({ ok: true, provedor, modelo, final_chave: chave.slice(-4) });
  }
  return json({ erro: "ação desconhecida" }, 400);
}

/* ------------------------------------------------------------------ */
/* Simulador                                                           */
/* ------------------------------------------------------------------ */
async function usuarioDoJwt(req: Request) {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data: u } = await db.auth.getUser(jwt);
  return u?.user?.id ?? null;
}

async function numeros(req: Request) {
  const corpo = await req.json().catch(() => ({}));
  let donoId: string | null = null;
  // chamada interna (pelo próprio banco, com o segredo do relógio)
  const segredo = req.headers.get("x-segredo");
  if (segredo) {
    const cfg = await configMotor(db);
    if (cfg.segredo_relogio && segredo === cfg.segredo_relogio && corpo.dono_id) donoId = String(corpo.dono_id);
  } else {
    donoId = await usuarioDoJwt(req);
  }
  if (!donoId) return json({ erro: "não autenticado" }, 401);
  const r = await rotasNumeros(db, donoId, corpo);
  return json(r.dados, r.status);
}

// Conexão do gateway de Pix (o token só entra; nunca volta para o navegador)
async function gateway(req: Request) {
  const donoId = await usuarioDoJwt(req);
  if (!donoId) return json({ erro: "não autenticado" }, 401);
  const r = await rotaGateway(db, donoId, await req.json().catch(() => ({})));
  return json(r, "erro" in r && r.erro ? 400 : 200);
}

/* ------------------------------------------------------------------ */
/* Pagamento confirmado pelo gateway                                   */
/* ------------------------------------------------------------------ */
async function confirmarPagamento(pagamentoId: string, cfg: Record<string, string>) {
  const { data: pg } = await db
    .from("pagamentos")
    .update({ status: "pago", pago_em: new Date().toISOString(), verificar_em: null })
    .eq("id", pagamentoId)
    .neq("status", "pago")
    .select("id, contato_id, dono_id")
    .maybeSingle();
  if (!pg) return false; // já estava pago (aviso repetido)
  for (let i = 0; i < 8; i++) {
    if (await travar(pg.contato_id)) {
      try {
        const contato = await carregarContato(pg.contato_id);
        if (contato) {
          const esperado = contato.pix_ativo?.pagamento_id === pg.id;
          await M.pixPago(ctxPara(pg.dono_id, false, cfg), contato, pg.id);
          if (!esperado) {
            await db.from("avisos").insert({
              dono_id: pg.dono_id,
              contato_id: pg.contato_id,
              tipo: "venda",
              texto: `Pix pago fora da hora (depois de expirar ou de outra conversa) por ${contato.nome ?? contato.telefone}. Confira e entregue manualmente em Conversas.`,
              link: "/conversas",
            });
          }
        }
      } finally {
        await soltar(pg.contato_id);
      }
      return true;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  // contato ocupado demais: deixa o relógio continuar daqui
  await db.from("agendamentos").insert({ dono_id: pg.dono_id, contato_id: pg.contato_id, tipo: "pix_pago", dados: { pagamento_id: pg.id }, executar_em: new Date(Date.now() + 5000).toISOString() });
  return true;
}

// Aviso do PagBank (?d=dono&s=segredo). Não confia no corpo: consulta o pedido na API.
async function avisoPagBank(req: Request, cfg: Record<string, string>) {
  const u = new URL(req.url);
  const donoId = u.searchParams.get("d") ?? "";
  const corpo = await req.json().catch(() => ({}));
  const gw = /^[0-9a-f-]{36}$/.test(donoId) ? await configGateway(db, donoId) : null;
  if (!gw || u.searchParams.get("s") !== gw.segredo_webhook) return json({ erro: "aviso inválido" }, 401);
  const pedidoId = String(corpo?.id ?? "");
  if (!pedidoId.startsWith("ORDE_")) return json({ ok: true, ignorado: true });
  const { data: pg } = await db.from("pagamentos").select("id, status").eq("dono_id", donoId).eq("gateway_id", pedidoId).maybeSingle();
  if (!pg || pg.status === "pago") return json({ ok: true });
  const r = await pedidoPago(gw, pedidoId);
  if (r.pago) await confirmarPagamento(pg.id, cfg);
  return json({ ok: true, pago: r.pago });
}

// Pergunta ao gateway se o pagamento caiu (PagBank: pedido | LivePix: referência + valor)
async function gatewayPago(gw: ConfigGateway, donoId: string, gatewayId: string, valorCentavos: number) {
  if (gw.gateway === "livepix") return await cobrancaLivePixPaga(db, gw, donoId, gatewayId, valorCentavos);
  if (gw.gateway === "asaas") return await pixAsaasPago(gw, gatewayId, valorCentavos);
  return (await pedidoPago(gw, gatewayId)).pago;
}

// Aviso da LivePix (?d=dono&s=segredo). O corpo só traz ids: confere tudo na API.
async function avisoLivePix(req: Request, cfg: Record<string, string>) {
  const u = new URL(req.url);
  const donoId = u.searchParams.get("d") ?? "";
  const corpo = await req.json().catch(() => ({}));
  const gw = /^[0-9a-f-]{36}$/.test(donoId) ? await configGateway(db, donoId) : null;
  if (!gw || gw.gateway !== "livepix" || u.searchParams.get("s") !== gw.segredo_webhook) return json({ erro: "aviso inválido" }, 401);
  const recurso = (corpo?.resource ?? {}) as { id?: string; reference?: string; type?: string };
  if (recurso.type !== "payment") return json({ ok: true, ignorado: true });
  let ref = String(recurso.reference ?? "");
  if (!ref && recurso.id) ref = (await pagamentoLivePix(db, gw, donoId, String(recurso.id)))?.reference ?? "";
  if (!ref) return json({ ok: true, ignorado: true });
  const { data: pg } = await db.from("pagamentos").select("id, status, valor_centavos").eq("dono_id", donoId).eq("gateway", "livepix").eq("gateway_id", ref).maybeSingle();
  if (!pg || pg.status === "pago") return json({ ok: true });
  const pago = await cobrancaLivePixPaga(db, gw, donoId, ref, pg.valor_centavos);
  if (pago) await confirmarPagamento(pg.id, cfg);
  return json({ ok: true, pago });
}

// Aviso do Asaas (?d=dono&s=segredo). Não confia no corpo: confere o QR Code na API.
async function avisoAsaas(req: Request, cfg: Record<string, string>) {
  const u = new URL(req.url);
  const donoId = u.searchParams.get("d") ?? "";
  const corpo = await req.json().catch(() => ({}));
  const gw = /^[0-9a-f-]{36}$/.test(donoId) ? await configGateway(db, donoId) : null;
  if (!gw || gw.gateway !== "asaas" || u.searchParams.get("s") !== gw.segredo_webhook) return json({ erro: "aviso inválido" }, 401);
  const qrId = String(corpo?.payment?.pixQrCodeId ?? "");
  if (!qrId) return json({ ok: true, ignorado: true });
  const { data: pg } = await db.from("pagamentos").select("id, status, valor_centavos").eq("dono_id", donoId).eq("gateway", "asaas").eq("gateway_id", qrId).maybeSingle();
  if (!pg || pg.status === "pago") return json({ ok: true });
  const pago = await pixAsaasPago(gw, qrId, pg.valor_centavos);
  if (pago) await confirmarPagamento(pg.id, cfg);
  return json({ ok: true, pago });
}

// Volta da página de pagamento da LivePix: confere na hora e devolve o cliente ao WhatsApp
async function voltaLivePix(req: Request, cfg: Record<string, string>) {
  const u = new URL(req.url);
  const donoId = u.searchParams.get("d") ?? "";
  const pagamentoId = u.searchParams.get("p") ?? "";
  let destino = "https://wa.me/";
  try {
    const gw = /^[0-9a-f-]{36}$/.test(donoId) ? await configGateway(db, donoId) : null;
    if (gw?.gateway === "livepix" && u.searchParams.get("s") === gw.segredo_webhook && /^[0-9a-f-]{36}$/.test(pagamentoId)) {
      const { data: pg } = await db.from("pagamentos").select("id, status, valor_centavos, gateway_id, contato_id").eq("id", pagamentoId).eq("dono_id", donoId).maybeSingle();
      const { data: ct } = pg ? await db.from("contatos").select("numero_id").eq("id", pg.contato_id).maybeSingle() : { data: null };
      const { data: num } = ct?.numero_id ? await db.from("numeros").select("telefone").eq("id", ct.numero_id).maybeSingle() : { data: null };
      const tel = String(num?.telefone ?? "").replace(/\D/g, "");
      if (tel) destino = `https://wa.me/${tel}`;
      if (pg && pg.status !== "pago" && pg.gateway_id && (await cobrancaLivePixPaga(db, gw, donoId, pg.gateway_id, pg.valor_centavos))) await confirmarPagamento(pg.id, cfg);
    }
  } catch (e) {
    console.error("volta LivePix", e);
  }
  return new Response(null, { status: 302, headers: { location: destino } });
}

// Confere no gateway os Pix pendentes (rede de segurança se o aviso se perder)
async function conferirPendentes(cfg: Record<string, string>) {
  const agora = new Date();
  const { data: pendentes } = await db
    .from("pagamentos")
    .select("id, dono_id, gateway, gateway_id, valor_centavos, criado_em")
    .eq("status", "pendente")
    .in("gateway", ["pagbank", "livepix", "asaas"])
    .not("gateway_id", "is", null)
    .lte("verificar_em", agora.toISOString())
    .order("verificar_em")
    .limit(8);
  let pagos = 0;
  for (const p of pendentes ?? []) {
    const idadeMin = (agora.getTime() - new Date(p.criado_em).getTime()) / 60_000;
    // confere a cada 1 min na 1ª hora, depois a cada 10 min, e para depois de 2 dias
    const prox = idadeMin > 2880 ? null : new Date(agora.getTime() + (idadeMin < 60 ? 60_000 : 600_000)).toISOString();
    await db.from("pagamentos").update({ verificar_em: prox }).eq("id", p.id);
    try {
      const gw = await configGateway(db, p.dono_id);
      if (!gw || gw.gateway !== p.gateway) continue;
      if ((await gatewayPago(gw, p.dono_id, p.gateway_id, p.valor_centavos)) && (await confirmarPagamento(p.id, cfg))) pagos++;
    } catch (e) {
      console.error("conferir Pix", p.id, e);
    }
  }
  return pagos;
}

// Reiniciar o fluxo de um contato pelo painel (CRM / Conversas)
/** Chamada interna (assistente via SQL/pg_net): mesmo segredo do relógio + cabeçalho x-dono. */
async function donoInterno(req: Request): Promise<string | null> {
  const seg = req.headers.get("x-segredo");
  const dono = req.headers.get("x-dono");
  if (!seg || !dono) return null;
  const cfg = await configMotor(db);
  return cfg.segredo_relogio && seg === cfg.segredo_relogio ? dono : null;
}

async function reiniciarFluxo(req: Request) {
  const donoId = (await usuarioDoJwt(req)) ?? (await donoInterno(req));
  if (!donoId) return json({ erro: "não autenticado" }, 401);
  const corpo = await req.json().catch(() => ({}));
  const { data: linha } = await db.from("contatos").select(CAMPOS_CONTATO).eq("id", String(corpo.contato_id ?? "")).eq("dono_id", donoId).maybeSingle();
  if (!linha) return json({ erro: "contato não encontrado" }, 404);
  const contato = linhaParaContato(linha);
  const store = criarStore(db, donoId);
  const funil = corpo.funil_id ? await store.funil(String(corpo.funil_id)) : await funilPadraoDe(donoId, contato);
  if (!funil) return json({ erro: "Nenhum funil ativo para reiniciar. Ative um funil ou escolha qual usar." }, 400);
  if (!(await travar(contato.id))) return json({ erro: "O robô está respondendo esse contato agora. Tente de novo em alguns segundos." }, 409);
  try {
    // cancela Pix pendente e lembretes do fluxo antigo
    await db.from("pagamentos").update({ status: "expirado", verificar_em: null }).eq("contato_id", contato.id).eq("status", "pendente");
    const cfg = await configMotor(db);
    const ctx = ctxPara(donoId, contato.simulacao, cfg);
    await ctx.store.cancelarAgendamentos(contato);
    const reset: M.PatchContato = { funil_id: funil.id, aguardando: null, bloco_atual: null, finalizado: false, pix_ativo: null, robo_ativo: true };
    Object.assign(contato, reset);
    await ctx.store.atualizarContato(contato, reset);
    // "Rodar a partir deste bloco": pula direto para uma parte do funil (mantém os dados já respondidos)
    const blocoId = corpo.bloco_id ? String(corpo.bloco_id) : "";
    if (blocoId) {
      if (!funil.grafo.nodes.some((n) => n.id === blocoId)) return json({ erro: "Esse bloco não existe mais no funil. Atualize a página." }, 400);
      try {
        await M.executarDesde(ctx, contato, funil, blocoId, "");
      } catch (e) {
        return json({ erro: `Não consegui rodar o bloco: ${(e as Error).message}` }, 500);
      }
      return json({ ok: true, iniciado: true, bloco: blocoId });
    }
    if (corpo.agora === false) return json({ ok: true, iniciado: false });
    try {
      await M.iniciar(ctx, contato, funil);
    } catch (e) {
      return json({ ok: true, iniciado: false, aviso: `Fluxo reiniciado, mas não consegui mandar a primeira mensagem agora (${(e as Error).message}). Ele começa quando o cliente mandar mensagem.` });
    }
    return json({ ok: true, iniciado: true });
  } finally {
    await soltar(contato.id);
  }
}

/**
 * "Pagamento caiu" (botão em Conversas): você conferiu no banco que o Pix chegou.
 * Marca o último Pix do cliente como pago e segue a saída "pagou" do bloco de Pix (entrega, upsell…),
 * mesmo que o Pix já tenha vencido no robô.
 */
async function pagamentoCaiu(req: Request) {
  const donoId = (await usuarioDoJwt(req)) ?? (await donoInterno(req));
  if (!donoId) return json({ erro: "não autenticado" }, 401);
  const corpo = await req.json().catch(() => ({}));
  const { data: linha } = await db.from("contatos").select(CAMPOS_CONTATO).eq("id", String(corpo.contato_id ?? "")).eq("dono_id", donoId).maybeSingle();
  if (!linha) return json({ erro: "contato não encontrado" }, 404);
  const contato = linhaParaContato(linha);
  const { data: pg } = await db
    .from("pagamentos")
    .select("id, produto_id, valor_centavos, tipo, status")
    .eq("contato_id", contato.id)
    .in("status", ["pendente", "expirado"])
    .order("criado_em", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!pg) return json({ erro: "Esse cliente não tem Pix em aberto para confirmar." }, 400);
  if (!(await travar(contato.id))) return json({ erro: "O robô está respondendo esse contato agora. Tente de novo em alguns segundos." }, 409);
  try {
    const store = criarStore(db, donoId);
    // bloco de Pix: o que estava aberto, ou o do funil que cobra esse produto
    let ativo = contato.pix_ativo && contato.pix_ativo.pagamento_id === pg.id ? contato.pix_ativo : null;
    if (!ativo) {
      const funil = contato.funil_id ? await store.funil(contato.funil_id) : await funilPadraoDe(donoId, contato);
      const bloco = funil?.grafo.nodes.find((n) => n.data.tipo === "pix" && String(n.data.config?.produtoId ?? "") === String(pg.produto_id ?? ""))
        ?? funil?.grafo.nodes.find((n) => n.data.tipo === "pix");
      if (!funil || !bloco) return json({ erro: "Não achei o bloco de Pix desse produto no funil. Entregue pelo 📦." }, 400);
      ativo = { bloco: bloco.id, pagamento_id: pg.id, funil_id: funil.id, tipo: pg.tipo === "upsell" ? "upsell" : "principal" };
    }
    await db.from("pagamentos").update({ status: "pago", pago_em: new Date().toISOString() }).eq("id", pg.id);
    const cfg = await configMotor(db);
    const ctx = ctxPara(donoId, contato.simulacao, cfg);
    const patch: M.PatchContato = { pix_ativo: ativo, robo_ativo: true };
    Object.assign(contato, patch);
    await ctx.store.atualizarContato(contato, patch);
    await db.from("contatos").update({ robo_retomar_em: null }).eq("id", contato.id);
    await M.pixPago(ctx, contato, pg.id);
    return json({ ok: true, pagamento: pg.id });
  } catch (e) {
    return json({ erro: `Não consegui confirmar: ${(e as Error).message}` }, 500);
  } finally {
    await soltar(contato.id);
  }
}

// Resposta manual pelo painel (tela Conversas): texto, arquivo/mídia ou entrega de produto
async function enviarManual(req: Request) {
  const donoId = (await usuarioDoJwt(req)) ?? (await donoInterno(req));
  if (!donoId) return json({ erro: "não autenticado" }, 401);
  const corpo = await req.json().catch(() => ({}));
  const { data: linha } = await db.from("contatos").select(CAMPOS_CONTATO).eq("id", String(corpo.contato_id ?? "")).eq("dono_id", donoId).maybeSingle();
  if (!linha) return json({ erro: "conversa não encontrada" }, 404);
  const contato = linhaParaContato(linha);
  if (contato.simulacao) return json({ erro: "conversa de simulação" }, 400);
  const cfg = await configMotor(db);
  const envio = criarEnvio(db, cfg);

  // o que vai ser enviado, em ordem
  const saidas: M.Saida[] = [];
  let produtoEntregue: { id: string; preco_centavos: number; nome: string } | null = null;

  if (corpo.produto_id) {
    const { data: p } = await db
      .from("produtos")
      .select("id, nome, preco_centavos, entrega_tipo, entrega_conteudo, mensagem_entrega, bonus")
      .eq("id", String(corpo.produto_id))
      .eq("dono_id", donoId)
      .maybeSingle();
    if (!p) return json({ erro: "produto não encontrado" }, 404);
    if (!p.entrega_conteudo) return json({ erro: `O produto “${p.nome}” não tem arquivo/link de entrega cadastrado (Produtos e Pix).` }, 400);
    const msg = String(corpo.texto ?? "").trim() || M.preencher(p.mensagem_entrega || "Aqui está o seu {produto} 👇", contato, { produto: p.nome, preco: (p.preco_centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) });
    if (msg) saidas.push({ tipo: "texto", texto: msg.slice(0, 4000), esperaMs: 1500 });
    saidas.push(...M.saidasDoProduto(p as M.Produto, 1500));
    produtoEntregue = { id: p.id, preco_centavos: p.preco_centavos, nome: p.nome };
  } else if (corpo.midia) {
    const m = corpo.midia as { url?: string; tipo?: string; nome?: string };
    const url = String(m.url ?? "");
    // só arquivos que o próprio dono subiu no Storage do XClozr
    if (!url.includes(`/storage/v1/object/public/midias/${donoId}/`)) return json({ erro: "arquivo inválido" }, 400);
    const tipo = ["imagem", "video", "audio", "arquivo"].includes(String(m.tipo)) ? String(m.tipo) : "arquivo";
    const legenda = String(corpo.texto ?? "").trim().slice(0, 1000);
    if (tipo === "audio") {
      saidas.push({ tipo: "audio", url, esperaMs: 1500 });
      if (legenda) saidas.push({ tipo: "texto", texto: legenda, esperaMs: 800 });
    } else if (tipo === "arquivo") {
      saidas.push({ tipo: "arquivo", url, nome: String(m.nome ?? "arquivo").slice(0, 120), esperaMs: 1500 });
      if (legenda) saidas.push({ tipo: "texto", texto: legenda, esperaMs: 800 });
    } else saidas.push({ tipo: tipo as "imagem" | "video", url, legenda, esperaMs: 1500 });
  } else {
    const texto = String(corpo.texto ?? "").trim().slice(0, 4000);
    if (!texto) return json({ erro: "mensagem vazia" }, 400);
    saidas.push({ tipo: "texto", texto, esperaMs: 0 });
  }

  for (const sd of saidas) {
    try {
      await envio.enviar(contato, sd);
    } catch (e) {
      return json({ erro: `Não consegui enviar: ${(e as Error).message}` }, 400);
    }
    await db.from("mensagens").insert({
      dono_id: donoId,
      contato_id: contato.id,
      autor: "humano",
      tipo: sd.tipo,
      conteudo: sd.tipo === "texto" ? sd.texto : "legenda" in sd ? sd.legenda || null : sd.tipo === "arquivo" ? sd.nome : null,
      midia_url: "url" in sd ? sd.url : null,
    });
  }

  const patch: Record<string, unknown> = { ultima_msg_em: new Date().toISOString() };
  if (corpo.pausar_robo !== false) Object.assign(patch, { robo_ativo: false, robo_retomar_em: null });

  // entrega manual: pode registrar como venda paga (entra no faturamento, relatórios e notificação)
  if (produtoEntregue && corpo.registrar_venda) {
    const valor = Math.max(0, Math.round(Number(corpo.valor_centavos ?? produtoEntregue.preco_centavos)));
    const { data: pg } = await db
      .from("pagamentos")
      .insert({ dono_id: donoId, contato_id: contato.id, produto_id: produtoEntregue.id, tipo: "principal", valor_centavos: valor, taxa_centavos: 0, status: "pendente", gateway: "manual", simulacao: false })
      .select("id")
      .single();
    if (pg) await db.from("pagamentos").update({ status: "pago", pago_em: new Date().toISOString() }).eq("id", pg.id); // dispara a notificação de venda
    // mesma etiqueta de comprador que o funil do contato usa (ex.: "comprou-prova-biblica"); sem funil, "comprou"
    let tagCompra = "comprou";
    const { data: fct } = await db.from("contatos").select("funil_id").eq("id", contato.id).maybeSingle();
    if (fct?.funil_id) {
      const { data: fu } = await db.from("funis").select("grafo").eq("id", fct.funil_id).maybeSingle();
      for (const n of ((fu?.grafo as { nodes?: any[] } | null)?.nodes ?? []) as any[]) {
        for (const a of (n?.data?.tipo === "acao" ? n.data.config?.acoes ?? [] : []) as { tipo: string; valor: string }[]) {
          if (a.tipo === "etiqueta_add" && /^comprou/i.test(String(a.valor))) tagCompra = String(a.valor);
        }
      }
    }
    patch.etiquetas = [...new Set([...contato.etiquetas.filter((e) => e !== "pix-pendente" && e !== "pix-expirado"), tagCompra])];
    // pagou por fora: encerra a cobrança automática (Pix aberto e lembretes)
    await db.from("pagamentos").update({ status: "expirado" }).eq("contato_id", contato.id).eq("status", "pendente").neq("id", pg?.id ?? "");
    await ctxPara(donoId, false, cfg).store.cancelarAgendamentos(contato);
    Object.assign(patch, { pix_ativo: null, aguardando: null, finalizado: true });
    try {
      await M.evento(ctxPara(donoId, false, cfg), contato, "pagou");
    } catch {
      /* coluna do CRM é opcional */
    }
  }
  await db.from("contatos").update(patch).eq("id", contato.id);
  return json({ ok: true, enviados: saidas.length });
}

async function simular(req: Request) {
  const corpo = await req.json().catch(() => ({}));
  let donoId: string | null = null;
  // teste interno (pelo próprio banco, com o segredo do relógio)
  const segredo = req.headers.get("x-segredo");
  if (segredo) {
    const cfg = await configMotor(db);
    if (cfg.segredo_relogio && segredo === cfg.segredo_relogio && corpo.dono_id) donoId = String(corpo.dono_id);
  } else {
    donoId = await usuarioDoJwt(req);
  }
  if (!donoId) return json({ erro: "não autenticado" }, 401);

  const funilId = String(corpo.funil_id ?? "");
  const acao = String(corpo.acao ?? "mensagem");
  const { data: f } = await db.from("funis").select("id").eq("id", funilId).eq("dono_id", donoId).maybeSingle();
  if (!f) return json({ erro: "funil não encontrado" }, 404);

  const telefone = `sim-${funilId.slice(0, 8)}`;
  if (acao === "reiniciar") await db.from("contatos").delete().eq("dono_id", donoId).eq("telefone", telefone);

  let { data: linha } = await db.from("contatos").select(CAMPOS_CONTATO).eq("dono_id", donoId).eq("telefone", telefone).maybeSingle();
  const ctx = ctxPara(donoId, true, {});
  if (!linha) {
    const { data: novo } = await db
      .from("contatos")
      .insert({ dono_id: donoId, telefone, nome: null, simulacao: true, funil_id: funilId })
      .select(CAMPOS_CONTATO)
      .single();
    linha = novo;
    await M.evento(ctx, linhaParaContato(linha), "novo_contato");
  }
  const contato = linhaParaContato(linha);
  const inicio = new Date(Date.now() - 1000).toISOString();
  const funil = await ctx.store.funil(funilId);

  if (acao === "mensagem") {
    const texto = String(corpo.texto ?? "").slice(0, 2000);
    await db.from("mensagens").insert({ dono_id: donoId, contato_id: contato.id, autor: "cliente", tipo: "texto", conteudo: texto });
    await db.from("contatos").update({ ultima_msg_em: new Date().toISOString() }).eq("id", contato.id);
    await M.receberMensagem(ctx, contato, async () => funil, texto);
  } else if (acao === "pagar") {
    if (contato.pix_ativo) {
      await db.from("pagamentos").update({ status: "pago", pago_em: new Date().toISOString() }).eq("id", contato.pix_ativo.pagamento_id);
      await M.pixPago(ctx, contato, contato.pix_ativo.pagamento_id);
    }
  } else if (acao === "avancar") {
    // pula a próxima espera do relógio (lembrete, "não respondeu", Esperar…)
    const { data: prox } = await db
      .from("agendamentos")
      .select("id, tipo, dados")
      .eq("contato_id", contato.id)
      .eq("feito", false)
      .order("executar_em")
      .limit(1)
      .maybeSingle();
    if (prox) {
      await db.from("agendamentos").update({ feito: true }).eq("id", prox.id);
      await M.executarAgendamento(ctx, contato, prox.tipo, prox.dados ?? {});
    }
  }

  const atual = await carregarContato(contato.id);
  const { data: msgs } = await db
    .from("mensagens")
    .select("autor, tipo, conteudo, midia_url, criado_em")
    .eq("contato_id", contato.id)
    .gte("criado_em", acao === "estado" ? "1970-01-01" : inicio)
    .order("criado_em");
  const { data: prox } = await db.from("agendamentos").select("tipo, executar_em").eq("contato_id", contato.id).eq("feito", false).order("executar_em").limit(1).maybeSingle();
  const { data: col } = atual?.kanban_coluna_id ? await db.from("kanban_colunas").select("nome").eq("id", atual.kanban_coluna_id).maybeSingle() : { data: null };

  return json({
    mensagens: (msgs ?? []).filter((m) => acao === "estado" || m.autor === "robo"),
    estado: atual && {
      bloco_atual: atual.bloco_atual,
      aguardando: atual.aguardando?.tipo ?? null,
      pix_pendente: Boolean(atual.pix_ativo),
      finalizado: atual.finalizado,
      robo_ativo: atual.robo_ativo,
      etiquetas: atual.etiquetas,
      campos: atual.campos,
      coluna: col?.nome ?? null,
      proxima_espera: prox ?? null,
    },
  });
}

/* ------------------------------------------------------------------ */
/* Webhook da Evolution                                                */
/* ------------------------------------------------------------------ */
function textoDaMensagem(m: any): string {
  if (!m) return "";
  return (
    m.conversation ??
    m.extendedTextMessage?.text ??
    m.imageMessage?.caption ??
    m.videoMessage?.caption ??
    m.buttonsResponseMessage?.selectedDisplayText ??
    m.listResponseMessage?.title ??
    (m.audioMessage ? "[áudio]" : m.imageMessage ? "[imagem]" : m.stickerMessage ? "[figurinha]" : m.documentMessage ? "[arquivo]" : "")
  );
}

// Anúncio de origem (Click-to-WhatsApp): vem na 1ª mensagem em contextInfo.externalAdReply
function anuncioDaMensagem(d: any): { id: string; ctwa: string | null; origem: Record<string, unknown> } | null {
  const m = d?.message ?? {};
  const ctx = m.extendedTextMessage?.contextInfo ?? m.imageMessage?.contextInfo ?? m.videoMessage?.contextInfo ?? m.contextInfo ?? d?.contextInfo ?? null;
  const ad = ctx?.externalAdReply ?? d?.contextInfo?.externalAdReply ?? null;
  const ref = d?.adReferral ?? d?.referral ?? null;
  const id = ad?.sourceId ?? ref?.sourceId ?? ref?.source_id;
  if (!id) return null;
  if (ad?.sourceType && String(ad.sourceType).toLowerCase() !== "ad") return null;
  return {
    id: String(id),
    ctwa: ad?.ctwaClid ?? ref?.ctwaClid ?? ref?.ctwa_clid ?? null,
    origem: { url: ad?.sourceUrl ?? ref?.sourceUrl ?? ref?.source_url ?? null, titulo: ad?.title ?? null, texto: ad?.body ?? null, em: new Date().toISOString() },
  };
}

async function evolution(req: Request, cfg: Record<string, string>) {
  const url = new URL(req.url);
  if (!cfg.segredo_webhook || url.searchParams.get("segredo") !== cfg.segredo_webhook) return json({ erro: "segredo inválido" }, 401);
  const corpo = await req.json().catch(() => null);
  if (!corpo) return json({ ok: true });

  const tipo = String(corpo.event ?? "").toLowerCase().replace(/_/g, ".");
  const instancia = String(corpo.instance ?? "");
  const { data: numero } = await db.from("numeros").select("id, dono_id, robo_ligado").eq("instancia", instancia).maybeSingle();
  if (!numero) return json({ ok: true, aviso: "instância desconhecida" });

  if (tipo === "connection.update") {
    const estado = corpo.data?.state;
    const status = estado === "open" ? "conectado" : estado === "close" ? "desconectado" : null;
    const wuid: string | undefined = corpo.data?.wuid;
    if (status)
      await db
        .from("numeros")
        .update({
          status,
          ...(status === "conectado" ? { conectado_em: new Date().toISOString() } : {}),
          ...(wuid ? { telefone: wuid.split("@")[0].split(":")[0] } : {}),
        })
        .eq("id", numero.id);
    return json({ ok: true });
  }
  if (tipo !== "messages.upsert") return json({ ok: true });

  const d = corpo.data ?? {};
  const jid: string = d.key?.remoteJid ?? "";
  if (!jid.endsWith("@s.whatsapp.net")) return json({ ok: true }); // ignora grupos, status, etc.
  const telefone = jid.split("@")[0];
  const texto = textoDaMensagem(d.message);
  const donoId = numero.dono_id;

  let { data: linha } = await db.from("contatos").select(CAMPOS_CONTATO).eq("dono_id", donoId).eq("telefone", telefone).maybeSingle();

  // mensagem enviada pelo próprio celular: se não foi o robô, um humano assumiu → pausa o robô
  if (d.key?.fromMe) {
    // você mandou a chave Pix pelo app: a partir daqui, comprovante desta conversa é conferido pela IA + Asaas
    if (linha && pareceChavePix(d.message, texto)) {
      const campos = { ...(linha.campos ?? {}), [MARCA_CHAVE]: new Date().toISOString() };
      await db.from("contatos").update({ campos }).eq("id", linha.id);
      linha.campos = campos;
      // você assumiu essa venda: o robô espera (volta sozinho em 30 min, ou na hora em que o comprovante for confirmado)
      await db
        .from("contatos")
        .update({ robo_ativo: false, robo_retomar_em: new Date(Date.now() + RETOMAR_MS).toISOString() })
        .eq("id", linha.id)
        .or("robo_ativo.eq.true,robo_retomar_em.not.is.null");
    }
    // mensagem sem texto (botão, figurinha…) não indica que um humano assumiu
    if (linha && texto.trim()) {
      const { data: ult } = await db
        .from("mensagens")
        .select("conteudo")
        .eq("contato_id", linha.id)
        .in("autor", ["robo", "humano"])
        .gte("criado_em", new Date(Date.now() - 120_000).toISOString());
      const foiRobo = (ult ?? []).some((m) => (m.conteudo ?? "").trim() === texto.trim());
      if (!foiRobo) {
        await db.from("mensagens").insert({ dono_id: donoId, contato_id: linha.id, autor: "humano", tipo: "texto", conteudo: texto, wa_id: d.key?.id });
        // você assumiu pelo celular: o robô pausa e volta sozinho 30 min depois da sua última mensagem
        // (se você já tinha pausado de vez pelo painel, continua pausado)
        await db
          .from("contatos")
          .update({ robo_ativo: false, robo_retomar_em: new Date(Date.now() + RETOMAR_MS).toISOString() })
          .eq("id", linha.id)
          .or("robo_ativo.eq.true,robo_retomar_em.not.is.null");
      }
    }
    return json({ ok: true });
  }

  return await processarEntrada(cfg, {
    donoId,
    numeroId: numero.id,
    telefone,
    nome: d.pushName ?? null,
    texto,
    waId: d.key?.id ?? null,
    anuncio: anuncioDaMensagem(d),
    linha,
    comprovante: Boolean(d.message?.imageMessage || d.message?.documentMessage || d.message?.documentWithCaptionMessage) && d.key?.id ? { wa_id: d.key.id, ...(d.message?.imageMessage ? {} : { arquivo: "1" }) } : null,
    audio: d.message?.audioMessage && d.key?.id ? { wa_id: d.key.id } : null,
  });
}

type Entrada = {
  donoId: string;
  numeroId: string;
  telefone: string;
  nome: string | null;
  texto: string;
  waId: string | null;
  anuncio: { id: string; ctwa: string | null; origem: Record<string, unknown> } | null;
  linha: any;
  /** dados para conferir comprovante (Evolution: wa_id · API oficial: midia_oficial) */
  comprovante: Record<string, string> | null;
  /** áudio do cliente para guardar e tocar no painel */
  audio?: { wa_id: string | null; midia_oficial?: string | null } | null;
};

/** Mensagem recebida (Evolution ou API oficial): cria/atualiza o contato e roda o funil. */
async function processarEntrada(cfg: Record<string, string>, e: Entrada) {
  const { donoId, telefone } = e;
  let texto = e.texto;
  let linha = e.linha;
  const anuncio = e.anuncio;
  const ctx = ctxPara(donoId, false, cfg);
  if (linha && anuncio && linha.meta_ad_id !== anuncio.id) {
    // último clique vale: o contato voltou por outro anúncio
    await db.from("contatos").update({ meta_ad_id: anuncio.id, ctwa_clid: anuncio.ctwa, origem: anuncio.origem }).eq("id", linha.id);
  }
  if (!linha) {
    const { data: novo } = await db
      .from("contatos")
      .insert({ dono_id: donoId, telefone, nome: e.nome, numero_id: e.numeroId, ...(anuncio ? { meta_ad_id: anuncio.id, ctwa_clid: anuncio.ctwa, origem: anuncio.origem } : {}) })
      .select(CAMPOS_CONTATO)
      .single();
    linha = novo;
    await M.evento(ctx, linhaParaContato(linha), "novo_contato");
    // notificação de lead novo (vira push no celular se estiver ligada em "App e alertas")
    if (linha) {
      const quem = M.primeiroNome(e.nome) || `+${telefone}`;
      const de = anuncio?.origem && typeof (anuncio.origem as { titulo?: unknown }).titulo === "string" ? ` · anúncio “${String((anuncio.origem as { titulo: string }).titulo).slice(0, 40)}”` : anuncio ? " · veio de anúncio" : "";
      const trecho = texto.trim().slice(0, 90);
      await db
        .from("avisos")
        .insert({
          dono_id: donoId,
          tipo: "lead",
          texto: `Novo lead: ${quem}${de}${trecho ? ` — “${trecho}”` : ""}`,
          link: `/conversas?c=${linha.id}`,
          push_titulo: "💬 Novo lead!",
          push_corpo: `${quem} chamou no WhatsApp${de}${trecho ? `: “${trecho}”` : ""}`,
        })
        .then(({ error }) => error && console.error("aviso de lead", error.message));
    }
  }
  const contato = linhaParaContato(linha);
  const { data: msgCliente } = await db.from("mensagens").insert({ dono_id: donoId, contato_id: contato.id, autor: "cliente", tipo: "texto", conteudo: texto, wa_id: e.waId }).select("id").single();
  // áudio do cliente: guarda para você ouvir em Conversas e transcreve, para o robô entender como se fosse texto
  if (e.audio && msgCliente?.id) {
    const midia = await guardarAudioRecebido(db, cfg, { donoId, contatoId: contato.id, numeroId: e.numeroId, mensagemId: msgCliente.id, waId: e.audio.wa_id, midiaOficial: e.audio.midia_oficial ?? null });
    const transcrito = midia ? await transcreverAudio(db, donoId, midia.bytes, midia.mime) : null;
    if (transcrito) {
      texto = transcrito;
      await db.from("mensagens").update({ conteudo: `🎤 ${transcrito}` }).eq("id", msgCliente.id);
    }
  }

  // toda foto ou arquivo do cliente (comprovante, fotos do videoclipe, PDF): guarda para você abrir em Conversas
  if (e.comprovante && msgCliente?.id) {
    await guardarImagemRecebida(db, cfg, { donoId, contatoId: contato.id, numeroId: e.numeroId, mensagemId: msgCliente.id, waId: e.comprovante.wa_id ?? null, midiaOficial: e.comprovante.midia_oficial ?? null }, e.comprovante.arquivo === "1");
  }

  // comprovante de quem recebeu a chave Pix pelo app: a IA lê e o Asaas confirma (copia e cola segue pelo gateway)
  if (e.comprovante && chaveEnviada(contato)) {
    await db.from("agendamentos").insert({ dono_id: donoId, contato_id: contato.id, tipo: "comprovante", executar_em: new Date().toISOString(), dados: { ...e.comprovante, tentativa: 0 } });
    await db.from("contatos").update({ ultima_msg_em: new Date().toISOString(), numero_id: e.numeroId }).eq("id", contato.id);
    return json({ ok: true, comprovante: true });
  }
  await db.from("contatos").update({ ultima_msg_em: new Date().toISOString(), numero_id: e.numeroId }).eq("id", contato.id);

  // disparos: marca que respondeu e trata o pedido de SAIR
  const tresDias = new Date(Date.now() - 3 * 86_400_000).toISOString();
  await db.from("campanha_envios").update({ respondeu_em: new Date().toISOString() }).eq("contato_id", contato.id).eq("status", "enviado").is("respondeu_em", null).gte("enviado_em", tresDias);
  if (ehPedidoSair(texto)) {
    const { count } = await db
      .from("campanha_envios")
      .select("id", { count: "exact", head: true })
      .eq("contato_id", contato.id)
      .eq("status", "enviado")
      .gte("enviado_em", new Date(Date.now() - 7 * 86_400_000).toISOString());
    if (count) {
      if (!contato.etiquetas.includes(ETIQUETA_SAIR)) await db.from("contatos").update({ etiquetas: [...contato.etiquetas, ETIQUETA_SAIR] }).eq("id", contato.id);
      try {
        const confirma = "Tudo bem! Você não vai mais receber nossas mensagens. 👍";
        await criarEnvio(db, cfg).enviar(contato, { tipo: "texto", texto: confirma, esperaMs: 1500 });
        await db.from("mensagens").insert({ dono_id: donoId, contato_id: contato.id, autor: "robo", tipo: "texto", conteudo: confirma });
      } catch (e) {
        console.error("falha ao confirmar SAIR", e);
      }
      return json({ ok: true, sair: true });
    }
  }

  if (!(await travar(contato.id))) {
    // outra mensagem do mesmo cliente está sendo processada: tenta de novo em 3 s
    await ctx.store.agendar(contato, "reprocessar", new Date(Date.now() + 3000), { texto });
    return json({ ok: true, enfileirado: true });
  }
  const processar = (async () => {
    try {
      const atual = (await carregarContato(contato.id))!;
      await M.receberMensagem(ctx, atual, () => funilPadraoDe(donoId, atual, texto), texto);
    } catch (e) {
      console.error("erro ao processar mensagem", e);
    } finally {
      await soltar(contato.id);
    }
  })();
  // responde a Evolution na hora (o robô "digita" com calma em segundo plano, sem a Evolution reenviar o evento)
  if (emSegundoPlano(processar)) return json({ ok: true, segundo_plano: true });
  await processar;
  return json({ ok: true });
}

// Webhook da API oficial (Cloud API). GET = verificação da Meta; POST = mensagens e status.
async function oficial(req: Request, cfg: Record<string, string>) {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const ok = url.searchParams.get("hub.mode") === "subscribe" && cfg.oficial_verify_token && url.searchParams.get("hub.verify_token") === cfg.oficial_verify_token;
    return ok ? new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 }) : new Response("token inválido", { status: 403 });
  }
  const bruto = await req.text();
  let corpo: any = null;
  try {
    corpo = JSON.parse(bruto);
  } catch {
    return json({ ok: true });
  }
  const { entradas, falhas } = lerEntradas(corpo);
  const ids = [...new Set([...entradas.map((x) => x.phoneNumberId), ...falhas.map((x) => x.phoneNumberId)])];
  for (const pid of ids) {
    const cred = await credDoPhoneId(db, pid);
    if (!cred) continue;
    // com app secret salvo, só aceita evento assinado pela Meta
    if (cred.app_secret && !(await assinaturaValida(cred.app_secret, bruto, req.headers.get("x-hub-signature-256")))) {
      console.error("webhook oficial: assinatura inválida");
      return json({ erro: "assinatura inválida" }, 401);
    }
    for (const f of falhas.filter((x) => x.phoneNumberId === pid)) {
      console.error(`[oficial] envio falhou para ${f.telefone.slice(-4)}: ${f.erro}`);
    }
    for (const en of entradas.filter((x) => x.phoneNumberId === pid)) {
      const { data: numero } = await db.from("numeros").select("id, dono_id").eq("id", cred.numero_id).maybeSingle();
      if (!numero) continue;
      const { data: linha } = await db.from("contatos").select(CAMPOS_CONTATO).eq("dono_id", numero.dono_id).eq("telefone", en.telefone).maybeSingle();
      await processarEntrada(cfg, {
        donoId: numero.dono_id,
        numeroId: numero.id,
        telefone: en.telefone,
        nome: en.nome,
        texto: en.texto,
        waId: en.waId || null,
        anuncio: en.anuncio,
        linha,
        comprovante: en.ehComprovante && en.midiaId ? { wa_id: en.waId, midia_oficial: en.midiaId, ...(en.ehDocumento ? { arquivo: "1" } : {}) } : null,
        audio: en.texto === "[áudio]" && en.midiaId ? { wa_id: en.waId || null, midia_oficial: en.midiaId } : null,
      });
    }
  }
  return json({ ok: true });
}

function emSegundoPlano(p: Promise<unknown>) {
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) {
    rt.waitUntil(p);
    return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Relógio (pg_cron)                                                   */
/* ------------------------------------------------------------------ */
const RETOMAR_MS = 30 * 60_000;

/** Robôs pausados porque você respondeu pelo celular: voltam e continuam o funil de onde pararam. */
async function retomarRobos(cfg: Record<string, string>) {
  const { data: lista } = await db
    .from("contatos")
    .select("id, dono_id")
    .eq("robo_ativo", false)
    .not("robo_retomar_em", "is", null)
    .lte("robo_retomar_em", new Date().toISOString())
    .limit(20);
  for (const r of lista ?? []) {
    const { data: ok } = await db.from("contatos").update({ robo_ativo: true, robo_retomar_em: null }).eq("id", r.id).eq("robo_ativo", false).not("robo_retomar_em", "is", null).select("id");
    if (!ok?.length) continue;
    const contato = await carregarContato(r.id);
    const ag = contato?.aguardando;
    // uma espera do funil venceu enquanto o robô estava pausado (ex.: "1 min e oferece o upsell"): segue agora
    if (!contato || !ag || ag.tipo !== "esperar") continue;
    const { count } = await db.from("agendamentos").select("id", { count: "exact", head: true }).eq("contato_id", r.id).eq("feito", false);
    if (count) continue; // a espera ainda não venceu: o relógio segue normal
    if (!(await travar(r.id))) continue;
    try {
      await M.executarAgendamento(ctxPara(r.dono_id, contato.simulacao, cfg), contato, "esperar", { bloco: ag.bloco, token: ag.token });
    } catch (e) {
      console.error("erro ao retomar funil", r.id, e);
    } finally {
      await soltar(r.id);
    }
  }
}

async function relogio(req: Request, cfg: Record<string, string>) {
  if (!cfg.segredo_relogio || req.headers.get("x-segredo") !== cfg.segredo_relogio) return json({ erro: "segredo inválido" }, 401);
  await retomarRobos(cfg).catch((e) => console.error("erro ao retomar robôs", e));
  const { data: vencidos } = await db
    .from("agendamentos")
    .select("id, dono_id, contato_id, tipo, dados")
    .eq("feito", false)
    .lte("executar_em", new Date().toISOString())
    .order("executar_em")
    .limit(40);

  let feitos = 0;
  // cada contato em paralelo: com o ritmo humano, um cliente não pode atrasar os outros
  await Promise.all((vencidos ?? []).map(async (a) => {
    // "reivindica" a tarefa (se duas execuções do relógio se cruzarem, só uma pega)
    const { data: pegou } = await db.from("agendamentos").update({ feito: true }).eq("id", a.id).eq("feito", false).select("id");
    if (!pegou?.length) return;
    if (!(await travar(a.contato_id))) {
      await db.from("agendamentos").update({ feito: false, executar_em: new Date(Date.now() + 3000).toISOString() }).eq("id", a.id);
      return;
    }
    try {
      const contato = await carregarContato(a.contato_id);
      if (!contato) return;
      const ctx = ctxPara(a.dono_id, contato.simulacao, cfg);
      if (a.tipo === "comprovante") {
        await conferirComprovante(
          {
            db,
            evolution: { url: cfg.evolution_url ?? "", apikey: cfg.evolution_apikey ?? "" },
            ctx: (dono, c) => ctxPara(dono, c.simulacao, cfg),
            agendar: async (c, em, dados) => {
              await db.from("agendamentos").insert({ dono_id: a.dono_id, contato_id: c.id, tipo: "comprovante", executar_em: em.toISOString(), dados });
            },
          },
          a.dono_id,
          contato,
          a.dados ?? {},
        );
      } else if (a.tipo === "pix_pago") {
        await M.pixPago(ctx, contato, String(a.dados?.pagamento_id ?? ""));
      } else if (a.tipo === "reprocessar") {
        await M.receberMensagem(ctx, contato, () => funilPadraoDe(a.dono_id, contato, String(a.dados?.texto ?? "")), String(a.dados?.texto ?? ""), { atrasada: true });
      } else {
        await M.executarAgendamento(ctx, contato, a.tipo, a.dados ?? {});
      }
      feitos++;
    } catch (e) {
      console.error("erro no agendamento", a.id, e);
    } finally {
      await soltar(a.contato_id);
    }
  }));
  let disparos = 0;
  try {
    disparos = await processarDisparos(db, cfg);
  } catch (e) {
    console.error("erro nos disparos", e);
  }
  let pagos = 0;
  try {
    pagos = await conferirPendentes(cfg);
  } catch (e) {
    console.error("erro ao conferir Pix", e);
  }
  return json({ ok: true, feitos, disparos, pagos });
}

/* ------------------------------------------------------------------ */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const rota = new URL(req.url).pathname.replace(/^.*\/motor/, "") || "/";
  try {
    if (rota === "/saude") return json({ ok: true, motor: "xclozr", hora: new Date().toISOString() });
    if (rota === "/simular" && req.method === "POST") return await simular(req);
    if (rota === "/numeros" && req.method === "POST") return await numeros(req);
    if (rota === "/enviar" && req.method === "POST") return await enviarManual(req);
    if (rota === "/reiniciar" && req.method === "POST") return await reiniciarFluxo(req);
    if (rota === "/confirmar-pagamento" && req.method === "POST") return await pagamentoCaiu(req);
    if (rota === "/ia" && req.method === "POST") return await rotaIA(req);
    if (rota === "/gateway" && req.method === "POST") return await gateway(req);
    const cfg = await configMotor(db);
    if (rota === "/evolution" && req.method === "POST") return await evolution(req, cfg);
    if (rota === "/oficial" && (req.method === "POST" || req.method === "GET")) return await oficial(req, cfg);
    if (rota === "/relogio" && req.method === "POST") return await relogio(req, cfg);
    if (rota === "/narrar" && req.method === "POST") {
      // narração de anúncio com a voz clonada (uso interno: mesmo segredo do relógio)
      if (!cfg.segredo_relogio || req.headers.get("x-segredo") !== cfg.segredo_relogio) return json({ erro: "segredo inválido" }, 401);
      const corpo = await req.json().catch(() => ({}));
      try {
        return json(await narracaoComTempos(db, String(corpo.dono_id ?? ""), String(corpo.texto ?? "").slice(0, 3000), String(corpo.nome ?? "narracao")));
      } catch (e) {
        return json({ erro: (e as Error).message }, 400);
      }
    }
    if (rota === "/pagbank" && req.method === "POST") return await avisoPagBank(req, cfg);
    if (rota === "/livepix" && req.method === "POST") return await avisoLivePix(req, cfg);
    if (rota === "/asaas" && req.method === "POST") return await avisoAsaas(req, cfg);
    if (rota === "/livepix-volta" && req.method === "GET") return await voltaLivePix(req, cfg);
    return json({ erro: "rota não encontrada" }, 404);
  } catch (e) {
    console.error(e);
    return json({ erro: "falha interna" }, 500);
  }
});
