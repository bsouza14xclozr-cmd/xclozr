/// <reference lib="deno.ns" />
// XClozr — Músicas personalizadas (Suno pelo script do Tampermonkey).
//
//   POST /musica?k=SEGREDO&acao=pedido     ← bloco "Integração" do funil, corpo {"telefone":"{telefone}"}
//        lê as respostas salvas nos campos do contato, a IA escreve a letra e o pedido entra na fila
//   GET  /musica?k=SEGREDO&acao=proximo    ← script: pega o próximo pedido da fila (marca "gerando")
//   POST /musica?k=SEGREDO&acao=resultado  ← script: {id, clips:[{audio | audio_b64, capa, duracao, suno_id}]}
//        guarda os áudios no Storage e entrega no WhatsApp do cliente
//   POST /musica?k=SEGREDO&acao=falhou     ← script: {id, erro} (volta para a fila: no máximo 2 tentativas)
//   GET  /musica?k=SEGREDO&acao=status     ← resumo da fila
//
// Campos que o funil salva (bloco Pergunta / Menu): qtd (1 ou 2), m1_para, m1_quem, m1_ocasiao, m1_estilo, m1_historia, m1_voz.
// 1 clique no Suno = 2 versões da mesma letra: qtd 1 entrega a versão 1, qtd 2 entrega as 2 versões.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const db: SupabaseClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-chave",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { ...CORS, "content-type": "application/json" } });

type Cfg = Record<string, string>;
async function config(): Promise<Cfg> {
  const { data } = await db.from("motor_config").select("chave, valor");
  return Object.fromEntries((data ?? []).map((l: { chave: string; valor: string }) => [l.chave, l.valor]));
}

/* ------------------------------------------------------------------ */
/* IA: escreve título, estilo e letra                                   */
/* ------------------------------------------------------------------ */

type ConfigIA = { provedor: "openai" | "anthropic" | "gemini"; modelo: string; chave: string; endereco?: string | null };

function urlIA(cfg: ConfigIA, caminho: string) {
  const base = (cfg.endereco || "").trim().replace(/\/+$/, "").replace(/\/v1$/, "");
  if (base) return `${base}/v1${caminho}`;
  return `${cfg.provedor === "openai" ? "https://api.openai.com" : "https://api.anthropic.com"}/v1${caminho}`;
}

async function chamarIA(cfg: ConfigIA, sistema: string, pedido: string): Promise<string> {
  const sinal = AbortSignal.timeout(60_000);
  if (cfg.provedor === "anthropic") {
    const h: Record<string, string> = { "content-type": "application/json", "x-api-key": cfg.chave, "anthropic-version": "2023-06-01" };
    if (cfg.endereco) h.authorization = `Bearer ${cfg.chave}`;
    const r = await fetch(urlIA(cfg, "/messages"), {
      method: "POST",
      signal: sinal,
      headers: h,
      body: JSON.stringify({ model: cfg.modelo, max_tokens: 2500, system: sistema, messages: [{ role: "user", content: pedido }] }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message ?? `Claude ${r.status}`);
    return (j.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
  }
  if (cfg.provedor === "openai") {
    const r = await fetch(urlIA(cfg, "/chat/completions"), {
      method: "POST",
      signal: sinal,
      headers: { "content-type": "application/json", authorization: `Bearer ${cfg.chave}` },
      body: JSON.stringify({
        model: cfg.modelo,
        max_completion_tokens: 2500,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: sistema }, { role: "user", content: pedido }],
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message ?? `OpenAI ${r.status}`);
    return String(j.choices?.[0]?.message?.content ?? "");
  }
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.modelo)}:generateContent`, {
    method: "POST",
    signal: sinal,
    headers: { "content-type": "application/json", "x-goog-api-key": cfg.chave },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: sistema }] },
      contents: [{ role: "user", parts: [{ text: pedido }] }],
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: 5000 },
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message ?? `Gemini ${r.status}`);
  return (j.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
}

const SISTEMA_LETRA = `Você é um compositor brasileiro profissional que escreve músicas personalizadas de presente.
Escreva a letra em português do Brasil, natural, emocionante e fácil de cantar, com rimas e métrica boas.
Regras:
- Use o nome da pessoa homenageada no refrão e pelo menos mais uma vez.
- Use os detalhes da história que o cliente contou (lugares, apelidos, momentos), sem inventar fatos importantes.
- Estrutura com marcações em inglês entre colchetes, cada uma numa linha: [Intro] (opcional, curta), [Verse], [Pre-Chorus], [Chorus], [Verse], [Chorus], [Bridge], [Final Chorus], [Outro].
- Entre 24 e 40 linhas cantadas no total (música de 2 a 3 minutos). Versos curtos.
- Nada de palavrões, conteúdo sexual, ofensas, marcas ou nomes de artistas famosos.
- Se o pedido tiver algo ofensivo ou inadequado, escreva uma homenagem carinhosa e neutra.
Também defina:
- "titulo": curto, até 40 caracteres.
- "estilo": prompt de estilo para gerador de música, até 180 caracteres, em inglês, com gênero, instrumentos, clima, andamento e o tipo de voz (male vocals / female vocals). Sempre inclua "brazilian portuguese vocals". Nunca cite nomes de artistas.
Responda SOMENTE com JSON: {"titulo": "...", "estilo": "...", "letra": "..."} (a letra com \\n entre as linhas).`;

function extrairJson(t: string): Record<string, unknown> | null {
  const ini = t.indexOf("{");
  const fim = t.lastIndexOf("}");
  if (ini < 0 || fim <= ini) return null;
  try {
    return JSON.parse(t.slice(ini, fim + 1));
  } catch {
    return null;
  }
}

async function escreverLetra(donoId: string, dados: Record<string, string>) {
  const { data } = await db.from("ia_config").select("provedor, modelo, chave, endereco").eq("dono_id", donoId).maybeSingle();
  if (!data) throw new Error("Agente de IA não configurado (menu Agente de IA).");
  const pedido = [
    `Música para: ${dados.para || "(não informado)"}`,
    `Quem é essa pessoa para o cliente: ${dados.quem || "(não informado)"}`,
    `Ocasião: ${dados.ocasiao || "homenagem"}`,
    `Estilo/ritmo desejado: ${dados.estilo || "o que combinar com a ocasião"}`,
    `Voz: ${dados.voz || "o que combinar com o estilo"}`,
    `História e detalhes contados pelo cliente: ${dados.historia || "(sem detalhes)"}`,
  ].join("\n");
  let ultimoErro = "";
  for (let i = 0; i < 2; i++) {
    try {
      const j = extrairJson(await chamarIA(data as ConfigIA, SISTEMA_LETRA, pedido));
      const letra = String(j?.letra ?? "").trim().replace(/["']+$/, "");
      if (letra.length > 80) {
        return {
          titulo: String(j?.titulo ?? `Para ${dados.para || "você"}`).slice(0, 60),
          estilo: String(j?.estilo ?? "brazilian portuguese vocals, acoustic pop, emotional").slice(0, 200),
          letra: letra.slice(0, 2900),
        };
      }
      ultimoErro = "a IA não devolveu a letra";
    } catch (e) {
      ultimoErro = (e as Error).message;
    }
  }
  throw new Error(ultimoErro);
}

/* ------------------------------------------------------------------ */
/* WhatsApp: Evolution ou API oficial                                   */
/* ------------------------------------------------------------------ */

type Msg =
  | { tipo: "texto"; texto: string }
  | { tipo: "imagem"; url: string; legenda?: string }
  | { tipo: "audio"; url: string }
  | { tipo: "arquivo"; url: string; nome: string };

async function enviar(cfg: Cfg, numeroId: string, telefone: string, m: Msg) {
  const { data: numero } = await db.from("numeros").select("provedor, instancia").eq("id", numeroId).maybeSingle();
  if (!numero) throw new Error("contato sem número (chip) associado");

  if ((numero as { provedor?: string }).provedor === "oficial") {
    const { data: cred } = await db.from("whatsapp_oficial").select("phone_number_id, token").eq("numero_id", numeroId).maybeSingle();
    if (!cred) throw new Error("número da API oficial sem token salvo");
    const para = telefone.replace(/\D/g, "");
    const base = { messaging_product: "whatsapp", recipient_type: "individual", to: para };
    const corpo =
      m.tipo === "texto"
        ? { ...base, type: "text", text: { body: m.texto } }
        : m.tipo === "imagem"
        ? { ...base, type: "image", image: { link: m.url, ...(m.legenda ? { caption: m.legenda } : {}) } }
        : m.tipo === "audio"
        ? { ...base, type: "audio", audio: { link: m.url } }
        : { ...base, type: "document", document: { link: m.url, filename: m.nome } };
    const r = await fetch(`https://graph.facebook.com/v23.0/${cred.phone_number_id}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${cred.token}`, "content-type": "application/json" },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) throw new Error(`API oficial ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return;
  }

  const baseUrl = (cfg.evolution_url ?? "").replace(/\/+$/, "");
  if (!baseUrl || !cfg.evolution_apikey) throw new Error("Evolution não configurada");
  const inst = encodeURIComponent((numero as { instancia: string }).instancia);
  const [rota, corpo] =
    m.tipo === "texto"
      ? [`/message/sendText/${inst}`, { number: telefone, text: m.texto, delay: 1500 }]
      : m.tipo === "audio"
      ? [`/message/sendWhatsAppAudio/${inst}`, { number: telefone, audio: m.url, delay: 1500 }]
      : m.tipo === "imagem"
      ? [`/message/sendMedia/${inst}`, { number: telefone, mediatype: "image", media: m.url, caption: m.legenda, delay: 1200 }]
      : [`/message/sendMedia/${inst}`, { number: telefone, mediatype: "document", media: m.url, fileName: m.nome, delay: 1200 }];
  const r = await fetch(`${baseUrl}${rota}`, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: cfg.evolution_apikey },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(60_000),
  });
  if (!r.ok) throw new Error(`Evolution ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

async function registrar(donoId: string, contatoId: string | null, m: Msg) {
  if (!contatoId) return;
  await db.from("mensagens").insert({
    dono_id: donoId,
    contato_id: contatoId,
    autor: "robo",
    tipo: m.tipo,
    conteudo: m.tipo === "texto" ? m.texto : m.tipo === "imagem" ? m.legenda ?? "" : m.tipo === "arquivo" ? m.nome : "",
    midia_url: m.tipo === "texto" ? null : m.url,
  });
}

/* ------------------------------------------------------------------ */
/* Ações                                                                */
/* ------------------------------------------------------------------ */

const limpa = (v: unknown) => {
  const s = typeof v === "string" ? v.trim() : "";
  return /^\{[a-z0-9_]+\}$/i.test(s) ? "" : s.slice(0, 1500);
};

function dadosDaMusica(campos: Record<string, string>, n: 1 | 2) {
  const p = `m${n}_`;
  return {
    para: limpa(campos[`${p}para`]),
    quem: limpa(campos[`${p}quem`]),
    ocasiao: limpa(campos[`${p}ocasiao`]),
    estilo: limpa(campos[`${p}estilo`]),
    voz: limpa(campos[`${p}voz`]),
    historia: limpa(campos[`${p}historia`]),
  };
}

async function criarPedido(req: Request) {
  const corpo = await req.json().catch(() => ({}));
  const telefone = String(corpo.telefone ?? "").trim();
  if (!telefone) return json({ ok: false, erro: "telefone vazio" }, 400);

  const { data: contato } = await db
    .from("contatos")
    .select("id, dono_id, numero_id, telefone, campos, simulacao")
    .eq("telefone", telefone)
    .order("ultima_msg_em", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (!contato) return json({ ok: false, erro: "contato não encontrado" }, 404);

  const campos = (contato.campos ?? {}) as Record<string, string>;
  const qtd = /2/.test(String(corpo.qtd ?? campos.qtd ?? "")) ? 2 : 1;

  // não duplica se o funil chamar de novo para o mesmo cliente em pouco tempo
  const dezMin = new Date(Date.now() - 10 * 60_000).toISOString();
  const { data: recentes } = await db.from("musica_pedidos").select("id").eq("contato_id", contato.id).gte("criado_em", dezMin);
  if ((recentes ?? []).length) return json({ ok: true, repetido: true });

  // 1 clique no Suno gera 2 versões: comprou 1 → entrega a versão 1; comprou 2 → entrega as 2 versões
  const dados = { ...dadosDaMusica(campos, 1), qtd: String(qtd) };
  const { data: ped, error } = await db
    .from("musica_pedidos")
    .insert({ dono_id: contato.dono_id, contato_id: contato.id, numero_id: contato.numero_id, telefone: contato.telefone, ordem: 1, dados, status: "escrevendo" })
    .select("id")
    .single();
  if (error) return json({ ok: false, erro: error.message }, 500);
  const criados: string[] = [ped.id];
  try {
    const l = await escreverLetra(contato.dono_id, dados);
    await db.from("musica_pedidos").update({ ...l, status: "na_fila", atualizado_em: new Date().toISOString() }).eq("id", ped.id);
  } catch (e) {
    await db.from("musica_pedidos").update({ status: "erro", erro: `IA: ${(e as Error).message}`, atualizado_em: new Date().toISOString() }).eq("id", ped.id);
    await avisarDono(contato.dono_id, `⚠️ Música: não consegui escrever a letra do pedido de ${contato.telefone}. ${(e as Error).message}`);
  }
  return json({ ok: true, pedidos: criados });
}

async function proximo() {
  // pedidos presos em "gerando" há mais de 12 min voltam para a fila
  const preso = new Date(Date.now() - 12 * 60_000).toISOString();
  await db.from("musica_pedidos").update({ status: "na_fila" }).eq("status", "gerando").lt("pego_em", preso);

  for (let i = 0; i < 3; i++) {
    const { data: p } = await db
      .from("musica_pedidos")
      .select("id, titulo, estilo, letra, ordem, dados, tentativas")
      .eq("status", "na_fila")
      .order("criado_em", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (!p) return json({ pedido: null });
    const { data: pego } = await db
      .from("musica_pedidos")
      .update({ status: "gerando", pego_em: new Date().toISOString(), tentativas: (p.tentativas ?? 0) + 1 })
      .eq("id", p.id)
      .eq("status", "na_fila")
      .select("id")
      .maybeSingle();
    if (pego) return json({ pedido: { id: p.id, titulo: p.titulo, estilo: p.estilo, letra: p.letra, qtd: /2/.test(String(p.dados?.qtd ?? "")) ? 2 : 1 } });
  }
  return json({ pedido: null });
}

async function guardar(url: string, caminho: string): Promise<string> {
  const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`não baixei o arquivo (${r.status})`);
  const tipo = r.headers.get("content-type")?.split(";")[0] || (caminho.endsWith(".mp3") ? "audio/mpeg" : caminho.endsWith(".jpeg") ? "image/jpeg" : "audio/mp4");
  const bytes = new Uint8Array(await r.arrayBuffer());
  const { error } = await db.storage.from("musicas").upload(caminho, bytes, { contentType: tipo, upsert: true });
  if (error) throw new Error(`Storage: ${error.message}`);
  return db.storage.from("musicas").getPublicUrl(caminho).data.publicUrl;
}

/** MP3 convertido no navegador pelo script (o iPhone não abre o .m4a/opus do Suno). */
async function guardarBase64(b64: string, caminho: string): Promise<string> {
  const bin = atob(b64.replace(/^data:[^,]*,/, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const { error } = await db.storage.from("musicas").upload(caminho, bytes, { contentType: "audio/mpeg", upsert: true });
  if (error) throw new Error(`Storage: ${error.message}`);
  return db.storage.from("musicas").getPublicUrl(caminho).data.publicUrl;
}

async function resultado(req: Request, cfg: Cfg) {
  const corpo = await req.json().catch(() => ({}));
  const id = String(corpo.id ?? "");
  const { data: p } = await db.from("musica_pedidos").select("*").eq("id", id).maybeSingle();
  if (!p) return json({ ok: false, erro: "pedido não encontrado" }, 404);
  const qtd = /2/.test(String(p.dados?.qtd ?? "")) ? 2 : 1;
  const clips = (Array.isArray(corpo.clips) ? corpo.clips : []).filter((c: { audio?: string; audio_b64?: string }) => c?.audio || c?.audio_b64).slice(0, qtd);
  if (!clips.length) return json({ ok: false, erro: "sem áudios" }, 400);

  const audios: { url: string; capa: string | null; duracao: number | null; suno_id: string | null }[] = [];
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const url = c.audio_b64
      ? await guardarBase64(c.audio_b64, `${p.dono_id}/${p.id}-v${i + 1}.mp3`)
      : await guardar(c.audio, `${p.dono_id}/${p.id}-v${i + 1}.${/\.mp3(\?|$)/i.test(c.audio) ? "mp3" : "m4a"}`);
    let capa: string | null = null;
    if (c.capa) capa = await guardar(c.capa, `${p.dono_id}/${p.id}-capa${i + 1}.jpeg`).catch(() => null);
    audios.push({ url, capa, duracao: Number(c.duracao) || null, suno_id: c.suno_id ?? null });
  }
  await db.from("musica_pedidos").update({ audios, status: "pronta", erro: null, atualizado_em: new Date().toISOString() }).eq("id", p.id);

  try {
    await entregar(cfg, { ...p, audios });
    await db.from("musica_pedidos").update({ status: "entregue", atualizado_em: new Date().toISOString() }).eq("id", p.id);
    return json({ ok: true, entregue: true });
  } catch (e) {
    await db.from("musica_pedidos").update({ erro: `entrega: ${(e as Error).message}`, atualizado_em: new Date().toISOString() }).eq("id", p.id);
    await avisarDono(p.dono_id, `⚠️ Música pronta mas não consegui entregar para ${p.telefone}: ${(e as Error).message}`);
    return json({ ok: true, entregue: false, erro: (e as Error).message });
  }
}

async function entregar(cfg: Cfg, p: { dono_id: string; contato_id: string | null; numero_id: string | null; telefone: string; titulo: string | null; dados: Record<string, string>; ordem: number; audios: { url: string; capa: string | null }[] }) {
  if (!p.numero_id) throw new Error("pedido sem número de WhatsApp");
  const para = p.dados?.para || "quem você ama";
  const titulo = p.titulo || `Para ${para}`;
  const msgs: Msg[] = [];
  msgs.push({
    tipo: "texto",
    texto: `🎶 Ficou pronta! A música para *${para}* — "${titulo}".\n\nFizemos ${p.audios.length > 1 ? "*2 versões* pra você escolher a favorita" : "com todo carinho"} 👇`,
  });
  if (p.audios[0]?.capa) msgs.push({ tipo: "imagem", url: p.audios[0].capa, legenda: `🎵 ${titulo}` });
  p.audios.forEach((a, i) => {
    if (p.audios.length > 1) msgs.push({ tipo: "texto", texto: `▶️ Versão ${i + 1}` });
    msgs.push({ tipo: "audio", url: a.url });
  });
  msgs.push({ tipo: "arquivo", url: p.audios[0].url, nome: `${titulo.replace(/[\\/:*?"<>|]+/g, " ").trim()}.${p.audios[0].url.endsWith(".mp3") ? "mp3" : "m4a"}` });
  msgs.push({ tipo: "texto", texto: "Pode baixar, guardar e mandar pra quem quiser 💛\nSe gostou, me conta aqui o que achou!" });

  for (const m of msgs) {
    await enviar(cfg, p.numero_id, p.telefone, m);
    await registrar(p.dono_id, p.contato_id, m);
    await new Promise((ok) => setTimeout(ok, 1200));
  }
}

async function falhou(req: Request) {
  const corpo = await req.json().catch(() => ({}));
  const { data: p } = await db.from("musica_pedidos").select("id, dono_id, telefone, tentativas").eq("id", String(corpo.id ?? "")).maybeSingle();
  if (!p) return json({ ok: false }, 404);
  const desistir = (p.tentativas ?? 0) >= 2; // cada tentativa gera de novo no Suno (gasta créditos)
  await db
    .from("musica_pedidos")
    .update({ status: desistir ? "erro" : "na_fila", erro: String(corpo.erro ?? "falhou no Suno").slice(0, 300), atualizado_em: new Date().toISOString() })
    .eq("id", p.id);
  if (desistir) await avisarDono(p.dono_id, `⚠️ Música do ${p.telefone} falhou 2 vezes no Suno: ${String(corpo.erro ?? "").slice(0, 200)}`);
  return json({ ok: true, voltou_para_fila: !desistir });
}

async function status() {
  const { data } = await db.from("musica_pedidos").select("status");
  const c: Record<string, number> = {};
  for (const l of data ?? []) c[l.status] = (c[l.status] ?? 0) + 1;
  return json({ ok: true, fila: c });
}

async function avisarDono(donoId: string, texto: string) {
  await db.from("avisos").insert({ dono_id: donoId, texto }).then(() => {}, () => {});
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);
  const cfg = await config();
  const chave = url.searchParams.get("k") ?? req.headers.get("x-chave") ?? "";
  if (!cfg.segredo_musica || chave !== cfg.segredo_musica) return json({ ok: false, erro: "chave inválida" }, 401);
  try {
    switch (url.searchParams.get("acao")) {
      case "pedido":
        return await criarPedido(req);
      case "proximo":
        return await proximo();
      case "resultado":
        return await resultado(req, cfg);
      case "falhou":
        return await falhou(req);
      case "status":
        return await status();
      default:
        return json({ ok: false, erro: "ação desconhecida" }, 400);
    }
  } catch (e) {
    return json({ ok: false, erro: (e as Error).message }, 500);
  }
});
