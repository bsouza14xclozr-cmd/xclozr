// Agente de IA: OpenAI, Claude (Anthropic) ou Gemini — a chave fica só no servidor (tabela ia_config).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { primeiroNome, type Config, type Contato } from "./motor.ts";

export type Provedor = "openai" | "anthropic" | "gemini";
export type ConfigIA = { provedor: Provedor; modelo: string; chave: string; endereco?: string | null };
type Msg = { papel: "cliente" | "vendedor"; texto: string };
export type RespostaIA = { resposta: string; concluido: boolean } | { erro: string };

export const MODELO_PADRAO: Record<Provedor, string> = {
  openai: "gpt-5.4-mini",
  anthropic: "claude-haiku-5-5",
  gemini: "gemini-flash-latest",
};

const LIMITE_TOKENS = 1500;

function extrairJson(t: string, chave?: string): { resposta?: unknown; concluido?: unknown } | null {
  // pega o PRIMEIRO objeto JSON completo (a IA às vezes cola lixo depois, ex.: o histórico da conversa)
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
        } catch { /* tenta o próximo */ }
        break;
      }
    }
  }
  const m = chave === "resposta" ? t.match(/"resposta"\s*:\s*"((?:[^"\\]|\\.)*)"/) : null;
  if (m) {
    try { return { resposta: JSON.parse(`"${m[1]}"`) }; } catch { /* segue */ }
  }
  return null;
}

/** Texto cru da IA que parece JSON/bastidor nunca vai para o cliente. */
function pareceBastidor(t: string) {
  return /"role"\s*:|"content"\s*:|"concluido"\s*:|^\s*[\[{]/m.test(t);
}

/**
 * Instruções divididas em duas partes para o cache de prompt:
 * - fixo: igual para todos os clientes do mesmo funil (regras, produto) → vai primeiro e fica em cache
 * - variavel: muda por cliente (nome, campos) → vai depois, fora do cache
 */
export type Sistema = { fixo: string; variavel?: string };
type Uso = { texto: string; entrada: number; saida: number; cacheLeitura: number; cacheEscrita: number };

async function chamar(cfg: ConfigIA, sis: Sistema | string, msgs: Msg[]): Promise<Uso> {
  const { fixo, variavel = "" } = typeof sis === "string" ? { fixo: sis } : sis;
  const sistema = variavel ? `${fixo}\n\n${variavel}` : fixo;
  const sinal = AbortSignal.timeout(30_000);
  if (cfg.provedor === "openai") {
    const r = await fetch(urlIA(cfg, "/chat/completions"), {
      method: "POST",
      signal: sinal,
      headers: { "content-type": "application/json", authorization: `Bearer ${cfg.chave}` },
      body: JSON.stringify({
        model: cfg.modelo,
        max_completion_tokens: LIMITE_TOKENS,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: sistema }, ...msgs.map((m) => ({ role: m.papel === "cliente" ? "user" : "assistant", content: m.texto }))],
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message ?? `OpenAI ${r.status}`);
    // a OpenAI faz cache sozinha do começo repetido do prompt (por isso o fixo vem primeiro)
    const cache = j.usage?.prompt_tokens_details?.cached_tokens ?? 0;
    return { texto: String(j.choices?.[0]?.message?.content ?? ""), entrada: (j.usage?.prompt_tokens ?? 0) - cache, saida: j.usage?.completion_tokens ?? 0, cacheLeitura: cache, cacheEscrita: 0 };
  }

  if (cfg.provedor === "anthropic") {
    // a API exige começar com o usuário e alternar papéis
    const juntas: { role: "user" | "assistant"; content: string }[] = [];
    for (const m of msgs) {
      const role = m.papel === "cliente" ? "user" : "assistant";
      const ult = juntas[juntas.length - 1];
      if (ult && ult.role === role) ult.content += `\n${m.texto}`;
      else juntas.push({ role, content: m.texto });
    }
    if (!juntas.length || juntas[0].role !== "user") juntas.unshift({ role: "user", content: "(o cliente iniciou a conversa)" });
    if (juntas[juntas.length - 1].role !== "user") juntas.push({ role: "user", content: "(o cliente ainda não respondeu; continue a conversa)" });
    const r = await fetch(urlIA(cfg, "/messages"), {
      method: "POST",
      signal: sinal,
      headers: cabecalhosAnthropic(cfg),
      body: JSON.stringify({
        model: cfg.modelo,
        max_tokens: LIMITE_TOKENS,
        // cache de prompt: as instruções fixas ficam 1 h em cache (servem para todos os clientes)…
        system: [
          { type: "text", text: fixo, cache_control: { type: "ephemeral", ttl: "1h" } },
          ...(variavel ? [{ type: "text", text: variavel }] : []),
        ],
        // …e a conversa de cada cliente fica 5 min (a próxima resposta dele reaproveita o histórico)
        cache_control: { type: "ephemeral" },
        messages: juntas,
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message ?? `Claude ${r.status}`);
    const texto = (j.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
    return {
      texto,
      entrada: j.usage?.input_tokens ?? 0,
      saida: j.usage?.output_tokens ?? 0,
      cacheLeitura: j.usage?.cache_read_input_tokens ?? 0,
      cacheEscrita: j.usage?.cache_creation_input_tokens ?? 0,
    };
  }

  // gemini
  const contents: { role: "user" | "model"; parts: { text: string }[] }[] = [];
  for (const m of msgs) {
    const role = m.papel === "cliente" ? "user" : "model";
    const ult = contents[contents.length - 1];
    if (ult && ult.role === role) ult.parts[0].text += `\n${m.texto}`;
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
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: LIMITE_TOKENS * 2 },
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message ?? `Gemini ${r.status}`);
  const texto = (j.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
  // o Gemini também faz cache sozinho do começo repetido do prompt
  const cache = j.usageMetadata?.cachedContentTokenCount ?? 0;
  return { texto, entrada: (j.usageMetadata?.promptTokenCount ?? 0) - cache, saida: j.usageMetadata?.candidatesTokenCount ?? 0, cacheLeitura: cache, cacheEscrita: 0 };
}

function montarSistema(c: Contato, b: Config): Sistema {
  const nome = primeiroNome(c.nome) || primeiroNome(c.campos?.nome ?? null);
  const campos = Object.entries(c.campos ?? {})
    .filter(([k, v]) => v && !k.startsWith("__"))
    .map(([k, v]) => `${k}: ${String(v).slice(0, 120)}`)
    .join("; ");
  // tudo que é igual para todos os clientes vem primeiro (fica em cache); o que é do cliente vai no fim
  const fixo = [
    "Você é um vendedor atendendo um cliente pelo WhatsApp, em português do Brasil.",
    b.instrucoes ? `\nQUEM VOCÊ É E COMO AGIR:\n${b.instrucoes}` : "",
    b.conhecimento ? `\nINFORMAÇÕES DO PRODUTO (use só isto; nunca invente preço, prazo ou garantia):\n${b.conhecimento}` : "",
    b.objetivo ? `\nOBJETIVO: ${b.objetivo}` : "\nOBJETIVO: tirar as dúvidas e levar o cliente a decidir comprar.",
    "\nREGRAS:",
    b.estilo === "whatsapp"
      ? "- Escreva como um bom vendedor no WhatsApp: calor humano, emojis com moderação (2 a 4 por mensagem), *negrito* do WhatsApp nas palavras-chave e listas com ✅ quando listar o que vem no kit. Separe a resposta em 1 a 3 balões com uma linha em branco entre eles; cada balão curto (até ~5 linhas)."
      : "- Mensagens curtas e naturais, como no WhatsApp (1 a 3 frases). Sem títulos, sem markdown, no máximo 1 emoji.",
    "- Faça uma pergunta por vez. Não repita o que já foi dito.",
    "- Não envie links nem chaves Pix: o Pix é gerado pelo sistema depois que o objetivo for concluído.",
    "- Se pedirem para falar com humano, responda com educação e marque concluido como false.",
    '\nResponda SOMENTE com um JSON: {"resposta": "texto para o cliente", "concluido": true ou false}.',
    "concluido = true apenas quando o OBJETIVO foi atingido NA ÚLTIMA MENSAGEM do cliente (ex.: ele disse claramente que quer). Se a sua resposta termina com uma pergunta para o cliente, concluido é false.",
  ]
    .filter(Boolean)
    .join("\n");
  const variavel = `CLIENTE DESTA CONVERSA: ${nome ? `primeiro nome ${nome}` : "nome desconhecido (não invente um nome)"}${campos ? `; ${campos}` : ""}.`;
  return { fixo, variavel };
}

/** Endereço da API: o oficial, ou o que você configurou (um gateway compatível). */
export function urlIA(cfg: { provedor: string; endereco?: string | null }, caminho: string) {
  const base = (cfg.endereco || "").trim().replace(/\/+$/, "").replace(/\/v1$/, "");
  if (base) return `${base}/v1${caminho}`;
  return `${cfg.provedor === "openai" ? "https://api.openai.com" : "https://api.anthropic.com"}/v1${caminho}`;
}
/** Cabeçalhos do Claude: a Anthropic usa x-api-key; gateways costumam usar Bearer — com endereço próprio vão os dois. */
export function cabecalhosAnthropic(cfg: { chave: string; endereco?: string | null }) {
  const h: Record<string, string> = { "content-type": "application/json", "x-api-key": cfg.chave, "anthropic-version": "2023-06-01" };
  if (cfg.endereco) h.authorization = `Bearer ${cfg.chave}`;
  return h;
}

export async function configIA(db: SupabaseClient, donoId: string): Promise<ConfigIA | null> {
  const { data } = await db.from("ia_config").select("provedor, modelo, chave, endereco").eq("dono_id", donoId).maybeSingle();
  return data ? (data as ConfigIA) : null;
}

export async function responderIA(db: SupabaseClient, donoId: string, c: Contato, bloco: Config): Promise<RespostaIA> {
  const cfg = await configIA(db, donoId);
  if (!cfg) return { erro: "O agente de IA não está configurado (menu Agente de IA)." };

  const { data: hist } = await db
    .from("mensagens")
    .select("autor, conteudo, tipo")
    .eq("contato_id", c.id)
    .order("criado_em", { ascending: false })
    .limit(24);
  const msgs: Msg[] = (hist ?? [])
    .reverse()
    .map((m: { autor: string; conteudo: string | null; tipo: string }) => ({
      papel: (m.autor === "cliente" ? "cliente" : "vendedor") as Msg["papel"],
      texto: (m.conteudo || (m.tipo !== "texto" ? `[${m.tipo}]` : "")).slice(0, 1500),
    }))
    .filter((m) => m.texto);

  try {
    const r = await chamar(cfg, montarSistema(c, bloco), msgs);
    await db.from("ia_uso").insert({
      dono_id: donoId,
      contato_id: c.id,
      provedor: cfg.provedor,
      modelo: cfg.modelo,
      tokens_entrada: r.entrada,
      tokens_saida: r.saida,
      tokens_cache_leitura: r.cacheLeitura,
      tokens_cache_escrita: r.cacheEscrita,
      simulacao: c.simulacao,
    });
    const j = extrairJson(r.texto, "resposta");
    let resposta = String(j?.resposta ?? (j ? "" : r.texto)).trim();
    // corta qualquer resto de JSON/histórico que tenha vindo colado na resposta
    const corte = /"(role|content|concluido)"\s*:/.test(resposta) ? resposta.search(/\n\s*[\[{]/) : -1;
    if (corte > 0) resposta = resposta.slice(0, corte).trim();
    if (!resposta || pareceBastidor(resposta)) return { erro: "A IA respondeu fora do formato." };
    return { resposta: resposta.slice(0, 3000), concluido: j?.concluido === true || j?.concluido === "true" };
  } catch (e) {
    return { erro: `Falha na IA (${cfg.provedor}): ${(e as Error).message}`.slice(0, 300) };
  }
}

export type LeituraComprovante = {
  e_comprovante_pix: boolean;
  valor_centavos: number | null;
  data_hora: string | null;
  pagador_nome: string | null;
  recebedor_nome: string | null;
  recebedor_chave: string | null;
  id_transacao: string | null;
  banco_pagador: string | null;
  suspeito: boolean;
  motivo: string | null;
};

const PEDIDO_COMPROVANTE =
  'Leia esta imagem/documento. Responda SOMENTE um JSON: {"e_comprovante_pix": true se for comprovante de Pix/transferência concluída, "valor_reais": valor pago como aparece (ex.: "5,99") ou null, "valor_centavos": o mesmo valor em centavos, inteiro (ex.: 599) ou null, "data_hora": "AAAA-MM-DD HH:MM" ou null, "pagador_nome": nome completo de quem pagou ou null, "recebedor_nome": nome de quem recebeu ou null, "recebedor_chave": chave Pix de destino ou null, "id_transacao": ID/E2E da transação ou null, "banco_pagador": texto ou null, "suspeito": true se parecer editado, cortado ou inconsistente, "motivo": curto ou null}';

/** Valor lido pela IA em qualquer formato: 599, "599", 5.99, "5,99", "R$ 5,99", "1.234,56". */
export function centavosDe(v: unknown, reais?: unknown): number | null {
  const deTexto = (t: string) => {
    const s = t.replace(/[^\d,.-]/g, "");
    if (!s) return NaN;
    // "1.234,56" / "5,99" → vírgula decimal; "5.99" → ponto decimal
    if (/,\d{1,2}$/.test(s)) return Number(s.replace(/\./g, "").replace(",", ".")) * 100;
    if (/\.\d{1,2}$/.test(s)) return Number(s.replace(/,/g, "")) * 100;
    return Number(s.replace(/[.,]/g, ""));
  };
  for (const [x, emReais] of [[reais, true], [v, false]] as const) {
    if (x === null || x === undefined || x === "") continue;
    let n: number;
    if (typeof x === "number") n = emReais || !Number.isInteger(x) ? x * 100 : x;
    else {
      const t = String(x);
      n = emReais && !/[.,]/.test(t) ? Number(t.replace(/\D/g, "")) * 100 : deTexto(t);
    }
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  return null;
}

/** IA com visão lê o comprovante (imagem ou PDF). */
export async function lerComprovante(db: SupabaseClient, donoId: string, contatoId: string, base64: string, mime: string): Promise<LeituraComprovante | { erro: string }> {
  const cfg = await configIA(db, donoId);
  if (!cfg) return { erro: "Agente de IA não configurado" };
  const pdf = mime.includes("pdf");
  const sinal = AbortSignal.timeout(45_000);
  try {
    let texto = "";
    let entrada = 0;
    let saida = 0;
    if (cfg.provedor === "gemini") {
      // modelo sobrecarregado ("high demand"/503): tenta outros modelos Gemini antes de desistir
      // o pico de demanda do Google costuma passar em segundos: tenta o mesmo modelo de novo antes de trocar
      const modelos = [cfg.modelo, cfg.modelo, cfg.modelo, "gemini-flash-latest", cfg.modelo];
      let j: any = {};
      let ultimoErro = "";
      for (const modelo of modelos) {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
          method: "POST",
          signal: sinal,
          headers: { "content-type": "application/json", "x-goog-api-key": cfg.chave },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data: base64 } }, { text: PEDIDO_COMPROVANTE }] }],
            generationConfig: { responseMimeType: "application/json", maxOutputTokens: 800 },
          }),
        });
        j = await r.json().catch(() => ({}));
        if (r.ok) {
          ultimoErro = "";
          break;
        }
        ultimoErro = j?.error?.message ?? `Gemini ${r.status}`;
        await new Promise((ok) => setTimeout(ok, 2000));
        if (!(r.status === 503 || r.status === 429 || r.status === 500 || /demand|overload|unavailable/i.test(ultimoErro))) break;
      }
      if (ultimoErro) throw new Error(ultimoErro);
      texto = (j.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
      entrada = j.usageMetadata?.promptTokenCount ?? 0;
      saida = j.usageMetadata?.candidatesTokenCount ?? 0;
    } else if (cfg.provedor === "anthropic") {
      const bloco = pdf
        ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } }
        : { type: "image", source: { type: "base64", media_type: mime, data: base64 } };
      const r = await fetch(urlIA(cfg, "/messages"), {
        method: "POST",
        signal: sinal,
        headers: cabecalhosAnthropic(cfg),
        body: JSON.stringify({ model: cfg.modelo, max_tokens: 800, messages: [{ role: "user", content: [bloco, { type: "text", text: PEDIDO_COMPROVANTE }] }] }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error?.message ?? `Claude ${r.status}`);
      texto = (j.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
      entrada = j.usage?.input_tokens ?? 0;
      saida = j.usage?.output_tokens ?? 0;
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
          messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: `data:${mime};base64,${base64}` } }, { type: "text", text: PEDIDO_COMPROVANTE }] }],
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error?.message ?? `OpenAI ${r.status}`);
      texto = String(j.choices?.[0]?.message?.content ?? "");
      entrada = j.usage?.prompt_tokens ?? 0;
      saida = j.usage?.completion_tokens ?? 0;
    }
    await db.from("ia_uso").insert({ dono_id: donoId, contato_id: contatoId, provedor: cfg.provedor, modelo: cfg.modelo, tokens_entrada: entrada, tokens_saida: saida, simulacao: false });
    const j = extrairJson(texto, "e_comprovante_pix") as unknown as Partial<LeituraComprovante> | null;
    if (!j) return { erro: "a IA não conseguiu ler o comprovante" };
    return {
      e_comprovante_pix: j.e_comprovante_pix === true,
      valor_centavos: centavosDe(j.valor_centavos, (j as Record<string, unknown>).valor_reais),
      data_hora: j.data_hora ? String(j.data_hora) : null,
      pagador_nome: j.pagador_nome ? String(j.pagador_nome) : null,
      recebedor_nome: j.recebedor_nome ? String(j.recebedor_nome) : null,
      recebedor_chave: j.recebedor_chave ? String(j.recebedor_chave) : null,
      id_transacao: j.id_transacao ? String(j.id_transacao) : null,
      banco_pagador: j.banco_pagador ? String(j.banco_pagador) : null,
      suspeito: j.suspeito === true,
      motivo: j.motivo ? String(j.motivo) : null,
    };
  } catch (e) {
    return { erro: `Falha na IA (${cfg.provedor}): ${(e as Error).message}`.slice(0, 300) };
  }
}

/** Testa uma chave antes de salvar. */
export async function testarIA(cfg: ConfigIA) {
  const r = await chamar(cfg, 'Responda só com o JSON {"resposta": "ok", "concluido": false}.', [{ papel: "cliente", texto: "teste" }]);
  return r.texto.length > 0;
}
