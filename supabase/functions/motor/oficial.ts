// API oficial do WhatsApp (Cloud API da Meta): envio, mídia, webhook e conexão do número.
// O token e o app secret ficam só no servidor (tabela whatsapp_oficial, sem acesso pelo navegador).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { Contato, Saida } from "./motor.ts";

export const GRAPH = "https://graph.facebook.com/v23.0";

export type CredOficial = { numero_id: string; dono_id: string; phone_number_id: string; waba_id: string | null; token: string; app_secret: string | null };

export async function credDoNumero(db: SupabaseClient, numeroId: string): Promise<CredOficial | null> {
  const { data } = await db.from("whatsapp_oficial").select("numero_id, dono_id, phone_number_id, waba_id, token, app_secret").eq("numero_id", numeroId).maybeSingle();
  return (data as CredOficial | null) ?? null;
}

export async function credDoPhoneId(db: SupabaseClient, phoneNumberId: string): Promise<CredOficial | null> {
  const { data } = await db.from("whatsapp_oficial").select("numero_id, dono_id, phone_number_id, waba_id, token, app_secret").eq("phone_number_id", phoneNumberId).maybeSingle();
  return (data as CredOficial | null) ?? null;
}

export async function graph(token: string, metodo: string, rota: string, corpo?: unknown) {
  const r = await fetch(`${GRAPH}${rota}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token}`, ...(corpo instanceof FormData || corpo === undefined ? {} : { "content-type": "application/json" }) },
    body: corpo === undefined ? undefined : corpo instanceof FormData ? corpo : JSON.stringify(corpo),
    signal: AbortSignal.timeout(30_000),
  });
  const texto = await r.text();
  let dados: any = null;
  try {
    dados = JSON.parse(texto);
  } catch {
    dados = texto;
  }
  return { ok: r.ok, status: r.status, dados };
}

function erroMeta(r: { status: number; dados: any }) {
  const e = r.dados?.error;
  const cod = e?.code ? ` (código ${e.code})` : "";
  if (e?.code === 131047)
    return new Error(`fora da janela de 24h: a API oficial só deixa mandar mensagem livre até 24h depois da última mensagem do cliente${cod}`);
  if (e?.code === 190) return new Error(`token da API oficial inválido ou expirado${cod}`);
  return new Error(`API oficial ${r.status}: ${String(e?.error_user_msg ?? e?.message ?? JSON.stringify(r.dados)).slice(0, 200)}${cod}`);
}

/** Sobe uma imagem em base64 (ex.: QR Code do Pix) e devolve o id da mídia na Meta. */
async function subirMidia(cred: CredOficial, dataUrl: string) {
  const m = /^data:([^;]+);base64,(.*)$/s.exec(dataUrl);
  const mime = m?.[1] ?? "image/png";
  const bytes = Uint8Array.from(atob(m?.[2] ?? dataUrl), (ch) => ch.charCodeAt(0));
  const fd = new FormData();
  fd.append("messaging_product", "whatsapp");
  fd.append("type", mime);
  fd.append("file", new Blob([bytes], { type: mime }), mime.includes("png") ? "pix.png" : "arquivo");
  const r = await graph(cred.token, "POST", `/${cred.phone_number_id}/media`, fd);
  if (!r.ok || !r.dados?.id) throw erroMeta(r);
  return String(r.dados.id);
}

/** Mostra "digitando…" (vale até 25 s ou até a próxima mensagem) e marca a última mensagem do cliente como lida. */
export async function digitando(db: SupabaseClient, cred: CredOficial, contatoId: string) {
  const { data } = await db.from("mensagens").select("wa_id").eq("contato_id", contatoId).eq("autor", "cliente").not("wa_id", "is", null).order("criado_em", { ascending: false }).limit(1).maybeSingle();
  if (!data?.wa_id) return;
  await graph(cred.token, "POST", `/${cred.phone_number_id}/messages`, {
    messaging_product: "whatsapp",
    status: "read",
    message_id: data.wa_id,
    typing_indicator: { type: "text" },
  }).catch(() => null);
}

/* ------------------------------------------------------------------ */
/* Pix com botão "Copiar código Pix" (mensagem order_details da Meta)   */
/* ------------------------------------------------------------------ */

/** Lê os campos TLV de um código Pix (BR Code / EMV): "00 02 01" → { "00": "01" }. */
export function lerEmv(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i + 4 <= s.length) {
    const id = s.slice(i, i + 2);
    const n = Number(s.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(id) || !Number.isFinite(n)) break;
    out[id] = s.slice(i + 4, i + 4 + n);
    i += 4 + n;
  }
  return out;
}

export type DadosPix = { chave: string; tipoChave: "CPF" | "CNPJ" | "EMAIL" | "PHONE" | "EVP"; nome: string; centavos: number };

/** Tira do copia e cola a chave, o tipo da chave, o recebedor e o valor (o que a Meta exige para mostrar o botão). */
export function dadosDoPix(codigo: string): DadosPix | null {
  const c = (codigo ?? "").trim();
  if (!c.startsWith("000201")) return null;
  const raiz = lerEmv(c);
  // a conta Pix fica num dos campos 26 a 51 com o identificador br.gov.bcb.pix
  let chave = "";
  for (let id = 26; id <= 51; id++) {
    const sub = raiz[String(id)];
    if (!sub) continue;
    const conta = lerEmv(sub);
    if ((conta["00"] ?? "").toLowerCase() === "br.gov.bcb.pix" && conta["01"]) {
      chave = conta["01"];
      break;
    }
  }
  const centavos = Math.round(Number(raiz["54"] ?? "0") * 100);
  const nome = (raiz["59"] ?? "").trim();
  if (!chave || !(centavos > 0) || !nome) return null;
  const d = chave.replace(/\D/g, "");
  const tipoChave: DadosPix["tipoChave"] = chave.includes("@")
    ? "EMAIL"
    : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(chave)
      ? "EVP"
      : chave.startsWith("+")
        ? "PHONE"
        : d.length === 14
          ? "CNPJ"
          : d.length === 11
            ? "CPF"
            : "EVP";
  return { chave, tipoChave, nome: nome.slice(0, 60), centavos };
}

/** Tira acentos e caracteres que o padrão do Pix não aceita no nome/cidade. */
function limparEmv(s: string, max: number) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 .\-]/g, "").trim().slice(0, max) || "XCLOZR";
}

function crc16(s: string) {
  let crc = 0xffff;
  for (const b of new TextEncoder().encode(s)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

const campo = (id: string, v: string) => `${id}${String(v.length).padStart(2, "0")}${v}`;

/** Monta um Pix copia e cola (BR Code estático) com a chave e o valor, igual ao que o app do banco gera. */
export function pixCopiaCola(chave: string, nome: string, centavos: number, cidade = "BRASIL") {
  const k = chave.trim();
  // telefone no Pix vai com +55; CPF/CNPJ só números
  const dig = k.replace(/\D/g, "");
  const chaveFmt = k.includes("@")
    ? k.toLowerCase()
    : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k)
      ? k.toLowerCase()
      : k.startsWith("+") || (dig.length >= 12 && dig.startsWith("55"))
        ? `+${dig}`
        : dig;
  const corpo =
    campo("00", "01") +
    campo("26", campo("00", "br.gov.bcb.pix") + campo("01", chaveFmt)) +
    campo("52", "0000") +
    campo("53", "986") +
    campo("54", (centavos / 100).toFixed(2)) +
    campo("58", "BR") +
    campo("59", limparEmv(nome, 25)) +
    campo("60", limparEmv(cidade, 15)) +
    campo("62", campo("05", "***")) +
    "6304";
  return corpo + crc16(corpo);
}

async function referencia(codigo: string) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codigo)));
  return "xc" + [...h.slice(0, 15)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Monta a mensagem de pedido com Pix (botão nativo "Copiar código Pix"). */
export async function corpoPedidoPix(para: string, s: { titulo: string; texto: string; codigo: string; rodape?: string }, p: DadosPix) {
  const valor = { value: p.centavos, offset: 100 };
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: para,
    type: "interactive",
    interactive: {
      type: "order_details",
      body: { text: [s.titulo, s.texto].filter(Boolean).join("\n").slice(0, 1024) || "Seu Pix" },
      ...(s.rodape ? { footer: { text: s.rodape.slice(0, 60) } } : {}),
      action: {
        name: "review_and_pay",
        parameters: {
          reference_id: await referencia(s.codigo),
          type: "digital-goods",
          payment_type: "br",
          payment_settings: [
            { type: "pix_dynamic_code", pix_dynamic_code: { code: s.codigo, merchant_name: p.nome, key: p.chave, key_type: p.tipoChave } },
          ],
          currency: "BRL",
          total_amount: valor,
          order: {
            status: "pending",
            items: [{ retailer_id: "produto", name: (s.texto || "Produto").slice(0, 60), amount: valor, quantity: 1 }],
            subtotal: valor,
          },
        },
      },
    },
  };
}

/** Botões de resposta rápida (até 3, título até 20 caracteres) ou lista "Ver opções" (até 10, título até 24). */
export function corpoBotoes(texto: string, botoes: string[]) {
  const corpoTexto = texto.slice(0, 1024) || "Escolha uma opção 👇";
  if (botoes.length <= 3 && botoes.every((b) => b.length <= 20)) {
    return {
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: corpoTexto },
        action: { buttons: botoes.map((b, i) => ({ type: "reply", reply: { id: `op_${i}`, title: b } })) },
      },
    };
  }
  return {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: corpoTexto },
      action: {
        button: "Ver opções",
        sections: [{ title: "Opções", rows: botoes.slice(0, 10).map((b, i) => ({ id: `op_${i}`, title: b.slice(0, 24), ...(b.length > 24 ? { description: b.slice(0, 72) } : {}) })) }],
      },
    },
  };
}

/** Converte uma saída do motor para o formato da Cloud API e envia. */
export async function enviarOficial(cred: CredOficial, c: Contato, s: Saida) {
  const para = c.telefone.replace(/\D/g, "");
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to: para };
  if (s.tipo === "botao_copiar") {
    // Pix copia e cola: tenta a mensagem de pedido com o botão "Copiar código Pix"; se a Meta recusar, cai no texto abaixo
    const p = dadosDoPix(s.codigo);
    if (p) {
      const r = await graph(cred.token, "POST", `/${cred.phone_number_id}/messages`, await corpoPedidoPix(para, s, p));
      if (r.ok) {
        (s as { botaoGarantido?: boolean }).botaoGarantido = true; // o cartão oficial sempre aparece: não precisa do código repetido
        return String(r.dados?.messages?.[0]?.id ?? "");
      }
      console.error(`[oficial] botão Pix recusado, mandando em texto: ${erroMeta(r).message}`);
    }
  }
  if (s.tipo === "botao_pix" && s.valorCentavos && s.valorCentavos > 0) {
    // chave Pix própria (ex.: e-mail): monta o copia e cola com o valor e manda com o botão "Copiar código Pix"
    const codigo = pixCopiaCola(s.chave, s.nome, s.valorCentavos);
    const p = dadosDoPix(codigo);
    if (p) {
      const r = await graph(cred.token, "POST", `/${cred.phone_number_id}/messages`, await corpoPedidoPix(para, { titulo: s.titulo, texto: s.texto, codigo, rodape: s.rodape }, p));
      if (r.ok) {
        // avisa o motor que o botão oficial saiu (aqui ele sempre aparece): não precisa da chave repetida em texto
        (s as { botaoGarantido?: boolean }).botaoGarantido = true;
        return String(r.dados?.messages?.[0]?.id ?? "");
      }
      console.error(`[oficial] botão Pix (chave) recusado, mandando em texto: ${erroMeta(r).message}`);
    }
  }
  let corpo: Record<string, unknown>;
  if (s.tipo === "botoes") corpo = { ...base, ...corpoBotoes(s.texto, s.botoes) };
  else if (s.tipo === "texto") corpo = { ...base, type: "text", text: { body: s.texto, preview_url: /https?:\/\//.test(s.texto) } };
  else if (s.tipo === "botao_copiar")
    // a Cloud API não tem botão "copiar" fora de template: manda o texto e o código numa mensagem só para copiar
    corpo = { ...base, type: "text", text: { body: `${s.titulo ? `*${s.titulo}*\n` : ""}${s.texto}\n\n${s.codigo}` } };
  else if (s.tipo === "botao_pix") corpo = { ...base, type: "text", text: { body: `${s.titulo ? `*${s.titulo}*\n` : ""}${s.texto}\n\nChave Pix (${s.tipoChave}): ${s.chave}\nNome: ${s.nome}` } };
  else if (s.tipo === "audio") {
    // mensagem de voz ("gravado na hora") só sai com .ogg Opus: os áudios dos funis têm a versão .ogg ao lado do .mp3
    const link = /\/funis\/[^?]+\.mp3(\?|$)/i.test(s.url) ? s.url.replace(/\.mp3(\?|$)/i, ".ogg$1") : s.url;
    const voz = /\.(ogg|opus)(\?|$)/i.test(link);
    corpo = { ...base, type: "audio", audio: voz ? { link, voice: true } : { link } };
  }
  else {
    const tipo = s.tipo === "arquivo" ? "document" : s.tipo === "imagem" ? "image" : "video";
    const midia: Record<string, unknown> = /^https?:/.test(s.url) ? { link: s.url } : { id: await subirMidia(cred, s.url) };
    if ("legenda" in s && s.legenda) midia.caption = s.legenda;
    if (s.tipo === "arquivo") midia.filename = s.nome;
    corpo = { ...base, type: tipo, [tipo]: midia };
  }
  const r = await graph(cred.token, "POST", `/${cred.phone_number_id}/messages`, corpo);
  if (!r.ok) throw erroMeta(r);
  return String(r.dados?.messages?.[0]?.id ?? "");
}

/** Baixa uma mídia recebida (ex.: comprovante) pelo id da Meta. */
export async function baixarMidiaOficial(cred: CredOficial, mediaId: string) {
  const info = await graph(cred.token, "GET", `/${encodeURIComponent(mediaId)}`);
  if (!info.ok || !info.dados?.url) throw erroMeta(info);
  const r = await fetch(info.dados.url, { headers: { authorization: `Bearer ${cred.token}` }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`não baixei a mídia (${r.status})`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { base64: btoa(bin), mime: String(info.dados.mime_type || "image/jpeg").split(";")[0] };
}

/** Confere a assinatura X-Hub-Signature-256 do webhook com o app secret. */
export async function assinaturaValida(appSecret: string, corpoBruto: string, cabecalho: string | null) {
  if (!cabecalho?.startsWith("sha256=")) return false;
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(corpoBruto)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  const recebido = cabecalho.slice(7);
  if (hex.length !== recebido.length) return false;
  let dif = 0;
  for (let i = 0; i < hex.length; i++) dif |= hex.charCodeAt(i) ^ recebido.charCodeAt(i);
  return dif === 0;
}

/** Mensagem recebida pela Cloud API, já no formato que o motor usa. */
export type EntradaOficial = {
  phoneNumberId: string;
  telefone: string;
  nome: string | null;
  texto: string;
  waId: string;
  midiaId: string | null;
  ehComprovante: boolean;
  ehDocumento?: boolean;
  anuncio: { id: string; ctwa: string | null; origem: Record<string, unknown> } | null;
};

export function lerEntradas(corpo: any): { entradas: EntradaOficial[]; falhas: { phoneNumberId: string; telefone: string; erro: string }[] } {
  const entradas: EntradaOficial[] = [];
  const falhas: { phoneNumberId: string; telefone: string; erro: string }[] = [];
  for (const entry of corpo?.entry ?? []) {
    for (const ch of entry?.changes ?? []) {
      if (ch?.field !== "messages") continue;
      const v = ch.value ?? {};
      const phoneNumberId = String(v.metadata?.phone_number_id ?? "");
      const nomes = new Map<string, string>((v.contacts ?? []).map((k: any) => [String(k.wa_id), String(k.profile?.name ?? "")]));
      for (const st of v.statuses ?? []) {
        if (st.status === "failed") falhas.push({ phoneNumberId, telefone: String(st.recipient_id ?? ""), erro: String(st.errors?.[0]?.title ?? st.errors?.[0]?.message ?? "falha no envio") });
      }
      for (const m of v.messages ?? []) {
        const tipo = String(m.type ?? "");
        let texto = "";
        let midiaId: string | null = null;
        if (tipo === "text") texto = String(m.text?.body ?? "");
        else if (tipo === "interactive") texto = String(m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "");
        else if (tipo === "button") texto = String(m.button?.text ?? "");
        else if (tipo === "image") {
          texto = String(m.image?.caption ?? "[imagem]");
          midiaId = m.image?.id ?? null;
        } else if (tipo === "document") {
          texto = String(m.document?.caption ?? "[arquivo]");
          midiaId = m.document?.id ?? null;
        } else if (tipo === "audio") {
          texto = "[áudio]";
          midiaId = m.audio?.id ?? null;
        }
        else if (tipo === "video") texto = String(m.video?.caption ?? "[vídeo]");
        else if (tipo === "sticker") texto = "[figurinha]";
        else if (tipo === "reaction") continue;
        else texto = `[${tipo || "mensagem"}]`;
        const ref = m.referral;
        const anuncio =
          ref?.source_id && String(ref.source_type ?? "ad").toLowerCase() === "ad"
            ? {
                id: String(ref.source_id),
                ctwa: ref.ctwa_clid ?? null,
                origem: { url: ref.source_url ?? null, titulo: ref.headline ?? null, texto: ref.body ?? null, em: new Date().toISOString() },
              }
            : null;
        entradas.push({
          phoneNumberId,
          telefone: String(m.from ?? ""),
          nome: nomes.get(String(m.from)) || null,
          texto,
          waId: String(m.id ?? ""),
          midiaId,
          ehComprovante: tipo === "image" || tipo === "document",
          ehDocumento: tipo === "document",
          anuncio,
        });
      }
    }
  }
  return { entradas, falhas };
}
