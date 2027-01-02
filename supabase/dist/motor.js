// supabase/functions/motor/oficial.ts
var GRAPH = "https://graph.facebook.com/v23.0";
async function credDoNumero(db2, numeroId) {
  const { data } = await db2.from("whatsapp_oficial").select("numero_id, dono_id, phone_number_id, waba_id, token, app_secret").eq("numero_id", numeroId).maybeSingle();
  return data ?? null;
}
async function credDoPhoneId(db2, phoneNumberId) {
  const { data } = await db2.from("whatsapp_oficial").select("numero_id, dono_id, phone_number_id, waba_id, token, app_secret").eq("phone_number_id", phoneNumberId).maybeSingle();
  return data ?? null;
}
async function graph(token2, metodo, rota, corpo) {
  const r = await fetch(`${GRAPH}${rota}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token2}`, ...corpo instanceof FormData || corpo === void 0 ? {} : { "content-type": "application/json" } },
    body: corpo === void 0 ? void 0 : corpo instanceof FormData ? corpo : JSON.stringify(corpo),
    signal: AbortSignal.timeout(3e4)
  });
  const texto = await r.text();
  let dados = null;
  try {
    dados = JSON.parse(texto);
  } catch {
    dados = texto;
  }
  return { ok: r.ok, status: r.status, dados };
}
function erroMeta(r) {
  const e = r.dados?.error;
  const cod = e?.code ? ` (código ${e.code})` : "";
  if (e?.code === 131047)
    return new Error(`fora da janela de 24h: a API oficial só deixa mandar mensagem livre até 24h depois da última mensagem do cliente${cod}`);
  if (e?.code === 190) return new Error(`token da API oficial inválido ou expirado${cod}`);
  return new Error(`API oficial ${r.status}: ${String(e?.error_user_msg ?? e?.message ?? JSON.stringify(r.dados)).slice(0, 200)}${cod}`);
}
async function subirMidia(cred, dataUrl) {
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
async function digitando(db2, cred, contatoId) {
  const { data } = await db2.from("mensagens").select("wa_id").eq("contato_id", contatoId).eq("autor", "cliente").not("wa_id", "is", null).order("criado_em", { ascending: false }).limit(1).maybeSingle();
  if (!data?.wa_id) return;
  await graph(cred.token, "POST", `/${cred.phone_number_id}/messages`, {
    messaging_product: "whatsapp",
    status: "read",
    message_id: data.wa_id,
    typing_indicator: { type: "text" }
  }).catch(() => null);
}
function lerEmv(s) {
  const out = {};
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
function dadosDoPix(codigo) {
  const c = (codigo ?? "").trim();
  if (!c.startsWith("000201")) return null;
  const raiz = lerEmv(c);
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
  const tipoChave = chave.includes("@") ? "EMAIL" : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(chave) ? "EVP" : chave.startsWith("+") ? "PHONE" : d.length === 14 ? "CNPJ" : d.length === 11 ? "CPF" : "EVP";
  return { chave, tipoChave, nome: nome.slice(0, 60), centavos };
}
function limparEmv(s, max) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 .\-]/g, "").trim().slice(0, max) || "XCLOZR";
}
function crc16(s) {
  let crc = 65535;
  for (const b of new TextEncoder().encode(s)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 32768 ? (crc << 1 ^ 4129) & 65535 : crc << 1 & 65535;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
var campo = (id, v) => `${id}${String(v.length).padStart(2, "0")}${v}`;
function pixCopiaCola(chave, nome, centavos, cidade = "BRASIL") {
  const k = chave.trim();
  const dig = k.replace(/\D/g, "");
  const chaveFmt = k.includes("@") ? k.toLowerCase() : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k) ? k.toLowerCase() : k.startsWith("+") || dig.length >= 12 && dig.startsWith("55") ? `+${dig}` : dig;
  const corpo = campo("00", "01") + campo("26", campo("00", "br.gov.bcb.pix") + campo("01", chaveFmt)) + campo("52", "0000") + campo("53", "986") + campo("54", (centavos / 100).toFixed(2)) + campo("58", "BR") + campo("59", limparEmv(nome, 25)) + campo("60", limparEmv(cidade, 15)) + campo("62", campo("05", "***")) + "6304";
  return corpo + crc16(corpo);
}
async function referencia(codigo) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codigo)));
  return "xc" + [...h.slice(0, 15)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function corpoPedidoPix(para, s, p) {
  const valor = { value: p.centavos, offset: 100 };
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: para,
    type: "interactive",
    interactive: {
      type: "order_details",
      body: { text: [s.titulo, s.texto].filter(Boolean).join("\n").slice(0, 1024) || "Seu Pix" },
      ...s.rodape ? { footer: { text: s.rodape.slice(0, 60) } } : {},
      action: {
        name: "review_and_pay",
        parameters: {
          reference_id: await referencia(s.codigo),
          type: "digital-goods",
          payment_type: "br",
          payment_settings: [
            { type: "pix_dynamic_code", pix_dynamic_code: { code: s.codigo, merchant_name: p.nome, key: p.chave, key_type: p.tipoChave } }
          ],
          currency: "BRL",
          total_amount: valor,
          order: {
            status: "pending",
            items: [{ retailer_id: "produto", name: (s.texto || "Produto").slice(0, 60), amount: valor, quantity: 1 }],
            subtotal: valor
          }
        }
      }
    }
  };
}
function corpoBotoes(texto, botoes) {
  const corpoTexto = texto.slice(0, 1024) || "Escolha uma opção 👇";
  if (botoes.length <= 3 && botoes.every((b) => b.length <= 20)) {
    return {
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: corpoTexto },
        action: { buttons: botoes.map((b, i) => ({ type: "reply", reply: { id: `op_${i}`, title: b } })) }
      }
    };
  }
  return {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: corpoTexto },
      action: {
        button: "Ver opções",
        sections: [{ title: "Opções", rows: botoes.slice(0, 10).map((b, i) => ({ id: `op_${i}`, title: b.slice(0, 24), ...b.length > 24 ? { description: b.slice(0, 72) } : {} })) }]
      }
    }
  };
}
async function enviarOficial(cred, c, s) {
  const para = c.telefone.replace(/\D/g, "");
  const base2 = { messaging_product: "whatsapp", recipient_type: "individual", to: para };
  if (s.tipo === "botao_copiar") {
    const p = dadosDoPix(s.codigo);
    if (p) {
      const r2 = await graph(cred.token, "POST", `/${cred.phone_number_id}/messages`, await corpoPedidoPix(para, s, p));
      if (r2.ok) {
        s.botaoGarantido = true;
        return String(r2.dados?.messages?.[0]?.id ?? "");
      }
      console.error(`[oficial] botão Pix recusado, mandando em texto: ${erroMeta(r2).message}`);
    }
  }
  if (s.tipo === "botao_pix" && s.valorCentavos && s.valorCentavos > 0) {
    const codigo = pixCopiaCola(s.chave, s.nome, s.valorCentavos);
    const p = dadosDoPix(codigo);
    if (p) {
      const r2 = await graph(cred.token, "POST", `/${cred.phone_number_id}/messages`, await corpoPedidoPix(para, { titulo: s.titulo, texto: s.texto, codigo, rodape: s.rodape }, p));
      if (r2.ok) {
        s.botaoGarantido = true;
        return String(r2.dados?.messages?.[0]?.id ?? "");
      }
      console.error(`[oficial] botão Pix (chave) recusado, mandando em texto: ${erroMeta(r2).message}`);
    }
  }
  let corpo;
  if (s.tipo === "botoes") corpo = { ...base2, ...corpoBotoes(s.texto, s.botoes) };
  else if (s.tipo === "texto") corpo = { ...base2, type: "text", text: { body: s.texto, preview_url: /https?:\/\//.test(s.texto) } };
  else if (s.tipo === "botao_copiar")
    corpo = { ...base2, type: "text", text: { body: `${s.titulo ? `*${s.titulo}*
` : ""}${s.texto}

${s.codigo}` } };
  else if (s.tipo === "botao_pix") corpo = { ...base2, type: "text", text: { body: `${s.titulo ? `*${s.titulo}*
` : ""}${s.texto}

Chave Pix (${s.tipoChave}): ${s.chave}
Nome: ${s.nome}` } };
  else if (s.tipo === "audio") {
    const link = /\/funis\/[^?]+\.mp3(\?|$)/i.test(s.url) ? s.url.replace(/\.mp3(\?|$)/i, ".ogg$1") : s.url;
    const voz = /\.(ogg|opus)(\?|$)/i.test(link);
    corpo = { ...base2, type: "audio", audio: voz ? { link, voice: true } : { link } };
  } else {
    const tipo = s.tipo === "arquivo" ? "document" : s.tipo === "imagem" ? "image" : "video";
    const midia = /^https?:/.test(s.url) ? { link: s.url } : { id: await subirMidia(cred, s.url) };
    if ("legenda" in s && s.legenda) midia.caption = s.legenda;
    if (s.tipo === "arquivo") midia.filename = s.nome;
    corpo = { ...base2, type: tipo, [tipo]: midia };
  }
  const r = await graph(cred.token, "POST", `/${cred.phone_number_id}/messages`, corpo);
  if (!r.ok) throw erroMeta(r);
  return String(r.dados?.messages?.[0]?.id ?? "");
}
async function baixarMidiaOficial(cred, mediaId) {
  const info = await graph(cred.token, "GET", `/${encodeURIComponent(mediaId)}`);
  if (!info.ok || !info.dados?.url) throw erroMeta(info);
  const r = await fetch(info.dados.url, { headers: { authorization: `Bearer ${cred.token}` }, signal: AbortSignal.timeout(3e4) });
  if (!r.ok) throw new Error(`não baixei a mídia (${r.status})`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return { base64: btoa(bin), mime: String(info.dados.mime_type || "image/jpeg").split(";")[0] };
}
async function assinaturaValida(appSecret, corpoBruto, cabecalho) {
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
function lerEntradas(corpo) {
  const entradas = [];
  const falhas = [];
  for (const entry of corpo?.entry ?? []) {
    for (const ch of entry?.changes ?? []) {
      if (ch?.field !== "messages") continue;
      const v = ch.value ?? {};
      const phoneNumberId = String(v.metadata?.phone_number_id ?? "");
      const nomes = new Map((v.contacts ?? []).map((k) => [String(k.wa_id), String(k.profile?.name ?? "")]));
      for (const st of v.statuses ?? []) {
        if (st.status === "failed") falhas.push({ phoneNumberId, telefone: String(st.recipient_id ?? ""), erro: String(st.errors?.[0]?.title ?? st.errors?.[0]?.message ?? "falha no envio") });
      }
      for (const m of v.messages ?? []) {
        const tipo = String(m.type ?? "");
        let texto = "";
        let midiaId = null;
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
        } else if (tipo === "video") texto = String(m.video?.caption ?? "[vídeo]");
        else if (tipo === "sticker") texto = "[figurinha]";
        else if (tipo === "reaction") continue;
        else texto = `[${tipo || "mensagem"}]`;
        const ref = m.referral;
        const anuncio = ref?.source_id && String(ref.source_type ?? "ad").toLowerCase() === "ad" ? {
          id: String(ref.source_id),
          ctwa: ref.ctwa_clid ?? null,
          origem: { url: ref.source_url ?? null, titulo: ref.headline ?? null, texto: ref.body ?? null, em: (/* @__PURE__ */ new Date()).toISOString() }
        } : null;
        entradas.push({
          phoneNumberId,
          telefone: String(m.from ?? ""),
          nome: nomes.get(String(m.from)) || null,
          texto,
          waId: String(m.id ?? ""),
          midiaId,
          ehComprovante: tipo === "image" || tipo === "document",
          ehDocumento: tipo === "document",
          anuncio
        });
      }
    }
  }
  return { entradas, falhas };
}

// supabase/functions/motor/recebidas.ts
var PREFIXO_RECEBIDAS = "recebidas:";
async function baixarEvolution(cfg, instancia, waId) {
  const r = await fetch(`${(cfg.evolution_url ?? "").replace(/\/+$/, "")}/chat/getBase64FromMediaMessage/${encodeURIComponent(instancia)}`, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: cfg.evolution_apikey ?? "" },
    body: JSON.stringify({ message: { key: { id: waId } }, convertToMp4: false }),
    signal: AbortSignal.timeout(3e4)
  });
  if (!r.ok) throw new Error(`Evolution ${r.status}`);
  const j = await r.json();
  if (!j?.base64) throw new Error("mídia sem conteúdo");
  return { base64: String(j.base64), mime: String(j.mimetype || "application/octet-stream").split(";")[0] };
}
function extensao(mime) {
  if (/pdf/.test(mime)) return "pdf";
  if (/^application\//.test(mime)) return "bin";
  if (/png/.test(mime)) return "png";
  if (/webp/.test(mime)) return "webp";
  if (/jpe?g|image\//.test(mime)) return "jpg";
  if (/ogg|opus/.test(mime)) return "ogg";
  if (/mpeg|mp3/.test(mime)) return "mp3";
  if (/mp4|m4a|aac/.test(mime)) return "m4a";
  if (/webm/.test(mime)) return "webm";
  if (/wav/.test(mime)) return "wav";
  return "ogg";
}
async function guardarAudioRecebido(db2, cfg, d) {
  return guardarMidiaRecebida(db2, cfg, d, "audio");
}
async function guardarImagemRecebida(db2, cfg, d, documento = false) {
  return guardarMidiaRecebida(db2, cfg, d, documento ? "arquivo" : "imagem");
}
async function guardarMidiaRecebida(db2, cfg, d, tipo) {
  try {
    let midia;
    if (d.midiaOficial) {
      const cred = await credDoNumero(db2, d.numeroId);
      if (!cred) throw new Error("número da API oficial sem token");
      midia = await baixarMidiaOficial(cred, d.midiaOficial);
    } else {
      if (!d.waId) throw new Error("mensagem sem id");
      const { data: num } = await db2.from("numeros").select("instancia").eq("id", d.numeroId).maybeSingle();
      if (!num?.instancia) throw new Error("número sem instância");
      midia = await baixarEvolution(cfg, num.instancia, d.waId);
    }
    if (tipo === "arquivo" && midia.mime.startsWith("image/")) tipo = "imagem";
    const mime = tipo === "imagem" ? midia.mime.startsWith("image/") ? midia.mime : "image/jpeg" : tipo === "arquivo" ? midia.mime || "application/pdf" : midia.mime.startsWith("audio/") ? midia.mime : "audio/ogg";
    const bin = atob(midia.base64.replace(/^data:[^,]+,/, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const caminho = `${d.donoId}/${d.contatoId}/${d.mensagemId}.${extensao(mime)}`;
    const { error } = await db2.storage.from("recebidas").upload(caminho, bytes, { contentType: mime, upsert: true });
    if (error) throw new Error(error.message);
    await db2.from("mensagens").update({ tipo, midia_url: `${PREFIXO_RECEBIDAS}${caminho}` }).eq("id", d.mensagemId);
    return { bytes, mime };
  } catch (e) {
    console.error(`${tipo} recebido não foi guardado: ${e.message}`);
    return null;
  }
}
async function transcreverAudio(db2, donoId, bytes, mime) {
  const arquivo = new Blob([bytes], { type: mime });
  const nome = `audio.${extensao(mime)}`;
  const limpar = (t) => {
    const s = String(t ?? "").replace(/\s+/g, " ").trim();
    return s.length >= 2 ? s.slice(0, 4e3) : null;
  };
  try {
    const { data: voz } = await db2.from("voz_config").select("apikey").eq("dono_id", donoId).maybeSingle();
    if (voz?.apikey) {
      const f = new FormData();
      f.append("model_id", "scribe_v1");
      f.append("language_code", "por");
      f.append("tag_audio_events", "false");
      f.append("file", arquivo, nome);
      const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": voz.apikey }, body: f, signal: AbortSignal.timeout(25e3) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && limpar(j?.text)) return limpar(j.text);
      console.error(`transcrição ElevenLabs falhou: ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
    }
  } catch (e) {
    console.error(`transcrição ElevenLabs: ${e.message}`);
  }
  try {
    const { data: ia } = await db2.from("ia_config").select("provedor, modelo, chave").eq("dono_id", donoId).maybeSingle();
    if (ia?.chave && ia.provedor === "openai") {
      const f = new FormData();
      f.append("model", "whisper-1");
      f.append("language", "pt");
      f.append("file", arquivo, nome);
      const r = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { authorization: `Bearer ${ia.chave}` }, body: f, signal: AbortSignal.timeout(25e3) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) return limpar(j?.text);
    } else if (ia?.chave && ia.provedor === "gemini") {
      let bin = "";
      for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(ia.modelo)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": ia.chave },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data: btoa(bin) } }, { text: "Transcreva este áudio em português, palavra por palavra. Responda só com a transcrição." }] }] }),
        signal: AbortSignal.timeout(25e3)
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) return limpar((j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join(""));
    }
  } catch (e) {
    console.error(`transcrição IA: ${e.message}`);
  }
  return null;
}

// supabase/functions/motor/index.ts
import { createClient } from "@supabase/supabase-js";

// supabase/functions/motor/motor.ts
function saidasDoProduto(p, esperaMs = 1e3) {
  const s = [];
  if (p.entrega_conteudo) {
    s.push(p.entrega_tipo === "arquivo" ? { tipo: "arquivo", url: p.entrega_conteudo, nome: p.nome, esperaMs } : { tipo: "texto", texto: p.entrega_conteudo, esperaMs });
  }
  for (const b of Array.isArray(p.bonus) ? p.bonus : []) {
    if (b?.url) s.push({ tipo: "arquivo", url: b.url, nome: b.nome || "Bônus", esperaMs: 2500 });
  }
  return s;
}
var MAX_PASSOS = 60;
function normalizar(s) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
function palavras(lista) {
  return (lista ?? "").split(",").map((p) => normalizar(p)).filter(Boolean);
}
function contemAlguma(texto, lista) {
  const t = ` ${normalizar(texto).replace(/[^\p{L}\p{N}\s]/gu, " ")} `;
  return lista.some((p) => t.includes(` ${p} `) || p.includes(" ") && t.includes(p));
}
function negou(texto) {
  const t = ` ${normalizar(texto).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ")} `;
  return / (nao|naum|naon|nao quero|n|nem|nunca|jamais|dispenso|sem interesse) /.test(t);
}
function querInformacao(texto) {
  const t = ` ${normalizar(texto).replace(/[^\p{L}\p{N}\s?]/gu, " ").replace(/\s+/g, " ")} `;
  return /\?/.test(t) || / (quero|queria|gostaria de|preciso) (saber|entender|ver|conhecer|mais informac|informac|detalhes)/.test(t) || / (como funciona|o que vem|o que e|mais info|me explica|explica melhor) /.test(t);
}
var ACEITES = ["sim", "quero", "pode", "manda", "mande", "bora", "aceito", "claro", "ok", "combinado", "fechado", "beleza", "blz", "positivo", "vamos", "vamo", "desejo", "gostaria", "fechou", "pode ser", "pode mandar", "quero sim", "manda sim", "pode enviar", "envia", "envie", "uhum", "s"];
function semRepeticao(t) {
  return normalizar(t).replace(/([a-z])\1{2,}/g, "$1").replace(/([a-z])\1(?=\b)/g, "$1");
}
function aceitou(texto, extras = []) {
  if (negou(texto) || querInformacao(texto)) return false;
  const t = semRepeticao(texto).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  if (!t || t.split(" ").length > 12) return false;
  return contemAlguma(t, [...ACEITES, ...extras.map(semRepeticao)]);
}
function pedidoCurtoDeCompra(texto) {
  const t = semRepeticao(texto).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  if (!t) return false;
  if (/\b(pix|kit|comprar|compro|garantir|pagar|pagamento|gera|gerar|manda|mande|pode)\b/.test(t)) return true;
  return t.split(" ").length <= 4;
}
function ehReacao(texto) {
  const t = normalizar(texto).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  if (!t) return true;
  return /^(amem|amen|amem amem|gloria( a deus)?|aleluia|deus (e bom|abencoe|te abencoe)|obrigad[oa]|obg|valeu|vlw|isso|isso mesmo|show|top|legal|entendi|ah ta|ata|blz|beleza|massa|perfeito|otimo|ok ok|kk+|haha+|rs+|hum+|hmm+)( [a-z]+)?$/.test(t);
}
function brl(centavos) {
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
function primeiroNome(n) {
  const bruto = (n ?? "").trim();
  if (!bruto) return "";
  const p = bruto.split(/\s+/)[0].replace(/[^\p{L}'-]/gu, "");
  if (!p || p.length < 2) return "";
  if (/[\d_@.]/.test(bruto.split(/\s+/)[0])) return "";
  if (!/\s/.test(bruto) && p.length > 12) return "";
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}
function preencher(texto, c, extra = {}) {
  const vars = {
    ...c.campos,
    nome: primeiroNome(c.nome) || primeiroNome(c.campos.nome ?? null) || "",
    nome_completo: c.nome ?? c.campos.nome ?? "",
    telefone: c.telefone,
    ...extra
  };
  return (texto ?? "").replace(/\{([a-z0-9_]+)\}/gi, (m, k) => k.toLowerCase() in vars ? vars[k.toLowerCase()] : m).replace(/ {2,}/g, " ").replace(/[ \t]*,[ \t]*([!?.])/g, "$1").replace(/(^|\n)[ \t]*,[ \t]*(\p{L})/gu, (_m, ini, l) => ini + l.toUpperCase());
}
function token() {
  return Math.random().toString(36).slice(2, 10);
}
function minutos(n, padrao) {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v : padrao;
}
function ajustarParaDia(agora, min, inicio = 8, fim = 21) {
  const alvo = addMin(agora, min);
  const br = new Date(alvo.getTime() - 3 * 36e5);
  const h = br.getUTCHours();
  if (h >= inicio && h < fim) return min;
  const dia = new Date(br);
  if (h >= fim) dia.setUTCDate(dia.getUTCDate() + 1);
  dia.setUTCHours(inicio, Math.floor(Math.random() * 30), 0, 0);
  return Math.max(min, (dia.getTime() + 3 * 36e5 - agora.getTime()) / 6e4);
}
function addMin(d, min) {
  return new Date(d.getTime() + min * 6e4);
}
function no(f, id) {
  return f.grafo.nodes.find((n) => n.id === id) ?? null;
}
function proximo(f, blocoId, saida) {
  const e = f.grafo.edges.find((x) => x.source === blocoId && (x.sourceHandle ?? "seguir") === saida);
  return e?.target ?? null;
}
async function evento(ctx, c, ev) {
  const coluna = await ctx.store.colunaDoEvento(c.dono_id, ev);
  if (coluna && coluna !== c.kanban_coluna_id) await patch(ctx, c, { kanban_coluna_id: coluna });
}
async function patch(ctx, c, p) {
  Object.assign(c, p);
  await ctx.store.atualizarContato(c, p);
}
async function enviar(ctx, c, s) {
  await ctx.envio.enviar(c, s);
  await ctx.store.registrarMensagemRobo(c, s);
}
async function enviarMenu(ctx, c, texto, opcoes, esperaMs = 1500) {
  const t = preencher(texto, c).trim();
  const ops = opcoes.map((o) => preencher(String(o), c).trim()).filter(Boolean);
  if (!ops.length) return enviarTexto(ctx, c, t, esperaMs);
  if (ops.length <= 10 && await ctx.envio.ehOficial?.(c)) return enviar(ctx, c, { tipo: "botoes", texto: t || "Escolha uma opção 👇", botoes: ops, esperaMs });
  const linhas = ops.map((o, i) => `*${i + 1}.* ${o}`).join("\n");
  await enviarTexto(ctx, c, [t, linhas].filter(Boolean).join("\n\n"), esperaMs);
}
async function enviarTexto(ctx, c, texto, esperaMs = 1500) {
  const t = preencher(texto, c).trim();
  if (t) await enviar(ctx, c, { tipo: "texto", texto: t, esperaMs });
}
async function enviarRespostaIA(ctx, c, texto, dividir) {
  const partes = dividir ? texto.split(/\n{2,}/).map((x) => x.trim()).filter(Boolean).slice(0, 4) : [texto.trim()];
  for (const p of partes) await enviar(ctx, c, { tipo: "texto", texto: p, esperaMs: Math.min(6e3, 900 + p.length * 35) });
}
function tipoDaChave(chave) {
  const k = chave.trim();
  if (/@/.test(k)) return "email";
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k)) return "random";
  const d = k.replace(/\D/g, "");
  if (/^\+/.test(k) || d.length >= 12 && d.startsWith("55")) return "phone";
  if (d.length === 14) return "cnpj";
  if (d.length === 11 && /[.-]/.test(k)) return "cpf";
  return d.length === 11 ? "cpf" : "random";
}
var NOME_TIPO_CHAVE = { email: "e-mail", cpf: "CPF", cnpj: "CNPJ", phone: "celular", random: "aleatória" };
var MSG_COMPROVANTE = "Conseguiu fazer o Pix? 🙏 Se já pagou, me manda o print do comprovante aqui que eu já te libero o material!";
function blocoAtendente(funil) {
  const inicio = funil.grafo.nodes.find((n) => n.data.tipo === "inicio");
  if (!inicio?.data.config?.atendenteIA) return null;
  const objs = funil.grafo.nodes.filter((n) => n.data.tipo === "objecoes");
  return objs.find((n) => n.data.config?.iaLigada) ?? objs[0] ?? null;
}
async function iniciar(ctx, c, funil, primeiraMensagem = "") {
  await ctx.store.cancelarAgendamentos(c);
  await patch(ctx, c, { funil_id: funil.id, aguardando: null, bloco_atual: null, finalizado: false });
  const inicio = funil.grafo.nodes.find((n) => n.data.tipo === "inicio");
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
var RODADA_MS = 55e3;
async function executarDesde(ctx, c, funilInicial, blocoId, ultimaMensagem) {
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
  await patch(ctx, c, { finalizado: true, aguardando: null });
}
async function esperarResposta(ctx, c, n, tipo, esperarMin, extra = {}) {
  const t = token();
  await ctx.store.cancelarAgendamentos(c, ["timeout", "esperar"]);
  await ctx.store.agendar(c, tipo === "esperar" ? "esperar" : "timeout", addMin(ctx.store.agora(), esperarMin), { bloco: n.id, token: t });
  return { espera: { bloco: n.id, tipo, token: t, tentativas: 0, ...extra } };
}
async function executarBloco(ctx, c, funil, n, ultimaMensagem) {
  const cfg = n.data.config ?? {};
  ctx.log?.(`bloco ${n.data.tipo} (${n.id})`);
  switch (n.data.tipo) {
    case "inicio":
      return { saida: "seguir" };
    case "mensagem": {
      let espera = 1200;
      for (const item of cfg.itens ?? []) {
        if (item.tipo === "espera") {
          espera = Math.max(0, Number(item.segundos) || 0) * 1e3;
          continue;
        }
        if (item.tipo === "texto") {
          const t = preencher(item.texto ?? "", c).trim();
          if (t) await enviar(ctx, c, { tipo: "texto", texto: t, esperaMs: espera });
        } else if ((item.tipo === "imagem" || item.tipo === "video" || item.tipo === "audio") && item.url) {
          const s = item.tipo === "audio" ? { tipo: "audio", url: item.url, esperaMs: espera } : { tipo: item.tipo, url: item.url, legenda: preencher(item.legenda ?? "", c), esperaMs: espera };
          try {
            await enviar(ctx, c, s);
          } catch (e) {
            ctx.log?.(`mídia do bloco ${n.id} falhou: ${e.message}`);
            await ctx.store.avisarDono(c, `Uma ${item.tipo === "imagem" ? "imagem" : item.tipo === "video" ? "vídeo" : "mídia de áudio"} do bloco “${n.id}” não foi enviada para {nome} (${e.message.slice(0, 120)}). O funil seguiu sem ela.`.replace("{nome}", c.nome ?? "o cliente"));
          }
        } else if (item.tipo === "voz") {
          const t = preencher(item.texto ?? "", c).trim();
          if (t) {
            let url = null;
            try {
              url = ctx.voz ? await ctx.voz(c, t) : null;
            } catch (e) {
              ctx.log?.(`voz clonada falhou: ${e.message}`);
            }
            if (!url && typeof item.urlReserva === "string" && item.urlReserva) url = item.urlReserva;
            if (url) await enviar(ctx, c, { tipo: "audio", url, esperaMs: espera });
            else {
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
      const opcoes = cfg.opcoes ?? [];
      await enviarMenu(ctx, c, String(cfg.texto ?? ""), opcoes);
      return esperarResposta(ctx, c, n, "menu", minutos(cfg.esperarMin, 60));
    }
    case "objecoes":
      return esperarResposta(ctx, c, n, "objecoes", minutos(cfg.esperarMin, 120));
    case "upsell":
      await enviarTexto(ctx, c, cfg.texto ?? "");
      return esperarResposta(ctx, c, n, "upsell", minutos(cfg.esperarMin, 30));
    // Order bump (antes do Pix: "leva junto?") e Downsell (oferta mais barata para quem recusou)
    case "orderbump":
    case "downsell": {
      const oferta = cfg.produtoId ? await ctx.store.produto(String(cfg.produtoId)) : null;
      const extra = oferta ? { produto: oferta.nome, preco: brl(oferta.preco_centavos) } : {};
      if (n.data.tipo === "orderbump") {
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
      const mult = { segundos: 1 / 60, minutos: 1, horas: 60, dias: 1440 };
      let min = (Number(cfg.quantidade) || 1) * (mult[cfg.unidade] ?? 1);
      if (cfg.soDeDia) min = ajustarParaDia(ctx.store.agora(), min);
      return esperarResposta(ctx, c, n, "esperar", min, { cancelaSeResponder: Boolean(cfg.cancelaSeResponder) });
    }
    case "condicao": {
      const regras = cfg.regras ?? [];
      if (!regras.length) return { saida: "sim" };
      const resultados = await Promise.all(regras.map((r) => avaliarRegra(ctx, c, r, ultimaMensagem)));
      const ok = cfg.logica === "qualquer" ? resultados.some(Boolean) : resultados.every(Boolean);
      return { saida: ok ? "sim" : "nao" };
    }
    case "acao": {
      for (const a of cfg.acoes ?? []) {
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
      const opcoes = cfg.opcoes ?? [];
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
      const anterior = no(funil, funil.grafo.edges.find((e) => e.target === n.id)?.source ?? "");
      const tipoPix = anterior?.data.tipo === "upsell" ? "upsell" : "principal";
      const expira = minutos(cfg.expiraMin, 1440);
      const bumpId = tipoPix === "principal" && c.campos.__bump ? String(c.campos.__bump) : null;
      const bump = bumpId && bumpId !== produto.id ? await ctx.store.produto(bumpId) : null;
      const cobrado = bump ? { ...produto, nome: `${produto.nome} + ${bump.nome}`, preco_centavos: produto.preco_centavos + bump.preco_centavos } : produto;
      const chaveWpp = String(cfg.chaveWhatsApp ?? "").trim();
      const modoChave = cfg.modoPix === "chave" && Boolean(chaveWpp);
      let pix;
      try {
        pix = await ctx.store.criarPix(c, cobrado, expira, tipoPix, modoChave);
      } catch (e) {
        ctx.log?.(`falha ao gerar Pix: ${e.message}`);
        await enviarTexto(ctx, c, "Só um instante, já te mando o Pix 🙏");
        await patch(ctx, c, { robo_ativo: false });
        await ctx.store.avisarDono(
          c,
          `Não consegui gerar o Pix de ${brl(cobrado.preco_centavos)} para {nome} ({telefone}): ${e.message}. O robô pausou nessa conversa — mande o Pix manualmente em Conversas.`.replace("{nome}", c.nome ?? "o cliente").replace("{telefone}", c.telefone)
        );
        return { parar: true, finalizar: true };
      }
      await enviarTexto(ctx, c, preencher(cfg.texto || "Aqui está o seu Pix de {preco} 👇", c, { produto: cobrado.nome, preco: brl(cobrado.preco_centavos) }));
      if (modoChave && cfg.botaoPix === false && await ctx.envio.ehOficial?.(c)) {
        await enviar(ctx, c, {
          tipo: "botao_pix",
          titulo: `💠 Pix de ${brl(cobrado.preco_centavos)}`,
          texto: `${cobrado.nome} · valor: ${brl(cobrado.preco_centavos)}`,
          chave: chaveWpp,
          tipoChave: tipoDaChave(chaveWpp),
          nome: String(cfg.nomeRecebedor || cobrado.nome).slice(0, 25),
          rodape: "Depois de pagar, me manda o comprovante aqui 🙏",
          valorCentavos: cobrado.preco_centavos,
          esperaMs: 1200
        });
        await patch(ctx, c, { campos: { ...c.campos, __chave_pix: ctx.store.agora().toISOString(), __chave_pix_valor: chaveWpp, __pediu_comprovante: "" } });
      } else if (modoChave && cfg.botaoPix === false) {
        await enviar(ctx, c, { tipo: "texto", texto: chaveWpp, esperaMs: 1200 });
        await patch(ctx, c, { campos: { ...c.campos, __chave_pix: ctx.store.agora().toISOString(), __chave_pix_valor: chaveWpp, __pediu_comprovante: "" } });
      } else if (modoChave) {
        try {
          const saidaPix = {
            tipo: "botao_pix",
            titulo: `💠 Pix de ${brl(cobrado.preco_centavos)}`,
            texto: `${cobrado.nome} · valor: ${brl(cobrado.preco_centavos)}`,
            chave: chaveWpp,
            tipoChave: tipoDaChave(chaveWpp),
            nome: String(cfg.nomeRecebedor || cobrado.nome).slice(0, 25),
            rodape: "Depois de pagar, me manda o comprovante aqui 🙏",
            valorCentavos: cobrado.preco_centavos,
            // API oficial: vira um Pix copia e cola com valor e o botão "Copiar código Pix"
            esperaMs: 800
          };
          await enviar(ctx, c, saidaPix);
          const botaoGarantido = saidaPix.botaoGarantido === true;
          if (cfg.chaveEmTexto !== false && !botaoGarantido) await enviar(ctx, c, { tipo: "texto", texto: `Se o botão não aparecer aí, a chave Pix (${NOME_TIPO_CHAVE[tipoDaChave(chaveWpp)]}) é:`, esperaMs: 1500 });
          if (cfg.chaveEmTexto !== false && !botaoGarantido) await enviar(ctx, c, { tipo: "texto", texto: chaveWpp, esperaMs: 900 });
        } catch (e) {
          ctx.log?.(`botão de Pix do WhatsApp falhou, mandando a chave em texto: ${e.message}`);
          await enviar(ctx, c, { tipo: "texto", texto: `Chave Pix (${NOME_TIPO_CHAVE[tipoDaChave(chaveWpp)]}) para pagar *${brl(cobrado.preco_centavos)}* 👇`, esperaMs: 800 });
          await enviar(ctx, c, { tipo: "texto", texto: chaveWpp, esperaMs: 900 });
        }
        await patch(ctx, c, { campos: { ...c.campos, __chave_pix: ctx.store.agora().toISOString(), __chave_pix_valor: chaveWpp, __pediu_comprovante: "" } });
      } else if (pix.link) {
        await enviar(ctx, c, { tipo: "texto", texto: `👉 Toque no link para abrir o Pix (o código *copia e cola* e o QR Code estão lá):
${pix.link}`, esperaMs: 800 });
      } else {
        let foiBotao = false;
        let botaoGarantido = false;
        if (cfg.botaoCopiar) {
          try {
            const saidaBotao = {
              tipo: "botao_copiar",
              titulo: `💠 Pix de ${brl(cobrado.preco_centavos)}`,
              texto: cobrado.nome,
              codigo: pix.copiaCola,
              rotulo: "Copiar código Pix",
              rodape: "Toque no botão, abra o app do banco e cole em Pix copia e cola",
              esperaMs: 800
            };
            await enviar(ctx, c, saidaBotao);
            foiBotao = true;
            botaoGarantido = saidaBotao.botaoGarantido === true;
          } catch (e) {
            ctx.log?.(`botão do Pix falhou, mandando só o código: ${e.message}`);
          }
        }
        if (!foiBotao || cfg.codigoTambem !== false && !botaoGarantido) await enviar(ctx, c, { tipo: "texto", texto: pix.copiaCola, esperaMs: foiBotao ? 1200 : 800 });
        if (cfg.enviarQr && pix.qrBase64) {
          try {
            await enviar(ctx, c, { tipo: "imagem", url: pix.qrBase64, legenda: "Ou escaneie o QR Code 👆", esperaMs: 1200 });
          } catch (e) {
            ctx.log?.(`QR Code do Pix não foi: ${e.message}`);
          }
        }
      }
      await patch(ctx, c, { pix_ativo: { bloco: n.id, pagamento_id: pix.id, funil_id: funil.id, tipo: tipoPix, bump: bump?.id ?? null } });
      await ctx.store.cancelarAgendamentos(c, ["pix_nao_pagou", "pix_expirou"]);
      await ctx.store.agendar(c, "pix_nao_pagou", addMin(ctx.store.agora(), minutos(cfg.esperarMin, 15)), { bloco: n.id, pagamento_id: pix.id });
      await ctx.store.agendar(c, "pix_expirou", addMin(ctx.store.agora(), expira), { bloco: n.id, pagamento_id: pix.id });
      if (tipoPix === "principal") await evento(ctx, c, "pix_gerado");
      await ctx.store.registrarExecucao(c, funil.id, n.id, null);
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
        const corpo = cfg.corpo ? preencher(cfg.corpo, c) : void 0;
        const metodo = String(cfg.metodo || "POST").toUpperCase();
        if (!String(cfg.url || "").startsWith("https://")) return { saida: "erro" };
        const r = await fetch(preencher(cfg.url, c), {
          method: metodo,
          headers: { "content-type": "application/json", ...headers },
          body: metodo === "GET" ? void 0 : corpo
        });
        const txt = (await r.text()).slice(0, 2e3);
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
async function avaliarRegra(ctx, c, r, ultimaMensagem) {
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
function paraMin(hhmm) {
  const m = hhmm.match(/^(\d{1,2}):?(\d{2})?$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2] ?? 0);
}
function horaBrasilia(d) {
  const b = new Date(d.getTime() - 3 * 36e5);
  return b.getUTCHours() * 60 + b.getUTCMinutes();
}
function diaBrasilia(d) {
  return new Date(d.getTime() - 3 * 36e5).getUTCDay();
}
async function receberMensagem(ctx, c, funilPadrao, texto, op = {}) {
  if (!c.ja_respondeu && (c.bloco_atual || c.finalizado)) {
    await patch(ctx, c, { ja_respondeu: true });
    await evento(ctx, c, "respondeu");
  }
  if (!c.robo_ativo) return;
  if (!c.funil_id || !c.bloco_atual && !c.finalizado) {
    const f = c.funil_id && await ctx.store.funil(c.funil_id) || await funilPadrao();
    if (f) await iniciar(ctx, c, f, op.atrasada ? "" : texto);
    return;
  }
  if (c.finalizado && !c.aguardando && !c.pix_ativo) {
    const atual = await ctx.store.funil(c.funil_id);
    if (!atual || atual.ativo === false || !await ctx.store.jaComprou(c)) {
      const f = await funilPadrao();
      if (f) await iniciar(ctx, c, f, texto);
      return;
    }
  }
  const funil = await ctx.store.funil(c.funil_id);
  if (!funil) return;
  const ag = c.aguardando;
  if (op.atrasada && !c.pix_ativo && !c.finalizado && (!ag || ag.tipo === "esperar" && !ag.cancelaSeResponder)) {
    await guardarPendente(ctx, c, texto);
    return;
  }
  if (!ag) {
    if (c.pix_ativo && !op.atrasada) await duvidaComPixAberto(ctx, c, funil, texto);
    else if (!c.pix_ativo && !op.atrasada) await mensagemPosVenda(ctx, c, texto);
    return;
  }
  const n = no(funil, ag.bloco);
  if (!n) return;
  const cfg = n.data.config ?? {};
  const seguir = async (saida) => {
    await ctx.store.cancelarAgendamentos(c, ["timeout", "esperar"]);
    await ctx.store.registrarExecucao(c, funil.id, n.id, saida);
    await patch(ctx, c, { aguardando: null });
    await executarDesde(ctx, c, funil, proximo(funil, n.id, saida), texto);
  };
  const repetir = async (msg, extra = {}) => {
    await enviarTexto(ctx, c, msg);
    await patch(ctx, c, { aguardando: { ...ag, ...extra, tentativas: ag.tentativas + 1 } });
  };
  switch (ag.tipo) {
    case "pergunta": {
      const tipo = cfg.tipoResposta ?? "texto";
      const t = texto.trim();
      const valido = tipo === "qualquer" || tipo === "numero" && /\d/.test(t) || tipo === "email" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) || tipo === "texto" && t.length > 0;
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
      if (/(^|_)(para|nome)$/i.test(String(cfg.salvarEm ?? "")) && /^(sim|s|n[aã]o|ok|quero|pode|claro|isso|bora|vamos|oi|ol[aá])\b[\s!.,🙏❤️😊🥹]*$/i.test(t)) {
        await repetir("Me diz o *nome* da pessoa que vai receber a música, por favor 😊");
        return;
      }
      const palavrasT = t.split(/\s+/).filter(Boolean).length;
      const longo = tipo === "texto" && Number(cfg.maxPalavras) > 0 && palavrasT > Number(cfg.maxPalavras);
      if (op.atrasada) {
        if (longo && cfg.adiantarPara) await guardarAdiantado(ctx, c, String(cfg.adiantarPara), t);
        return;
      }
      if (longo && !ag.longos) {
        if (cfg.adiantarPara) {
          await guardarAdiantado(ctx, c, String(cfg.adiantarPara), t);
          await enviarTexto(ctx, c, `Anotei isso pra usar na música 📝
Agora me diz só: ${preencher(String(cfg.texto ?? ""), c)}`);
        } else await enviarTexto(ctx, c, `Me responde só isso, bem curtinho 🙏
${preencher(String(cfg.texto ?? ""), c)}`);
        await patch(ctx, c, { aguardando: { ...ag, longos: 1 } });
        return;
      }
      if (longo && cfg.adiantarPara) await guardarAdiantado(ctx, c, String(cfg.adiantarPara), t);
      if (tipo === "texto" && !op.atrasada && ehReacao(t) && !ag.reacoes) {
        await enviarTexto(ctx, c, preencher(String(cfg.texto ?? ""), c));
        await patch(ctx, c, { aguardando: { ...ag, reacoes: 1 } });
        return;
      }
      if (tipo === "texto" && !op.atrasada && cfg.aceitaDuvida !== false && ehDuvidaNoMeio(t) && Number(c.campos.__duvidas ?? 0) < 5) {
        await responderDuvidaNoMeio(ctx, c, funil, texto, preencher(String(cfg.texto ?? ""), c));
        return;
      }
      if (valido) {
        if (cfg.salvarEm) {
          const chave = String(cfg.salvarEm);
          const antes = c.campos[`__adiantado_${chave}`] ? String(c.campos[chave] ?? "").trim() : "";
          const resposta = /(^|_)(para|nome)$/i.test(chave) ? limparNome(t) : t;
          const valor = juntarTexto(antes, resposta);
          const campos = { ...c.campos, [chave]: valor };
          delete campos[`__adiantado_${chave}`];
          const extra = { campos };
          if (chave === "nome") extra.nome = t;
          await patch(ctx, c, extra);
        }
        return seguir("respondeu");
      }
      if (ag.tentativas + 1 >= minutos(cfg.tentativas, 2)) return seguir("invalida");
      return repetir(cfg.msgInvalida || "Não entendi, pode responder de novo?");
    }
    case "menu": {
      const opcoes = cfg.opcoes ?? [];
      const num = texto.match(/\d+/);
      let i = num ? Number(num[0]) - 1 : -1;
      if (!(i >= 0 && i < opcoes.length)) i = opcaoDoTexto(texto, opcoes);
      if (i < 0) i = opcaoPorPalavra(texto, opcoes);
      const longoMenu = Number(cfg.maxPalavras) > 0 && texto.trim().split(/\s+/).filter(Boolean).length > Number(cfg.maxPalavras);
      if (longoMenu && cfg.adiantarPara) {
        await guardarAdiantado(ctx, c, String(cfg.adiantarPara), texto.trim());
        const segue = cfg.longoSegue === "" || cfg.longoSegue == null ? -1 : Number(cfg.longoSegue);
        if (segue >= 0 && segue < opcoes.length) {
          if (cfg.msgLongo) await enviarTexto(ctx, c, String(cfg.msgLongo));
          return seguir(`opcao_${segue}`);
        }
        if (op.atrasada) return;
        await enviarMenu(ctx, c, `Anotei isso pra usar na música 📝

${String(cfg.texto ?? "")}`, opcoes);
        return;
      }
      if (i >= 0) return seguir(`opcao_${i}`);
      if (op.atrasada) return;
      if (ehDuvidaNoMeio(texto) && Number(c.campos.__duvidas ?? 0) < 5) {
        await responderDuvidaNoMeio(ctx, c, funil, texto, String(cfg.texto ?? ""), opcoes);
        return;
      }
      if (ag.tentativas >= 1) return;
      const botoes = await ctx.envio.ehOficial?.(c);
      const lista = opcoes.map((o, k) => `*${k + 1}.* ${o}`).join("\n");
      if (botoes) {
        await enviarMenu(ctx, c, ehReacao(texto) ? "🙏 Só pra eu te mostrar o certo, toca numa opção:" : String(cfg.msgInvalida || "Toca numa das opções aqui embaixo 🙂"), opcoes);
        await patch(ctx, c, { aguardando: { ...ag, tentativas: ag.tentativas + 1 } });
        return;
      }
      return repetir(ehReacao(texto) ? `🙏 Só pra eu te mostrar o certo, me conta: é pra onde?

${lista}` : cfg.msgInvalida || `Me responde com o número da opção, tá? 🙂

${lista}`);
    }
    case "objecoes": {
      const pergunta = querInformacao(texto);
      const primeiraDoAtendente = Boolean(ag.atendente) && ag.tentativas === 0 && Boolean(ctx.ia);
      const temIA = Boolean((cfg.iaLigada || ag.atendente) && ctx.ia);
      if (!op.atrasada && await combinarDepois(ctx, c, funil, texto, cfg)) {
        await ctx.store.cancelarAgendamentos(c, ["timeout"]);
        await patch(ctx, c, { aguardando: { ...ag, tentativas: ag.tentativas + 1 } });
        return;
      }
      const palavrasHist = texto.trim().split(/\s+/).filter(Boolean).length;
      if (cfg.adiantarPara && Number(cfg.maxPalavras) > 0 && palavrasHist > Number(cfg.maxPalavras)) {
        await guardarAdiantado(ctx, c, String(cfg.adiantarPara), texto.trim());
        if (cfg.msgLongo) await enviarTexto(ctx, c, String(cfg.msgLongo));
        return seguir("comprar");
      }
      if (!primeiraDoAtendente && !negou(texto) && !pergunta && (contemAlguma(texto, palavras(cfg.palavrasCompra)) || contemAlguma(semRepeticao(texto), palavras(cfg.palavrasCompra))) && // com IA, frase longa com "quero" pode ser outra coisa ("quero a placa para tirar foto"): a IA decide
      (!temIA || pedidoCurtoDeCompra(texto)))
        return seguir("comprar");
      const obj = (cfg.objecoes ?? []).find((o) => contemAlguma(texto, palavras(o.palavras)));
      if (obj?.resposta && !ag.atendente) return repetir(obj.resposta);
      const reacao = !(ag.atendente && ctx.ia) && ehReacao(texto);
      if (op.atrasada && (reacao || normalizar(texto).length < 15)) return;
      if (reacao) {
        if (ag.reacoes) return;
        return repetir(cfg.msgReacao || "🙏🙏 Quer que eu já gere seu Pix pra você receber agora?", { reacoes: 1 });
      }
      if ((cfg.iaLigada || ag.atendente) && ctx.ia) {
        const r = await ctx.ia(c, configIAObjecoes(cfg, Boolean(ag.atendente)));
        if (!("erro" in r)) {
          await enviarRespostaIA(ctx, c, r.resposta, Boolean(ag.atendente));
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
      const aceitou2 = !negou(texto) && contemAlguma(texto, palavras(cfg.palavrasSim));
      if (n.data.tipo === "orderbump" && aceitou2 && cfg.produtoId) await patch(ctx, c, { campos: { ...c.campos, __bump: String(cfg.produtoId) } });
      return seguir(aceitou2 ? "aceitou" : "recusou");
    }
    case "esperar":
      if (ag.cancelaSeResponder) return seguir("seguir");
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
async function executarAgendamento(ctx, c, tipo, dados) {
  if (!c.funil_id && !dados.funil_id) return;
  if (tipo === "continuar") {
    if (!c.aguardando || c.aguardando.token !== dados.token || !c.robo_ativo) return;
    const funil2 = await ctx.store.funil(String(dados.funil_id ?? c.funil_id));
    if (!funil2) return;
    await patch(ctx, c, { aguardando: null });
    await executarDesde(ctx, c, funil2, String(dados.bloco), "");
    return;
  }
  if (tipo === "lembrete_amanha") {
    if (!c.robo_ativo || await ctx.store.jaComprou(c)) return;
    const nome = c.nome ? `, ${c.nome.split(" ")[0]}` : "";
    const chave = c.pix_ativo ? String(c.campos.__chave_pix_valor ?? "") : "";
    const padrao = chave ? `Bom dia${nome}! ☀️💛 Passando como a gente combinou ontem.

Se já puder, é só fazer o Pix na chave:
${chave}

Pagou, me manda o print do comprovante que eu te envio na hora! 🥰` : `Bom dia${nome}! ☀️💛 Passando como a gente combinou ontem. Quer que eu te mande o Pix agora pra você garantir o seu?`;
    const msg = typeof dados.msg === "string" && dados.msg ? preencher(dados.msg.replace("{, nome}", nome).replace("{chave}", chave), c) : padrao;
    await enviarTexto(ctx, c, msg);
    return;
  }
  if (tipo === "pix_nao_pagou" || tipo === "pix_expirou") {
    if (!c.pix_ativo || c.pix_ativo.pagamento_id !== dados.pagamento_id) return;
    const funil2 = await ctx.store.funil(c.pix_ativo.funil_id);
    if (!funil2) return;
    if (tipo === "pix_expirou") {
      await ctx.store.marcarPixExpirado(dados.pagamento_id);
      await ctx.store.cancelarAgendamentos(c);
      await patch(ctx, c, { pix_ativo: null });
      await evento(ctx, c, "pix_expirou");
    }
    if (!c.robo_ativo) return;
    if (tipo === "pix_nao_pagou" && c.campos.__amanha) return;
    if (tipo === "pix_nao_pagou" && c.campos.__chave_pix && !c.campos.__pediu_comprovante) {
      const cfgPix = no(funil2, dados.bloco)?.data.config ?? {};
      await patch(ctx, c, { campos: { ...c.campos, __pediu_comprovante: "1" } });
      await enviarTexto(ctx, c, preencher(String(cfgPix.msgComprovante || MSG_COMPROVANTE), c));
      await ctx.store.agendar(c, "pix_nao_pagou", addMin(ctx.store.agora(), minutos(cfgPix.esperarComprovanteMin, 30)), dados);
      return;
    }
    const saida2 = tipo === "pix_expirou" ? "expirou" : "nao_pagou";
    await ctx.store.registrarExecucao(c, funil2.id, dados.bloco, saida2);
    await executarDesde(ctx, c, funil2, proximo(funil2, dados.bloco, saida2), "");
    return;
  }
  const ag = c.aguardando;
  if (!ag || ag.bloco !== dados.bloco || ag.token !== dados.token || !c.funil_id) return;
  const funil = await ctx.store.funil(c.funil_id);
  if (!funil || !c.robo_ativo) return;
  const saida = tipo === "esperar" ? "seguir" : "sem_resposta";
  await ctx.store.registrarExecucao(c, funil.id, ag.bloco, saida);
  await patch(ctx, c, { aguardando: null });
  await executarDesde(ctx, c, funil, proximo(funil, ag.bloco, saida), "");
}
async function pixPago(ctx, c, pagamentoId) {
  const ativo = c.pix_ativo;
  await evento(ctx, c, ativo?.pagamento_id === pagamentoId && ativo.tipo === "upsell" ? "upsell_aceito" : "pagou");
  if (!ativo || ativo.pagamento_id !== pagamentoId) return;
  await ctx.store.cancelarAgendamentos(c);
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
  if (ativo.bump) {
    const bump = await ctx.store.produto(ativo.bump);
    if (bump) {
      await enviarTexto(ctx, c, preencher(bump.mensagem_entrega || "🎁 E aqui está o {produto} que você levou junto:", c, { produto: bump.nome, preco: brl(bump.preco_centavos) }));
      for (const s of saidasDoProduto(bump)) await enviar(ctx, c, s);
    }
  }
  await executarDesde(ctx, c, funil, proximo(funil, ativo.bloco, "pagou"), "");
}
var PALAVRAS_VAZIAS = /* @__PURE__ */ new Set(["na", "no", "em", "de", "do", "da", "pra", "para", "com", "o", "a", "os", "as", "um", "uma", "e", "ou", "meu", "minha"]);
function opcaoDoTexto(texto, opcoes) {
  const limpa2 = (x) => normalizar(x).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  const t = limpa2(texto);
  if (!t) return -1;
  const ops = opcoes.map(limpa2);
  let i = ops.findIndex((o) => o && o === t);
  if (i >= 0) return i;
  i = ops.findIndex((o) => o && ` ${t} `.includes(` ${o} `));
  if (i >= 0) return i;
  const iSim = ops.findIndex((o) => /^(sim|quero|gostei|amei)\b/.test(o));
  const iNao = ops.findIndex((o) => /^(nao|não)\b/.test(o));
  const nao = /^(nao|não|n|nop|nem)\b|\bnao gostei\b|\bnao curti\b|\bnao quero\b/.test(t);
  if (nao && iNao >= 0) return iNao;
  const sim = !nao && /^(sim|s|quero|gostei|amei|adorei|pode|claro|bora|isso|perfeito|lindo|linda|maravilhos[ao])\b/.test(t);
  if (sim && iSim >= 0) return iSim;
  return -1;
}
function opcaoPorPalavra(texto, opcoes) {
  const t = ` ${normalizar(texto).replace(/[^\p{L}\p{N}\s]/gu, " ")} `;
  const achadas = opcoes.map((o, i) => ({ i, hits: normalizar(o).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length >= 4 && !PALAVRAS_VAZIAS.has(w)).filter((w) => t.includes(` ${w} `) || t.includes(` ${w.slice(0, -1)} `)).length })).filter((x) => x.hits > 0).sort((a, b) => b.hits - a.hits);
  return achadas.length && (achadas.length === 1 || achadas[0].hits > achadas[1].hits) ? achadas[0].i : -1;
}
function configIAObjecoes(cfg, atendente = false) {
  const base2 = cfg.iaInstrucoes || "Você é a pessoa que vende este produto no WhatsApp: simpática, acolhedora e direta.";
  if (atendente) {
    return {
      estilo: "whatsapp",
      instrucoes: [
        base2,
        'Você é especialista em vendas pelo WhatsApp e em conversão: seu trabalho é levar o cliente do "oi" até o Pix pago, com carinho, sem enrolar e sem ser chato.',
        'Você atende este cliente desde a primeira mensagem (ele veio do anúncio). A primeira mensagem dele costuma ser automática do anúncio (ex.: "Quero o caderno fácil", "Olá"): NÃO trate como compra.',
        "ROTEIRO (cada etapa é UMA resposta sua; o produto é barato, então o preço tem de aparecer cedo):",
        "1) Primeira resposta: cumprimente com carinho, no tom das instruções do vendedor, e faça UMA pergunta curta que ajude a entender para que/para quem a pessoa quer o produto (pense no que faz sentido para ESTE produto). Ainda sem preço.",
        '2) Quando ela responder, numa resposta só: conecte com o que ela disse em 1 frase, mostre o produto numa lista curta com ✅ (só o que está nas INFORMAÇÕES DO PRODUTO), dê o PREÇO e como recebe (de acordo com as informações), e TERMINE com a pergunta de fechamento, por exemplo: "Quer que eu já gere o seu Pix pra você receber agora? 😊".',
        "3) Se a pessoa disser que quer (sim, quero, pode, manda, bora…), isso é a compra: confirme em poucas palavras.",
        'REGRA DE OURO: toda resposta sua termina com uma pergunta que leva para a próxima etapa. Depois que o preço já apareceu, termine com a pergunta de fechamento (varie as palavras: "Posso gerar o seu Pix?", "Vamos garantir o seu?", "Te mando o Pix agora?"). Nunca termine uma resposta só informando, sem pergunta.',
        "Se o cliente pular etapas (perguntar o preço, pedir o Pix, fazer uma pergunta), responda o que ele perguntou em 1 ou 2 frases e já feche com a pergunta da etapa seguinte. Pediu o preço logo de cara? Dê o preço, diga o que vem no produto em 1 linha e feche.",
        "Objeções: acolha em 1 frase, responda com um benefício real do produto (o que está nas informações: por exemplo, quanto rende, para quem serve, como é fácil de usar, que chega na hora) e feche de novo com uma pergunta leve. Se ele disser que está sem dinheiro agora, acolha, diga que fica guardado pra quando puder e pergunte se pode te chamar depois; nesse caso não peça o Pix na mesma mensagem.",
        "Se ele recusar claramente (não quero, agora não), agradeça com carinho e não insista na mesma conversa.",
        'Mensagens curtas, linguagem simples e acolhedora, no máximo 1 ou 2 emojis por mensagem. Não invente nada que não esteja nas INFORMAÇÕES DO PRODUTO: use SÓ o preço escrito lá (nunca crie preço riscado, "de/por", desconto ou promoção que não esteja escrito), nem bônus, reembolso ou prazos.'
      ].join("\n"),
      conhecimento: cfg.iaConhecimento || "",
      objetivo: 'o cliente dizer claramente que quer comprar (ex.: "sim", "quero", "pode mandar", "combinado") depois de conhecer o produto. Pergunta, dúvida, comentário ou informação sobre ele NUNCA é aceite: nesses casos responda e continue a conversa, com concluido false'
    };
  }
  return {
    instrucoes: [
      base2,
      "Você está no meio da venda: o cliente já viu o produto e o preço. Responda exatamente o que ele disse, com naturalidade.",
      "Se fizer sentido, termine com uma pergunta curta convidando a gerar o Pix (sem repetir a mesma frase de antes).",
      "Se o cliente só comentou algo (um plano, uma ideia), valide e conecte com o produto."
    ].join("\n"),
    conhecimento: cfg.iaConhecimento || "",
    objetivo: 'o cliente dizer claramente que quer (ex.: "sim", "quero", "pode mandar", "combinado"). Pergunta, dúvida, comentário ou informação sobre ele NUNCA é aceite: nesses casos responda e pergunte se ele quer, com concluido false'
  };
}
var RE_DEPOIS = /\b(amanha|dia do pagamento|quando (eu )?receber|depois do pagamento|semana que vem|segunda|terca|quarta|quinta|sexta|sabado|domingo|fim do mes|mes que vem|no dia \d+)\b/;
function adiaPagamento(texto) {
  const t = normalizar(texto);
  if (/\bhoje\b/.test(t) && /\bnao\b/.test(t) && !/nao (quero|tenho interesse)/.test(t)) return true;
  if (!RE_DEPOIS.test(t)) return false;
  return !/\?\s*$/.test(texto.trim()) || /so (tenho|consigo|posso)|nao (tenho|consigo|posso)|sem dinheiro|pagar/.test(t);
}
function amanhaNove(agora) {
  const br = new Date(agora.getTime() - 3 * 36e5);
  return new Date(Date.UTC(br.getUTCFullYear(), br.getUTCMonth(), br.getUTCDate() + 1, 12, 0, 0));
}
async function combinarDepois(ctx, c, funil, texto, cfg) {
  if (!adiaPagamento(texto) || c.campos.__amanha) return false;
  const agora = ctx.store.agora();
  const nove = amanhaNove(agora);
  const limite = new Date(agora.getTime() + 23 * 36e5);
  const quando = nove > limite ? limite : nove;
  await patch(ctx, c, { campos: { ...c.campos, __amanha: quando.toISOString() } });
  const msg = String(cfg.msgAmanha || "Combinado{, nome}! 💛 Sem problema nenhum. Amanhã de manhã eu te chamo aqui pra você garantir o seu, tá bom? O valor continua o mesmo 😊");
  await enviarTexto(ctx, c, preencher(msg.replace("{, nome}", c.nome ? `, ${c.nome.split(" ")[0]}` : ""), c));
  await ctx.store.agendar(c, "lembrete_amanha", quando, { funil_id: funil.id, msg: cfg.msgLembreteAmanha ?? null });
  return true;
}
function limparNome(t) {
  let s = t.trim().replace(/[.!…]+$/, "").trim();
  s = s.replace(/^(o|a)?\s*nome\s+(dela|dele|da pessoa|do|da)?\s*(é|e|eh)\s+/i, "");
  s = s.replace(/^(ela|ele)?\s*se\s+chama\s+/i, "");
  s = s.replace(/^(eu\s+)?sou\s+(o|a)?\s*/i, "");
  s = s.replace(/^(é|e|eh)\s+(o|a)\s+/i, "");
  s = s.split(/\s*,?\s+e\s+(o\s+)?meu\s+nome\b|\s*,\s*(meu nome|eu sou|sou)\b/i)[0];
  s = s.trim().replace(/[,;]+$/, "").trim();
  return s.length >= 2 ? s : t.trim();
}
async function guardarPendente(ctx, c, texto) {
  const t = texto.trim();
  if (!t || ehReacao(t) || /^\[(figurinha)\]$/.test(t)) return;
  let lista = [];
  try {
    lista = JSON.parse(String(c.campos.__pendentes ?? "[]"));
  } catch {
    lista = [];
  }
  if (lista.some((x) => x.t === t)) return;
  lista.push({ t: t.slice(0, 1500), em: ctx.store.agora().toISOString() });
  await patch(ctx, c, { campos: { ...c.campos, __pendentes: JSON.stringify(lista.slice(-5)) } });
}
async function usarPendentes(ctx, c, funil, n, espera) {
  if (!c.campos.__pendentes) return;
  let lista = [];
  try {
    lista = JSON.parse(String(c.campos.__pendentes));
  } catch {
    lista = [];
  }
  const campos = { ...c.campos };
  delete campos.__pendentes;
  await patch(ctx, c, { campos });
  const limite = ctx.store.agora().getTime() - 30 * 6e4;
  const textos = lista.filter((x) => new Date(x.em).getTime() >= limite).map((x) => x.t).filter((x) => !/^\[(imagem|arquivo)\]$/.test(x));
  if (!textos.length) return;
  const junto = textos.join("\n");
  if (espera.tipo === "objecoes" || espera.tipo === "menu") {
    await receberMensagem(ctx, c, async () => funil, junto);
    return;
  }
  const adiantar = String(n.data.config?.adiantarPara ?? "");
  if (adiantar && junto.split(/\s+/).length >= 4) await guardarAdiantado(ctx, c, adiantar, junto);
}
async function guardarAdiantado(ctx, c, campo2, texto) {
  const atual = String(c.campos[campo2] ?? "").trim();
  const novo = juntarTexto(atual, texto);
  if (novo === atual) return;
  await patch(ctx, c, { campos: { ...c.campos, [campo2]: novo, [`__adiantado_${campo2}`]: "1" } });
}
function juntarTexto(antes, novo) {
  const a = antes.trim();
  const n = novo.trim();
  if (!a) return n;
  if (!n || a.includes(n)) return a;
  const chave = (x) => normalizar(x).replace(/\s+/g, " ").slice(0, 40);
  const partes = a.split(/\n{2,}/);
  const i = partes.findIndex((p) => chave(p) === chave(n) || chave(n).startsWith(chave(p).slice(0, 25)));
  if (i >= 0) {
    partes[i] = n.length >= partes[i].length ? n : partes[i];
    return partes.join("\n\n");
  }
  return `${a}

${n}`;
}
function ehDuvidaNoMeio(texto) {
  const t = normalizar(texto);
  if (t.split(/\s+/).filter(Boolean).length > 25) return false;
  if (querInformacao(texto)) return true;
  return /\b(golpe|confiavel|confiar|seguro|garantia|vou pensar|pensar melhor|depois eu vejo|depois vejo|ta caro|muito caro|caro demais|nao sei se)\b/.test(t);
}
async function responderDuvidaNoMeio(ctx, c, funil, texto, retomar, opcoes) {
  const usos = Number(c.campos.__duvidas ?? 0);
  await patch(ctx, c, { campos: { ...c.campos, __duvidas: String(usos + 1) } });
  const obj = funil.grafo.nodes.find((n) => n.data.tipo === "objecoes")?.data.config ?? {};
  let respondeu = false;
  const pronta = (obj.objecoes ?? []).find((o) => contemAlguma(texto, palavras(o.palavras)))?.resposta;
  if (pronta) {
    await enviarTexto(ctx, c, preencher(pronta.replace(/\s*(Posso (gerar|te mandar)[^?]*\?)\s*$/i, ""), c));
    respondeu = true;
  } else if (obj.iaLigada && ctx.ia) {
    const r = await ctx.ia(c, {
      instrucoes: [
        obj.iaInstrucoes || "Você é a pessoa que atende este produto no WhatsApp: simpática, acolhedora e direta.",
        "MOMENTO: você está no meio do atendimento, coletando as informações do pedido. O cliente AINDA NÃO pediu para pagar.",
        "Responda SÓ a dúvida ou objeção dele, com sinceridade, em 1 a 3 frases curtas. Não invente nada fora das INFORMAÇÕES DO PRODUTO.",
        "PROIBIDO: oferecer Pix, falar em pagamento, gerar Pix, mandar chave ou pedir comprovante. Não termine com pergunta: a próxima pergunta do atendimento é enviada logo depois."
      ].join("\n"),
      conhecimento: obj.iaConhecimento || "",
      objetivo: "tirar a dúvida do cliente para ele continuar o pedido"
    });
    if (!("erro" in r)) {
      await enviarRespostaIA(ctx, c, r.resposta, false);
      respondeu = true;
    } else ctx.log?.(`IA (dúvida no meio) falhou: ${r.erro}`);
  }
  if (!respondeu) await enviarTexto(ctx, c, "Boa pergunta! 😊 Já te explico tudo direitinho por aqui.");
  if (opcoes?.length) await enviarMenu(ctx, c, `Pra gente continuar 👇
${retomar}`, opcoes);
  else if (retomar.trim()) await enviarTexto(ctx, c, `Pra gente continuar 👇
${retomar}`);
}
async function guardarAjusteMusica(ctx, c, texto) {
  const t = texto.trim();
  if (!c.campos.musica_previa || /^\[/.test(t) || t.split(/\s+/).filter(Boolean).length < 6) return;
  const antes = String(c.campos.m1_ajuste ?? "");
  if (antes.includes(t)) return;
  await patch(ctx, c, { campos: { ...c.campos, m1_ajuste: `${antes}${antes ? "\n" : ""}${t}`.slice(-3e3) } });
}
async function avisarSemResposta(ctx, c, texto, onde) {
  const ultimo = Number(c.campos.__aviso_sem_resp ?? 0);
  if (Date.now() - ultimo < 20 * 6e4) return;
  await patch(ctx, c, { campos: { ...c.campos, __aviso_sem_resp: String(Date.now()) } });
  await ctx.store.avisarDono(c, `💬 ${c.nome ?? c.telefone} precisa de você (${onde}): “${texto.slice(0, 300)}”. Responda em Conversas.`);
}
async function mensagemPosVenda(ctx, c, texto) {
  if (ehReacao(texto)) return;
  const hoje = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  if (c.campos.__pos_venda_dia !== hoje && !/^\[(figurinha)\]$/.test(texto.trim())) {
    await patch(ctx, c, { campos: { ...c.campos, __pos_venda_dia: hoje } });
    await enviarTexto(ctx, c, "Recebi sua mensagem! 💛 Já vou ver isso pessoalmente e te respondo aqui rapidinho 🙏");
  }
  await avisarSemResposta(ctx, c, texto, "já comprou e mandou mensagem depois da entrega");
}
var NAO_GOSTOU = /n[aã]o\s+(gostei|curti|amei|ficou\s+(bo[am]|legal|bonit[ao])|era\s+(isso|assim)|é\s+(isso|o\s+que)|combin)|ficou\s+(ruim|feio|estranh)|n[aã]o\s+me\s+agradou|detestei|odiei|horr[ií]vel|n[aã]o\s+parece|muda(r)?\s+(o\s+)?(estilo|ritmo|voz)|outra\s+(vers[aã]o|pr[eé]via|m[uú]sica)|refaz|fazer\s+de\s+novo/i;
var MAX_REFAZER = 2;
async function naoGostouDaPrevia(ctx, c, funil, texto) {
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
  if (!esperando && palavrasT < 7) {
    await patch(ctx, c, { campos: { ...c.campos, __refazer_pedir: "1" } });
    await enviarTexto(ctx, c, "Poxa, obrigado por falar! 🙏 Me conta o que você quer diferente: o ritmo, a voz, ou alguma parte da história que faltou? Aí eu faço *outra prévia* pra você 💛");
    return true;
  }
  if (esperando && palavrasT < 2) return false;
  const no2 = funil.grafo.nodes.find((n) => /acao=previa/.test(String(n.data.config?.url ?? "")));
  if (!no2) return false;
  let depois = "";
  try {
    depois = String(JSON.parse(String(no2.data.config?.corpo ?? "{}")).depois ?? "");
  } catch (_) {
  }
  await patch(ctx, c, { campos: { ...c.campos, __refazer_pedir: "", __refazer_qtd: String(feitos + 1), m1_ajuste: t.slice(0, 1500) } });
  await enviarTexto(ctx, c, "Perfeito, anotei! ✍️ Já estou fazendo outra prévia do jeitinho que você pediu. Em poucos minutos chega aqui 🎶");
  try {
    const r = await fetch(preencher(String(no2.data.config?.url), c), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ telefone: c.telefone, depois, refazer: true })
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  } catch (e) {
    await ctx.store.avisarDono(c, `⚠️ Não consegui gerar a nova prévia de ${c.nome ?? c.telefone}: ${e.message}`);
  }
  return true;
}
async function duvidaComPixAberto(ctx, c, funil, texto) {
  if (ehReacao(texto)) return;
  const cfgObj = funil.grafo.nodes.find((n) => n.data.tipo === "objecoes")?.data.config ?? {};
  if (await combinarDepois(ctx, c, funil, texto, cfgObj)) return;
  if (await naoGostouDaPrevia(ctx, c, funil, texto)) return;
  await guardarAjusteMusica(ctx, c, texto);
  const usos = Number(c.campos.__ia_pix ?? 0);
  if (usos >= 6) {
    if (!c.campos.__ia_pix_aviso) {
      await patch(ctx, c, { campos: { ...c.campos, __ia_pix_aviso: "1" } });
      await enviarTexto(ctx, c, "Recebi tudinho! 🙏 Vou ver isso pessoalmente e já te respondo aqui 💛");
    }
    await avisarSemResposta(ctx, c, texto, "com Pix aberto (a IA já respondeu 6 vezes)");
    return;
  }
  await patch(ctx, c, { campos: { ...c.campos, __ia_pix: String(usos + 1) } });
  const obj = funil.grafo.nodes.find((n) => n.data.tipo === "objecoes")?.data.config ?? {};
  const resposta = (obj.objecoes ?? []).find((o) => contemAlguma(texto, palavras(o.palavras)))?.resposta;
  if (resposta) {
    await enviarTexto(ctx, c, resposta.replace(/\s*Posso gerar seu Pix\??/i, " Seu Pix está aqui em cima 👆"));
    return;
  }
  if (obj.iaLigada && ctx.ia) {
    const base2 = configIAObjecoes(obj);
    const r = await ctx.ia(c, {
      ...base2,
      instrucoes: obj.contraEntrega ? `${base2.instrucoes}
CONTRA ENTREGA: o cliente JÁ RECEBEU o produto aqui na conversa e combinou de pagar depois de conferir. O Pix JÁ FOI ENVIADO e está acima (código copia e cola). Não diga que vai gerar outro nem que o produto vai chegar. Responda a dúvida com gentileza e lembre do combinado: é só copiar o código do Pix aí em cima e pagar agora, leva 1 minutinho. NUNCA dê prazo nem diga "quando puder", "sem pressa" ou que o Pix vale por dias: incentive a pagar agora, com carinho e sem ser agressivo. Se disser que já pagou, agradeça e diga que a confirmação é automática.` : c.campos.__chave_pix ? `${base2.instrucoes}
A CHAVE Pix (e-mail) JÁ FOI ENVIADA e está acima na conversa. Não diga que vai gerar outra e não chame de "código". Responda a dúvida e, se fizer sentido, lembre que é só copiar a chave Pix aí em cima, pagar no app do banco e mandar o print do comprovante aqui.` : `${base2.instrucoes}
O Pix JÁ FOI ENVIADO e está acima na conversa (código copia e cola). Não diga que vai gerar outro. Responda a dúvida e, se fizer sentido, lembre que é só copiar o código do Pix aí em cima e que o produto chega sozinho assim que o pagamento cair. Se disser que já pagou, diga que a confirmação é automática e chega em instantes.`,
      objetivo: "tirar a dúvida e o cliente pagar o Pix que já está na conversa"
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
      obj.contraEntrega ? "O Pix está aqui em cima 👆 É só copiar o código e colar no app do banco, leva 1 minutinho. Consegue fazer agora? 🙏" : c.campos.__chave_pix ? "A chave Pix está aqui em cima 👆 É só copiar, pagar no app do banco e me mandar o print do comprovante 🙌" : "Seu Pix está aqui em cima 👆 É só copiar o código e colar no app do banco. Assim que cair, te mando tudo na hora 🙌"
    );
}

// supabase/functions/motor/gateway.ts
var BASE = { producao: "https://api.pagseguro.com", sandbox: "https://sandbox.api.pagseguro.com" };
async function configGateway(db2, donoId) {
  const { data } = await db2.from("gateway_config").select("gateway, token, ambiente, segredo_webhook, acesso_token, acesso_expira, chave_pix").eq("dono_id", donoId).maybeSingle();
  return data ?? null;
}
function urlAviso(donoId, segredo) {
  return `${Deno.env.get("SUPABASE_URL")}/functions/v1/motor/pagbank?d=${donoId}&s=${segredo}`;
}
async function chamar(cfg, metodo, caminho, corpo) {
  const r = await fetch(`${BASE[cfg.ambiente]}${caminho}`, {
    method: metodo,
    headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json", accept: "application/json" },
    body: corpo ? JSON.stringify(corpo) : void 0,
    signal: AbortSignal.timeout(2e4)
  });
  const texto = await r.text();
  let j = {};
  try {
    j = JSON.parse(texto);
  } catch {
  }
  if (!r.ok) {
    const msg = (j.error_messages?.map((e) => [e.code, e.parameter_name, e.description].filter(Boolean).join(": ")).join("; ") || texto.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).slice(0, 220);
    let explicacao = msg || "sem detalhes";
    if (r.status === 401) explicacao = `token inválido para o ambiente ${cfg.ambiente === "sandbox" ? "Sandbox" : "Produção"} (${msg || "UNAUTHORIZED"})`;
    else if (r.status === 403 && /whitelist|allowlist|access_denied|não autorizad/i.test(msg)) explicacao = `sua conta ainda não está liberada para gerar Pix pela API (${msg})`;
    const erro = new Error(`PagBank recusou (${r.status}): ${explicacao}`);
    erro.parametros = (j.error_messages ?? []).map((e) => e.parameter_name ?? "").join(",");
    throw erro;
  }
  return j;
}
function telefoneBR(tel) {
  const d = (tel ?? "").replace(/\D/g, "");
  const m = d.match(/^55(\d{2})(\d{8,9})$/);
  return m ? [{ country: "55", area: m[1], number: m[2], type: "MOBILE" }] : void 0;
}
async function criarPixPagBank(cfg, donoId, p) {
  const expira = new Date(Date.now() + Math.max(5, Math.min(p.expiraMin, 60 * 24 * 7)) * 6e4);
  const base2 = {
    reference_id: p.referencia,
    items: [{ reference_id: p.referencia.slice(0, 64), name: (p.descricao || "Produto").slice(0, 64), quantity: 1, unit_amount: p.valorCentavos }],
    qr_codes: [{ amount: { value: p.valorCentavos }, expiration_date: expira.toISOString().replace(/\.\d{3}Z$/, "Z") }],
    notification_urls: [urlAviso(donoId, cfg.segredo_webhook)]
  };
  const cliente = { name: (p.nome || "Cliente").replace(/[^\p{L}\p{N} .'-]/gu, "").trim().slice(0, 60) || "Cliente", phones: p.telefone ? telefoneBR(p.telefone) : void 0 };
  let r;
  try {
    r = await chamar(cfg, "POST", "/orders", { ...base2, customer: cliente });
  } catch (e) {
    if (!/customer/i.test(`${e.message} ${e.parametros ?? ""}`)) throw e;
    r = await chamar(cfg, "POST", "/orders", base2);
  }
  const qr = r.qr_codes?.[0];
  if (!qr?.text || !r.id) throw new Error("o PagBank não devolveu o código Pix (confira se sua conta tem uma chave Pix cadastrada)");
  return { pedidoId: r.id, copiaCola: qr.text, qrPng: qr.links?.find((l) => l.rel === "QRCODE.PNG")?.href ?? null };
}
async function pedidoPago(cfg, pedidoId) {
  const r = await chamar(cfg, "GET", `/orders/${encodeURIComponent(pedidoId)}`);
  return { pago: (r.charges ?? []).some((c) => c.status === "PAID"), referencia: r.reference_id ?? null };
}
var LP_API = "https://api.livepix.gg";
var LP_TOKEN = "https://oauth.livepix.gg/oauth2/token";
var LP_ESCOPOS = ["payments:read payments:write webhooks", "payments:read payments:write", ""];
function credenciaisLivePix(cfg) {
  const i = cfg.token.indexOf(":");
  return { id: cfg.token.slice(0, i), segredo: cfg.token.slice(i + 1) };
}
function erroLivePix(status, texto) {
  let j = {};
  try {
    j = JSON.parse(texto);
  } catch {
  }
  const msg = (j.error_description || j.message || j.error || texto.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() || "sem detalhes").slice(0, 220);
  if (status === 401 || /invalid_client/i.test(msg)) return new Error(`LivePix recusou (${status}): Client ID ou Client Secret errado (${msg})`);
  if (status === 403) return new Error(`LivePix recusou (403): a aplicação não tem permissão para pagamentos — marque as permissões de pagamentos e webhooks na aplicação (${msg})`);
  if (status === 429) return new Error("LivePix pediu para esperar (muitas chamadas seguidas). Tente de novo em 1 minuto.");
  return new Error(`LivePix recusou (${status}): ${msg}`);
}
async function tokenLivePix(db2, donoId, cfg, renovar = false) {
  if (!renovar && cfg.acesso_token && cfg.acesso_expira && new Date(cfg.acesso_expira).getTime() > Date.now() + 12e4) return cfg.acesso_token;
  const { id, segredo } = credenciaisLivePix(cfg);
  let ultimo = null;
  for (const escopo of LP_ESCOPOS) {
    const corpo = new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: segredo });
    if (escopo) corpo.set("scope", escopo);
    const r = await fetch(LP_TOKEN, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: corpo, signal: AbortSignal.timeout(2e4) });
    const texto = await r.text();
    if (r.ok) {
      const j = JSON.parse(texto);
      cfg.acesso_token = j.access_token;
      cfg.acesso_expira = new Date(Date.now() + (j.expires_in ?? 3600) * 1e3).toISOString();
      await db2.from("gateway_config").update({ acesso_token: cfg.acesso_token, acesso_expira: cfg.acesso_expira }).eq("dono_id", donoId).eq("gateway", "livepix");
      return j.access_token;
    }
    ultimo = erroLivePix(r.status, texto);
    if (!/scope/i.test(texto)) break;
  }
  throw ultimo ?? new Error("LivePix não devolveu o token");
}
async function livePix(db2, donoId, cfg, metodo, caminho, corpo) {
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const token2 = await tokenLivePix(db2, donoId, cfg, tentativa > 0);
    const r = await fetch(`${LP_API}${caminho}`, {
      method: metodo,
      headers: { authorization: `Bearer ${token2}`, "content-type": "application/json", accept: "application/json" },
      body: corpo ? JSON.stringify(corpo) : void 0,
      signal: AbortSignal.timeout(2e4)
    });
    const texto = await r.text();
    if (r.status === 401 && tentativa === 0) continue;
    if (!r.ok) throw erroLivePix(r.status, texto);
    return texto ? JSON.parse(texto) : {};
  }
  throw new Error("LivePix recusou o token");
}
function urlRetornoLivePix(donoId, segredo, pagamentoId) {
  return `${Deno.env.get("SUPABASE_URL")}/functions/v1/motor/livepix-volta?d=${donoId}&s=${segredo}&p=${pagamentoId}`;
}
function urlAvisoLivePix(donoId, segredo) {
  return `${Deno.env.get("SUPABASE_URL")}/functions/v1/motor/livepix?d=${donoId}&s=${segredo}`;
}
async function criarCobrancaLivePix(db2, cfg, donoId, p) {
  const r = await livePix(db2, donoId, cfg, "POST", "/v2/payments", {
    amount: p.valorCentavos,
    currency: "BRL",
    redirectUrl: urlRetornoLivePix(donoId, cfg.segredo_webhook, p.pagamentoId)
  });
  const ref = r.data?.reference;
  const link = r.data?.redirectUrl;
  if (!ref || !link) throw new Error("a LivePix não devolveu o link de pagamento");
  return { referencia: ref, link };
}
async function cobrancaLivePixPaga(db2, cfg, donoId, referencia2, valorCentavos) {
  const r = await livePix(db2, donoId, cfg, "GET", `/v2/payments?reference=${encodeURIComponent(referencia2)}&limit=10`);
  const lista = Array.isArray(r.data) ? r.data : r.data ? [r.data] : [];
  return lista.some((x) => x.reference === referencia2 && (x.currency ?? "BRL") === "BRL" && Number(x.amount ?? 0) >= valorCentavos);
}
async function pagamentoLivePix(db2, cfg, donoId, id) {
  const r = await livePix(db2, donoId, cfg, "GET", `/v2/payments/${encodeURIComponent(id)}`);
  return r.data ?? null;
}
async function registrarAvisoLivePix(db2, cfg, donoId) {
  const url = urlAvisoLivePix(donoId, cfg.segredo_webhook);
  const lista = await livePix(db2, donoId, cfg, "GET", "/v2/webhooks");
  if ((lista.data ?? []).some((w) => w.url === url)) return;
  for (const w of lista.data ?? []) if (w.url.includes("/functions/v1/motor/livepix")) await livePix(db2, donoId, cfg, "DELETE", `/v2/webhooks/${w.id}`).catch(() => null);
  await livePix(db2, donoId, cfg, "POST", "/v2/webhooks", { url });
}
var ASAAS = { producao: "https://api.asaas.com/v3", sandbox: "https://api-sandbox.asaas.com/v3" };
async function asaas(cfg, metodo, caminho, corpo) {
  const r = await fetch(`${ASAAS[cfg.ambiente]}${caminho}`, {
    method: metodo,
    headers: { access_token: cfg.token, "content-type": "application/json", accept: "application/json", "user-agent": "XClozr" },
    body: corpo ? JSON.stringify(corpo) : void 0,
    signal: AbortSignal.timeout(2e4)
  });
  const texto = await r.text();
  let j = {};
  try {
    j = JSON.parse(texto);
  } catch {
  }
  if (!r.ok) {
    const msg = (j.errors?.map((e) => e.description || e.code).join("; ") || texto.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() || "sem detalhes").slice(0, 220);
    if (r.status === 401) throw new Error(`Asaas recusou (401): chave de API inválida para o ambiente ${cfg.ambiente === "sandbox" ? "Sandbox" : "Produção"} (${msg})`);
    throw new Error(`Asaas recusou (${r.status}): ${msg}`);
  }
  return j;
}
async function chavePixAsaas(cfg) {
  const r = await asaas(cfg, "GET", "/pix/addressKeys?status=ACTIVE&limit=10");
  return r.data?.find((k) => k.key)?.key ?? null;
}
async function criarPixAsaas(cfg, p) {
  if (!cfg.chave_pix) throw new Error("nenhuma chave Pix ativa na conta Asaas (cadastre uma no app Asaas → Pix → Minhas chaves e conecte de novo)");
  const r = await asaas(cfg, "POST", "/pix/qrCodes/static", {
    addressKey: cfg.chave_pix,
    description: (p.descricao || "Produto").slice(0, 37),
    value: Math.round(p.valorCentavos) / 100,
    format: "ALL",
    // código copia e cola + imagem do QR Code
    expirationSeconds: Math.max(300, Math.min(p.expiraMin, 60 * 24 * 7) * 60),
    allowsMultiplePayments: false,
    externalReference: p.pagamentoId
  });
  if (!r.id || !r.payload) throw new Error("o Asaas não devolveu o código Pix");
  return { qrId: r.id, copiaCola: r.payload, qrBase64: r.encodedImage ?? null };
}
async function pixAsaasPago(cfg, qrId, valorCentavos) {
  const r = await asaas(cfg, "GET", `/payments?pixQrCodeId=${encodeURIComponent(qrId)}&limit=10`);
  return (r.data ?? []).some((c) => ["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"].includes(String(c.status)) && Math.round(Number(c.value ?? 0) * 100) >= valorCentavos);
}
async function pixRecebidosAsaas(cfg, de, ate) {
  const todos = [];
  for (let offset = 0; offset < 500; offset += 100) {
    const r = await asaas(cfg, "GET", `/payments?billingType=PIX&paymentDate%5Bge%5D=${de}&paymentDate%5Ble%5D=${ate}&limit=100&offset=${offset}`);
    todos.push(...r.data ?? []);
    if (!r.hasMore) break;
  }
  return todos.filter((p) => ["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"].includes(String(p.status)));
}
async function nomeClienteAsaas(cfg, clienteId) {
  const r = await asaas(cfg, "GET", `/customers/${encodeURIComponent(clienteId)}`);
  return r.name ?? "";
}
function urlAvisoAsaas(donoId, segredo) {
  return `${Deno.env.get("SUPABASE_URL")}/functions/v1/motor/asaas?d=${donoId}&s=${segredo}`;
}
async function registrarAvisoAsaas(cfg, donoId, email) {
  const url = urlAvisoAsaas(donoId, cfg.segredo_webhook);
  const lista = await asaas(cfg, "GET", "/webhooks?limit=100");
  if ((lista.data ?? []).some((w) => w.url === url)) return;
  for (const w of lista.data ?? []) if (w.url.includes("/functions/v1/motor/asaas")) await asaas(cfg, "DELETE", `/webhooks/${w.id}`).catch(() => null);
  await asaas(cfg, "POST", "/webhooks", {
    name: "XClozr - robô de vendas",
    url,
    email,
    enabled: true,
    interrupted: false,
    sendType: "SEQUENTIALLY",
    events: ["PAYMENT_RECEIVED", "PAYMENT_CONFIRMED"]
  });
}
async function rotaGateway(db2, donoId, corpo) {
  const acao = String(corpo.acao ?? "status");
  if (acao === "status") {
    const { data } = await db2.from("gateway_config").select("gateway, ambiente, ok, erro, atualizado_em").eq("dono_id", donoId).maybeSingle();
    return { conectado: Boolean(data), ...data ?? {} };
  }
  if (acao === "remover") {
    await db2.from("gateway_config").delete().eq("dono_id", donoId);
    return { ok: true };
  }
  if (acao === "conectar") {
    const qual = corpo.gateway === "livepix" ? "livepix" : corpo.gateway === "asaas" ? "asaas" : "pagbank";
    let aviso = null;
    const { data: atual } = await db2.from("gateway_config").select("segredo_webhook").eq("dono_id", donoId).maybeSingle();
    const segredo = atual?.segredo_webhook ?? crypto.randomUUID().replaceAll("-", "");
    let cfg;
    if (qual === "asaas") {
      const token2 = String(corpo.token ?? "").trim();
      const ambiente = corpo.ambiente === "sandbox" ? "sandbox" : "producao";
      if (token2.length < 20) return { erro: "Cole a chave de API do Asaas." };
      cfg = { gateway: "asaas", token: token2, ambiente, segredo_webhook: segredo };
      try {
        cfg.chave_pix = await chavePixAsaas(cfg);
        if (!cfg.chave_pix) return { erro: "Não funcionou: sua conta Asaas não tem chave Pix ativa. Cadastre uma (app Asaas → Pix → Minhas chaves) e tente de novo." };
        const t = await criarPixAsaas(cfg, { pagamentoId: "teste-xclozr", descricao: "Teste XClozr", valorCentavos: 100, expiraMin: 5 });
        await asaas(cfg, "DELETE", `/pix/qrCodes/static/${t.qrId}`).catch(() => null);
      } catch (e) {
        return { erro: `Não funcionou: ${e.message}` };
      }
      try {
        const { data: u } = await db2.auth.admin.getUserById(donoId);
        await registrarAvisoAsaas(cfg, donoId, u?.user?.email ?? "contato@xclozr.app");
      } catch (e) {
        aviso = `Conectado! Só não consegui cadastrar o aviso automático (${e.message}); o robô confere os pagamentos a cada minuto.`;
      }
    } else if (qual === "livepix") {
      const id = String(corpo.client_id ?? "").trim();
      const sec = String(corpo.client_secret ?? "").trim();
      if (id.length < 8 || sec.length < 8) return { erro: "Cole o Client ID e o Client Secret da aplicação LivePix." };
      cfg = { gateway: "livepix", token: `${id}:${sec}`, ambiente: "producao", segredo_webhook: segredo };
      try {
        await criarCobrancaLivePix(db2, cfg, donoId, { pagamentoId: "teste", valorCentavos: 100 });
        await registrarAvisoLivePix(db2, cfg, donoId);
      } catch (e) {
        return { erro: `Não funcionou: ${e.message}` };
      }
    } else {
      const token2 = String(corpo.token ?? "").trim();
      const ambiente = corpo.ambiente === "sandbox" ? "sandbox" : "producao";
      if (token2.length < 20) return { erro: "Cole o token do PagBank." };
      cfg = { gateway: "pagbank", token: token2, ambiente, segredo_webhook: segredo };
      try {
        await criarPixPagBank(cfg, donoId, { referencia: `teste-${Date.now()}`, descricao: "Teste de conexão XClozr", valorCentavos: 100, expiraMin: 5 });
      } catch (e) {
        return { erro: `Não funcionou: ${e.message}` };
      }
    }
    const { error } = await db2.from("gateway_config").upsert({
      dono_id: donoId,
      gateway: cfg.gateway,
      token: cfg.token,
      ambiente: cfg.ambiente,
      segredo_webhook: segredo,
      acesso_token: cfg.acesso_token ?? null,
      acesso_expira: cfg.acesso_expira ?? null,
      chave_pix: cfg.chave_pix ?? null,
      ok: true,
      erro: null,
      atualizado_em: (/* @__PURE__ */ new Date()).toISOString()
    });
    if (error) return { erro: "Funcionou, mas não consegui salvar. Tente de novo." };
    await db2.from("configuracoes").upsert({ dono_id: donoId, gateway: cfg.gateway });
    return aviso ? { ok: true, aviso } : { ok: true };
  }
  return { erro: "ação desconhecida" };
}

// supabase/functions/motor/store.ts
var CAMPOS_CONTATO = "id, dono_id, telefone, nome, funil_id, bloco_atual, aguardando, pix_ativo, finalizado, ja_respondeu, robo_ativo, campos, etiquetas, kanban_coluna_id, simulacao, numero_id, meta_ad_id, anuncio:anuncios(codigo_rastreio)";
function linhaParaContato(l) {
  const an = Array.isArray(l.anuncio) ? l.anuncio[0] : l.anuncio;
  return {
    id: l.id,
    dono_id: l.dono_id,
    telefone: l.telefone,
    nome: l.nome,
    funil_id: l.funil_id,
    bloco_atual: l.bloco_atual,
    aguardando: l.aguardando,
    pix_ativo: l.pix_ativo,
    finalizado: l.finalizado,
    ja_respondeu: l.ja_respondeu,
    robo_ativo: l.robo_ativo,
    campos: l.campos ?? {},
    etiquetas: l.etiquetas ?? [],
    kanban_coluna_id: l.kanban_coluna_id,
    anuncio_codigo: an?.codigo_rastreio ?? null,
    simulacao: l.simulacao,
    numero_id: l.numero_id ?? null
  };
}
function criarStore(db2, donoId) {
  const cacheFunis = /* @__PURE__ */ new Map();
  const cacheColunas = /* @__PURE__ */ new Map();
  return {
    agora: () => /* @__PURE__ */ new Date(),
    async funil(id) {
      if (cacheFunis.has(id)) return cacheFunis.get(id);
      const { data } = await db2.from("funis").select("id, grafo, ativo").eq("id", id).eq("dono_id", donoId).maybeSingle();
      const f = data ? { id: data.id, grafo: data.grafo, ativo: data.ativo } : null;
      cacheFunis.set(id, f);
      return f;
    },
    async produto(id) {
      const { data } = await db2.from("produtos").select("id, nome, preco_centavos, entrega_tipo, entrega_conteudo, mensagem_entrega, bonus").eq("id", id).eq("dono_id", donoId).maybeSingle();
      return data ?? null;
    },
    async colunaDoEvento(_dono, ev) {
      if (cacheColunas.has(ev)) return cacheColunas.get(ev);
      const { data } = await db2.from("kanban_colunas").select("id").eq("dono_id", donoId).eq("evento", ev).maybeSingle();
      cacheColunas.set(ev, data?.id ?? null);
      return data?.id ?? null;
    },
    async atualizarContato(c, patch2) {
      const { anuncio_codigo: _a, ...resto } = patch2;
      if (Object.keys(resto).length) await db2.from("contatos").update(resto).eq("id", c.id).eq("dono_id", donoId);
    },
    async agendar(c, tipo, executarEm, dados) {
      await db2.from("agendamentos").insert({ dono_id: donoId, contato_id: c.id, tipo, executar_em: executarEm.toISOString(), dados });
    },
    async cancelarAgendamentos(c, tipos) {
      let q = db2.from("agendamentos").update({ feito: true }).eq("contato_id", c.id).eq("feito", false);
      if (tipos?.length) q = q.in("tipo", tipos);
      await q;
    },
    async registrarExecucao(c, funilId, blocoId, saida) {
      if (c.simulacao) return;
      await db2.from("execucoes_bloco").insert({ dono_id: donoId, funil_id: funilId, bloco_id: blocoId, contato_id: c.id, saida });
    },
    async registrarMensagemRobo(c, s) {
      const conteudo = s.tipo === "texto" ? s.texto : s.tipo === "botoes" ? `${s.texto}
${s.botoes.map((b) => `[🔘 ${b}]`).join(" ")}` : s.tipo === "botao_copiar" ? `${s.titulo}
${s.texto}
[📋 ${s.rotulo}]` : s.tipo === "botao_pix" ? `${s.titulo}
${s.texto}
[💠 Pix pela chave ${s.chave}]` : "legenda" in s ? s.legenda : s.tipo === "arquivo" ? s.nome : null;
      await db2.from("mensagens").insert({
        dono_id: donoId,
        contato_id: c.id,
        autor: "robo",
        tipo: s.tipo === "botao_copiar" || s.tipo === "botao_pix" || s.tipo === "botoes" ? "texto" : s.tipo,
        conteudo,
        midia_url: "url" in s && /^https?:/.test(s.url) ? s.url : null
      });
      await db2.from("contatos").update({ ultima_msg_em: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", c.id);
    },
    async criarPix(c, produto, expiraMin, tipo, manual) {
      const { data: cfg } = await db2.from("configuracoes").select("taxa_percentual, taxa_fixa_centavos").eq("dono_id", donoId).maybeSingle();
      const taxa = cfg ? Math.round(produto.preco_centavos * Number(cfg.taxa_percentual) / 100) + (cfg.taxa_fixa_centavos ?? 0) : 0;
      const gw = c.simulacao || manual ? null : await configGateway(db2, donoId);
      if (!c.simulacao && !manual && !gw) throw new Error("nenhum gateway conectado (Produtos → Gateway de Pix)");
      const { data: anuncio } = await db2.from("contatos").select("anuncio_id").eq("id", c.id).maybeSingle();
      const { data, error } = await db2.from("pagamentos").insert({
        dono_id: donoId,
        contato_id: c.id,
        produto_id: produto.id,
        anuncio_id: anuncio?.anuncio_id ?? null,
        tipo,
        valor_centavos: produto.preco_centavos,
        taxa_centavos: taxa,
        status: "pendente",
        gateway: c.simulacao ? "simulacao" : manual ? "chave" : gw.gateway,
        simulacao: c.simulacao
      }).select("id").single();
      if (error || !data) throw new Error("falha ao criar pagamento");
      if (manual) return { id: data.id, copiaCola: "" };
      if (c.simulacao) {
        const copiaCola = `00020126SIMULACAO-XCLOZR-${data.id.slice(0, 8)}5204000053039865802BR (Pix de teste, não pague)`;
        await db2.from("pagamentos").update({ pix_copia_cola: copiaCola }).eq("id", data.id);
        return { id: data.id, copiaCola };
      }
      try {
        if (gw.gateway === "asaas") {
          const qr = await criarPixAsaas(gw, { pagamentoId: data.id, descricao: produto.nome, valorCentavos: produto.preco_centavos, expiraMin });
          await db2.from("pagamentos").update({ pix_copia_cola: qr.copiaCola, gateway_id: qr.qrId, verificar_em: new Date(Date.now() + 6e4).toISOString() }).eq("id", data.id);
          return { id: data.id, copiaCola: qr.copiaCola, qrBase64: qr.qrBase64 };
        }
        if (gw.gateway === "livepix") {
          const lp = await criarCobrancaLivePix(db2, gw, donoId, { pagamentoId: data.id, valorCentavos: produto.preco_centavos });
          await db2.from("pagamentos").update({ pix_copia_cola: lp.link, gateway_id: lp.referencia, verificar_em: new Date(Date.now() + 6e4).toISOString() }).eq("id", data.id);
          return { id: data.id, copiaCola: lp.link, link: lp.link };
        }
        const pix = await criarPixPagBank(gw, donoId, {
          referencia: data.id,
          descricao: produto.nome,
          valorCentavos: produto.preco_centavos,
          expiraMin,
          nome: c.nome,
          telefone: c.telefone
        });
        await db2.from("pagamentos").update({ pix_copia_cola: pix.copiaCola, gateway_id: pix.pedidoId, verificar_em: new Date(Date.now() + 6e4).toISOString() }).eq("id", data.id);
        return { id: data.id, copiaCola: pix.copiaCola };
      } catch (e) {
        await db2.from("pagamentos").delete().eq("id", data.id);
        await db2.from("gateway_config").update({ erro: String(e.message).slice(0, 300) }).eq("dono_id", donoId);
        throw e;
      }
    },
    async pagamentoPendente(c) {
      const { count } = await db2.from("pagamentos").select("id", { count: "exact", head: true }).eq("contato_id", c.id).eq("status", "pendente");
      return (count ?? 0) > 0;
    },
    async jaComprou(c) {
      const { count } = await db2.from("pagamentos").select("id", { count: "exact", head: true }).eq("contato_id", c.id).eq("status", "pago");
      return (count ?? 0) > 0;
    },
    async marcarPixExpirado(id) {
      await db2.from("pagamentos").update({ status: "expirado" }).eq("id", id).eq("status", "pendente");
    },
    async avisarDono(c, texto) {
      await db2.from("avisos").insert({ dono_id: donoId, contato_id: c.id, texto });
    }
  };
}

// supabase/functions/motor/envio.ts
var envioSimulado = { enviar: async () => {
} };
var MIMES = {
  pdf: "application/pdf",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  epub: "application/epub+zip",
  txt: "text/plain"
};
function extensaoDe(url) {
  const m = decodeURIComponent((url ?? "").split("?")[0]).match(/\.([a-z0-9]{2,5})$/i);
  return m ? m[1].toLowerCase() : "";
}
function mimeDe(url) {
  return MIMES[extensaoDe(url)] ?? void 0;
}
function nomeComExtensao(nome, url) {
  const ext = extensaoDe(url);
  const base2 = (nome || "arquivo").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "arquivo";
  return ext && !base2.toLowerCase().endsWith(`.${ext}`) ? `${base2}.${ext}` : base2;
}
var MAX_DELAY_TEXTO = 22e3;
var MAX_DELAY_AUDIO = 3e4;
var ORCAMENTO_MS = 11e4;
var duracoes = /* @__PURE__ */ new Map();
var BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
var BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
function bitrateMp3(b) {
  let i = 0;
  if (b[0] === 73 && b[1] === 68 && b[2] === 51) {
    i = 10 + ((b[6] & 127) << 21 | (b[7] & 127) << 14 | (b[8] & 127) << 7 | b[9] & 127);
  }
  for (; i + 3 < b.length; i++) {
    if (b[i] !== 255 || (b[i + 1] & 224) !== 224) continue;
    const versao = b[i + 1] >> 3 & 3;
    const camada = b[i + 1] >> 1 & 3;
    const idx = b[i + 2] >> 4 & 15;
    if (camada !== 1 || idx === 0 || idx === 15 || versao === 1) continue;
    return (versao === 3 ? BITRATES_V1_L3 : BITRATES_V2_L3)[idx] || null;
  }
  return null;
}
async function duracaoAudio(url) {
  if (duracoes.has(url)) return duracoes.get(url);
  let seg = null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4e3);
    const r = await fetch(url, { headers: { range: "bytes=0-16383" }, signal: ctrl.signal });
    clearTimeout(t);
    const buf = new Uint8Array(await r.arrayBuffer());
    const total = Number((r.headers.get("content-range") ?? "").split("/")[1]) || Number(r.headers.get("content-length")) || buf.length;
    const ehMp3 = /\.mp3(\?|$)/i.test(url) || (r.headers.get("content-type") ?? "").includes("mpeg") || bitrateMp3(buf) !== null;
    const kbps = ehMp3 ? bitrateMp3(buf) ?? 128 : 32;
    if (total > 0) seg = total * 8 / (kbps * 1e3);
  } catch {
    seg = null;
  }
  duracoes.set(url, seg);
  return seg;
}
function variar(ms) {
  return Math.round(ms * (0.9 + Math.random() * 0.2));
}
async function tempoHumano(s) {
  if (s.tipo === "texto") {
    const n = s.texto.length;
    return Math.min(MAX_DELAY_TEXTO, variar(1800 + n * 55));
  }
  if (s.tipo === "audio") {
    const d = await duracaoAudio(s.url);
    if (!d) return 6e3;
    return Math.min(MAX_DELAY_AUDIO, Math.max(3e3, variar(d * 1e3 + 800)));
  }
  if (s.tipo === "arquivo") return variar(3500);
  if (s.tipo === "botao_copiar" || s.tipo === "botao_pix") return variar(2500);
  if (s.tipo === "botoes") return Math.min(MAX_DELAY_TEXTO, variar(1800 + s.texto.length * 55));
  return variar(2500 + ("legenda" in s ? Math.min(6e3, (s.legenda ?? "").length * 40) : 0));
}
async function configMotor(db2) {
  const { data } = await db2.from("motor_config").select("chave, valor");
  return Object.fromEntries((data ?? []).map((l) => [l.chave, l.valor]));
}
function criarEnvio(db2, cfg) {
  const evolution2 = criarEnvioEvolution(db2, cfg);
  let gasto = 0;
  return {
    async ehOficial(c) {
      const { data: numero } = await db2.from("numeros").select("provedor").eq("id", c.numero_id ?? "").maybeSingle();
      return numero?.provedor === "oficial";
    },
    async enviar(c, s) {
      const { data: numero } = await db2.from("numeros").select("provedor").eq("id", c.numero_id ?? "").maybeSingle();
      if (numero?.provedor !== "oficial") return evolution2.enviar(c, s);
      const cred = await credDoNumero(db2, c.numero_id);
      if (!cred) throw new Error("número da API oficial sem token salvo");
      const configurado = Math.max(s.esperaMs, 0);
      const humano = gasto < ORCAMENTO_MS ? await tempoHumano(s) : 0;
      let delay = Math.min(Math.max(configurado, humano), s.tipo === "audio" ? MAX_DELAY_AUDIO : 25e3);
      gasto += delay;
      while (delay > 0) {
        await digitando(db2, cred, c.id);
        const passo = Math.min(delay, 2e4);
        await new Promise((ok) => setTimeout(ok, passo));
        delay -= passo;
      }
      await enviarOficial(cred, c, s);
    }
  };
}
function criarEnvioEvolution(db2, cfg) {
  const base2 = (cfg.evolution_url ?? "").replace(/\/+$/, "");
  const apikey = cfg.evolution_apikey ?? "";
  let gasto = 0;
  return {
    async enviar(c, s) {
      if (!base2 || !apikey) throw new Error("Evolution não configurada");
      const { data: numero } = await db2.from("numeros").select("instancia").eq("id", c.numero_id ?? "").maybeSingle();
      if (!numero) throw new Error("contato sem número (chip) associado");
      const inst = encodeURIComponent(numero.instancia);
      const configurado = Math.max(s.esperaMs, 0);
      const humano = gasto < ORCAMENTO_MS ? await tempoHumano(s) : 0;
      const delay = Math.min(Math.max(configurado, humano), s.tipo === "audio" ? MAX_DELAY_AUDIO : 25e3);
      gasto += delay;
      let rota;
      let corpo;
      if (s.tipo === "botao_copiar") {
        rota = `/message/sendButtons/${inst}`;
        corpo = {
          number: c.telefone,
          title: s.titulo,
          description: s.texto,
          footer: s.rodape ?? "",
          buttons: [{ type: "copy", displayText: s.rotulo, copyCode: s.codigo }],
          delay
        };
      } else if (s.tipo === "botao_pix") {
        rota = `/message/sendButtons/${inst}`;
        corpo = {
          number: c.telefone,
          title: s.titulo,
          description: s.texto,
          footer: s.rodape ?? "",
          buttons: [{ type: "pix", currency: "BRL", name: s.nome, keyType: s.tipoChave, key: s.chave }],
          delay
        };
      } else if (s.tipo === "texto" || s.tipo === "botoes") {
        rota = `/message/sendText/${inst}`;
        const texto = s.tipo === "botoes" ? [s.texto, s.botoes.map((b, i) => `*${i + 1}.* ${b}`).join("\n")].filter(Boolean).join("\n\n") : s.texto;
        corpo = { number: c.telefone, text: texto, delay };
      } else if (s.tipo === "audio") {
        rota = `/message/sendWhatsAppAudio/${inst}`;
        corpo = { number: c.telefone, audio: s.url, delay };
      } else {
        rota = `/message/sendMedia/${inst}`;
        corpo = {
          number: c.telefone,
          mediatype: s.tipo === "arquivo" ? "document" : s.tipo === "imagem" ? "image" : s.tipo,
          media: s.url,
          caption: "legenda" in s ? s.legenda : void 0,
          fileName: s.tipo === "arquivo" ? nomeComExtensao(s.nome, s.url) : !/^https?:/.test(s.url) ? "pix.png" : void 0,
          mimetype: s.tipo === "arquivo" ? mimeDe(s.url) : !/^https?:/.test(s.url) ? "image/png" : void 0,
          // imagem em base64 (QR Code do Pix)
          delay
        };
      }
      const r = await fetch(`${base2}${rota}`, {
        method: "POST",
        headers: { "content-type": "application/json", apikey },
        body: JSON.stringify(corpo)
      });
      if (!r.ok) throw new Error(`Evolution ${r.status}: ${(await r.text()).slice(0, 200)}`);
    }
  };
}

// supabase/functions/motor/numeros.ts
var EVENTOS = ["MESSAGES_UPSERT", "CONNECTION_UPDATE"];
function base(cfg) {
  return (cfg.evolution_url ?? "").trim().replace(/\/+$/, "");
}
async function evo(cfg, metodo, rota, corpo) {
  const r = await fetch(`${base(cfg)}${rota}`, {
    method: metodo,
    headers: { "content-type": "application/json", apikey: cfg.evolution_apikey ?? "" },
    body: corpo === void 0 ? void 0 : JSON.stringify(corpo),
    signal: AbortSignal.timeout(2e4)
  });
  const texto = await r.text();
  let dados = null;
  try {
    dados = JSON.parse(texto);
  } catch {
    dados = texto;
  }
  return { ok: r.ok, status: r.status, dados };
}
function urlWebhook(cfg) {
  return `${Deno.env.get("SUPABASE_URL")}/functions/v1/motor/evolution?segredo=${encodeURIComponent(cfg.segredo_webhook ?? "")}`;
}
async function definirWebhook(cfg, inst) {
  const url = urlWebhook(cfg);
  const novo = await evo(cfg, "POST", `/webhook/set/${encodeURIComponent(inst)}`, {
    webhook: { enabled: true, url, byEvents: false, base64: false, events: EVENTOS }
  });
  if (novo.ok) return true;
  const antigo = await evo(cfg, "POST", `/webhook/set/${encodeURIComponent(inst)}`, {
    enabled: true,
    url,
    webhookByEvents: false,
    webhookBase64: false,
    events: EVENTOS
  });
  return antigo.ok;
}
function qrDe(d) {
  const b = d?.base64 ?? d?.qrcode?.base64 ?? null;
  if (!b || typeof b !== "string") return null;
  return b.startsWith("data:") ? b : `data:image/png;base64,${b}`;
}
function telefoneDe(d) {
  const jid = d?.ownerJid ?? d?.owner ?? d?.instance?.owner ?? d?.instance?.wuid;
  return jid ? jid.split("@")[0].split(":")[0] : null;
}
async function estadoEvolution(cfg, inst) {
  const r = await evo(cfg, "GET", `/instance/connectionState/${encodeURIComponent(inst)}`);
  if (r.status === 404) return "inexistente";
  const s = r.dados?.instance?.state ?? r.dados?.state ?? null;
  return s === "open" ? "conectado" : s === "connecting" ? "conectando" : "desconectado";
}
async function rotasNumeros(db2, donoId, corpo) {
  const acao = String(corpo.acao ?? "");
  let cfg = await configMotor(db2);
  const configurada = Boolean(base(cfg) && cfg.evolution_apikey);
  if (cfg.dono_admin && cfg.dono_admin !== donoId && acao === "config") return { status: 403, dados: { erro: "sem permissão" } };
  if (acao === "status") {
    const { data: oficiais } = await db2.from("whatsapp_oficial").select("phone_number_id, waba_id, token").eq("dono_id", donoId);
    for (const o of oficiais ?? []) {
      const perm = await graph(o.token, "GET", `/me?fields=id,name,permissions`).catch((e) => ({ dados: String(e) }));
      console.log(`[oficial] token: ${JSON.stringify(perm.dados).slice(0, 600)}`);
      const contas = await graph(o.token, "GET", `/me/assigned_whatsapp_business_accounts?fields=id,name`).catch((e) => ({ dados: String(e) }));
      console.log(`[oficial] contas: ${JSON.stringify(contas.dados).slice(0, 400)}`);
      if (o.waba_id) {
        const sub = await graph(o.token, "POST", `/${o.waba_id}/subscribed_apps`).catch((e) => ({ dados: String(e) }));
        console.log(`[oficial] inscrever ${o.waba_id}: ${JSON.stringify(sub.dados).slice(0, 300)}`);
        const a = await graph(o.token, "GET", `/${o.waba_id}/subscribed_apps`).catch((e) => ({ dados: String(e) }));
        console.log(`[oficial] apps ${o.waba_id}: ${JSON.stringify(a.dados).slice(0, 500)}`);
      }
      const r = await graph(o.token, "GET", `/${o.phone_number_id}?fields=display_phone_number,status,platform_type,code_verification_status,name_status,account_mode,quality_rating`).catch((e) => ({ dados: String(e) }));
      console.log(`[oficial] diag ${o.phone_number_id}: ${JSON.stringify(r.dados).slice(0, 500)}`);
    }
    let host = null;
    try {
      host = configurada ? new URL(base(cfg)).host : null;
    } catch {
      host = null;
    }
    return { status: 200, dados: { configurada, servidor: host } };
  }
  if (acao === "config") {
    const url = String(corpo.url ?? "").trim().replace(/\/+$/, "");
    const apikey = String(corpo.apikey ?? "").trim() || cfg.evolution_apikey || "";
    if (!/^https?:\/\/[^\s]+$/i.test(url)) return { status: 400, dados: { erro: "Endereço inválido. Ex.: https://evolution.seudominio.com" } };
    if (!apikey) return { status: 400, dados: { erro: "Informe a API key global da Evolution." } };
    const teste = { ...cfg, evolution_url: url, evolution_apikey: apikey };
    let r;
    try {
      r = await evo(teste, "GET", "/instance/fetchInstances");
    } catch {
      return { status: 400, dados: { erro: "Não consegui acessar esse endereço. Confira se a Evolution está no ar e acessível pela internet (https)." } };
    }
    if (r.status === 401 || r.status === 403) return { status: 400, dados: { erro: "A Evolution recusou a API key. Confira a AUTHENTICATION_API_KEY do servidor." } };
    if (!r.ok) return { status: 400, dados: { erro: `A Evolution respondeu com erro ${r.status}.` } };
    const linhas = [
      { chave: "evolution_url", valor: url },
      { chave: "evolution_apikey", valor: apikey },
      ...cfg.dono_admin ? [] : [{ chave: "dono_admin", valor: donoId }]
    ];
    const { error } = await db2.from("motor_config").upsert(linhas, { onConflict: "chave" });
    if (error) return { status: 500, dados: { erro: "Não consegui salvar." } };
    cfg = await configMotor(db2);
    const { data: nums } = await db2.from("numeros").select("instancia").eq("dono_id", donoId);
    for (const n of nums ?? []) await definirWebhook(cfg, n.instancia).catch(() => false);
    return { status: 200, dados: { ok: true, servidor: new URL(url).host } };
  }
  if (acao === "oficial_info") {
    if (!cfg.oficial_verify_token) {
      const tk = crypto.randomUUID().replace(/-/g, "");
      await db2.from("motor_config").upsert([{ chave: "oficial_verify_token", valor: tk }], { onConflict: "chave" });
      cfg = await configMotor(db2);
    }
    return {
      status: 200,
      dados: { webhook: `${Deno.env.get("SUPABASE_URL")}/functions/v1/motor/oficial`, verify_token: cfg.oficial_verify_token }
    };
  }
  if (acao === "oficial_conectar") {
    const pid = String(corpo.phone_number_id ?? "").replace(/\D/g, "");
    const waba = String(corpo.waba_id ?? "").replace(/\D/g, "") || null;
    const token2 = String(corpo.token ?? "").trim();
    const appSecret = String(corpo.app_secret ?? "").trim() || null;
    const nome = String(corpo.nome ?? "").trim().slice(0, 60) || "API oficial";
    if (!pid || !token2) return { status: 400, dados: { erro: "Informe o ID do número (Phone number ID) e o token." } };
    const info = await graph(token2, "GET", `/${pid}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,name_status`);
    if (!info.ok) {
      const m = info.dados?.error?.message ?? `erro ${info.status}`;
      return { status: 400, dados: { erro: `A Meta recusou: ${String(m).slice(0, 200)}. Confira o Phone number ID e se o token tem as permissões whatsapp_business_messaging e whatsapp_business_management.` } };
    }
    const telefone = String(info.dados?.display_phone_number ?? "").replace(/\D/g, "");
    let assinou = false;
    if (waba) assinou = (await graph(token2, "POST", `/${waba}/subscribed_apps`)).ok;
    const { data: existente } = await db2.from("whatsapp_oficial").select("numero_id, dono_id").eq("phone_number_id", pid).maybeSingle();
    if (existente && existente.dono_id !== donoId) return { status: 400, dados: { erro: "Esse número já está conectado em outra conta." } };
    let numeroId = existente?.numero_id;
    if (!numeroId) {
      const { data: novo, error } = await db2.from("numeros").insert({ dono_id: donoId, nome, instancia: `oficial-${pid}`, telefone, status: "conectado", conectado_em: (/* @__PURE__ */ new Date()).toISOString(), provedor: "oficial" }).select("id").single();
      if (error || !novo) return { status: 500, dados: { erro: "Não consegui salvar o número." } };
      numeroId = novo.id;
    } else {
      await db2.from("numeros").update({ status: "conectado", telefone, nome }).eq("id", numeroId);
    }
    const { error: e2 } = await db2.from("whatsapp_oficial").upsert({ numero_id: numeroId, dono_id: donoId, phone_number_id: pid, waba_id: waba, token: token2, app_secret: appSecret, atualizado_em: (/* @__PURE__ */ new Date()).toISOString() }, { onConflict: "numero_id" });
    if (e2) return { status: 500, dados: { erro: "Não consegui guardar o token." } };
    return {
      status: 200,
      dados: {
        ok: true,
        id: numeroId,
        telefone,
        nome_verificado: info.dados?.verified_name ?? null,
        qualidade: info.dados?.quality_rating ?? null,
        assinou_webhook: assinou
      }
    };
  }
  if (acao === "oficial_foto") {
    const { data: n } = await db2.from("numeros").select("id, provedor").eq("id", String(corpo.numero_id ?? "")).eq("dono_id", donoId).maybeSingle();
    if (n?.provedor !== "oficial") return { status: 400, dados: { erro: "Escolha um número da API oficial." } };
    const { data: cred } = await db2.from("whatsapp_oficial").select("phone_number_id, token").eq("numero_id", n.id).maybeSingle();
    if (!cred) return { status: 400, dados: { erro: "Número sem token salvo." } };
    const img = await fetch(String(corpo.url ?? ""), { signal: AbortSignal.timeout(3e4) }).catch(() => null);
    if (!img?.ok) return { status: 400, dados: { erro: "Não consegui baixar a imagem." } };
    const tipo = (img.headers.get("content-type") ?? "image/jpeg").split(";")[0];
    if (!/^image\/(jpeg|png)$/.test(tipo)) return { status: 400, dados: { erro: "A imagem precisa ser JPG ou PNG." } };
    const bytes = new Uint8Array(await img.arrayBuffer());
    const app = await graph(cred.token, "GET", `/app?fields=id`);
    const appId = app.dados?.id;
    if (!appId) return { status: 400, dados: { erro: `Não achei o app do token: ${JSON.stringify(app.dados).slice(0, 200)}` } };
    const sessao = await graph(cred.token, "POST", `/${appId}/uploads?file_length=${bytes.length}&file_type=${encodeURIComponent(tipo)}`);
    const upId = sessao.dados?.id;
    if (!upId) return { status: 400, dados: { erro: `A Meta não abriu o envio: ${JSON.stringify(sessao.dados).slice(0, 200)}` } };
    const up = await fetch(`${GRAPH}/${upId}`, {
      method: "POST",
      headers: { authorization: `OAuth ${cred.token}`, file_offset: "0" },
      body: bytes,
      signal: AbortSignal.timeout(6e4)
    });
    const upDados = await up.json().catch(() => null);
    const handle = upDados?.h;
    if (!handle) return { status: 400, dados: { erro: `A Meta recusou a imagem: ${JSON.stringify(upDados).slice(0, 200)}` } };
    const r = await graph(cred.token, "POST", `/${cred.phone_number_id}/whatsapp_business_profile`, { messaging_product: "whatsapp", profile_picture_handle: handle });
    if (!r.ok) return { status: 400, dados: { erro: `A Meta não trocou a foto: ${JSON.stringify(r.dados).slice(0, 200)}` } };
    const perfil = await graph(cred.token, "GET", `/${cred.phone_number_id}/whatsapp_business_profile?fields=profile_picture_url`);
    return { status: 200, dados: { ok: true, foto: perfil.dados?.data?.[0]?.profile_picture_url ?? null } };
  }
  if (["estado", "desconectar", "apagar", "qr"].includes(acao)) {
    const { data: n } = await db2.from("numeros").select("id, provedor, status").eq("id", String(corpo.numero_id ?? "")).eq("dono_id", donoId).maybeSingle();
    if (n?.provedor === "oficial") {
      const { data: cred } = await db2.from("whatsapp_oficial").select("phone_number_id, token").eq("numero_id", n.id).maybeSingle();
      if (acao === "apagar") {
        await db2.from("numeros").delete().eq("id", n.id);
        return { status: 200, dados: { ok: true } };
      }
      if (acao === "desconectar") {
        await db2.from("numeros").update({ status: "desconectado" }).eq("id", n.id);
        return { status: 200, dados: { ok: true } };
      }
      if (acao === "qr") {
        await db2.from("numeros").update({ status: "conectado" }).eq("id", n.id);
        return { status: 200, dados: { conectado: true, qr: null } };
      }
      const info = cred ? await graph(cred.token, "GET", `/${cred.phone_number_id}?fields=display_phone_number,quality_rating,status,platform_type,code_verification_status,name_status,account_mode`) : null;
      console.log(`[oficial] estado ${cred?.phone_number_id}: ${JSON.stringify(info?.dados ?? null).slice(0, 400)}`);
      const status = info?.ok ? n.status === "desconectado" ? "desconectado" : "conectado" : "desconectado";
      await db2.from("numeros").update({ status, qualidade: info?.dados?.quality_rating ?? null }).eq("id", n.id);
      return { status: 200, dados: { status, qualidade: info?.dados?.quality_rating ?? null, erro: info && !info.ok ? info.dados?.error?.message ?? null : null } };
    }
  }
  if (!configurada) return { status: 400, dados: { erro: "Configure o servidor da Evolution primeiro." } };
  if (acao === "criar") {
    const nome = String(corpo.nome ?? "").trim().slice(0, 60) || "Chip";
    const inst2 = `xc-${donoId.slice(0, 6)}-${crypto.randomUUID().slice(0, 8)}`;
    const r = await evo(cfg, "POST", "/instance/create", {
      instanceName: inst2,
      integration: "WHATSAPP-BAILEYS",
      qrcode: true,
      groupsIgnore: true,
      webhook: { enabled: true, url: urlWebhook(cfg), byEvents: false, base64: false, events: EVENTOS }
    });
    if (!r.ok) {
      const msg = typeof r.dados === "object" ? JSON.stringify(r.dados?.response?.message ?? r.dados?.message ?? r.dados).slice(0, 200) : String(r.dados).slice(0, 200);
      return { status: 400, dados: { erro: `A Evolution não criou a instância (${r.status}): ${msg}` } };
    }
    await definirWebhook(cfg, inst2).catch(() => false);
    const { data: linha, error } = await db2.from("numeros").insert({ dono_id: donoId, nome, instancia: inst2, status: "conectando" }).select("id").single();
    if (error || !linha) return { status: 500, dados: { erro: "Instância criada, mas não consegui salvar no painel." } };
    let qr = qrDe(r.dados?.qrcode ?? r.dados);
    if (!qr) {
      const c = await evo(cfg, "GET", `/instance/connect/${encodeURIComponent(inst2)}`);
      qr = qrDe(c.dados);
    }
    return { status: 200, dados: { id: linha.id, qr } };
  }
  const { data: numero } = await db2.from("numeros").select("id, instancia, status").eq("id", String(corpo.numero_id ?? "")).eq("dono_id", donoId).maybeSingle();
  if (!numero) return { status: 404, dados: { erro: "Número não encontrado." } };
  const inst = numero.instancia;
  if (acao === "qr") {
    let estado = await estadoEvolution(cfg, inst);
    if (estado === "inexistente") {
      await evo(cfg, "POST", "/instance/create", { instanceName: inst, integration: "WHATSAPP-BAILEYS", qrcode: true, groupsIgnore: true });
      await definirWebhook(cfg, inst).catch(() => false);
      estado = "desconectado";
    }
    if (estado === "conectado") return { status: 200, dados: { conectado: true, qr: null } };
    const c = await evo(cfg, "GET", `/instance/connect/${encodeURIComponent(inst)}`);
    await db2.from("numeros").update({ status: "conectando" }).eq("id", numero.id);
    return { status: 200, dados: { conectado: false, qr: qrDe(c.dados) } };
  }
  if (acao === "estado") {
    const estado = await estadoEvolution(cfg, inst);
    const status = estado === "inexistente" ? "desconectado" : estado;
    const patch2 = { status };
    if (status === "conectado") {
      const f = await evo(cfg, "GET", `/instance/fetchInstances?instanceName=${encodeURIComponent(inst)}`);
      const item = Array.isArray(f.dados) ? f.dados[0] : f.dados;
      const tel = telefoneDe(item);
      if (tel) patch2.telefone = tel;
      if (numero.status !== "conectado") patch2.conectado_em = (/* @__PURE__ */ new Date()).toISOString();
    }
    await db2.from("numeros").update(patch2).eq("id", numero.id);
    return { status: 200, dados: { status, telefone: patch2.telefone ?? null } };
  }
  if (acao === "desconectar") {
    await evo(cfg, "DELETE", `/instance/logout/${encodeURIComponent(inst)}`);
    await db2.from("numeros").update({ status: "desconectado" }).eq("id", numero.id);
    return { status: 200, dados: { ok: true } };
  }
  if (acao === "apagar") {
    await evo(cfg, "DELETE", `/instance/logout/${encodeURIComponent(inst)}`).catch(() => null);
    await evo(cfg, "DELETE", `/instance/delete/${encodeURIComponent(inst)}`).catch(() => null);
    await db2.from("numeros").delete().eq("id", numero.id);
    return { status: 200, dados: { ok: true } };
  }
  return { status: 400, dados: { erro: "ação desconhecida" } };
}

// supabase/functions/motor/entrada.ts
function escolherFunil(funis, o) {
  if (!funis.length) return null;
  if (o.anuncio) {
    const f = funis.find((x) => x.entrada?.anuncios?.includes(o.anuncio));
    if (f) return { id: f.id, motivo: "anúncio" };
  }
  if (o.campanha) {
    const f = funis.find((x) => x.entrada?.campanhas?.includes(o.campanha));
    if (f) return { id: f.id, motivo: "campanha" };
  }
  const texto = o.anuncio ? "" : (o.texto ?? "").trim();
  if (texto) {
    let melhor = null;
    for (const f of funis) {
      const lista = palavras(f.entrada?.palavras);
      if (!lista.length) continue;
      const n = lista.filter((p) => contemAlguma(texto, [p])).length;
      if (n > 0 && (!melhor || n > melhor.n || n === melhor.n && f.padrao && !melhor.f.padrao)) melhor = { f, n };
    }
    if (melhor) return { id: melhor.f.id, motivo: "palavra-chave" };
  }
  const padrao = funis.find((x) => x.padrao) ?? funis[0];
  return { id: padrao.id, motivo: "padrão" };
}

// supabase/functions/motor/ia.ts
var MODELO_PADRAO = {
  openai: "gpt-5.4-mini",
  anthropic: "claude-haiku-5-5",
  gemini: "gemini-flash-latest"
};
var LIMITE_TOKENS = 1500;
function extrairJson(t, chave) {
  for (let ini = t.indexOf("{"); ini >= 0; ini = t.indexOf("{", ini + 1)) {
    let nivel = 0, emTexto = false, escape = false;
    for (let i = ini; i < t.length; i++) {
      const ch = t[i];
      if (emTexto) {
        if (escape) escape = false;
        else if (ch === "\\") escape = true;
        else if (ch === '"') emTexto = false;
        continue;
      }
      if (ch === '"') emTexto = true;
      else if (ch === "{") nivel++;
      else if (ch === "}" && --nivel === 0) {
        try {
          const j = JSON.parse(t.slice(ini, i + 1));
          if (j && typeof j === "object" && !Array.isArray(j) && (!chave || chave in j)) return j;
        } catch {
        }
        break;
      }
    }
  }
  const m = chave === "resposta" ? t.match(/"resposta"\s*:\s*"((?:[^"\\]|\\.)*)"/) : null;
  if (m) {
    try {
      return { resposta: JSON.parse(`"${m[1]}"`) };
    } catch {
    }
  }
  return null;
}
function pareceBastidor(t) {
  return /"role"\s*:|"content"\s*:|"concluido"\s*:|^\s*[\[{]/m.test(t);
}
async function chamar2(cfg, sis, msgs) {
  const { fixo, variavel = "" } = typeof sis === "string" ? { fixo: sis } : sis;
  const sistema = variavel ? `${fixo}

${variavel}` : fixo;
  const sinal = AbortSignal.timeout(3e4);
  if (cfg.provedor === "openai") {
    const r2 = await fetch(urlIA(cfg, "/chat/completions"), {
      method: "POST",
      signal: sinal,
      headers: { "content-type": "application/json", authorization: `Bearer ${cfg.chave}` },
      body: JSON.stringify({
        model: cfg.modelo,
        max_completion_tokens: LIMITE_TOKENS,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: sistema }, ...msgs.map((m) => ({ role: m.papel === "cliente" ? "user" : "assistant", content: m.texto }))]
      })
    });
    const j2 = await r2.json().catch(() => ({}));
    if (!r2.ok) throw new Error(j2?.error?.message ?? `OpenAI ${r2.status}`);
    const cache2 = j2.usage?.prompt_tokens_details?.cached_tokens ?? 0;
    return { texto: String(j2.choices?.[0]?.message?.content ?? ""), entrada: (j2.usage?.prompt_tokens ?? 0) - cache2, saida: j2.usage?.completion_tokens ?? 0, cacheLeitura: cache2, cacheEscrita: 0 };
  }
  if (cfg.provedor === "anthropic") {
    const juntas = [];
    for (const m of msgs) {
      const role = m.papel === "cliente" ? "user" : "assistant";
      const ult = juntas[juntas.length - 1];
      if (ult && ult.role === role) ult.content += `
${m.texto}`;
      else juntas.push({ role, content: m.texto });
    }
    if (!juntas.length || juntas[0].role !== "user") juntas.unshift({ role: "user", content: "(o cliente iniciou a conversa)" });
    if (juntas[juntas.length - 1].role !== "user") juntas.push({ role: "user", content: "(o cliente ainda não respondeu; continue a conversa)" });
    const r2 = await fetch(urlIA(cfg, "/messages"), {
      method: "POST",
      signal: sinal,
      headers: cabecalhosAnthropic(cfg),
      body: JSON.stringify({
        model: cfg.modelo,
        max_tokens: LIMITE_TOKENS,
        // cache de prompt: as instruções fixas ficam 1 h em cache (servem para todos os clientes)…
        system: [
          { type: "text", text: fixo, cache_control: { type: "ephemeral", ttl: "1h" } },
          ...variavel ? [{ type: "text", text: variavel }] : []
        ],
        // …e a conversa de cada cliente fica 5 min (a próxima resposta dele reaproveita o histórico)
        cache_control: { type: "ephemeral" },
        messages: juntas
      })
    });
    const j2 = await r2.json().catch(() => ({}));
    if (!r2.ok) throw new Error(j2?.error?.message ?? `Claude ${r2.status}`);
    const texto2 = (j2.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("");
    return {
      texto: texto2,
      entrada: j2.usage?.input_tokens ?? 0,
      saida: j2.usage?.output_tokens ?? 0,
      cacheLeitura: j2.usage?.cache_read_input_tokens ?? 0,
      cacheEscrita: j2.usage?.cache_creation_input_tokens ?? 0
    };
  }
  const contents = [];
  for (const m of msgs) {
    const role = m.papel === "cliente" ? "user" : "model";
    const ult = contents[contents.length - 1];
    if (ult && ult.role === role) ult.parts[0].text += `
${m.texto}`;
    else contents.push({ role, parts: [{ text: m.texto }] });
  }
  if (!contents.length || contents[contents.length - 1].role !== "user") contents.push({ role: "user", parts: [{ text: "(continue a conversa)" }] });
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.modelo)}:generateContent`, {
    method: "POST",
    signal: sinal,
    headers: { "content-type": "application/json", "x-goog-api-key": cfg.chave },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: sistema }] },
      contents,
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: LIMITE_TOKENS * 2 }
    })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message ?? `Gemini ${r.status}`);
  const texto = (j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
  const cache = j.usageMetadata?.cachedContentTokenCount ?? 0;
  return { texto, entrada: (j.usageMetadata?.promptTokenCount ?? 0) - cache, saida: j.usageMetadata?.candidatesTokenCount ?? 0, cacheLeitura: cache, cacheEscrita: 0 };
}
function montarSistema(c, b) {
  const nome = primeiroNome(c.nome) || primeiroNome(c.campos?.nome ?? null);
  const campos = Object.entries(c.campos ?? {}).filter(([k, v]) => v && !k.startsWith("__")).map(([k, v]) => `${k}: ${String(v).slice(0, 120)}`).join("; ");
  const fixo = [
    "Você é um vendedor atendendo um cliente pelo WhatsApp, em português do Brasil.",
    b.instrucoes ? `
QUEM VOCÊ É E COMO AGIR:
${b.instrucoes}` : "",
    b.conhecimento ? `
INFORMAÇÕES DO PRODUTO (use só isto; nunca invente preço, prazo ou garantia):
${b.conhecimento}` : "",
    b.objetivo ? `
OBJETIVO: ${b.objetivo}` : "\nOBJETIVO: tirar as dúvidas e levar o cliente a decidir comprar.",
    "\nREGRAS:",
    b.estilo === "whatsapp" ? "- Escreva como um bom vendedor no WhatsApp: calor humano, emojis com moderação (2 a 4 por mensagem), *negrito* do WhatsApp nas palavras-chave e listas com ✅ quando listar o que vem no kit. Separe a resposta em 1 a 3 balões com uma linha em branco entre eles; cada balão curto (até ~5 linhas)." : "- Mensagens curtas e naturais, como no WhatsApp (1 a 3 frases). Sem títulos, sem markdown, no máximo 1 emoji.",
    "- Faça uma pergunta por vez. Não repita o que já foi dito.",
    "- Não envie links nem chaves Pix: o Pix é gerado pelo sistema depois que o objetivo for concluído.",
    "- Se pedirem para falar com humano, responda com educação e marque concluido como false.",
    '\nResponda SOMENTE com um JSON: {"resposta": "texto para o cliente", "concluido": true ou false}.',
    "concluido = true apenas quando o OBJETIVO foi atingido NA ÚLTIMA MENSAGEM do cliente (ex.: ele disse claramente que quer). Se a sua resposta termina com uma pergunta para o cliente, concluido é false."
  ].filter(Boolean).join("\n");
  const variavel = `CLIENTE DESTA CONVERSA: ${nome ? `primeiro nome ${nome}` : "nome desconhecido (não invente um nome)"}${campos ? `; ${campos}` : ""}.`;
  return { fixo, variavel };
}
function urlIA(cfg, caminho) {
  const base2 = (cfg.endereco || "").trim().replace(/\/+$/, "").replace(/\/v1$/, "");
  if (base2) return `${base2}/v1${caminho}`;
  return `${cfg.provedor === "openai" ? "https://api.openai.com" : "https://api.anthropic.com"}/v1${caminho}`;
}
function cabecalhosAnthropic(cfg) {
  const h = { "content-type": "application/json", "x-api-key": cfg.chave, "anthropic-version": "2023-06-01" };
  if (cfg.endereco) h.authorization = `Bearer ${cfg.chave}`;
  return h;
}
async function configIA(db2, donoId) {
  const { data } = await db2.from("ia_config").select("provedor, modelo, chave, endereco").eq("dono_id", donoId).maybeSingle();
  return data ? data : null;
}
async function responderIA(db2, donoId, c, bloco) {
  const cfg = await configIA(db2, donoId);
  if (!cfg) return { erro: "O agente de IA não está configurado (menu Agente de IA)." };
  const { data: hist } = await db2.from("mensagens").select("autor, conteudo, tipo").eq("contato_id", c.id).order("criado_em", { ascending: false }).limit(24);
  const msgs = (hist ?? []).reverse().map((m) => ({
    papel: m.autor === "cliente" ? "cliente" : "vendedor",
    texto: (m.conteudo || (m.tipo !== "texto" ? `[${m.tipo}]` : "")).slice(0, 1500)
  })).filter((m) => m.texto);
  try {
    const r = await chamar2(cfg, montarSistema(c, bloco), msgs);
    await db2.from("ia_uso").insert({
      dono_id: donoId,
      contato_id: c.id,
      provedor: cfg.provedor,
      modelo: cfg.modelo,
      tokens_entrada: r.entrada,
      tokens_saida: r.saida,
      tokens_cache_leitura: r.cacheLeitura,
      tokens_cache_escrita: r.cacheEscrita,
      simulacao: c.simulacao
    });
    const j = extrairJson(r.texto, "resposta");
    let resposta = String(j?.resposta ?? (j ? "" : r.texto)).trim();
    const corte = /"(role|content|concluido)"\s*:/.test(resposta) ? resposta.search(/\n\s*[\[{]/) : -1;
    if (corte > 0) resposta = resposta.slice(0, corte).trim();
    if (!resposta || pareceBastidor(resposta)) return { erro: "A IA respondeu fora do formato." };
    return { resposta: resposta.slice(0, 3e3), concluido: j?.concluido === true || j?.concluido === "true" };
  } catch (e) {
    return { erro: `Falha na IA (${cfg.provedor}): ${e.message}`.slice(0, 300) };
  }
}
var PEDIDO_COMPROVANTE = 'Leia esta imagem/documento. Responda SOMENTE um JSON: {"e_comprovante_pix": true se for comprovante de Pix/transferência concluída, "valor_reais": valor pago como aparece (ex.: "5,99") ou null, "valor_centavos": o mesmo valor em centavos, inteiro (ex.: 599) ou null, "data_hora": "AAAA-MM-DD HH:MM" ou null, "pagador_nome": nome completo de quem pagou ou null, "recebedor_nome": nome de quem recebeu ou null, "recebedor_chave": chave Pix de destino ou null, "id_transacao": ID/E2E da transação ou null, "banco_pagador": texto ou null, "suspeito": true se parecer editado, cortado ou inconsistente, "motivo": curto ou null}';
function centavosDe(v, reais) {
  const deTexto = (t) => {
    const s = t.replace(/[^\d,.-]/g, "");
    if (!s) return NaN;
    if (/,\d{1,2}$/.test(s)) return Number(s.replace(/\./g, "").replace(",", ".")) * 100;
    if (/\.\d{1,2}$/.test(s)) return Number(s.replace(/,/g, "")) * 100;
    return Number(s.replace(/[.,]/g, ""));
  };
  for (const [x, emReais] of [[reais, true], [v, false]]) {
    if (x === null || x === void 0 || x === "") continue;
    let n;
    if (typeof x === "number") n = emReais || !Number.isInteger(x) ? x * 100 : x;
    else {
      const t = String(x);
      n = emReais && !/[.,]/.test(t) ? Number(t.replace(/\D/g, "")) * 100 : deTexto(t);
    }
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  return null;
}
async function lerComprovante(db2, donoId, contatoId, base64, mime) {
  const cfg = await configIA(db2, donoId);
  if (!cfg) return { erro: "Agente de IA não configurado" };
  const pdf = mime.includes("pdf");
  const sinal = AbortSignal.timeout(45e3);
  try {
    let texto = "";
    let entrada = 0;
    let saida = 0;
    if (cfg.provedor === "gemini") {
      const modelos = [cfg.modelo, cfg.modelo, cfg.modelo, "gemini-flash-latest", cfg.modelo];
      let j2 = {};
      let ultimoErro = "";
      for (const modelo of modelos) {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
          method: "POST",
          signal: sinal,
          headers: { "content-type": "application/json", "x-goog-api-key": cfg.chave },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data: base64 } }, { text: PEDIDO_COMPROVANTE }] }],
            generationConfig: { responseMimeType: "application/json", maxOutputTokens: 800 }
          })
        });
        j2 = await r.json().catch(() => ({}));
        if (r.ok) {
          ultimoErro = "";
          break;
        }
        ultimoErro = j2?.error?.message ?? `Gemini ${r.status}`;
        await new Promise((ok) => setTimeout(ok, 2e3));
        if (!(r.status === 503 || r.status === 429 || r.status === 500 || /demand|overload|unavailable/i.test(ultimoErro))) break;
      }
      if (ultimoErro) throw new Error(ultimoErro);
      texto = (j2.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
      entrada = j2.usageMetadata?.promptTokenCount ?? 0;
      saida = j2.usageMetadata?.candidatesTokenCount ?? 0;
    } else if (cfg.provedor === "anthropic") {
      const bloco = pdf ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } } : { type: "image", source: { type: "base64", media_type: mime, data: base64 } };
      const r = await fetch(urlIA(cfg, "/messages"), {
        method: "POST",
        signal: sinal,
        headers: cabecalhosAnthropic(cfg),
        body: JSON.stringify({ model: cfg.modelo, max_tokens: 800, messages: [{ role: "user", content: [bloco, { type: "text", text: PEDIDO_COMPROVANTE }] }] })
      });
      const j2 = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j2?.error?.message ?? `Claude ${r.status}`);
      texto = (j2.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("");
      entrada = j2.usage?.input_tokens ?? 0;
      saida = j2.usage?.output_tokens ?? 0;
    } else {
      if (pdf) return { erro: "a OpenAI não lê PDF por aqui (peça o print do comprovante)" };
      const r = await fetch(urlIA(cfg, "/chat/completions"), {
        method: "POST",
        signal: sinal,
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.chave}` },
        body: JSON.stringify({
          model: cfg.modelo,
          max_completion_tokens: 800,
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: `data:${mime};base64,${base64}` } }, { type: "text", text: PEDIDO_COMPROVANTE }] }]
        })
      });
      const j2 = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j2?.error?.message ?? `OpenAI ${r.status}`);
      texto = String(j2.choices?.[0]?.message?.content ?? "");
      entrada = j2.usage?.prompt_tokens ?? 0;
      saida = j2.usage?.completion_tokens ?? 0;
    }
    await db2.from("ia_uso").insert({ dono_id: donoId, contato_id: contatoId, provedor: cfg.provedor, modelo: cfg.modelo, tokens_entrada: entrada, tokens_saida: saida, simulacao: false });
    const j = extrairJson(texto, "e_comprovante_pix");
    if (!j) return { erro: "a IA não conseguiu ler o comprovante" };
    return {
      e_comprovante_pix: j.e_comprovante_pix === true,
      valor_centavos: centavosDe(j.valor_centavos, j.valor_reais),
      data_hora: j.data_hora ? String(j.data_hora) : null,
      pagador_nome: j.pagador_nome ? String(j.pagador_nome) : null,
      recebedor_nome: j.recebedor_nome ? String(j.recebedor_nome) : null,
      recebedor_chave: j.recebedor_chave ? String(j.recebedor_chave) : null,
      id_transacao: j.id_transacao ? String(j.id_transacao) : null,
      banco_pagador: j.banco_pagador ? String(j.banco_pagador) : null,
      suspeito: j.suspeito === true,
      motivo: j.motivo ? String(j.motivo) : null
    };
  } catch (e) {
    return { erro: `Falha na IA (${cfg.provedor}): ${e.message}`.slice(0, 300) };
  }
}
async function testarIA(cfg) {
  const r = await chamar2(cfg, 'Responda só com o JSON {"resposta": "ok", "concluido": false}.', [{ papel: "cliente", texto: "teste" }]);
  return r.texto.length > 0;
}

// supabase/functions/motor/comprovante.ts
var MARCA_CHAVE = "__chave_pix";
var VALIDADE_MARCA_MS = 3 * 864e5;
var MAX_TENTATIVAS = 6;
var VAZIAS = /* @__PURE__ */ new Set(["de", "da", "do", "das", "dos", "e", "d"]);
function tokens(n) {
  return normalizar(n).replace(/[^\p{L}\s]/gu, " ").split(/\s+/).filter((t) => t.length >= 2 && !VAZIAS.has(t));
}
function nomesBatem(a, b) {
  const x = tokens(a ?? "");
  const y = tokens(b ?? "");
  if (!x.length || !y.length) return false;
  if (x[0] !== y[0]) return false;
  if (x.length === 1 || y.length === 1) return x.length === y.length;
  return x.slice(1).some((t) => y.slice(1).includes(t));
}
function chaveEnviada(c) {
  const em = c.campos?.[MARCA_CHAVE];
  return Boolean(em && Date.now() - new Date(em).getTime() < VALIDADE_MARCA_MS);
}
function pareceChavePix(mensagem, texto) {
  const bruto = JSON.stringify(mensagem ?? {});
  if (/payment_info|pix_key|"pixKey"|paymentInvite|merchant_name/i.test(bruto)) return true;
  if (!/\bpix\b/i.test(texto)) return false;
  return /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(texto) || // aleatória
  /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/.test(texto) || // CPF
  /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/.test(texto) || // CNPJ
  /[\w.+-]+@[\w-]+\.[\w.]+/.test(texto) || // e-mail
  /\(?\d{2}\)?\s?9?\d{4}-?\d{4}/.test(texto);
}
async function falar(ctx, c, texto) {
  const s = { tipo: "texto", texto, esperaMs: 1500 };
  await ctx.envio.enviar(c, s);
  await ctx.store.registrarMensagemRobo(c, s);
}
async function baixarMidia(d, instancia, waId) {
  const r = await fetch(`${d.evolution.url.replace(/\/+$/, "")}/chat/getBase64FromMediaMessage/${encodeURIComponent(instancia)}`, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: d.evolution.apikey },
    body: JSON.stringify({ message: { key: { id: waId } }, convertToMp4: false }),
    signal: AbortSignal.timeout(3e4)
  });
  if (!r.ok) throw new Error(`Evolution ${r.status}`);
  const j = await r.json();
  if (!j?.base64) throw new Error("mídia sem conteúdo");
  return { base64: String(j.base64), mime: String(j.mimetype || "image/jpeg").split(";")[0] };
}
function diaBR(desloc = 0, base2) {
  const t = base2 && /^\d{4}-\d{2}-\d{2}/.test(base2) ? (/* @__PURE__ */ new Date(`${base2.slice(0, 10)}T12:00:00-03:00`)).getTime() : Date.now() - 3 * 36e5;
  return new Date(t + desloc * 864e5).toISOString().slice(0, 10);
}
var brl2 = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
async function conferirComprovante(d, donoId, c, dados) {
  const ctx = d.ctx(donoId, c);
  const tentativa = Number(dados.tentativa ?? 0);
  const gw = await configGateway(d.db, donoId);
  let leitura = dados.leitura;
  if (!leitura) {
    const { data: num } = await d.db.from("numeros").select("instancia").eq("id", c.numero_id ?? "").maybeSingle();
    if (!num) return;
    let midia;
    try {
      if (dados.midia_oficial) {
        const cred = await credDoNumero(d.db, c.numero_id);
        if (!cred) throw new Error("número da API oficial sem token");
        midia = await baixarMidiaOficial(cred, String(dados.midia_oficial));
      } else midia = await baixarMidia(d, num.instancia, String(dados.wa_id));
    } catch (e) {
      ctx.log?.(`comprovante: não baixei a mídia (${e.message})`);
      return;
    }
    const r = await lerComprovante(d.db, donoId, c.id, midia.base64, midia.mime);
    if ("erro" in r) {
      if (tentativa === 0) await falar(ctx, c, "Recebi seu comprovante! 🙏 Só um instante que já confiro o pagamento por aqui.");
      if (tentativa + 1 < 5) {
        await d.agendar(c, new Date(Date.now() + 2 * 6e4), { wa_id: dados.wa_id, midia_oficial: dados.midia_oficial, tentativa: tentativa + 1 });
        return;
      }
      await ctx.store.avisarDono(c, `Chegou um comprovante e a IA não conseguiu ler (${r.erro}). Confira e entregue pelo 📦 no Conversas.`);
      return;
    }
    leitura = r;
  }
  let liberarSempre = false;
  {
    const funilId = c.pix_ativo?.funil_id ?? c.funil_id;
    const f = funilId ? await ctx.store.funil(funilId) : null;
    const blocoPix = f?.grafo.nodes.find((n) => n.id === c.pix_ativo?.bloco) ?? f?.grafo.nodes.find((n) => n.data.tipo === "pix" && n.data.config?.liberarSempre);
    liberarSempre = Boolean(blocoPix?.data.config?.liberarSempre);
  }
  const valorCobrado = async () => {
    if (!c.pix_ativo) return leitura.valor_centavos ?? 0;
    const { data } = await d.db.from("pagamentos").select("valor_centavos").eq("id", c.pix_ativo.pagamento_id).maybeSingle();
    return data?.valor_centavos ?? leitura.valor_centavos ?? 0;
  };
  try {
    const { data: atual } = await d.db.from("contatos").select("campos").eq("id", c.id).maybeSingle();
    await d.db.from("contatos").update({ campos: { ...atual?.campos ?? {}, __ultima_leitura: JSON.stringify({ ...leitura, em: (/* @__PURE__ */ new Date()).toISOString() }).slice(0, 1500) } }).eq("id", c.id);
  } catch (_) {
  }
  if (liberarSempre && leitura.e_comprovante_pix && !leitura.valor_centavos) {
    await ctx.store.avisarDono(c, "Comprovante liberado automaticamente (liberar sempre), mas a IA não conseguiu ler o valor. Confira no banco quando puder.");
    return registrarPago(d, ctx, donoId, c, "chave", leitura.id_transacao, await valorCobrado());
  }
  if (liberarSempre && c.pix_ativo && dados.arquivo === "1" && !leitura.e_comprovante_pix) {
    await ctx.store.avisarDono(c, `Chegou um PDF depois da chave Pix e a IA não conseguiu ler (${leitura.motivo || "sem leitura"}). Liberei automaticamente (liberar sempre). Confira no banco quando puder.`);
    return registrarPago(d, ctx, donoId, c, "chave", null, await valorCobrado());
  }
  if (!leitura.e_comprovante_pix || !leitura.valor_centavos) {
    if (tentativa === 0) await falar(ctx, c, "Recebi! 🙏 Só um instante que já confiro o pagamento e te respondo, tá?");
    await ctx.store.avisarDono(
      c,
      `Chegou uma imagem/PDF depois da chave Pix e a IA não conseguiu confirmar como comprovante (${leitura.e_comprovante_pix ? "valor não lido" : leitura.motivo || "não parece comprovante"}). Confira no banco e, se caiu, toque em ✅ Pagamento caiu no Conversas.`
    );
    return;
  }
  const { data: pg } = c.pix_ativo ? await d.db.from("pagamentos").select("id, valor_centavos, gateway").eq("id", c.pix_ativo.pagamento_id).maybeSingle() : { data: null };
  const pelaChave = pg?.gateway === "chave";
  if (!pelaChave && gw?.gateway === "asaas") {
    const achado = await procurarNoAsaas(d, gw, leitura);
    if (achado) return registrarPago(d, ctx, donoId, c, "asaas", achado.id, leitura.valor_centavos);
    if (tentativa + 1 < MAX_TENTATIVAS) {
      if (tentativa === 0) await falar(ctx, c, "Recebi seu comprovante! 🙏 Só um instante que já confiro o pagamento por aqui.");
      await d.agendar(c, new Date(Date.now() + 3 * 6e4), { wa_id: dados.wa_id, midia_oficial: dados.midia_oficial, tentativa: tentativa + 1, leitura });
      return;
    }
  }
  let chave = "";
  let recebedor = "";
  let aceitaMaior = false;
  if (c.pix_ativo && c.funil_id) {
    const funil = await ctx.store.funil(c.pix_ativo.funil_id);
    const cfgPix = funil?.grafo.nodes.find((n) => n.id === c.pix_ativo.bloco)?.data.config;
    chave = String(cfgPix?.chaveWhatsApp ?? "");
    recebedor = String(cfgPix?.nomeRecebedor ?? "");
    aceitaMaior = Boolean(cfgPix?.aceitaValorMaior);
  }
  let esperados = pg ? [pg.valor_centavos] : [];
  if (!pg) {
    const { data: produtos } = await d.db.from("produtos").select("preco_centavos").eq("dono_id", donoId).eq("ativo", true);
    esperados = (produtos ?? []).map((p) => p.preco_centavos);
  }
  let usado = false;
  if (leitura.id_transacao) {
    const { data: u } = await d.db.from("pagamentos").select("id").eq("dono_id", donoId).eq("gateway", "chave").eq("gateway_id", leitura.id_transacao).limit(1);
    usado = Boolean(u?.length);
  }
  const problemas = problemasDoComprovante(leitura, { esperados, chave, recebedor, usado, agora: /* @__PURE__ */ new Date(), aceitaMaior });
  if (!problemas.length) return registrarPago(d, ctx, donoId, c, "chave", leitura.id_transacao, leitura.valor_centavos);
  if (liberarSempre) {
    await ctx.store.avisarDono(
      c,
      `Comprovante liberado automaticamente (liberar sempre): ${brl2(leitura.valor_centavos)} de ${leitura.pagador_nome ?? "nome não lido"}. A IA viu: ${problemas.join("; ")}. Confira no banco quando puder.`
    );
    return registrarPago(d, ctx, donoId, c, "chave", leitura.id_transacao, leitura.valor_centavos);
  }
  if (tentativa === 0) await falar(ctx, c, "Recebi seu comprovante! 🙏 Só um instante que já confiro e te respondo, tá?");
  await ctx.store.avisarDono(
    c,
    `Comprovante para conferir: ${brl2(leitura.valor_centavos)} de ${leitura.pagador_nome ?? "nome não lido"}${leitura.data_hora ? ` em ${leitura.data_hora}` : ""}. A IA não liberou: ${problemas.join("; ")}. Confira no seu banco e, se caiu, toque em ✅ Pagamento caiu no Conversas.`
  );
}
var limpa = (t) => t.toLowerCase().replace(/[^a-z0-9@.]/g, "");
var PREPOSICOES = /* @__PURE__ */ new Set(["de", "da", "do", "das", "dos", "e"]);
var partesNome = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z* ]/g, " ").split(/\s+/).filter((x) => x && !PREPOSICOES.has(x));
function nomeBate(lido, esperado) {
  const a = partesNome(lido);
  const b = partesNome(esperado);
  if (!a.length || !b.length) return true;
  if (a[0].replace(/\*/g, "") !== b[0]) return false;
  return a.slice(1).some((x) => {
    const base2 = x.replace(/\*+$/, "").replace(/\.$/, "");
    if (!base2) return true;
    return b.slice(1).some((y) => y === base2 || base2.length === 1 && y.startsWith(base2) || x.includes("*") && y.startsWith(base2));
  }) || a.length === 1;
}
function problemasDoComprovante(l, o) {
  const p = [];
  if (l.suspeito) p.push(`parece editado ou incompleto${l.motivo ? ` (${l.motivo})` : ""}`);
  if (!l.valor_centavos || !o.esperados.some((v) => Math.abs(v - l.valor_centavos) <= 1 || o.aceitaMaior && l.valor_centavos >= v - 1))
    p.push(`valor ${l.valor_centavos ? brl2(l.valor_centavos) : "não lido"} diferente do cobrado${o.esperados.length === 1 ? ` (${brl2(o.esperados[0])})` : ""}`);
  if (!l.data_hora) p.push("sem data no comprovante");
  else {
    const t = (/* @__PURE__ */ new Date(`${l.data_hora.slice(0, 10)}T${l.data_hora.slice(11, 16) || "12:00"}:00-03:00`)).getTime();
    const h = (o.agora.getTime() - t) / 36e5;
    if (!Number.isFinite(h) || h > 72 || h < -3) p.push(`data ${l.data_hora} fora do esperado`);
  }
  if (o.chave && l.recebedor_chave && !l.recebedor_chave.includes("*")) {
    const a = limpa(l.recebedor_chave);
    const b = limpa(o.chave);
    const soDig = (t) => t.replace(/\D/g, "");
    const bate = a === b || soDig(a).length >= 8 && soDig(a) === soDig(b);
    if (!bate) p.push(`chave de destino (${l.recebedor_chave}) não é a sua`);
  }
  if (o.recebedor && l.recebedor_nome && !nomeBate(l.recebedor_nome, o.recebedor)) p.push(`recebedor (${l.recebedor_nome}) não é ${o.recebedor}`);
  if (o.usado) p.push("esse comprovante já foi usado em outra compra");
  return p;
}
async function procurarNoAsaas(d, gw, leitura) {
  const recebidos = await pixRecebidosAsaas(gw, diaBR(-1, leitura.data_hora), diaBR(1, leitura.data_hora)).catch(() => []);
  const candidatos = recebidos.filter((p) => !p.pixQrCodeId && Math.round(Number(p.value) * 100) === leitura.valor_centavos);
  if (!candidatos.length) return null;
  const { data: usados } = await d.db.from("pagamentos").select("gateway_id").eq("gateway", "asaas").in("gateway_id", candidatos.map((p) => p.id));
  const jaUsados = new Set((usados ?? []).map((u) => u.gateway_id));
  for (const p of candidatos.filter((x) => !jaUsados.has(x.id))) {
    const nome = await nomeClienteAsaas(gw, p.customer).catch(() => "");
    if (nomesBatem(nome, leitura.pagador_nome)) return p;
  }
  return null;
}
async function registrarPago(d, ctx, donoId, c, gateway2, gatewayId, valor) {
  const campos = { ...c.campos };
  delete campos[MARCA_CHAVE];
  await d.db.from("contatos").update({ campos, robo_ativo: true, robo_retomar_em: null }).eq("id", c.id);
  Object.assign(c, { campos, robo_ativo: true });
  if (c.pix_ativo) {
    const { data: pg } = await d.db.from("pagamentos").select("id, valor_centavos").eq("id", c.pix_ativo.pagamento_id).maybeSingle();
    if (pg && valor >= pg.valor_centavos - 1) {
      await d.db.from("pagamentos").update({ gateway: gateway2, gateway_id: gatewayId, valor_centavos: Math.max(valor, pg.valor_centavos) }).eq("id", pg.id);
      await d.db.from("pagamentos").update({ status: "pago", pago_em: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", pg.id).eq("status", "pendente");
      await pixPago(ctx, c, pg.id);
      return;
    }
  }
  const funilId = c.funil_id;
  const funil = funilId ? await ctx.store.funil(funilId) : null;
  const { data: produtos } = await d.db.from("produtos").select("id, preco_centavos").eq("dono_id", donoId).eq("ativo", true);
  const doPreco = (produtos ?? []).filter((p2) => Math.abs(p2.preco_centavos - valor) <= 1).map((p2) => p2.id);
  const blocoPix = funil?.grafo.nodes.find((n) => n.data.tipo === "pix" && doPreco.includes(String(n.data.config?.produtoId ?? "")));
  const produtoId = blocoPix ? String(blocoPix.data.config?.produtoId) : doPreco[0] ?? null;
  const { data: novo } = await d.db.from("pagamentos").insert({ dono_id: donoId, contato_id: c.id, produto_id: produtoId, tipo: "principal", valor_centavos: valor, taxa_centavos: 0, status: "pendente", gateway: gateway2, gateway_id: gatewayId, simulacao: false }).select("id").single();
  if (!novo) return;
  await d.db.from("pagamentos").update({ status: "pago", pago_em: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", novo.id);
  if (blocoPix && funil) {
    const pixAtivo = { bloco: blocoPix.id, pagamento_id: novo.id, funil_id: funil.id, tipo: "principal" };
    await d.db.from("contatos").update({ pix_ativo: pixAtivo }).eq("id", c.id);
    c.pix_ativo = pixAtivo;
    await pixPago(ctx, c, novo.id);
    return;
  }
  const { data: p } = produtoId ? await d.db.from("produtos").select("id, nome, preco_centavos, entrega_tipo, entrega_conteudo, mensagem_entrega, bonus").eq("id", produtoId).maybeSingle() : { data: null };
  if (p?.entrega_conteudo) {
    await falar(ctx, c, preencher(p.mensagem_entrega || "Pagamento confirmado! 🙏 Aqui está o seu {produto} 👇", c, { produto: p.nome }));
    for (const s of saidasDoProduto(p, 1500)) {
      await ctx.envio.enviar(c, s);
      await ctx.store.registrarMensagemRobo(c, s);
    }
  } else {
    await falar(ctx, c, "Pagamento confirmado! Muito obrigado 🙏");
  }
  await ctx.store.avisarDono(c, `Pix de ${brl2(valor)} confirmado pelo comprovante, mas não achei o produto desse valor no funil. Confira se a entrega está certa.`);
}

// supabase/functions/motor/disparos.ts
var ETIQUETA_SAIR = "Não perturbe";
var PALAVRAS_SAIR = /* @__PURE__ */ new Set(["sair", "parar", "pare", "stop", "cancelar", "descadastrar", "nao quero mais", "remover"]);
function spintax(t) {
  let s = t;
  for (let i = 0; i < 20 && /\{[^{}]*\|[^{}]*\}/.test(s); i++) {
    s = s.replace(/\{([^{}]*\|[^{}]*)\}/g, (_, g) => {
      const ops = g.split("|");
      return ops[Math.floor(Math.random() * ops.length)];
    });
  }
  return s;
}
function horaBrasilia2(d) {
  return new Date(d.getTime() - 3 * 36e5).getUTCHours();
}
function proximaAbertura(agora, horaInicio) {
  const b = new Date(agora.getTime() - 3 * 36e5);
  let alvo = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate(), horaInicio + 3, Math.floor(Math.random() * 10));
  if (alvo <= agora.getTime()) alvo += 864e5;
  return new Date(alvo);
}
function inicioDoDiaBrasilia(agora) {
  const b = new Date(agora.getTime() - 3 * 36e5);
  return new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate(), 3));
}
function ehPedidoSair(texto) {
  return PALAVRAS_SAIR.has(normalizar(texto).replace(/[^\p{L}\s]/gu, "").trim());
}
async function processarDisparos(db2, cfg) {
  const agora = /* @__PURE__ */ new Date();
  const { data: camps } = await db2.from("campanhas").select("*").eq("status", "enviando").lte("proximo_envio_em", agora.toISOString()).order("proximo_envio_em").limit(10);
  let feitos = 0;
  for (const cp of camps ?? []) {
    const minS = Math.max(10, cp.intervalo_min_seg);
    const maxS = Math.max(minS, cp.intervalo_max_seg);
    const espera = (minS + Math.random() * (maxS - minS)) * 1e3;
    const { data: pegou } = await db2.from("campanhas").update({ proximo_envio_em: new Date(agora.getTime() + espera).toISOString() }).eq("id", cp.id).eq("status", "enviando").lte("proximo_envio_em", agora.toISOString()).select("id");
    if (!pegou?.length) continue;
    const adiar = (quando) => db2.from("campanhas").update({ proximo_envio_em: quando.toISOString() }).eq("id", cp.id);
    const h = horaBrasilia2(agora);
    const dentro = cp.janela_inicio < cp.janela_fim ? h >= cp.janela_inicio && h < cp.janela_fim : h >= cp.janela_inicio || h < cp.janela_fim;
    if (!dentro) {
      await adiar(proximaAbertura(agora, cp.janela_inicio));
      continue;
    }
    const { data: env } = await db2.from("campanha_envios").select("id, contato_id").eq("campanha_id", cp.id).eq("status", "pendente").order("ordem").limit(1).maybeSingle();
    if (!env) {
      await db2.from("campanhas").update({ status: "concluida", concluido_em: agora.toISOString(), proximo_envio_em: null }).eq("id", cp.id);
      continue;
    }
    const ignorar = async (erro) => {
      await db2.from("campanha_envios").update({ status: "ignorado", erro }).eq("id", env.id);
      await adiar(new Date(agora.getTime() + 3e3));
    };
    const { data: linha } = await db2.from("contatos").select(CAMPOS_CONTATO).eq("id", env.contato_id).maybeSingle();
    if (!linha) {
      await ignorar("contato apagado");
      continue;
    }
    const c = linhaParaContato(linha);
    if (c.etiquetas.includes(ETIQUETA_SAIR)) {
      await ignorar("pediu para não receber");
      continue;
    }
    const { data: num } = await db2.from("numeros").select("id, status").eq("id", c.numero_id ?? "").maybeSingle();
    if (!num || num.status !== "conectado") {
      await ignorar("chip desconectado");
      continue;
    }
    const { count } = await db2.from("campanha_envios").select("id", { count: "exact", head: true }).eq("numero_id", num.id).eq("status", "enviado").gte("enviado_em", inicioDoDiaBrasilia(agora).toISOString());
    if ((count ?? 0) >= cp.limite_diario_chip) {
      await adiar(new Date(agora.getTime() + 30 * 6e4));
      continue;
    }
    try {
      const envio = criarEnvio(db2, cfg);
      const rodape = cp.incluir_sair ? "\n\n_Se não quiser mais receber, responda SAIR._" : "";
      const texto = (preencher(spintax(cp.mensagem ?? ""), c).trim() + rodape).trim();
      const saidas = [];
      if (cp.midia_url && (cp.midia_tipo === "imagem" || cp.midia_tipo === "video")) {
        saidas.push({ tipo: cp.midia_tipo, url: cp.midia_url, legenda: texto, esperaMs: 2500 });
      } else {
        if (cp.midia_url && cp.midia_tipo === "audio") saidas.push({ tipo: "audio", url: cp.midia_url, esperaMs: 3e3 });
        if (cp.midia_url && cp.midia_tipo === "arquivo") saidas.push({ tipo: "arquivo", url: cp.midia_url, nome: "arquivo", esperaMs: 2e3 });
        if (texto) saidas.push({ tipo: "texto", texto, esperaMs: 2500 });
      }
      for (const s of saidas) {
        await envio.enviar(c, s);
        await db2.from("mensagens").insert({
          dono_id: c.dono_id,
          contato_id: c.id,
          autor: "robo",
          tipo: s.tipo,
          conteudo: s.tipo === "texto" ? s.texto : "legenda" in s ? s.legenda : null,
          midia_url: "url" in s ? s.url : null
        });
      }
      await db2.from("campanha_envios").update({ status: "enviado", numero_id: num.id, enviado_em: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", env.id);
      await db2.from("campanhas").update({ enviados: (cp.enviados ?? 0) + 1 }).eq("id", cp.id);
      const patch2 = { ultima_msg_em: (/* @__PURE__ */ new Date()).toISOString() };
      if (cp.funil_id) {
        Object.assign(patch2, { funil_id: cp.funil_id, bloco_atual: null, finalizado: false, aguardando: null, pix_ativo: null, robo_ativo: true });
        await db2.from("agendamentos").update({ feito: true }).eq("contato_id", c.id).eq("feito", false);
      }
      await db2.from("contatos").update(patch2).eq("id", c.id);
      feitos++;
    } catch (e) {
      await db2.from("campanha_envios").update({ status: "falhou", erro: String(e.message).slice(0, 300) }).eq("id", env.id);
      await db2.from("campanhas").update({ falhas: (cp.falhas ?? 0) + 1 }).eq("id", cp.id);
    }
  }
  return feitos;
}

// supabase/functions/motor/voz.ts
var API = "https://api.elevenlabs.io/v1";
var MODELOS = { natural: "eleven_v4", qualidade: "eleven_multilingual_v2", economia: "eleven_flash_v2_5" };
function modeloValido(m) {
  return m === "natural" || m === "economia" ? m : "qualidade";
}
var ETIQUETA = /\[[^\]\n]{1,40}\]\s*/g;
function semEtiquetas(t) {
  return t.replace(ETIQUETA, "").replace(/[ \t]{2,}/g, " ").trim();
}
function ajustes(modelo) {
  if (modelo === MODELOS.natural) return { stability: 0.5, similarity_boost: 0.85, use_speaker_boost: true };
  return { stability: 0.45, similarity_boost: 0.85, style: 0.15, use_speaker_boost: true };
}
async function configVoz(db2, donoId) {
  const { data } = await db2.from("voz_config").select("apikey, voice_id, modelo").eq("dono_id", donoId).maybeSingle();
  return data ?? null;
}
async function sha(t) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
function erroEleven(status, texto) {
  let msg = texto;
  try {
    const j = JSON.parse(texto);
    msg = j?.detail?.message ?? j?.detail?.status ?? (typeof j?.detail === "string" ? j.detail : "") ?? texto;
  } catch {
  }
  msg = String(msg || "sem detalhes").slice(0, 220);
  if (status === 401) return new Error(`ElevenLabs recusou a chave de API (${msg})`);
  if (/quota|credits|character_limit/i.test(msg)) return new Error(`Os créditos da ElevenLabs acabaram este mês (${msg})`);
  if (/can_not_use_instant_voice_cloning|subscription|upgrade|plan/i.test(msg)) return new Error(`Seu plano da ElevenLabs não permite clonar voz: precisa do Starter ou maior (${msg})`);
  return new Error(`ElevenLabs recusou (${status}): ${msg}`);
}
async function audioComVoz(db2, donoId, texto, cfg, forcarModelo, formato = "mp3") {
  const c = cfg ?? await configVoz(db2, donoId);
  if (!c?.apikey || !c.voice_id) return null;
  if (formato === "ogg") {
    try {
      return await gerarComReserva(db2, donoId, c, texto, forcarModelo, "ogg");
    } catch (e) {
      if (/créditos|chave de API|plano/i.test(e.message)) throw e;
      console.error(`[voz] ogg falhou, usando mp3: ${e.message}`);
    }
  }
  return await gerarComReserva(db2, donoId, c, texto, forcarModelo, "mp3");
}
async function gerarComReserva(db2, donoId, c, texto, forcarModelo, fmt) {
  const escolhido = forcarModelo ?? modeloValido(c.modelo);
  try {
    return await gerar(db2, donoId, c, texto, escolhido, fmt);
  } catch (e) {
    if (escolhido !== "natural" || forcarModelo || /chave de API|créditos|plano/i.test(e.message)) throw e;
    return await gerar(db2, donoId, c, texto, "qualidade", fmt);
  }
}
async function gerar(db2, donoId, c, texto, chave, fmt = "mp3") {
  const modelo = MODELOS[chave];
  const t = (chave === "natural" ? texto.trim() : semEtiquetas(texto)).slice(0, 2500);
  if (!semEtiquetas(t)) return null;
  const nome = `${await sha(`${c.voice_id}|${modelo}|${t}`)}.${fmt}`;
  const caminho = `${donoId}/${nome}`;
  const publica = db2.storage.from("voz").getPublicUrl(caminho).data.publicUrl;
  const { data: achou } = await db2.storage.from("voz").list(donoId, { search: nome, limit: 1 });
  if (achou?.some((f) => f.name === nome)) return publica;
  const r = await fetch(`${API}/text-to-speech/${encodeURIComponent(c.voice_id)}?output_format=${fmt === "ogg" ? "opus_48000_32" : "mp3_44100_128"}`, {
    method: "POST",
    headers: { "xi-api-key": c.apikey, "content-type": "application/json", accept: fmt === "ogg" ? "audio/ogg" : "audio/mpeg" },
    body: JSON.stringify({
      text: t,
      model_id: modelo,
      language_code: modelo === MODELOS.economia ? "pt" : void 0,
      voice_settings: ajustes(modelo)
    }),
    signal: AbortSignal.timeout(6e4)
  });
  if (!r.ok) throw erroEleven(r.status, await r.text());
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (fmt === "ogg" && String.fromCharCode(...bytes.slice(0, 4)) !== "OggS") throw new Error("a ElevenLabs não devolveu Ogg");
  const { error } = await db2.storage.from("voz").upload(caminho, bytes, { contentType: fmt === "ogg" ? "audio/ogg" : "audio/mpeg", upsert: true });
  if (error) throw new Error(`não consegui guardar o áudio (${error.message})`);
  return publica;
}
async function narracaoComTempos(db2, donoId, texto, nome) {
  const c = await configVoz(db2, donoId);
  if (!c?.apikey || !c.voice_id) throw new Error("voz clonada não configurada");
  const tentar = async (modelo) => {
    const r = await fetch(`${API}/text-to-speech/${encodeURIComponent(c.voice_id)}/with-timestamps?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": c.apikey, "content-type": "application/json" },
      body: JSON.stringify({ text: modelo === MODELOS.natural ? texto : semEtiquetas(texto), model_id: modelo, voice_settings: ajustes(modelo) }),
      signal: AbortSignal.timeout(12e4)
    });
    if (!r.ok) throw erroEleven(r.status, await r.text());
    return await r.json();
  };
  let j;
  try {
    j = await tentar(MODELOS[modeloValido(c.modelo)]);
  } catch (e) {
    if (/chave de API|créditos/i.test(e.message)) throw e;
    j = await tentar(MODELOS.qualidade);
  }
  const bin = Uint8Array.from(atob(j.audio_base64), (ch) => ch.charCodeAt(0));
  const seguro = nome.replace(/[^a-z0-9_-]/gi, "-").slice(0, 60);
  const mp3 = `${donoId}/narracoes/${seguro}.mp3`;
  const tempos = `${donoId}/narracoes/${seguro}.txt`;
  const up1 = await db2.storage.from("voz").upload(mp3, bin, { contentType: "audio/mpeg", upsert: true });
  if (up1.error) throw new Error(`não consegui guardar o mp3 (${up1.error.message})`);
  const up2 = await db2.storage.from("midias").upload(tempos, new TextEncoder().encode(JSON.stringify(j.alignment ?? j.normalized_alignment ?? null)), { contentType: "text/plain", upsert: true });
  if (up2.error) throw new Error(`não consegui guardar os tempos (${up2.error.message})`);
  return { mp3: db2.storage.from("voz").getPublicUrl(mp3).data.publicUrl, tempos: db2.storage.from("midias").getPublicUrl(tempos).data.publicUrl };
}

// supabase/functions/motor/index.ts
var db = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false }
});
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS"
};
function json(dados, status = 200) {
  return new Response(JSON.stringify(dados), { status, headers: { ...CORS, "content-type": "application/json" } });
}
async function travar(id) {
  const agora = /* @__PURE__ */ new Date();
  const { data } = await db.from("contatos").update({ processando_ate: new Date(agora.getTime() + 18e4).toISOString() }).eq("id", id).or(`processando_ate.is.null,processando_ate.lt.${agora.toISOString()}`).select("id");
  return Boolean(data?.length);
}
async function soltar(id) {
  await db.from("contatos").update({ processando_ate: null }).eq("id", id);
}
async function carregarContato(id) {
  const { data } = await db.from("contatos").select(CAMPOS_CONTATO).eq("id", id).maybeSingle();
  return data ? linhaParaContato(data) : null;
}
async function funilDoTeste(donoId, contatoId) {
  const { data: t } = await db.from("testes_ab").select("id, funis, pesos, criado_em").eq("dono_id", donoId).eq("ativo", true).maybeSingle();
  const teste = t;
  if (!teste?.funis?.length) return null;
  const { data: ct } = await db.from("contatos").select("teste_ab_id, variante, criado_em").eq("id", contatoId).maybeSingle();
  const atual = ct;
  if (atual?.teste_ab_id === teste.id && atual.variante && teste.funis.includes(atual.variante)) return atual.variante;
  if (atual?.teste_ab_id && atual.teste_ab_id !== teste.id) return null;
  if (!atual || new Date(atual.criado_em) < new Date(teste.criado_em)) return null;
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
async function funilPadraoDe(donoId, contato, texto) {
  const store = criarStore(db, donoId);
  const [{ data: funis }, { data: ct }] = await Promise.all([
    db.from("funis").select("id, padrao, entrada").eq("dono_id", donoId).eq("ativo", true).order("padrao", { ascending: false }).order("atualizado_em", { ascending: false }),
    db.from("contatos").select("meta_ad_id, numero_id").eq("id", contato.id).maybeSingle()
  ]);
  const anuncio = ct?.meta_ad_id ?? null;
  const numeroId = ct?.numero_id ?? null;
  let campanha = null;
  if (anuncio) {
    const { data: ad } = await db.from("meta_anuncios").select("campanha_id").eq("dono_id", donoId).eq("id", anuncio).maybeSingle();
    campanha = ad?.campanha_id ?? null;
  }
  const lista = funis ?? [];
  const temRegra = lista.some((f) => f.entrada?.anuncios?.length || f.entrada?.campanhas?.length || f.entrada?.palavras?.trim());
  if (temRegra) {
    const esc = escolherFunil(lista, { anuncio, campanha, texto });
    if (esc && esc.motivo !== "padrão") {
      const { data: tAtivo } = await db.from("testes_ab").select("funis").eq("dono_id", donoId).eq("ativo", true).maybeSingle();
      if (tAtivo?.funis?.includes(esc.id)) {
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
  if (numeroId) {
    const { data: num } = await db.from("numeros").select("funil_id").eq("id", numeroId).maybeSingle();
    const fid = num?.funil_id;
    if (fid && lista.some((x) => x.id === fid)) {
      const f = await store.funil(fid);
      if (f) {
        console.log(`[motor ${donoId.slice(0, 6)}] funil escolhido pela instância`);
        return f;
      }
    }
  }
  const ab = await funilDoTeste(donoId, contato.id);
  if (ab) {
    const f = await store.funil(ab);
    if (f) return f;
  }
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
function ctxPara(donoId, simulacao, cfg) {
  const envio = simulacao ? envioSimulado : criarEnvio(db, cfg);
  return {
    store: criarStore(db, donoId),
    envio,
    log: (m) => console.log(`[motor ${donoId.slice(0, 6)}] ${m}`),
    ia: (c, cfgBloco) => responderIA(db, donoId, c, cfgBloco),
    // na API oficial a voz sai em .ogg Opus (mensagem de voz "gravada na hora"); na Evolution segue mp3
    voz: async (c, texto) => audioComVoz(db, donoId, texto, null, void 0, await envio.ehOficial?.(c) ? "ogg" : "mp3")
  };
}
async function rotaIA(req) {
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
    const provedor = String(corpo.provedor ?? "");
    if (!["openai", "anthropic", "gemini"].includes(provedor)) return json({ erro: "Escolha a IA." }, 400);
    const modelo = String(corpo.modelo ?? "").trim() || MODELO_PADRAO[provedor];
    const chave = String(corpo.chave ?? "").trim() || (atual?.provedor === provedor ? atual.chave : "");
    if (!chave) return json({ erro: "Cole a chave de API." }, 400);
    let endereco = String(corpo.endereco ?? "").trim().replace(/\/+$/, "") || null;
    if (provedor === "gemini") endereco = null;
    if (endereco) {
      let u;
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
      return json({ erro: `${endereco ? `O endereço ${new URL(endereco).host}` : `A ${provedor === "openai" ? "OpenAI" : provedor === "anthropic" ? "Anthropic" : "Google"}`} recusou: ${e.message}`.slice(0, 300) }, 400);
    }
    const { error } = await db.from("ia_config").upsert({ dono_id: donoId, provedor, modelo, chave, endereco, atualizado_em: (/* @__PURE__ */ new Date()).toISOString() });
    if (error) return json({ erro: "Não consegui salvar." }, 500);
    return json({ ok: true, provedor, modelo, final_chave: chave.slice(-4) });
  }
  return json({ erro: "ação desconhecida" }, 400);
}
async function usuarioDoJwt(req) {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data: u } = await db.auth.getUser(jwt);
  return u?.user?.id ?? null;
}
async function numeros(req) {
  const corpo = await req.json().catch(() => ({}));
  let donoId = null;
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
async function gateway(req) {
  const donoId = await usuarioDoJwt(req);
  if (!donoId) return json({ erro: "não autenticado" }, 401);
  const r = await rotaGateway(db, donoId, await req.json().catch(() => ({})));
  return json(r, "erro" in r && r.erro ? 400 : 200);
}
async function confirmarPagamento(pagamentoId, cfg) {
  const { data: pg } = await db.from("pagamentos").update({ status: "pago", pago_em: (/* @__PURE__ */ new Date()).toISOString(), verificar_em: null }).eq("id", pagamentoId).neq("status", "pago").select("id, contato_id, dono_id").maybeSingle();
  if (!pg) return false;
  for (let i = 0; i < 8; i++) {
    if (await travar(pg.contato_id)) {
      try {
        const contato = await carregarContato(pg.contato_id);
        if (contato) {
          const esperado = contato.pix_ativo?.pagamento_id === pg.id;
          await pixPago(ctxPara(pg.dono_id, false, cfg), contato, pg.id);
          if (!esperado) {
            await db.from("avisos").insert({
              dono_id: pg.dono_id,
              contato_id: pg.contato_id,
              tipo: "venda",
              texto: `Pix pago fora da hora (depois de expirar ou de outra conversa) por ${contato.nome ?? contato.telefone}. Confira e entregue manualmente em Conversas.`,
              link: "/conversas"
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
  await db.from("agendamentos").insert({ dono_id: pg.dono_id, contato_id: pg.contato_id, tipo: "pix_pago", dados: { pagamento_id: pg.id }, executar_em: new Date(Date.now() + 5e3).toISOString() });
  return true;
}
async function avisoPagBank(req, cfg) {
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
async function gatewayPago(gw, donoId, gatewayId, valorCentavos) {
  if (gw.gateway === "livepix") return await cobrancaLivePixPaga(db, gw, donoId, gatewayId, valorCentavos);
  if (gw.gateway === "asaas") return await pixAsaasPago(gw, gatewayId, valorCentavos);
  return (await pedidoPago(gw, gatewayId)).pago;
}
async function avisoLivePix(req, cfg) {
  const u = new URL(req.url);
  const donoId = u.searchParams.get("d") ?? "";
  const corpo = await req.json().catch(() => ({}));
  const gw = /^[0-9a-f-]{36}$/.test(donoId) ? await configGateway(db, donoId) : null;
  if (!gw || gw.gateway !== "livepix" || u.searchParams.get("s") !== gw.segredo_webhook) return json({ erro: "aviso inválido" }, 401);
  const recurso = corpo?.resource ?? {};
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
async function avisoAsaas(req, cfg) {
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
async function voltaLivePix(req, cfg) {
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
      if (pg && pg.status !== "pago" && pg.gateway_id && await cobrancaLivePixPaga(db, gw, donoId, pg.gateway_id, pg.valor_centavos)) await confirmarPagamento(pg.id, cfg);
    }
  } catch (e) {
    console.error("volta LivePix", e);
  }
  return new Response(null, { status: 302, headers: { location: destino } });
}
async function conferirPendentes(cfg) {
  const agora = /* @__PURE__ */ new Date();
  const { data: pendentes } = await db.from("pagamentos").select("id, dono_id, gateway, gateway_id, valor_centavos, criado_em").eq("status", "pendente").in("gateway", ["pagbank", "livepix", "asaas"]).not("gateway_id", "is", null).lte("verificar_em", agora.toISOString()).order("verificar_em").limit(8);
  let pagos = 0;
  for (const p of pendentes ?? []) {
    const idadeMin = (agora.getTime() - new Date(p.criado_em).getTime()) / 6e4;
    const prox = idadeMin > 2880 ? null : new Date(agora.getTime() + (idadeMin < 60 ? 6e4 : 6e5)).toISOString();
    await db.from("pagamentos").update({ verificar_em: prox }).eq("id", p.id);
    try {
      const gw = await configGateway(db, p.dono_id);
      if (!gw || gw.gateway !== p.gateway) continue;
      if (await gatewayPago(gw, p.dono_id, p.gateway_id, p.valor_centavos) && await confirmarPagamento(p.id, cfg)) pagos++;
    } catch (e) {
      console.error("conferir Pix", p.id, e);
    }
  }
  return pagos;
}
async function donoInterno(req) {
  const seg = req.headers.get("x-segredo");
  const dono = req.headers.get("x-dono");
  if (!seg || !dono) return null;
  const cfg = await configMotor(db);
  return cfg.segredo_relogio && seg === cfg.segredo_relogio ? dono : null;
}
async function reiniciarFluxo(req) {
  const donoId = await usuarioDoJwt(req) ?? await donoInterno(req);
  if (!donoId) return json({ erro: "não autenticado" }, 401);
  const corpo = await req.json().catch(() => ({}));
  const { data: linha } = await db.from("contatos").select(CAMPOS_CONTATO).eq("id", String(corpo.contato_id ?? "")).eq("dono_id", donoId).maybeSingle();
  if (!linha) return json({ erro: "contato não encontrado" }, 404);
  const contato = linhaParaContato(linha);
  const store = criarStore(db, donoId);
  const funil = corpo.funil_id ? await store.funil(String(corpo.funil_id)) : await funilPadraoDe(donoId, contato);
  if (!funil) return json({ erro: "Nenhum funil ativo para reiniciar. Ative um funil ou escolha qual usar." }, 400);
  if (!await travar(contato.id)) return json({ erro: "O robô está respondendo esse contato agora. Tente de novo em alguns segundos." }, 409);
  try {
    await db.from("pagamentos").update({ status: "expirado", verificar_em: null }).eq("contato_id", contato.id).eq("status", "pendente");
    const cfg = await configMotor(db);
    const ctx = ctxPara(donoId, contato.simulacao, cfg);
    await ctx.store.cancelarAgendamentos(contato);
    const reset = { funil_id: funil.id, aguardando: null, bloco_atual: null, finalizado: false, pix_ativo: null, robo_ativo: true };
    Object.assign(contato, reset);
    await ctx.store.atualizarContato(contato, reset);
    const blocoId = corpo.bloco_id ? String(corpo.bloco_id) : "";
    if (blocoId) {
      if (!funil.grafo.nodes.some((n) => n.id === blocoId)) return json({ erro: "Esse bloco não existe mais no funil. Atualize a página." }, 400);
      try {
        await executarDesde(ctx, contato, funil, blocoId, "");
      } catch (e) {
        return json({ erro: `Não consegui rodar o bloco: ${e.message}` }, 500);
      }
      return json({ ok: true, iniciado: true, bloco: blocoId });
    }
    if (corpo.agora === false) return json({ ok: true, iniciado: false });
    try {
      await iniciar(ctx, contato, funil);
    } catch (e) {
      return json({ ok: true, iniciado: false, aviso: `Fluxo reiniciado, mas não consegui mandar a primeira mensagem agora (${e.message}). Ele começa quando o cliente mandar mensagem.` });
    }
    return json({ ok: true, iniciado: true });
  } finally {
    await soltar(contato.id);
  }
}
async function pagamentoCaiu(req) {
  const donoId = await usuarioDoJwt(req) ?? await donoInterno(req);
  if (!donoId) return json({ erro: "não autenticado" }, 401);
  const corpo = await req.json().catch(() => ({}));
  const { data: linha } = await db.from("contatos").select(CAMPOS_CONTATO).eq("id", String(corpo.contato_id ?? "")).eq("dono_id", donoId).maybeSingle();
  if (!linha) return json({ erro: "contato não encontrado" }, 404);
  const contato = linhaParaContato(linha);
  const { data: pg } = await db.from("pagamentos").select("id, produto_id, valor_centavos, tipo, status").eq("contato_id", contato.id).in("status", ["pendente", "expirado"]).order("criado_em", { ascending: false }).limit(1).maybeSingle();
  if (!pg) return json({ erro: "Esse cliente não tem Pix em aberto para confirmar." }, 400);
  if (!await travar(contato.id)) return json({ erro: "O robô está respondendo esse contato agora. Tente de novo em alguns segundos." }, 409);
  try {
    const store = criarStore(db, donoId);
    let ativo = contato.pix_ativo && contato.pix_ativo.pagamento_id === pg.id ? contato.pix_ativo : null;
    if (!ativo) {
      const funil = contato.funil_id ? await store.funil(contato.funil_id) : await funilPadraoDe(donoId, contato);
      const bloco = funil?.grafo.nodes.find((n) => n.data.tipo === "pix" && String(n.data.config?.produtoId ?? "") === String(pg.produto_id ?? "")) ?? funil?.grafo.nodes.find((n) => n.data.tipo === "pix");
      if (!funil || !bloco) return json({ erro: "Não achei o bloco de Pix desse produto no funil. Entregue pelo 📦." }, 400);
      ativo = { bloco: bloco.id, pagamento_id: pg.id, funil_id: funil.id, tipo: pg.tipo === "upsell" ? "upsell" : "principal" };
    }
    await db.from("pagamentos").update({ status: "pago", pago_em: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", pg.id);
    const cfg = await configMotor(db);
    const ctx = ctxPara(donoId, contato.simulacao, cfg);
    const patch2 = { pix_ativo: ativo, robo_ativo: true };
    Object.assign(contato, patch2);
    await ctx.store.atualizarContato(contato, patch2);
    await db.from("contatos").update({ robo_retomar_em: null }).eq("id", contato.id);
    await pixPago(ctx, contato, pg.id);
    return json({ ok: true, pagamento: pg.id });
  } catch (e) {
    return json({ erro: `Não consegui confirmar: ${e.message}` }, 500);
  } finally {
    await soltar(contato.id);
  }
}
async function enviarManual(req) {
  const donoId = await usuarioDoJwt(req) ?? await donoInterno(req);
  if (!donoId) return json({ erro: "não autenticado" }, 401);
  const corpo = await req.json().catch(() => ({}));
  const { data: linha } = await db.from("contatos").select(CAMPOS_CONTATO).eq("id", String(corpo.contato_id ?? "")).eq("dono_id", donoId).maybeSingle();
  if (!linha) return json({ erro: "conversa não encontrada" }, 404);
  const contato = linhaParaContato(linha);
  if (contato.simulacao) return json({ erro: "conversa de simulação" }, 400);
  const cfg = await configMotor(db);
  const envio = criarEnvio(db, cfg);
  const saidas = [];
  let produtoEntregue = null;
  if (corpo.produto_id) {
    const { data: p } = await db.from("produtos").select("id, nome, preco_centavos, entrega_tipo, entrega_conteudo, mensagem_entrega, bonus").eq("id", String(corpo.produto_id)).eq("dono_id", donoId).maybeSingle();
    if (!p) return json({ erro: "produto não encontrado" }, 404);
    if (!p.entrega_conteudo) return json({ erro: `O produto “${p.nome}” não tem arquivo/link de entrega cadastrado (Produtos e Pix).` }, 400);
    const msg = String(corpo.texto ?? "").trim() || preencher(p.mensagem_entrega || "Aqui está o seu {produto} 👇", contato, { produto: p.nome, preco: (p.preco_centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) });
    if (msg) saidas.push({ tipo: "texto", texto: msg.slice(0, 4e3), esperaMs: 1500 });
    saidas.push(...saidasDoProduto(p, 1500));
    produtoEntregue = { id: p.id, preco_centavos: p.preco_centavos, nome: p.nome };
  } else if (corpo.midia) {
    const m = corpo.midia;
    const url = String(m.url ?? "");
    if (!url.includes(`/storage/v1/object/public/midias/${donoId}/`)) return json({ erro: "arquivo inválido" }, 400);
    const tipo = ["imagem", "video", "audio", "arquivo"].includes(String(m.tipo)) ? String(m.tipo) : "arquivo";
    const legenda = String(corpo.texto ?? "").trim().slice(0, 1e3);
    if (tipo === "audio") {
      saidas.push({ tipo: "audio", url, esperaMs: 1500 });
      if (legenda) saidas.push({ tipo: "texto", texto: legenda, esperaMs: 800 });
    } else if (tipo === "arquivo") {
      saidas.push({ tipo: "arquivo", url, nome: String(m.nome ?? "arquivo").slice(0, 120), esperaMs: 1500 });
      if (legenda) saidas.push({ tipo: "texto", texto: legenda, esperaMs: 800 });
    } else saidas.push({ tipo, url, legenda, esperaMs: 1500 });
  } else {
    const texto = String(corpo.texto ?? "").trim().slice(0, 4e3);
    if (!texto) return json({ erro: "mensagem vazia" }, 400);
    saidas.push({ tipo: "texto", texto, esperaMs: 0 });
  }
  for (const sd of saidas) {
    try {
      await envio.enviar(contato, sd);
    } catch (e) {
      return json({ erro: `Não consegui enviar: ${e.message}` }, 400);
    }
    await db.from("mensagens").insert({
      dono_id: donoId,
      contato_id: contato.id,
      autor: "humano",
      tipo: sd.tipo,
      conteudo: sd.tipo === "texto" ? sd.texto : "legenda" in sd ? sd.legenda || null : sd.tipo === "arquivo" ? sd.nome : null,
      midia_url: "url" in sd ? sd.url : null
    });
  }
  const patch2 = { ultima_msg_em: (/* @__PURE__ */ new Date()).toISOString() };
  if (corpo.pausar_robo !== false) Object.assign(patch2, { robo_ativo: false, robo_retomar_em: null });
  if (produtoEntregue && corpo.registrar_venda) {
    const valor = Math.max(0, Math.round(Number(corpo.valor_centavos ?? produtoEntregue.preco_centavos)));
    const { data: pg } = await db.from("pagamentos").insert({ dono_id: donoId, contato_id: contato.id, produto_id: produtoEntregue.id, tipo: "principal", valor_centavos: valor, taxa_centavos: 0, status: "pendente", gateway: "manual", simulacao: false }).select("id").single();
    if (pg) await db.from("pagamentos").update({ status: "pago", pago_em: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", pg.id);
    let tagCompra = "comprou";
    const { data: fct } = await db.from("contatos").select("funil_id").eq("id", contato.id).maybeSingle();
    if (fct?.funil_id) {
      const { data: fu } = await db.from("funis").select("grafo").eq("id", fct.funil_id).maybeSingle();
      for (const n of fu?.grafo?.nodes ?? []) {
        for (const a of n?.data?.tipo === "acao" ? n.data.config?.acoes ?? [] : []) {
          if (a.tipo === "etiqueta_add" && /^comprou/i.test(String(a.valor))) tagCompra = String(a.valor);
        }
      }
    }
    patch2.etiquetas = [.../* @__PURE__ */ new Set([...contato.etiquetas.filter((e) => e !== "pix-pendente" && e !== "pix-expirado"), tagCompra])];
    await db.from("pagamentos").update({ status: "expirado" }).eq("contato_id", contato.id).eq("status", "pendente").neq("id", pg?.id ?? "");
    await ctxPara(donoId, false, cfg).store.cancelarAgendamentos(contato);
    Object.assign(patch2, { pix_ativo: null, aguardando: null, finalizado: true });
    try {
      await evento(ctxPara(donoId, false, cfg), contato, "pagou");
    } catch {
    }
  }
  await db.from("contatos").update(patch2).eq("id", contato.id);
  return json({ ok: true, enviados: saidas.length });
}
async function simular(req) {
  const corpo = await req.json().catch(() => ({}));
  let donoId = null;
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
    const { data: novo } = await db.from("contatos").insert({ dono_id: donoId, telefone, nome: null, simulacao: true, funil_id: funilId }).select(CAMPOS_CONTATO).single();
    linha = novo;
    await evento(ctx, linhaParaContato(linha), "novo_contato");
  }
  const contato = linhaParaContato(linha);
  const inicio = new Date(Date.now() - 1e3).toISOString();
  const funil = await ctx.store.funil(funilId);
  if (acao === "mensagem") {
    const texto = String(corpo.texto ?? "").slice(0, 2e3);
    await db.from("mensagens").insert({ dono_id: donoId, contato_id: contato.id, autor: "cliente", tipo: "texto", conteudo: texto });
    await db.from("contatos").update({ ultima_msg_em: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", contato.id);
    await receberMensagem(ctx, contato, async () => funil, texto);
  } else if (acao === "pagar") {
    if (contato.pix_ativo) {
      await db.from("pagamentos").update({ status: "pago", pago_em: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", contato.pix_ativo.pagamento_id);
      await pixPago(ctx, contato, contato.pix_ativo.pagamento_id);
    }
  } else if (acao === "avancar") {
    const { data: prox2 } = await db.from("agendamentos").select("id, tipo, dados").eq("contato_id", contato.id).eq("feito", false).order("executar_em").limit(1).maybeSingle();
    if (prox2) {
      await db.from("agendamentos").update({ feito: true }).eq("id", prox2.id);
      await executarAgendamento(ctx, contato, prox2.tipo, prox2.dados ?? {});
    }
  }
  const atual = await carregarContato(contato.id);
  const { data: msgs } = await db.from("mensagens").select("autor, tipo, conteudo, midia_url, criado_em").eq("contato_id", contato.id).gte("criado_em", acao === "estado" ? "1970-01-01" : inicio).order("criado_em");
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
      proxima_espera: prox ?? null
    }
  });
}
function textoDaMensagem(m) {
  if (!m) return "";
  return m.conversation ?? m.extendedTextMessage?.text ?? m.imageMessage?.caption ?? m.videoMessage?.caption ?? m.buttonsResponseMessage?.selectedDisplayText ?? m.listResponseMessage?.title ?? (m.audioMessage ? "[áudio]" : m.imageMessage ? "[imagem]" : m.stickerMessage ? "[figurinha]" : m.documentMessage ? "[arquivo]" : "");
}
function anuncioDaMensagem(d) {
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
    origem: { url: ad?.sourceUrl ?? ref?.sourceUrl ?? ref?.source_url ?? null, titulo: ad?.title ?? null, texto: ad?.body ?? null, em: (/* @__PURE__ */ new Date()).toISOString() }
  };
}
async function evolution(req, cfg) {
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
    const wuid = corpo.data?.wuid;
    if (status)
      await db.from("numeros").update({
        status,
        ...status === "conectado" ? { conectado_em: (/* @__PURE__ */ new Date()).toISOString() } : {},
        ...wuid ? { telefone: wuid.split("@")[0].split(":")[0] } : {}
      }).eq("id", numero.id);
    return json({ ok: true });
  }
  if (tipo !== "messages.upsert") return json({ ok: true });
  const d = corpo.data ?? {};
  const jid = d.key?.remoteJid ?? "";
  if (!jid.endsWith("@s.whatsapp.net")) return json({ ok: true });
  const telefone = jid.split("@")[0];
  const texto = textoDaMensagem(d.message);
  const donoId = numero.dono_id;
  let { data: linha } = await db.from("contatos").select(CAMPOS_CONTATO).eq("dono_id", donoId).eq("telefone", telefone).maybeSingle();
  if (d.key?.fromMe) {
    if (linha && pareceChavePix(d.message, texto)) {
      const campos = { ...linha.campos ?? {}, [MARCA_CHAVE]: (/* @__PURE__ */ new Date()).toISOString() };
      await db.from("contatos").update({ campos }).eq("id", linha.id);
      linha.campos = campos;
      await db.from("contatos").update({ robo_ativo: false, robo_retomar_em: new Date(Date.now() + RETOMAR_MS).toISOString() }).eq("id", linha.id).or("robo_ativo.eq.true,robo_retomar_em.not.is.null");
    }
    if (linha && texto.trim()) {
      const { data: ult } = await db.from("mensagens").select("conteudo").eq("contato_id", linha.id).in("autor", ["robo", "humano"]).gte("criado_em", new Date(Date.now() - 12e4).toISOString());
      const foiRobo = (ult ?? []).some((m) => (m.conteudo ?? "").trim() === texto.trim());
      if (!foiRobo) {
        await db.from("mensagens").insert({ dono_id: donoId, contato_id: linha.id, autor: "humano", tipo: "texto", conteudo: texto, wa_id: d.key?.id });
        await db.from("contatos").update({ robo_ativo: false, robo_retomar_em: new Date(Date.now() + RETOMAR_MS).toISOString() }).eq("id", linha.id).or("robo_ativo.eq.true,robo_retomar_em.not.is.null");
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
    comprovante: Boolean(d.message?.imageMessage || d.message?.documentMessage || d.message?.documentWithCaptionMessage) && d.key?.id ? { wa_id: d.key.id, ...d.message?.imageMessage ? {} : { arquivo: "1" } } : null,
    audio: d.message?.audioMessage && d.key?.id ? { wa_id: d.key.id } : null
  });
}
async function processarEntrada(cfg, e) {
  const { donoId, telefone } = e;
  let texto = e.texto;
  let linha = e.linha;
  const anuncio = e.anuncio;
  const ctx = ctxPara(donoId, false, cfg);
  if (linha && anuncio && linha.meta_ad_id !== anuncio.id) {
    await db.from("contatos").update({ meta_ad_id: anuncio.id, ctwa_clid: anuncio.ctwa, origem: anuncio.origem }).eq("id", linha.id);
  }
  if (!linha) {
    const { data: novo } = await db.from("contatos").insert({ dono_id: donoId, telefone, nome: e.nome, numero_id: e.numeroId, ...anuncio ? { meta_ad_id: anuncio.id, ctwa_clid: anuncio.ctwa, origem: anuncio.origem } : {} }).select(CAMPOS_CONTATO).single();
    linha = novo;
    await evento(ctx, linhaParaContato(linha), "novo_contato");
    if (linha) {
      const quem = primeiroNome(e.nome) || `+${telefone}`;
      const de = anuncio?.origem && typeof anuncio.origem.titulo === "string" ? ` · anúncio “${String(anuncio.origem.titulo).slice(0, 40)}”` : anuncio ? " · veio de anúncio" : "";
      const trecho = texto.trim().slice(0, 90);
      await db.from("avisos").insert({
        dono_id: donoId,
        tipo: "lead",
        texto: `Novo lead: ${quem}${de}${trecho ? ` — “${trecho}”` : ""}`,
        link: `/conversas?c=${linha.id}`,
        push_titulo: "💬 Novo lead!",
        push_corpo: `${quem} chamou no WhatsApp${de}${trecho ? `: “${trecho}”` : ""}`
      }).then(({ error }) => error && console.error("aviso de lead", error.message));
    }
  }
  const contato = linhaParaContato(linha);
  const { data: msgCliente } = await db.from("mensagens").insert({ dono_id: donoId, contato_id: contato.id, autor: "cliente", tipo: "texto", conteudo: texto, wa_id: e.waId }).select("id").single();
  if (e.audio && msgCliente?.id) {
    const midia = await guardarAudioRecebido(db, cfg, { donoId, contatoId: contato.id, numeroId: e.numeroId, mensagemId: msgCliente.id, waId: e.audio.wa_id, midiaOficial: e.audio.midia_oficial ?? null });
    const transcrito = midia ? await transcreverAudio(db, donoId, midia.bytes, midia.mime) : null;
    if (transcrito) {
      texto = transcrito;
      await db.from("mensagens").update({ conteudo: `🎤 ${transcrito}` }).eq("id", msgCliente.id);
    }
  }
  if (e.comprovante && msgCliente?.id) {
    await guardarImagemRecebida(db, cfg, { donoId, contatoId: contato.id, numeroId: e.numeroId, mensagemId: msgCliente.id, waId: e.comprovante.wa_id ?? null, midiaOficial: e.comprovante.midia_oficial ?? null }, e.comprovante.arquivo === "1");
  }
  if (e.comprovante && chaveEnviada(contato)) {
    await db.from("agendamentos").insert({ dono_id: donoId, contato_id: contato.id, tipo: "comprovante", executar_em: (/* @__PURE__ */ new Date()).toISOString(), dados: { ...e.comprovante, tentativa: 0 } });
    await db.from("contatos").update({ ultima_msg_em: (/* @__PURE__ */ new Date()).toISOString(), numero_id: e.numeroId }).eq("id", contato.id);
    return json({ ok: true, comprovante: true });
  }
  await db.from("contatos").update({ ultima_msg_em: (/* @__PURE__ */ new Date()).toISOString(), numero_id: e.numeroId }).eq("id", contato.id);
  const tresDias = new Date(Date.now() - 3 * 864e5).toISOString();
  await db.from("campanha_envios").update({ respondeu_em: (/* @__PURE__ */ new Date()).toISOString() }).eq("contato_id", contato.id).eq("status", "enviado").is("respondeu_em", null).gte("enviado_em", tresDias);
  if (ehPedidoSair(texto)) {
    const { count } = await db.from("campanha_envios").select("id", { count: "exact", head: true }).eq("contato_id", contato.id).eq("status", "enviado").gte("enviado_em", new Date(Date.now() - 7 * 864e5).toISOString());
    if (count) {
      if (!contato.etiquetas.includes(ETIQUETA_SAIR)) await db.from("contatos").update({ etiquetas: [...contato.etiquetas, ETIQUETA_SAIR] }).eq("id", contato.id);
      try {
        const confirma = "Tudo bem! Você não vai mais receber nossas mensagens. 👍";
        await criarEnvio(db, cfg).enviar(contato, { tipo: "texto", texto: confirma, esperaMs: 1500 });
        await db.from("mensagens").insert({ dono_id: donoId, contato_id: contato.id, autor: "robo", tipo: "texto", conteudo: confirma });
      } catch (e2) {
        console.error("falha ao confirmar SAIR", e2);
      }
      return json({ ok: true, sair: true });
    }
  }
  if (!await travar(contato.id)) {
    await ctx.store.agendar(contato, "reprocessar", new Date(Date.now() + 3e3), { texto });
    return json({ ok: true, enfileirado: true });
  }
  const processar = (async () => {
    try {
      const atual = await carregarContato(contato.id);
      await receberMensagem(ctx, atual, () => funilPadraoDe(donoId, atual, texto), texto);
    } catch (e2) {
      console.error("erro ao processar mensagem", e2);
    } finally {
      await soltar(contato.id);
    }
  })();
  if (emSegundoPlano(processar)) return json({ ok: true, segundo_plano: true });
  await processar;
  return json({ ok: true });
}
async function oficial(req, cfg) {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const ok = url.searchParams.get("hub.mode") === "subscribe" && cfg.oficial_verify_token && url.searchParams.get("hub.verify_token") === cfg.oficial_verify_token;
    return ok ? new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 }) : new Response("token inválido", { status: 403 });
  }
  const bruto = await req.text();
  let corpo = null;
  try {
    corpo = JSON.parse(bruto);
  } catch {
    return json({ ok: true });
  }
  const { entradas, falhas } = lerEntradas(corpo);
  const ids = [.../* @__PURE__ */ new Set([...entradas.map((x) => x.phoneNumberId), ...falhas.map((x) => x.phoneNumberId)])];
  for (const pid of ids) {
    const cred = await credDoPhoneId(db, pid);
    if (!cred) continue;
    if (cred.app_secret && !await assinaturaValida(cred.app_secret, bruto, req.headers.get("x-hub-signature-256"))) {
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
        comprovante: en.ehComprovante && en.midiaId ? { wa_id: en.waId, midia_oficial: en.midiaId, ...en.ehDocumento ? { arquivo: "1" } : {} } : null,
        audio: en.texto === "[áudio]" && en.midiaId ? { wa_id: en.waId || null, midia_oficial: en.midiaId } : null
      });
    }
  }
  return json({ ok: true });
}
function emSegundoPlano(p) {
  const rt = globalThis.EdgeRuntime;
  if (rt?.waitUntil) {
    rt.waitUntil(p);
    return true;
  }
  return false;
}
var RETOMAR_MS = 30 * 6e4;
async function retomarRobos(cfg) {
  const { data: lista } = await db.from("contatos").select("id, dono_id").eq("robo_ativo", false).not("robo_retomar_em", "is", null).lte("robo_retomar_em", (/* @__PURE__ */ new Date()).toISOString()).limit(20);
  for (const r of lista ?? []) {
    const { data: ok } = await db.from("contatos").update({ robo_ativo: true, robo_retomar_em: null }).eq("id", r.id).eq("robo_ativo", false).not("robo_retomar_em", "is", null).select("id");
    if (!ok?.length) continue;
    const contato = await carregarContato(r.id);
    const ag = contato?.aguardando;
    if (!contato || !ag || ag.tipo !== "esperar") continue;
    const { count } = await db.from("agendamentos").select("id", { count: "exact", head: true }).eq("contato_id", r.id).eq("feito", false);
    if (count) continue;
    if (!await travar(r.id)) continue;
    try {
      await executarAgendamento(ctxPara(r.dono_id, contato.simulacao, cfg), contato, "esperar", { bloco: ag.bloco, token: ag.token });
    } catch (e) {
      console.error("erro ao retomar funil", r.id, e);
    } finally {
      await soltar(r.id);
    }
  }
}
async function relogio(req, cfg) {
  if (!cfg.segredo_relogio || req.headers.get("x-segredo") !== cfg.segredo_relogio) return json({ erro: "segredo inválido" }, 401);
  await retomarRobos(cfg).catch((e) => console.error("erro ao retomar robôs", e));
  const { data: vencidos } = await db.from("agendamentos").select("id, dono_id, contato_id, tipo, dados").eq("feito", false).lte("executar_em", (/* @__PURE__ */ new Date()).toISOString()).order("executar_em").limit(40);
  let feitos = 0;
  await Promise.all((vencidos ?? []).map(async (a) => {
    const { data: pegou } = await db.from("agendamentos").update({ feito: true }).eq("id", a.id).eq("feito", false).select("id");
    if (!pegou?.length) return;
    if (!await travar(a.contato_id)) {
      await db.from("agendamentos").update({ feito: false, executar_em: new Date(Date.now() + 3e3).toISOString() }).eq("id", a.id);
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
            }
          },
          a.dono_id,
          contato,
          a.dados ?? {}
        );
      } else if (a.tipo === "pix_pago") {
        await pixPago(ctx, contato, String(a.dados?.pagamento_id ?? ""));
      } else if (a.tipo === "reprocessar") {
        await receberMensagem(ctx, contato, () => funilPadraoDe(a.dono_id, contato, String(a.dados?.texto ?? "")), String(a.dados?.texto ?? ""), { atrasada: true });
      } else {
        await executarAgendamento(ctx, contato, a.tipo, a.dados ?? {});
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
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const rota = new URL(req.url).pathname.replace(/^.*\/motor/, "") || "/";
  try {
    if (rota === "/saude") return json({ ok: true, motor: "xclozr", hora: (/* @__PURE__ */ new Date()).toISOString() });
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
      if (!cfg.segredo_relogio || req.headers.get("x-segredo") !== cfg.segredo_relogio) return json({ erro: "segredo inválido" }, 401);
      const corpo = await req.json().catch(() => ({}));
      try {
        return json(await narracaoComTempos(db, String(corpo.dono_id ?? ""), String(corpo.texto ?? "").slice(0, 3e3), String(corpo.nome ?? "narracao")));
      } catch (e) {
        return json({ erro: e.message }, 400);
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
