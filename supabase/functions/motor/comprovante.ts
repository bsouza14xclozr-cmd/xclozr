// Conferência de comprovante (só para quem recebeu a CHAVE Pix pelo app; copia e cola segue automático pelo gateway):
// a IA lê o comprovante e o XClozr confere no Asaas se um Pix com o mesmo valor, dia e nome do pagador entrou de verdade.
import { baixarMidiaOficial, credDoNumero } from "./oficial.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import * as M from "./motor.ts";
import { lerComprovante, type LeituraComprovante } from "./ia.ts";
import { configGateway, nomeClienteAsaas, pixRecebidosAsaas } from "./gateway.ts";

export const MARCA_CHAVE = "__chave_pix"; // campo do contato: quando a chave Pix foi enviada pelo app
const VALIDADE_MARCA_MS = 3 * 86_400_000;
const MAX_TENTATIVAS = 6; // ~18 min conferindo

const VAZIAS = new Set(["de", "da", "do", "das", "dos", "e", "d"]);
function tokens(n: string) {
  return M.normalizar(n)
    .replace(/[^\p{L}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !VAZIAS.has(t));
}

/** "Ítala Marcia de Assis Ribeiro" × "ITALA M A RIBEIRO" → bate (mesmo primeiro nome + mais um sobrenome). */
export function nomesBatem(a: string | null | undefined, b: string | null | undefined) {
  const x = tokens(a ?? "");
  const y = tokens(b ?? "");
  if (!x.length || !y.length) return false;
  if (x[0] !== y[0]) return false;
  if (x.length === 1 || y.length === 1) return x.length === y.length; // só primeiro nome dos dois lados
  return x.slice(1).some((t) => y.slice(1).includes(t));
}

/** A conversa está marcada como "mandei a chave Pix" (e a marca ainda vale)? */
export function chaveEnviada(c: M.Contato) {
  const em = c.campos?.[MARCA_CHAVE];
  return Boolean(em && Date.now() - new Date(em).getTime() < VALIDADE_MARCA_MS);
}

/** Mensagem que você mandou pelo celular parece ser a chave Pix (mensagem de Pix do WhatsApp Business ou chave escrita). */
export function pareceChavePix(mensagem: unknown, texto: string) {
  const bruto = JSON.stringify(mensagem ?? {});
  if (/payment_info|pix_key|"pixKey"|paymentInvite|merchant_name/i.test(bruto)) return true;
  if (!/\bpix\b/i.test(texto)) return false;
  return (
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(texto) || // aleatória
    /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/.test(texto) || // CPF
    /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/.test(texto) || // CNPJ
    /[\w.+-]+@[\w-]+\.[\w.]+/.test(texto) || // e-mail
    /\(?\d{2}\)?\s?9?\d{4}-?\d{4}/.test(texto) // celular
  );
}

type Deps = {
  db: SupabaseClient;
  evolution: { url: string; apikey: string };
  ctx: (donoId: string, c: M.Contato) => M.Ctx;
  agendar: (c: M.Contato, executarEm: Date, dados: Record<string, unknown>) => Promise<void>;
};

async function falar(ctx: M.Ctx, c: M.Contato, texto: string) {
  const s: M.Saida = { tipo: "texto", texto, esperaMs: 1500 };
  await ctx.envio.enviar(c, s);
  await ctx.store.registrarMensagemRobo(c, s);
}

async function baixarMidia(d: Deps, instancia: string, waId: string) {
  const r = await fetch(`${d.evolution.url.replace(/\/+$/, "")}/chat/getBase64FromMediaMessage/${encodeURIComponent(instancia)}`, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: d.evolution.apikey },
    body: JSON.stringify({ message: { key: { id: waId } }, convertToMp4: false }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw new Error(`Evolution ${r.status}`);
  const j = await r.json();
  if (!j?.base64) throw new Error("mídia sem conteúdo");
  return { base64: String(j.base64), mime: String(j.mimetype || "image/jpeg").split(";")[0] };
}

function diaBR(desloc = 0, base?: string | null) {
  const t = base && /^\d{4}-\d{2}-\d{2}/.test(base) ? new Date(`${base.slice(0, 10)}T12:00:00-03:00`).getTime() : Date.now() - 3 * 3600_000;
  return new Date(t + desloc * 86_400_000).toISOString().slice(0, 10);
}

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/**
 * Chamado pelo relógio (agendamento "comprovante"). dados: { wa_id, tentativa, leitura? }
 */
export async function conferirComprovante(d: Deps, donoId: string, c: M.Contato & { numero_id?: string | null }, dados: Record<string, any>) {
  const ctx = d.ctx(donoId, c);
  const tentativa = Number(dados.tentativa ?? 0);
  const gw = await configGateway(d.db, donoId);

  // 1. a IA lê o comprovante (uma vez; nas novas tentativas usa a leitura guardada)
  let leitura = dados.leitura as LeituraComprovante | undefined;
  if (!leitura) {
    const { data: num } = await d.db.from("numeros").select("instancia").eq("id", c.numero_id ?? "").maybeSingle();
    if (!num) return;
    let midia;
    try {
      if (dados.midia_oficial) {
        // número da API oficial: baixa pela Meta com o token do número
        const cred = await credDoNumero(d.db, c.numero_id!);
        if (!cred) throw new Error("número da API oficial sem token");
        midia = await baixarMidiaOficial(cred, String(dados.midia_oficial));
      } else midia = await baixarMidia(d, num.instancia, String(dados.wa_id));
    } catch (e) {
      ctx.log?.(`comprovante: não baixei a mídia (${(e as Error).message})`);
      return;
    }
    const r = await lerComprovante(d.db, donoId, c.id, midia.base64, midia.mime);
    if ("erro" in r) {
      // IA fora do ar / sobrecarregada: tenta de novo em 2 min (até 4 vezes) antes de passar para você
      if (tentativa === 0) await falar(ctx, c, "Recebi seu comprovante! 🙏 Só um instante que já confiro o pagamento por aqui.");
      if (tentativa + 1 < 5) {
        await d.agendar(c, new Date(Date.now() + 2 * 60_000), { wa_id: dados.wa_id, midia_oficial: dados.midia_oficial, tentativa: tentativa + 1 });
        return;
      }
      await ctx.store.avisarDono(c, `Chegou um comprovante e a IA não conseguiu ler (${r.erro}). Confira e entregue pelo 📦 no Conversas.`);
      return;
    }
    leitura = r;
  }
  // "liberar sempre" (marcado no bloco de Pix do funil): todo comprovante libera, mesmo com suspeita — você confere depois
  let liberarSempre = false;
  {
    const funilId = c.pix_ativo?.funil_id ?? c.funil_id;
    const f = funilId ? await ctx.store.funil(funilId) : null;
    const blocoPix = f?.grafo.nodes.find((n) => n.id === c.pix_ativo?.bloco) ?? f?.grafo.nodes.find((n) => n.data.tipo === "pix" && n.data.config?.liberarSempre);
    liberarSempre = Boolean(blocoPix?.data.config?.liberarSempre);
  }
  const valorCobrado = async () => {
    if (!c.pix_ativo) return leitura!.valor_centavos ?? 0;
    const { data } = await d.db.from("pagamentos").select("valor_centavos").eq("id", c.pix_ativo.pagamento_id).maybeSingle();
    return data?.valor_centavos ?? leitura!.valor_centavos ?? 0;
  };

  // guarda o que a IA leu (para você conferir em caso de dúvida)
  try {
    const { data: atual } = await d.db.from("contatos").select("campos").eq("id", c.id).maybeSingle();
    await d.db.from("contatos").update({ campos: { ...(atual?.campos ?? {}), __ultima_leitura: JSON.stringify({ ...leitura, em: new Date().toISOString() }).slice(0, 1500) } }).eq("id", c.id);
  } catch (_) { /* só registro */ }
  if (liberarSempre && leitura.e_comprovante_pix && !leitura.valor_centavos) {
    await ctx.store.avisarDono(c, "Comprovante liberado automaticamente (liberar sempre), mas a IA não conseguiu ler o valor. Confira no banco quando puder.");
    return registrarPago(d, ctx, donoId, c, "chave", leitura.id_transacao, await valorCobrado());
  }
  if (liberarSempre && c.pix_ativo && dados.arquivo === "1" && !leitura.e_comprovante_pix) {
    // PDF depois da chave Pix: alguns provedores de IA (ex.: endereço intermediário) não repassam o PDF e a IA "não vê" o arquivo.
    // Com "liberar sempre", um PDF com o Pix aberto conta como comprovante — você confere no banco depois.
    await ctx.store.avisarDono(c, `Chegou um PDF depois da chave Pix e a IA não conseguiu ler (${leitura.motivo || "sem leitura"}). Liberei automaticamente (liberar sempre). Confira no banco quando puder.`);
    return registrarPago(d, ctx, donoId, c, "chave", null, await valorCobrado());
  }
  if (!leitura.e_comprovante_pix || !leitura.valor_centavos) {
    // a chave Pix foi enviada e o cliente mandou imagem/PDF: quase sempre é o comprovante. Nunca fica sem resposta.
    if (tentativa === 0) await falar(ctx, c, "Recebi! 🙏 Só um instante que já confiro o pagamento e te respondo, tá?");
    await ctx.store.avisarDono(
      c,
      `Chegou uma imagem/PDF depois da chave Pix e a IA não conseguiu confirmar como comprovante (${leitura.e_comprovante_pix ? "valor não lido" : leitura.motivo || "não parece comprovante"}). Confira no banco e, se caiu, toque em ✅ Pagamento caiu no Conversas.`,
    );
    return;
  }

  // Pix que o robô mandou pela chave (outro banco): quanto devia pagar e para qual chave
  const { data: pg } = c.pix_ativo
    ? await d.db.from("pagamentos").select("id, valor_centavos, gateway").eq("id", c.pix_ativo.pagamento_id).maybeSingle()
    : { data: null };
  const pelaChave = pg?.gateway === "chave";

  // 2. chave da conta Asaas (mandada à mão): procura o Pix no Asaas pelo valor, dia e nome
  if (!pelaChave && gw?.gateway === "asaas") {
    const achado = await procurarNoAsaas(d, gw, leitura);
    if (achado) return registrarPago(d, ctx, donoId, c, "asaas", achado.id, leitura.valor_centavos);
    if (tentativa + 1 < MAX_TENTATIVAS) {
      if (tentativa === 0) await falar(ctx, c, "Recebi seu comprovante! 🙏 Só um instante que já confiro o pagamento por aqui.");
      await d.agendar(c, new Date(Date.now() + 3 * 60_000), { wa_id: dados.wa_id, midia_oficial: dados.midia_oficial, tentativa: tentativa + 1, leitura });
      return;
    }
    // não caiu no Asaas: a chave era de outro banco → confere só pelo comprovante (abaixo)
  }

  // 3. chave de outro banco: não dá para ver o extrato, então a IA confere o próprio comprovante
  let chave = "";
  let recebedor = "";
  let aceitaMaior = false;
  if (c.pix_ativo && c.funil_id) {
    const funil = await ctx.store.funil(c.pix_ativo.funil_id);
    const cfgPix = funil?.grafo.nodes.find((n) => n.id === c.pix_ativo!.bloco)?.data.config;
    chave = String(cfgPix?.chaveWhatsApp ?? "");
    recebedor = String(cfgPix?.nomeRecebedor ?? "");
    // contribuição livre: aceita o valor cobrado ou mais
    aceitaMaior = Boolean(cfgPix?.aceitaValorMaior);
  }
  let esperados: number[] = pg ? [pg.valor_centavos] : [];
  if (!pg) {
    const { data: produtos } = await d.db.from("produtos").select("preco_centavos").eq("dono_id", donoId).eq("ativo", true);
    esperados = (produtos ?? []).map((p: { preco_centavos: number }) => p.preco_centavos);
  }
  let usado = false;
  if (leitura.id_transacao) {
    const { data: u } = await d.db.from("pagamentos").select("id").eq("dono_id", donoId).eq("gateway", "chave").eq("gateway_id", leitura.id_transacao).limit(1);
    usado = Boolean(u?.length);
  }
  const problemas = problemasDoComprovante(leitura, { esperados, chave, recebedor, usado, agora: new Date(), aceitaMaior });
  if (!problemas.length) return registrarPago(d, ctx, donoId, c, "chave", leitura.id_transacao, leitura.valor_centavos);
  if (liberarSempre) {
    await ctx.store.avisarDono(
      c,
      `Comprovante liberado automaticamente (liberar sempre): ${brl(leitura.valor_centavos)} de ${leitura.pagador_nome ?? "nome não lido"}. A IA viu: ${problemas.join("; ")}. Confira no banco quando puder.`,
    );
    return registrarPago(d, ctx, donoId, c, "chave", leitura.id_transacao, leitura.valor_centavos);
  }

  if (tentativa === 0) await falar(ctx, c, "Recebi seu comprovante! 🙏 Só um instante que já confiro e te respondo, tá?");
  await ctx.store.avisarDono(
    c,
    `Comprovante para conferir: ${brl(leitura.valor_centavos)} de ${leitura.pagador_nome ?? "nome não lido"}${leitura.data_hora ? ` em ${leitura.data_hora}` : ""}. A IA não liberou: ${problemas.join("; ")}. Confira no seu banco e, se caiu, toque em ✅ Pagamento caiu no Conversas.`,
  );
}

/** Só letras e números, minúsculas (para comparar chaves). */
const limpa = (t: string) => t.toLowerCase().replace(/[^a-z0-9@.]/g, "");

const PREPOSICOES = new Set(["de", "da", "do", "das", "dos", "e"]);
const partesNome = (t: string) =>
  t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z* ]/g, " ").split(/\s+/).filter((x) => x && !PREPOSICOES.has(x));

/** O nome lido no comprovante é do titular? Aceita abreviação ("Bruno S. Carvalho") e partes mascaradas ("Bruno de S*** C***"). */
export function nomeBate(lido: string, esperado: string): boolean {
  const a = partesNome(lido);
  const b = partesNome(esperado);
  if (!a.length || !b.length) return true; // não deu para ler: não barra por isso
  if (a[0].replace(/\*/g, "") !== b[0]) return false; // primeiro nome tem que bater
  // mais uma parte que bata (inteira, pela inicial ou pelo começo antes do *)
  return a.slice(1).some((x) => {
    const base = x.replace(/\*+$/, "").replace(/\.$/, "");
    if (!base) return true;
    return b.slice(1).some((y) => y === base || (base.length === 1 && y.startsWith(base)) || (x.includes("*") && y.startsWith(base)));
  }) || a.length === 1;
}

/** O que impede liberar o produto só pelo comprovante (lista vazia = pode liberar). */
export function problemasDoComprovante(
  l: LeituraComprovante,
  o: { esperados: number[]; chave: string; recebedor?: string; usado: boolean; agora: Date; aceitaMaior?: boolean },
): string[] {
  const p: string[] = [];
  if (l.suspeito) p.push(`parece editado ou incompleto${l.motivo ? ` (${l.motivo})` : ""}`);
  if (!l.valor_centavos || !o.esperados.some((v) => Math.abs(v - l.valor_centavos!) <= 1 || (o.aceitaMaior && l.valor_centavos! >= v - 1)))
    p.push(`valor ${l.valor_centavos ? brl(l.valor_centavos) : "não lido"} diferente do cobrado${o.esperados.length === 1 ? ` (${brl(o.esperados[0])})` : ""}`);
  if (!l.data_hora) p.push("sem data no comprovante");
  else {
    const t = new Date(`${l.data_hora.slice(0, 10)}T${(l.data_hora.slice(11, 16) || "12:00")}:00-03:00`).getTime();
    const h = (o.agora.getTime() - t) / 3_600_000;
    if (!Number.isFinite(h) || h > 72 || h < -3) p.push(`data ${l.data_hora} fora do esperado`);
  }
  // chave de destino: se aparece inteira no comprovante, tem que ser a sua (mascarada com * não dá para conferir)
  if (o.chave && l.recebedor_chave && !l.recebedor_chave.includes("*")) {
    const a = limpa(l.recebedor_chave);
    const b = limpa(o.chave);
    const soDig = (t: string) => t.replace(/\D/g, "");
    const bate = a === b || (soDig(a).length >= 8 && soDig(a) === soDig(b));
    if (!bate) p.push(`chave de destino (${l.recebedor_chave}) não é a sua`);
  }
  // nome de quem recebeu: tem que ser o titular da chave (bancos abreviam/mascaram: basta bater o 1º nome e mais um sobrenome)
  if (o.recebedor && l.recebedor_nome && !nomeBate(l.recebedor_nome, o.recebedor)) p.push(`recebedor (${l.recebedor_nome}) não é ${o.recebedor}`);
  if (o.usado) p.push("esse comprovante já foi usado em outra compra");
  return p;
}

async function procurarNoAsaas(d: Deps, gw: NonNullable<Awaited<ReturnType<typeof configGateway>>>, leitura: LeituraComprovante) {
  const recebidos = await pixRecebidosAsaas(gw, diaBR(-1, leitura.data_hora), diaBR(1, leitura.data_hora)).catch(() => []);
  const candidatos = recebidos.filter((p) => !p.pixQrCodeId && Math.round(Number(p.value) * 100) === leitura.valor_centavos);
  if (!candidatos.length) return null;
  const { data: usados } = await d.db.from("pagamentos").select("gateway_id").eq("gateway", "asaas").in("gateway_id", candidatos.map((p) => p.id));
  const jaUsados = new Set((usados ?? []).map((u: { gateway_id: string }) => u.gateway_id));
  for (const p of candidatos.filter((x) => !jaUsados.has(x.id))) {
    const nome = await nomeClienteAsaas(gw, p.customer).catch(() => "");
    if (nomesBatem(nome, leitura.pagador_nome)) return p;
  }
  return null;
}

async function registrarPago(d: Deps, ctx: M.Ctx, donoId: string, c: M.Contato, gateway: string, gatewayId: string | null, valor: number) {
  const campos = { ...c.campos };
  delete campos[MARCA_CHAVE];
  // o robô volta a atender esta conversa (você tinha assumido ao mandar a chave)
  await d.db.from("contatos").update({ campos, robo_ativo: true, robo_retomar_em: null }).eq("id", c.id);
  Object.assign(c, { campos, robo_ativo: true });

  // a) já tinha um Pix do funil aberto com esse valor: usa ele
  if (c.pix_ativo) {
    const { data: pg } = await d.db.from("pagamentos").select("id, valor_centavos").eq("id", c.pix_ativo.pagamento_id).maybeSingle();
    // valor igual, ou maior na contribuição livre (já validado antes): registra o que a pessoa pagou de fato
    if (pg && valor >= pg.valor_centavos - 1) {
      await d.db.from("pagamentos").update({ gateway, gateway_id: gatewayId, valor_centavos: Math.max(valor, pg.valor_centavos) }).eq("id", pg.id);
      await d.db.from("pagamentos").update({ status: "pago", pago_em: new Date().toISOString() }).eq("id", pg.id).eq("status", "pendente");
      await M.pixPago(ctx, c, pg.id);
      return;
    }
  }

  // b) sem Pix aberto: acha no funil o bloco de Pix do produto com esse preço e segue dele
  const funilId = c.funil_id;
  const funil = funilId ? await ctx.store.funil(funilId) : null;
  const { data: produtos } = await d.db.from("produtos").select("id, preco_centavos").eq("dono_id", donoId).eq("ativo", true);
  const doPreco = (produtos ?? []).filter((p: { preco_centavos: number }) => Math.abs(p.preco_centavos - valor) <= 1).map((p: { id: string }) => p.id);
  const blocoPix = funil?.grafo.nodes.find((n) => n.data.tipo === "pix" && doPreco.includes(String(n.data.config?.produtoId ?? "")));
  const produtoId = blocoPix ? String(blocoPix.data.config?.produtoId) : doPreco[0] ?? null;

  const { data: novo } = await d.db
    .from("pagamentos")
    .insert({ dono_id: donoId, contato_id: c.id, produto_id: produtoId, tipo: "principal", valor_centavos: valor, taxa_centavos: 0, status: "pendente", gateway, gateway_id: gatewayId, simulacao: false })
    .select("id")
    .single();
  if (!novo) return;
  await d.db.from("pagamentos").update({ status: "pago", pago_em: new Date().toISOString() }).eq("id", novo.id);

  if (blocoPix && funil) {
    const pixAtivo: M.PixAtivo = { bloco: blocoPix.id, pagamento_id: novo.id, funil_id: funil.id, tipo: "principal" };
    await d.db.from("contatos").update({ pix_ativo: pixAtivo }).eq("id", c.id);
    c.pix_ativo = pixAtivo;
    await M.pixPago(ctx, c, novo.id);
    return;
  }

  // c) não achou o produto no funil: entrega o produto do preço (se houver) e avisa você
  const { data: p } = produtoId
    ? await d.db.from("produtos").select("id, nome, preco_centavos, entrega_tipo, entrega_conteudo, mensagem_entrega, bonus").eq("id", produtoId).maybeSingle()
    : { data: null };
  if (p?.entrega_conteudo) {
    await falar(ctx, c, M.preencher(p.mensagem_entrega || "Pagamento confirmado! 🙏 Aqui está o seu {produto} 👇", c, { produto: p.nome }));
    for (const s of M.saidasDoProduto(p as M.Produto, 1500)) {
      await ctx.envio.enviar(c, s);
      await ctx.store.registrarMensagemRobo(c, s);
    }
  } else {
    await falar(ctx, c, "Pagamento confirmado! Muito obrigado 🙏");
  }
  await ctx.store.avisarDono(c, `Pix de ${brl(valor)} confirmado pelo comprovante, mas não achei o produto desse valor no funil. Confira se a entrega está certa.`);
}
