/// <reference lib="deno.ns" />
// XClozr — Músicas personalizadas.
//   pedido (funil) · proximo/resultado/falhou (script Tampermonkey) · status · callback/verificar (sunoapi.org)
// Com motor_config.sunoapi_key preenchida, a música é gerada pela API do sunoapi.org, sem o script.
// 1 geração = 2 versões: qtd 1 entrega a versão 1, qtd 2 entrega as 2.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { cortarMp3, inicioDoRefrao } from "./previa.ts";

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
    ...(dados.de ? [`Quem oferece a música (quem canta para a pessoa): ${dados.de}`] : []),
    `Ocasião: ${dados.ocasiao || "homenagem"}`,
    `Estilo/ritmo desejado: ${dados.estilo || "o que combinar com a ocasião"}`,
    `Voz: ${dados.voz || "o que combinar com o estilo"}`,
    `História e detalhes contados pelo cliente: ${dados.historia || "(sem detalhes)"}`,
    ...(dados.ajuste && dados.ajuste_tipo === "detalhes" ? [`O cliente ouviu uma prévia e pediu para INCLUIR/MUDAR isto na letra (obrigatório, deixe bem claro na letra): ${dados.ajuste}`] : []),
    ...(dados.ajuste && dados.ajuste_tipo !== "detalhes" ? [`O cliente ouviu uma primeira versão e NÃO gostou. O que ele quer diferente (siga isto com prioridade, inclusive no estilo): ${dados.ajuste}`] : []),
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
    // o Suno V5/V6 aceita até 5000 caracteres de letra
    letra_propria: String(campos[`${p}letra_propria`] ?? "").trim().slice(0, 5000),
    titulo_proprio: limpa(campos[`${p}titulo_proprio`]).slice(0, 80),
    estilo_suno: String(campos[`${p}estilo_suno`] ?? "").trim().slice(0, 900),
    // áudio que o próprio cliente cantou (caminho "recebidas:..."): o Suno grava seguindo essa melodia
    cover: String(campos[`${p}cover`] ?? "").trim(),
  };
}

/** Letra escrita pelo próprio cliente: vai para o Suno exatamente como ele mandou, sem a IA reescrever. */
function letraPropria(dados: Record<string, string>) {
  const letra = dados.letra_propria;
  const primeira = letra.replace(/\[[^\]]*\]/g, "").split(/\n/).map((x) => x.trim()).find(Boolean) ?? "Minha Música";
  const voz = /fem/i.test(dados.voz) ? "female vocals" : /masc/i.test(dados.voz) ? "male vocals" : "";
  const estilo = dados.estilo_suno || [dados.estilo, voz, "brazilian portuguese vocals"].filter(Boolean).join(", ");
  return { titulo: (dados.titulo_proprio || primeira.replace(/[,.!?]+$/, "")).slice(0, 80), estilo: estilo.slice(0, 900), letra };
}

/** Lê a conversa e devolve os dados do pedido arrumados (nome curto, quem é, ocasião, ritmo, voz). Nunca inventa. */
async function normalizarDados(donoId: string, contatoId: string, dados: Record<string, string>): Promise<Record<string, string> | null> {
  const { data: ia } = await db.from("ia_config").select("provedor, modelo, chave, endereco").eq("dono_id", donoId).maybeSingle();
  if (!ia) return null;
  const { data: msgs } = await db.from("mensagens").select("autor, conteudo").eq("contato_id", contatoId).order("criado_em", { ascending: false }).limit(40);
  const conversa = (msgs ?? []).reverse().filter((m) => m.conteudo).map((m) => `${m.autor === "cliente" ? "CLIENTE" : "ROBÔ"}: ${String(m.conteudo).slice(0, 600)}`).join("\n");
  try {
    const r = await chamarIA(
      ia as ConfigIA,
      'Você organiza o pedido de uma música personalizada a partir da conversa de WhatsApp. O cliente às vezes responde fora de ordem (ex.: manda o ritmo quando perguntam "quem é"). Responda SÓ um JSON: {"para": nome de QUEM VAI RECEBER a música, curto (ex.: "Júlio", "Ana Quezia"); se não houver nome próprio, como a pessoa é chamada (ex.: "meu esposo", "minha mãe"); "de": nome de quem oferece, se dito, senão ""; "quem": quem é essa pessoa para o cliente (ex.: "meu marido", "minha filha"); "ocasiao": a ocasião (ex.: "aniversário de 15 anos", "pedido de namoro") ou ""; "estilo": o ritmo pedido (ex.: "sertanejo romântico") ou ""; "voz": "Masculina", "Feminina" ou ""}. Use SÓ o que o cliente disse. Não invente nada.',
      `Respostas salvas (podem estar trocadas):\npara: ${dados.para}\nquem: ${dados.quem}\nritmo: ${dados.estilo}\nvoz: ${dados.voz}\n\nConversa:\n${conversa}`,
    );
    const j = extrairJson(r);
    if (!j) return null;
    const out: Record<string, string> = {};
    for (const k of ["para", "de", "quem", "ocasiao", "estilo", "voz"]) {
      const v = String(j[k] ?? "").trim();
      if (v && v.length <= 120) out[k] = v;
    }
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

/** Das mensagens que o cliente mandou depois da prévia, separa o que é pedido de mudança na letra (ignora perguntas e elogios). */
async function ajusteValido(donoId: string, textos: string, pedido: Record<string, any>): Promise<string> {
  if (!textos || textos.length < 15) return "";
  const { data } = await db.from("ia_config").select("provedor, modelo, chave, endereco").eq("dono_id", donoId).maybeSingle();
  if (!data) return textos;
  try {
    const r = await chamarIA(
      data as ConfigIA,
      'Você analisa mensagens de um cliente que ouviu a prévia de uma música personalizada. Responda SÓ um JSON {"mudar": true|false, "pedido": "..."}. mudar=true apenas se ele pediu para incluir ou mudar algo na letra/estilo (ex.: "coloca que ela é coroinha", "queria que falasse dos 20 anos"). Perguntas (preço, prazo, como pagar), elogios e conversa não contam. Em "pedido", resuma em 1-3 frases exatamente o que ele quer incluir/mudar.',
      `Música atual: "${pedido.titulo ?? ""}"\nMensagens do cliente depois da prévia:\n${textos}`,
    );
    const j = extrairJson(r);
    return j?.mudar ? String(j.pedido || textos).slice(0, 1500) : "";
  } catch {
    return textos;
  }
}

async function criarPedido(req: Request, comoPrevia = false) {
  const corpo = await req.json().catch(() => ({}));
  if (comoPrevia) corpo.previa = true;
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
  const previa = corpo.previa === true || corpo.previa === "1" || corpo.previa === "true";

  // pagou depois de ouvir a prévia: entrega a música completa que já está pronta (não gera de novo)
  if (!previa) {
    const seteDias = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const { data: comPrevia } = await db
      .from("musica_pedidos")
      .select("*")
      .eq("contato_id", contato.id)
      .in("status", ["previa", "previa_gerando"])
      .gte("criado_em", seteDias)
      .order("criado_em", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (comPrevia) {
      // depois da prévia o cliente pediu detalhes ("coloca que ela é coroinha"): refaz com o pedido em vez de entregar a antiga
      const ajuste = await ajusteValido(contato.dono_id, limpa(campos.m1_ajuste), comPrevia);
      if (!ajuste) return json(await entregarCompleta(await config(), comPrevia, contato.id, campos, corpo.qtd));
      await db.from("musica_pedidos").update({ status: "erro", erro: "substituída: o cliente pediu ajustes depois da prévia", atualizado_em: new Date().toISOString() }).eq("id", comPrevia.id);
      const novos = { ...campos, m1_ajuste: "" };
      await db.from("contatos").update({ campos: novos }).eq("id", contato.id);
      corpo.__ajuste = ajuste;
      const aviso = { tipo: "texto" as const, texto: "✍️ Estou colocando na sua música o que você me pediu! Ela fica pronta em alguns minutinhos e chega aqui 💛" };
      try {
        await enviar(await config(), contato.numero_id, contato.telefone, aviso);
        await registrar(contato.dono_id, contato.id, aviso);
      } catch (_) { /* segue: a música chega do mesmo jeito */ }
    }
  }

  const qtd = previa ? 2 : /2/.test(String(corpo.qtd ?? campos.qtd ?? "")) ? 2 : 1;
  const refazer = previa && (corpo.refazer === true || corpo.refazer === "1" || corpo.refazer === "true");
  if (refazer) {
    // limite: no máximo 2 prévias novas por cliente (depois disso é com você no Conversas)
    const { count: refeitas } = await db.from("musica_pedidos").select("id", { count: "exact", head: true }).eq("contato_id", contato.id).like("erro", "substituída: o cliente pediu outra versão%");
    if ((refeitas ?? 0) >= 2) {
      await avisarDono(contato.dono_id, `💬 ${contato.telefone} não gostou da prévia de novo (já foram 2 novas). Responda em Conversas.`);
      return json({ ok: false, erro: "limite de prévias novas" }, 429);
    }
    // "não gostei": a prévia anterior sai de cena (não pode ser entregue por engano depois do Pix)
    await db.from("musica_pedidos").update({ status: "erro", erro: "substituída: o cliente pediu outra versão", atualizado_em: new Date().toISOString() }).eq("contato_id", contato.id).eq("status", "previa");
  } else if (!corpo.__ajuste) {
    const janela = new Date(Date.now() - (previa ? 30 : 10) * 60_000).toISOString();
    // só conta pedido ainda em andamento: se o anterior já foi entregue (ou falhou), é uma música nova (ex.: cliente pagou e pediu outra)
    const { data: recentes } = await db
      .from("musica_pedidos")
      .select("id")
      .eq("contato_id", contato.id)
      .gte("criado_em", janela)
      .not("status", "in", "(entregue,erro)");
    if ((recentes ?? []).length) return json({ ok: true, repetido: true });
  }

  const dados: Record<string, string> = { ...dadosDaMusica(campos, 1), qtd: String(qtd) };
  // respostas cruas ("Para meu esposo", ritmo salvo como "quem é"…): a IA arruma lendo a conversa toda
  if (previa && !dados.letra_propria) {
    const limpos = await normalizarDados(contato.dono_id, contato.id, dados);
    if (limpos) {
      Object.assign(dados, limpos);
      const novos: Record<string, string> = { ...campos };
      for (const k of ["para", "quem", "estilo", "voz"] as const) if (limpos[k]) novos[`m1_${k}`] = limpos[k];
      if (limpos.ocasiao) novos.m1_ocasiao = limpos.ocasiao;
      await db.from("contatos").update({ campos: novos }).eq("id", contato.id);
    }
  }
  if (corpo.__ajuste) {
    dados.ajuste = String(corpo.__ajuste);
    dados.ajuste_tipo = "detalhes";
  }
  if (previa) {
    dados.previa = "1";
    dados.depois = String(corpo.depois ?? "").trim();
    if (refazer) {
      dados.ajuste = limpa(campos.m1_ajuste);
      // o pedido já foi usado nesta prévia: não refaz de novo quando pagar
      await db.from("contatos").update({ campos: { ...campos, m1_ajuste: "" } }).eq("id", contato.id);
    }
  }
  const { data: ped, error } = await db
    .from("musica_pedidos")
    .insert({ dono_id: contato.dono_id, contato_id: contato.id, numero_id: contato.numero_id, telefone: contato.telefone, ordem: 1, dados, status: "escrevendo" })
    .select("id")
    .single();
  if (error) return json({ ok: false, erro: error.message }, 500);
  const criados: string[] = [ped.id];
  try {
    const l = dados.letra_propria ? letraPropria(dados) : await escreverLetra(contato.dono_id, dados);
    await db.from("musica_pedidos").update({ ...l, status: "na_fila", atualizado_em: new Date().toISOString() }).eq("id", ped.id);
    const cfg = await config();
    if (cfg.sunoapi_key) await enviarParaApi(cfg, { id: ped.id, dono_id: contato.dono_id, telefone: contato.telefone, tentativas: 0, dados, ...l });
  } catch (e) {
    await db.from("musica_pedidos").update({ status: "erro", erro: `IA: ${(e as Error).message}`, atualizado_em: new Date().toISOString() }).eq("id", ped.id);
    await avisarDono(contato.dono_id, `⚠️ Música: não consegui escrever a letra do pedido de ${contato.telefone}. ${(e as Error).message}`);
  }
  return json({ ok: true, pedidos: criados });
}

async function proximo(cfg: Cfg) {
  if (cfg.sunoapi_key) return json({ pedido: null, modo: "api" });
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
  const tipo = caminho.endsWith(".mp3") ? "audio/mpeg" : caminho.endsWith(".m4a") ? "audio/mp4" : r.headers.get("content-type")?.split(";")[0] || "image/jpeg";
  const bytes = new Uint8Array(await r.arrayBuffer());
  const { error } = await db.storage.from("musicas").upload(caminho, bytes, { contentType: tipo, upsert: true });
  if (error) throw new Error(`Storage: ${error.message}`);
  return db.storage.from("musicas").getPublicUrl(caminho).data.publicUrl;
}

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
  const { data: p } = await db.from("musica_pedidos").select("*").eq("id", String(corpo.id ?? "")).maybeSingle();
  if (!p) return json({ ok: false, erro: "pedido não encontrado" }, 404);
  return json(await resultadoInterno(cfg, p, Array.isArray(corpo.clips) ? corpo.clips : []));
}

type Clip = { audio?: string; audio_b64?: string; capa?: string | null; duracao?: number | null; suno_id?: string | null };

async function resultadoInterno(cfg: Cfg, p: Record<string, any>, todos: Clip[]) {
  const qtd = /2/.test(String(p.dados?.qtd ?? "")) ? 2 : 1;
  const clips = todos.filter((c) => c?.audio || c?.audio_b64).slice(0, qtd);
  if (!clips.length) return { ok: false, erro: "sem áudios" };

  const audios: { url: string; capa: string | null; duracao: number | null; suno_id: string | null }[] = [];
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const url = c.audio_b64
      ? await guardarBase64(c.audio_b64, `${p.dono_id}/${p.id}-v${i + 1}.mp3`)
      : await guardar(c.audio!, `${p.dono_id}/${p.id}-v${i + 1}.${/\.m4a(\?|$)/i.test(c.audio!) ? "m4a" : "mp3"}`);
    audios.push({ url, capa: c.capa ?? null, duracao: Number(c.duracao) || null, suno_id: c.suno_id ?? null });
  }
  await db.from("musica_pedidos").update({ audios, status: "pronta", erro: null, atualizado_em: new Date().toISOString() }).eq("id", p.id);

  if (p.dados?.previa === "1") return await enviarPrevia(cfg, { ...(p as any), audios });
  // música avulsa (ex.: trilha de anúncio): só guarda, não manda para ninguém
  if (p.dados?.avulsa === "1") {
    await db.from("musica_pedidos").update({ status: "entregue", atualizado_em: new Date().toISOString() }).eq("id", p.id);
    return { ok: true, avulsa: true };
  }

  try {
    await entregar(cfg, { ...(p as any), audios });
    await db.from("musica_pedidos").update({ status: "entregue", atualizado_em: new Date().toISOString() }).eq("id", p.id);
    return { ok: true, entregue: true };
  } catch (e) {
    await db.from("musica_pedidos").update({ erro: `entrega: ${(e as Error).message}`, atualizado_em: new Date().toISOString() }).eq("id", p.id);
    await avisarDono(p.dono_id, `⚠️ Música pronta mas não consegui entregar para ${p.telefone}: ${(e as Error).message}`);
    return { ok: true, entregue: false, erro: (e as Error).message };
  }
}

/** Música sem cliente (trilha de anúncio etc.): letra/estilo prontos, gera e só guarda no Storage. */
async function criarAvulsa(req: Request, cfg: Cfg) {
  const corpo = await req.json().catch(() => ({}));
  const donoId = String(corpo.dono_id ?? "");
  const letra = String(corpo.letra ?? "").trim();
  if (!donoId || letra.length < 40) return json({ ok: false, erro: "dono_id e letra são obrigatórios" }, 400);
  const dados = { avulsa: "1", qtd: "2", voz: String(corpo.voz ?? ""), para: String(corpo.nome ?? "") };
  const l = { titulo: String(corpo.titulo ?? "Trilha").slice(0, 80), estilo: String(corpo.estilo ?? "").slice(0, 900), letra: letra.slice(0, 2900) };
  const { data: ped, error } = await db
    .from("musica_pedidos")
    .insert({ dono_id: donoId, contato_id: null, numero_id: null, telefone: "avulsa", ordem: 1, dados, status: "na_fila", ...l })
    .select("id")
    .single();
  if (error) return json({ ok: false, erro: error.message }, 500);
  await enviarParaApi(cfg, { id: ped.id, dono_id: donoId, telefone: "avulsa", tentativas: 0, dados, ...l });
  return json({ ok: true, id: ped.id });
}

const SUNOAPI = "https://api.sunoapi.org/api/v1";

async function enviarParaApi(cfg: Cfg, p: { id: string; dono_id: string; telefone: string; tentativas: number; dados: Record<string, string>; titulo: string; estilo: string; letra: string }) {
  const voz = String(p.dados?.voz ?? "").toLowerCase();
  const corpo: Record<string, unknown> = {
    customMode: true,
    instrumental: false,
    model: cfg.sunoapi_modelo || "V6",
    title: (p.titulo || "").slice(0, 80),
    style: (p.estilo || "").slice(0, 1000),
    prompt: p.letra,
    lyrics: p.letra,
    callBackUrl: `${Deno.env.get("SUPABASE_URL")}/functions/v1/musica?acao=callback&k=${encodeURIComponent(cfg.segredo_musica)}`,
  };
  if (/femin|mulher/.test(voz)) corpo.vocalGender = "f";
  else if (/mascul|homem/.test(voz)) corpo.vocalGender = "m";
  let rota = "generate";
  if (p.dados?.cover?.startsWith("recebidas:")) {
    // grava em cima do áudio do cliente (mantém a melodia dele, com banda e voz de estúdio)
    const { data: assinado } = await db.storage.from("recebidas").createSignedUrl(p.dados.cover.slice("recebidas:".length), 2 * 86400);
    if (assinado?.signedUrl) {
      rota = "generate/upload-cover";
      corpo.uploadUrl = assinado.signedUrl;
      corpo.audioWeight = 0.75;
      corpo.styleWeight = 0.65;
      delete corpo.customMode;
    }
  }
  const r = await fetch(`${SUNOAPI}/${rota}`, {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.sunoapi_key}`, "content-type": "application/json" },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(30_000),
  });
  const j = await r.json().catch(() => ({}));
  const taskId = j?.data?.taskId ?? j?.data?.task_id;
  if (!r.ok || j?.code !== 200 || !taskId) {
    const erro = `sunoapi: ${j?.msg ?? r.status}`;
    await db.from("musica_pedidos").update({ status: "erro", erro, atualizado_em: new Date().toISOString() }).eq("id", p.id);
    await avisarDono(p.dono_id, `⚠️ Música do ${p.telefone}: o sunoapi.org recusou a geração (${erro}).`);
    return;
  }
  await db
    .from("musica_pedidos")
    .update({ status: "gerando", task_id: String(taskId), pego_em: new Date().toISOString(), tentativas: (p.tentativas ?? 0) + 1, erro: null, atualizado_em: new Date().toISOString() })
    .eq("id", p.id);
}

const FALHAS = ["CREATE_TASK_FAILED", "GENERATE_AUDIO_FAILED", "CALLBACK_EXCEPTION", "SENSITIVE_WORD_ERROR"];

async function processarTask(cfg: Cfg, p: Record<string, any>) {
  const r = await fetch(`${SUNOAPI}/generate/record-info?taskId=${encodeURIComponent(p.task_id)}`, {
    headers: { authorization: `Bearer ${cfg.sunoapi_key}` },
    signal: AbortSignal.timeout(20_000),
  });
  const j = await r.json().catch(() => ({}));
  const d = j?.data ?? {};
  const status = String(d.status ?? "");
  const faixas: any[] = d.response?.sunoData ?? d.response?.data ?? [];
  const qtd = /2/.test(String(p.dados?.qtd ?? "")) ? 2 : 1;
  const prontas = faixas
    .map((t) => ({ audio: t.audio_url || t.audioUrl || t.source_audio_url || t.sourceAudioUrl || "", capa: t.image_url || t.imageUrl || null, duracao: t.duration ?? null, suno_id: t.id ?? null }))
    .filter((t) => t.audio);

  if (FALHAS.includes(status)) {
    const erro = `sunoapi: ${status}${d.errorMessage ? ` — ${d.errorMessage}` : ""}`;
    if ((p.tentativas ?? 0) < 2 && status !== "SENSITIVE_WORD_ERROR") {
      await enviarParaApi(cfg, p as any);
    } else {
      await db.from("musica_pedidos").update({ status: "erro", erro, atualizado_em: new Date().toISOString() }).eq("id", p.id);
      await avisarDono(p.dono_id, `⚠️ Música do ${p.telefone} falhou no sunoapi.org: ${erro}`);
    }
    return { status, erro };
  }
  if (status === "SUCCESS" || prontas.length >= qtd) {
    const { data: trava } = await db.from("musica_pedidos").update({ status: "pronta", atualizado_em: new Date().toISOString() }).eq("id", p.id).eq("status", "gerando").select("id").maybeSingle();
    if (!trava) return { status, ja_processado: true };
    try {
      return { status, ...(await resultadoInterno(cfg, p, prontas)) };
    } catch (e) {
      await db.from("musica_pedidos").update({ status: "erro", erro: `guardar áudio: ${(e as Error).message}`, atualizado_em: new Date().toISOString() }).eq("id", p.id);
      await avisarDono(p.dono_id, `⚠️ Música do ${p.telefone} ficou pronta no sunoapi.org mas não consegui salvar o áudio: ${(e as Error).message}`);
      return { status, erro: (e as Error).message };
    }
  }
  return { status, aguardando: true };
}

async function callback(req: Request, cfg: Cfg) {
  const corpo = await req.json().catch(() => ({}));
  const taskId = corpo?.data?.task_id ?? corpo?.data?.taskId ?? corpo?.taskId ?? corpo?.task_id;
  if (!taskId) return json({ ok: true });
  const { data: p } = await db.from("musica_pedidos").select("*").eq("task_id", String(taskId)).eq("status", "gerando").maybeSingle();
  if (!p) return json({ ok: true });
  return json({ ok: true, ...(await processarTask(cfg, p)) });
}

async function verificar(cfg: Cfg) {
  if (!cfg.sunoapi_key) return json({ ok: true, sem_chave: true });
  const { data: fila } = await db.from("musica_pedidos").select("*").eq("status", "na_fila").is("task_id", null).limit(5);
  for (const p of fila ?? []) await enviarParaApi(cfg, p as any);
  const meioMin = new Date(Date.now() - 30_000).toISOString();
  const { data: gerando } = await db.from("musica_pedidos").select("*").eq("status", "gerando").not("task_id", "is", null).lt("pego_em", meioMin).limit(10);
  const res = [];
  for (const p of gerando ?? []) {
    try {
      res.push({ id: p.id, ...(await processarTask(cfg, p)) });
    } catch (e) {
      res.push({ id: p.id, erro: (e as Error).message });
    }
    if (Date.parse(p.pego_em) < Date.now() - 15 * 60_000) {
      await db.from("musica_pedidos").update({ status: "erro", erro: "sunoapi: demorou mais de 15 min" }).eq("id", p.id).eq("status", "gerando");
    }
  }
  return json({ ok: true, enviados: (fila ?? []).length, verificados: res });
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

/* ------------------------------------------------------------------ */
/* Prévia: 20 s do refrão antes do pagamento                            */
/* ------------------------------------------------------------------ */

const SEG_PREVIA = 20;

async function enviarPrevia(cfg: Cfg, p: Record<string, any>) {
  try {
    const v1 = p.audios[0];
    const r = await fetch(v1.url, { signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`não baixei a música (${r.status})`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    let inicio: number | null = null;
    if (cfg.sunoapi_key && p.task_id && v1.suno_id) inicio = await inicioDoRefrao(SUNOAPI, cfg.sunoapi_key, p.task_id, v1.suno_id);
    const total = Number(v1.duracao) || 150;
    const ini = inicio != null ? Math.max(0, inicio - 1) : total * 0.28; // sem a letra sincronizada: perto do 1º refrão
    const corte = cortarMp3(bytes, ini, SEG_PREVIA);
    const caminho = `${p.dono_id}/${p.id}-previa.mp3`;
    const { error } = await db.storage.from("musicas").upload(caminho, corte.bytes, { contentType: "audio/mpeg", upsert: true });
    if (error) throw new Error(`Storage: ${error.message}`);
    const url = db.storage.from("musicas").getPublicUrl(caminho).data.publicUrl;

    const para = p.dados?.para || "quem você ama";
    const msgs: Msg[] = [
      { tipo: "texto", texto: `🎧 Ficou pronta a prévia da sua música pra *${para}*!\nÉ só um trechinho de ${SEG_PREVIA} segundos 👇` },
      { tipo: "audio", url },
    ];
    for (const m of msgs) {
      await enviar(cfg, p.numero_id, p.telefone, m);
      await registrar(p.dono_id, p.contato_id, m);
      await new Promise((ok) => setTimeout(ok, 1200));
    }
    await db.from("musica_pedidos").update({ status: "previa", previa_url: url, erro: null, atualizado_em: new Date().toISOString() }).eq("id", p.id);
    // o funil continua dali (normalmente: "gostou?" + chave Pix)
    if (p.dados?.depois && p.contato_id) await continuarFunil(cfg, p.dono_id, p.contato_id, p.dados.depois);
    return { ok: true, previa: true, inicio_refrao: inicio };
  } catch (e) {
    await db.from("musica_pedidos").update({ status: "pronta", erro: `prévia: ${(e as Error).message}`, atualizado_em: new Date().toISOString() }).eq("id", p.id);
    await avisarDono(p.dono_id, `⚠️ Música do ${p.telefone}: ficou pronta mas não consegui mandar a prévia (${(e as Error).message}). Mande pelo painel.`);
    return { ok: false, erro: (e as Error).message };
  }
}

/** Pede ao motor para seguir o funil do contato a partir de um bloco. */
async function continuarFunil(cfg: Cfg, donoId: string, contatoId: string, bloco: string) {
  const { data: c } = await db.from("contatos").select("funil_id").eq("id", contatoId).maybeSingle();
  if (!c?.funil_id) return;
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/motor/reiniciar`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-segredo": cfg.segredo_relogio ?? "", "x-dono": donoId },
      body: JSON.stringify({ contato_id: contatoId, funil_id: c.funil_id, bloco_id: bloco }),
      signal: AbortSignal.timeout(50_000),
    }).catch(() => null);
    if (r?.ok) return;
    if (r && r.status !== 409) {
      await avisarDono(donoId, `⚠️ Música: mandei a prévia mas o funil não continuou (${r.status}). Confira a conversa.`);
      return;
    }
    await new Promise((ok) => setTimeout(ok, 4000)); // robô ocupado respondendo: tenta de novo
  }
}

/** Depois do pagamento: manda a música completa (1 versão, ou as 2 se pagou o valor das 2). */
async function entregarCompleta(cfg: Cfg, p: Record<string, any>, contatoId: string, campos: Record<string, string>, qtdPedida: unknown) {
  if (!Array.isArray(p.audios) || !p.audios.length) return { ok: false, erro: "a música ainda não ficou pronta" };
  const { data: pg } = await db.from("pagamentos").select("valor_centavos").eq("contato_id", contatoId).eq("status", "pago").order("pago_em", { ascending: false }).limit(1).maybeSingle();
  const qtd = /2/.test(String(qtdPedida ?? campos.qtd ?? "")) || Number(pg?.valor_centavos ?? 0) >= Number(cfg.musica_preco_2_centavos || 2000) ? 2 : 1;
  const audios = p.audios.slice(0, qtd);
  try {
    await entregar(cfg, { ...(p as any), dados: { ...(p.dados ?? {}), qtd: String(qtd) }, audios });
    await db.from("musica_pedidos").update({ status: "entregue", erro: null, dados: { ...(p.dados ?? {}), qtd: String(qtd) }, atualizado_em: new Date().toISOString() }).eq("id", p.id);
    return { ok: true, entregue: true, qtd };
  } catch (e) {
    await db.from("musica_pedidos").update({ erro: `entrega: ${(e as Error).message}`, atualizado_em: new Date().toISOString() }).eq("id", p.id);
    await avisarDono(p.dono_id, `⚠️ Pagamento confirmado mas não consegui entregar a música completa para ${p.telefone}: ${(e as Error).message}`);
    return { ok: false, erro: (e as Error).message };
  }
}

async function falhou(req: Request) {
  const corpo = await req.json().catch(() => ({}));
  const { data: p } = await db.from("musica_pedidos").select("id, dono_id, telefone, tentativas").eq("id", String(corpo.id ?? "")).maybeSingle();
  if (!p) return json({ ok: false }, 404);
  const desistir = (p.tentativas ?? 0) >= 2;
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
      case "previa":
        return await criarPedido(req, url.searchParams.get("acao") === "previa");
      case "proximo":
        return await proximo(cfg);
      case "resultado":
        return await resultado(req, cfg);
      case "falhou":
        return await falhou(req);
      case "status":
        return await status();
      case "avulsa":
        return await criarAvulsa(req, cfg);
      case "callback":
        return await callback(req, cfg);
      case "verificar":
        return await verificar(cfg);
      default:
        return json({ ok: false, erro: "ação desconhecida" }, 400);
    }
  } catch (e) {
    return json({ ok: false, erro: (e as Error).message }, 500);
  }
});
