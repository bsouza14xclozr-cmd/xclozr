// supabase/functions/trafego/index.ts
import { createClient } from "@supabase/supabase-js";

// supabase/functions/trafego/meta.ts
var GRAPH = "https://graph.facebook.com/v25.0";
var TIPO_CONVERSA = "onsite_conversion.messaging_conversation_started_7d";
var ErroMeta = class extends Error {
  constructor(msg, codigo) {
    super(msg);
    this.codigo = codigo;
  }
};
async function pedir(url, token, init) {
  const r = await fetch(url, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...init?.headers ?? {} },
    signal: AbortSignal.timeout(3e4)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j?.error) throw new ErroMeta(j?.error?.message ?? `Meta respondeu ${r.status}`, j?.error?.code);
  return j;
}
async function listar(token, caminho, params, limite = 5e3) {
  const u = new URL(`${GRAPH}/${caminho}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  let url = u.toString();
  const tudo = [];
  while (url && tudo.length < limite) {
    const p = await pedir(url, token);
    tudo.push(...p.data ?? []);
    url = p.paging?.next;
  }
  return tudo;
}
async function quemSou(token) {
  return await pedir(`${GRAPH}/me?fields=id,name`, token);
}
async function contasDoToken(token) {
  return await listar(token, "me/adaccounts", {
    fields: "id,name,currency,account_status",
    limit: "100"
  });
}
var centavos = (v) => v === void 0 || v === null || v === "" ? null : Math.round(Number(v));
var dinheiroParaCentavos = (v) => Math.round(Number(v ?? 0) * 100);
function diaBrasilia(offsetDias = 0) {
  const d2 = new Date(Date.now() - 3 * 36e5 + offsetDias * 864e5);
  return d2.toISOString().slice(0, 10);
}
async function emLotes(itens, tamanho, fn) {
  for (let i = 0; i < itens.length; i += tamanho) {
    const { error } = await fn(itens.slice(i, i + tamanho));
    if (error) throw new Error(`Erro ao salvar dados do Meta: ${error.message}`);
  }
}
async function sincronizarConta(db2, donoId, token, conta, diasAtras) {
  const agora = (/* @__PURE__ */ new Date()).toISOString();
  const camps = await listar(token, `${conta}/campaigns`, {
    fields: "id,name,status,effective_status,objective,daily_budget,lifetime_budget",
    limit: "200"
  });
  await emLotes(
    camps,
    200,
    (l) => db2.from("meta_campanhas").upsert(
      l.map((c) => ({
        id: c.id,
        dono_id: donoId,
        conta_id: conta,
        nome: c.name,
        status: c.status,
        status_efetivo: c.effective_status,
        objetivo: c.objective,
        orcamento_diario: centavos(c.daily_budget),
        orcamento_total: centavos(c.lifetime_budget),
        atualizado_em: agora
      }))
    )
  );
  const sets = await listar(token, `${conta}/adsets`, {
    fields: "id,name,campaign_id,status,effective_status,daily_budget,lifetime_budget",
    limit: "200"
  });
  await emLotes(
    sets,
    200,
    (l) => db2.from("meta_conjuntos").upsert(
      l.map((s) => ({
        id: s.id,
        dono_id: donoId,
        conta_id: conta,
        campanha_id: s.campaign_id,
        nome: s.name,
        status: s.status,
        status_efetivo: s.effective_status,
        orcamento_diario: centavos(s.daily_budget),
        orcamento_total: centavos(s.lifetime_budget),
        atualizado_em: agora
      }))
    )
  );
  const ads = await listar(token, `${conta}/ads`, {
    fields: "id,name,adset_id,campaign_id,status,effective_status,creative{thumbnail_url}",
    limit: "200"
  });
  await emLotes(
    ads,
    200,
    (l) => db2.from("meta_anuncios").upsert(
      l.map((a) => ({
        id: a.id,
        dono_id: donoId,
        conta_id: conta,
        campanha_id: a.campaign_id,
        conjunto_id: a.adset_id,
        nome: a.name,
        status: a.status,
        status_efetivo: a.effective_status,
        miniatura: a.creative?.thumbnail_url ?? null,
        atualizado_em: agora
      }))
    )
  );
  const ins = await listar(token, `${conta}/insights`, {
    level: "ad",
    fields: "ad_id,adset_id,campaign_id,spend,impressions,clicks,actions",
    time_increment: "1",
    time_range: JSON.stringify({ since: diaBrasilia(-diasAtras), until: diaBrasilia(0) }),
    limit: "500"
  });
  await emLotes(
    ins,
    300,
    (l) => db2.from("meta_insights_dia").upsert(
      l.map((i) => ({
        dono_id: donoId,
        anuncio_id: i.ad_id,
        conjunto_id: i.adset_id,
        campanha_id: i.campaign_id,
        conta_id: conta,
        dia: i.date_start,
        gasto_centavos: dinheiroParaCentavos(i.spend),
        impressoes: Number(i.impressions ?? 0),
        cliques: Number(i.clicks ?? 0),
        conversas: Number((i.actions ?? []).find((a) => a.action_type === TIPO_CONVERSA)?.value ?? 0),
        atualizado_em: agora
      }))
    )
  );
  return { campanhas: camps.length, conjuntos: sets.length, anuncios: ads.length, linhas: ins.length };
}
async function sincronizarDono(db2, donoId) {
  const { data: cfg } = await db2.from("meta_config").select("token, contas, ultimo_sync").eq("dono_id", donoId).maybeSingle();
  if (!cfg) return { erro: "Meta não conectado" };
  const dias = cfg.ultimo_sync ? 2 : 29;
  const res = {};
  try {
    for (const conta of cfg.contas ?? []) res[conta] = await sincronizarConta(db2, donoId, cfg.token, conta, dias);
    await db2.from("meta_config").update({ ultimo_sync: (/* @__PURE__ */ new Date()).toISOString(), erro: null }).eq("dono_id", donoId);
    return { ok: true, res };
  } catch (e) {
    const msg = String(e.message).slice(0, 300);
    await db2.from("meta_config").update({ ultimo_sync: (/* @__PURE__ */ new Date()).toISOString(), erro: msg }).eq("dono_id", donoId);
    if (e instanceof ErroMeta && (e.codigo === 190 || /token/i.test(msg))) {
      await db2.from("avisos").insert({ dono_id: donoId, tipo: "info", texto: `A conexão com o Meta Ads parou de funcionar (${msg}). Gere um novo token em Anúncios.`, link: "/anuncios" });
    }
    return { erro: msg };
  }
}
var TABELA = { campanha: "meta_campanhas", conjunto: "meta_conjuntos", anuncio: "meta_anuncios" };
async function agir(db2, donoId, nivel, id, acao, valorCentavos, origem = "painel", extra = {}) {
  const { data: cfg } = await db2.from("meta_config").select("token").eq("dono_id", donoId).maybeSingle();
  if (!cfg) throw new Error("Meta não conectado");
  const { data: obj } = await db2.from(TABELA[nivel]).select("*").eq("id", id).eq("dono_id", donoId).maybeSingle();
  if (!obj) throw new Error("Não encontrei esse item. Atualize a lista.");
  const corpo = new URLSearchParams();
  let de = "";
  let para = "";
  const patch = { atualizado_em: (/* @__PURE__ */ new Date()).toISOString() };
  if (acao === "orcamento") {
    if (nivel === "anuncio") throw new Error("Anúncio não tem orçamento: mude no conjunto ou na campanha.");
    if (!obj.orcamento_diario) throw new Error("Esse item não usa orçamento diário aqui (está no outro nível ou é vitalício).");
    const v = Math.round(Number(valorCentavos));
    if (!Number.isFinite(v) || v < 100) throw new Error("Orçamento inválido.");
    corpo.set("daily_budget", String(v));
    de = String(obj.orcamento_diario);
    para = String(v);
    patch.orcamento_diario = v;
  } else {
    const st = acao === "pausar" ? "PAUSED" : "ACTIVE";
    corpo.set("status", st);
    de = obj.status;
    para = st;
    patch.status = st;
    patch.status_efetivo = st === "PAUSED" ? "PAUSED" : obj.status_efetivo === "PAUSED" ? "ACTIVE" : obj.status_efetivo;
  }
  try {
    await pedir(`${GRAPH}/${id}`, cfg.token, { method: "POST", body: corpo, headers: { "content-type": "application/x-www-form-urlencoded" } });
  } catch (e) {
    await db2.from("meta_acoes").insert({ dono_id: donoId, objeto_id: id, nivel, nome: obj.nome, acao, de, para, origem, ok: false, erro: String(e.message).slice(0, 300), regra_id: extra.regraId ?? null, motivo: extra.motivo ?? null });
    throw e;
  }
  await db2.from(TABELA[nivel]).update(patch).eq("id", id);
  await db2.from("meta_acoes").insert({ dono_id: donoId, objeto_id: id, nivel, nome: obj.nome, acao, de, para, origem, ok: true, regra_id: extra.regraId ?? null, motivo: extra.motivo ?? null });
  return { ok: true };
}

// supabase/functions/trafego/regras.ts
var PADRAO = {
  emergencia: false,
  teto_diario_centavos: 0,
  aumento_max_pct: 30,
  gasto_min_centavos: 2e3,
  agente_modo: "desligado",
  agente_hora: 8,
  agente_ultimo: null
};
async function lerCfg(db2, donoId) {
  const { data } = await db2.from("trafego_config").select("*").eq("dono_id", donoId).maybeSingle();
  return { ...PADRAO, ...data ?? {} };
}
function diaBR(desloc = 0) {
  return new Date(Date.now() - 3 * 36e5 + desloc * 864e5).toISOString().slice(0, 10);
}
function horaBR() {
  return new Date(Date.now() - 3 * 36e5).getUTCHours();
}
function inicioDiaBR() {
  return (/* @__PURE__ */ new Date(`${diaBR(0)}T03:00:00.000Z`)).toISOString();
}
function intervalo(periodo) {
  switch (periodo) {
    case "ontem":
      return [diaBR(-1), diaBR(-1)];
    case "3d":
      return [diaBR(-2), diaBR(0)];
    case "7d":
      return [diaBR(-6), diaBR(0)];
    case "3d_sem_hoje":
      return [diaBR(-3), diaBR(-1)];
    case "7d_sem_hoje":
      return [diaBR(-7), diaBR(-1)];
    default:
      return [diaBR(0), diaBR(0)];
  }
}
async function relatorioDe(db2, donoId, nivel, ini, fim) {
  const { data, error } = await db2.rpc("relatorio_anuncios_de", { p_dono: donoId, p_nivel: nivel, p_inicio: ini, p_fim: fim, p_conta: null });
  if (error) throw new Error(error.message);
  return (data ?? []).map((l) => ({
    ...l,
    orcamento_diario: l.orcamento_diario === null ? null : Number(l.orcamento_diario),
    gasto: Number(l.gasto),
    impressoes: Number(l.impressoes),
    cliques: Number(l.cliques),
    conversas_meta: Number(l.conversas_meta),
    contatos: Number(l.contatos),
    pix_gerados: Number(l.pix_gerados),
    vendas: Number(l.vendas),
    faturamento: Number(l.faturamento),
    lucro: Number(l.lucro),
    imposto_meta: Number(l.imposto_meta ?? 0),
    upsells: Number(l.upsells ?? 0)
  }));
}
var d = (a, b) => b > 0 ? a / b : null;
function metricas(l) {
  const contatosOuConversas = l.contatos || l.conversas_meta;
  return {
    gasto: l.gasto,
    vendas: l.vendas,
    contatos: l.contatos,
    conversas: l.conversas_meta,
    pix: l.pix_gerados,
    faturamento: l.faturamento,
    lucro: l.lucro,
    roas: d(l.faturamento, l.gasto),
    roi: d(l.lucro * 100, l.gasto + (l.imposto_meta ?? 0)),
    margem: d(l.lucro * 100, l.faturamento),
    custo_pix: d(l.gasto, l.pix_gerados),
    ticket: d(l.faturamento, l.vendas),
    upsells: l.upsells ?? 0,
    cpa: d(l.gasto, l.vendas),
    custo_conversa: d(l.gasto, contatosOuConversas),
    taxa_pix: d(l.pix_gerados * 100, l.contatos),
    taxa_pagamento: d(l.vendas * 100, l.pix_gerados),
    ctr: d(l.cliques * 100, l.impressoes),
    cpc: d(l.gasto, l.cliques),
    cpm: d(l.gasto * 1e3, l.impressoes),
    orcamento: l.orcamento_diario,
    impressoes: l.impressoes,
    cliques: l.cliques
  };
}
function confere(l, conds) {
  const m = metricas(l);
  return conds.every((c) => {
    const v = m[c.metrica];
    if (v === null || v === void 0) return false;
    const alvo = Number(c.valor);
    return c.op === "gt" ? v > alvo : c.op === "lt" ? v < alvo : c.op === "gte" ? v >= alvo : v <= alvo;
  });
}
var brl = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
async function orcamentoAtivoTotal(db2, donoId) {
  const { data: camps } = await db2.from("meta_campanhas").select("id, orcamento_diario, status").eq("dono_id", donoId);
  const { data: sets } = await db2.from("meta_conjuntos").select("campanha_id, orcamento_diario, status").eq("dono_id", donoId);
  const cbo = new Set((camps ?? []).filter((c) => c.orcamento_diario).map((c) => c.id));
  const ativas = new Set((camps ?? []).filter((c) => c.status === "ACTIVE").map((c) => c.id));
  let t = 0;
  for (const c of camps ?? []) if (c.status === "ACTIVE" && c.orcamento_diario) t += Number(c.orcamento_diario);
  for (const s of sets ?? []) if (s.status === "ACTIVE" && s.orcamento_diario && !cbo.has(s.campanha_id) && ativas.has(s.campanha_id)) t += Number(s.orcamento_diario);
  return t;
}
async function aplicarComTravas(db2, donoId, cfg, nivel, l, acao, valor, origem, extra = {}) {
  if (cfg.emergencia) return { ok: false, bloqueado: true, texto: "automações desligadas (botão de emergência)" };
  if (acao === "pausar" && l.status === "PAUSED") return { ok: false, bloqueado: true, texto: "já estava pausado" };
  if (acao === "ativar" && l.status === "ACTIVE") return { ok: false, bloqueado: true, texto: "já estava ativo" };
  if (acao !== "ativar" && l.gasto < cfg.gasto_min_centavos)
    return { ok: false, bloqueado: true, texto: `gastou ${brl(l.gasto)}, abaixo do mínimo de ${brl(cfg.gasto_min_centavos)} para mexer` };
  let novo = null;
  if (acao === "aumentar" || acao === "diminuir" || acao === "definir") {
    if (nivel === "anuncio" || !l.orcamento_diario) return { ok: false, bloqueado: true, texto: "sem orçamento diário neste nível" };
    const atual = l.orcamento_diario;
    if (acao === "aumentar") novo = Math.round(atual * (1 + Math.min(Math.max(Number(valor) || 0, 1), cfg.aumento_max_pct) / 100));
    else if (acao === "diminuir") novo = Math.round(atual * (1 - Math.min(Math.max(Number(valor) || 0, 1), 90) / 100));
    else novo = Math.round(Number(valor) || 0);
    if (novo > atual) {
      novo = Math.min(novo, Math.round(atual * (1 + cfg.aumento_max_pct / 100)));
      const desde = new Date(Date.now() - 24 * 36e5).toISOString();
      const { data: subiu } = await db2.from("meta_acoes").select("de, para").eq("objeto_id", l.id).eq("acao", "orcamento").eq("ok", true).gte("criado_em", desde);
      if ((subiu ?? []).some((a) => Number(a.para) > Number(a.de))) return { ok: false, bloqueado: true, texto: "já teve aumento nas últimas 24h (protege o aprendizado)" };
      if (cfg.teto_diario_centavos > 0) {
        const total = await orcamentoAtivoTotal(db2, donoId);
        if (total - atual + novo > cfg.teto_diario_centavos)
          return { ok: false, bloqueado: true, texto: `passaria do teto diário de ${brl(cfg.teto_diario_centavos)} (hoje: ${brl(total)})` };
      }
    }
    if (novo < 100) novo = 100;
    if (novo === atual) return { ok: false, bloqueado: true, texto: "orçamento já está nesse valor" };
  }
  try {
    if (novo !== null) {
      await agir(db2, donoId, nivel, l.id, "orcamento", novo, origem, extra);
      return { ok: true, texto: `orçamento ${brl(l.orcamento_diario ?? 0)} → ${brl(novo)}` };
    }
    await agir(db2, donoId, nivel, l.id, acao === "pausar" ? "pausar" : "ativar", void 0, origem, extra);
    return { ok: true, texto: acao === "pausar" ? "pausado" : "ativado" };
  } catch (e) {
    return { ok: false, texto: String(e.message).slice(0, 200) };
  }
}
var NOME_ACAO = { pausar: "pausou", ativar: "ativou", aumentar: "aumentou o orçamento de", diminuir: "reduziu o orçamento de", definir: "mudou o orçamento de" };
async function avaliarRegras(db2, donoId) {
  const cfg = await lerCfg(db2, donoId);
  if (cfg.emergencia) return { regras: 0, acoes: 0 };
  const { data: regras } = await db2.from("meta_regras").select("*").eq("dono_id", donoId).eq("ativa", true);
  const agora = Date.now();
  const h = horaBR();
  let acoes = 0;
  let rodadas = 0;
  for (const r of regras ?? []) {
    if (r.ultima_execucao && agora - new Date(r.ultima_execucao).getTime() < r.frequencia_min * 6e4 - 3e4) continue;
    if (!(h >= r.hora_inicio && h < r.hora_fim)) continue;
    await db2.from("meta_regras").update({ ultima_execucao: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", r.id);
    rodadas++;
    const [ini, fim] = intervalo(r.periodo);
    let linhas = await relatorioDe(db2, donoId, r.nivel, ini, fim);
    linhas = linhas.filter((l) => r.alvo === "pausados" ? l.status === "PAUSED" : l.status === "ACTIVE");
    if (r.filtro_nome) linhas = linhas.filter((l) => l.nome.toLowerCase().includes(String(r.filtro_nome).toLowerCase()));
    if (r.so_pausados_por_regra) {
      const { data: pausadosHoje } = await db2.from("meta_acoes").select("objeto_id").eq("dono_id", donoId).eq("acao", "pausar").eq("origem", "regra").eq("ok", true).gte("criado_em", inicioDiaBR());
      const ids = new Set((pausadosHoje ?? []).map((p) => p.objeto_id));
      linhas = linhas.filter((l) => ids.has(l.id));
    }
    const feitos = [];
    for (const l of linhas) {
      if (!confere(l, r.condicoes ?? [])) continue;
      const { count } = await db2.from("meta_acoes").select("id", { count: "exact", head: true }).eq("regra_id", r.id).eq("objeto_id", l.id).eq("ok", true).gte("criado_em", inicioDiaBR());
      if ((count ?? 0) >= r.limite_dia) continue;
      const res = await aplicarComTravas(db2, donoId, cfg, r.nivel, l, r.acao, r.valor === null ? null : Number(r.valor), "regra", { regraId: r.id, motivo: `regra “${r.nome}”` });
      if (res.ok) {
        acoes++;
        feitos.push(`${l.nome} (${res.texto})`);
      }
    }
    if (feitos.length) {
      await db2.from("avisos").insert({
        dono_id: donoId,
        tipo: "trafego",
        link: "/anuncios",
        texto: `Regra “${r.nome}” ${NOME_ACAO[r.acao] ?? "agiu em"} ${feitos.length} item(ns): ${feitos.slice(0, 3).join("; ")}${feitos.length > 3 ? "…" : ""}`.slice(0, 480)
      });
    }
  }
  return { regras: rodadas, acoes };
}

// supabase/functions/trafego/ia.ts
function urlIA(cfg, caminho) {
  const base = (cfg.endereco || "").trim().replace(/\/+$/, "").replace(/\/v1$/, "");
  if (base) return `${base}/v1${caminho}`;
  return `${cfg.provedor === "openai" ? "https://api.openai.com" : "https://api.anthropic.com"}/v1${caminho}`;
}
function cabecalhosAnthropic(cfg) {
  const h = { "content-type": "application/json", "x-api-key": cfg.chave, "anthropic-version": "2023-06-01" };
  if (cfg.endereco) h.authorization = `Bearer ${cfg.chave}`;
  return h;
}
async function configIA(db2, donoId) {
  const { data } = await db2.from("ia_config").select("provedor, modelo, chave, endereco").eq("dono_id", donoId).maybeSingle();
  return data ?? null;
}
async function perguntarIA(cfg, sistema, usuario2, maxTokens = 3e3) {
  const sinal = AbortSignal.timeout(9e4);
  if (cfg.provedor === "openai") {
    const r2 = await fetch(urlIA(cfg, "/chat/completions"), {
      method: "POST",
      signal: sinal,
      headers: { "content-type": "application/json", authorization: `Bearer ${cfg.chave}` },
      body: JSON.stringify({
        model: cfg.modelo,
        max_completion_tokens: maxTokens + 4e3,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: sistema },
          { role: "user", content: usuario2 }
        ]
      })
    });
    const j2 = await r2.json().catch(() => ({}));
    if (!r2.ok) throw new Error(j2?.error?.message ?? `OpenAI ${r2.status}`);
    return { texto: String(j2.choices?.[0]?.message?.content ?? ""), entrada: j2.usage?.prompt_tokens ?? 0, saida: j2.usage?.completion_tokens ?? 0 };
  }
  if (cfg.provedor === "anthropic") {
    const r2 = await fetch(urlIA(cfg, "/messages"), {
      method: "POST",
      signal: sinal,
      headers: cabecalhosAnthropic(cfg),
      body: JSON.stringify({ model: cfg.modelo, max_tokens: maxTokens, system: sistema, messages: [{ role: "user", content: usuario2 }] })
    });
    const j2 = await r2.json().catch(() => ({}));
    if (!r2.ok) throw new Error(j2?.error?.message ?? `Claude ${r2.status}`);
    const texto2 = (j2.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("");
    return { texto: texto2, entrada: j2.usage?.input_tokens ?? 0, saida: j2.usage?.output_tokens ?? 0 };
  }
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.modelo)}:generateContent`, {
    method: "POST",
    signal: sinal,
    headers: { "content-type": "application/json", "x-goog-api-key": cfg.chave },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: sistema }] },
      contents: [{ role: "user", parts: [{ text: usuario2 }] }],
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: maxTokens * 3 }
    })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message ?? `Gemini ${r.status}`);
  const texto = (j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
  return { texto, entrada: j.usageMetadata?.promptTokenCount ?? 0, saida: j.usageMetadata?.candidatesTokenCount ?? 0 };
}
function extrairJson(t) {
  const ini = t.indexOf("{");
  const fim = t.lastIndexOf("}");
  if (ini < 0 || fim <= ini) return null;
  try {
    return JSON.parse(t.slice(ini, fim + 1));
  } catch {
    return null;
  }
}

// supabase/functions/trafego/agente.ts
var brl2 = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
var NIVEIS = ["campanha", "conjunto", "anuncio"];
function tabela(ls, ontem) {
  return ls.map((l) => {
    const o = ontem.get(l.id);
    const roas = l.gasto ? (l.faturamento / l.gasto).toFixed(2) : "-";
    const cpa = l.vendas ? brl2(Math.round(l.gasto / l.vendas)) : "-";
    return [
      l.id,
      l.nome.slice(0, 60),
      l.status,
      l.orcamento_diario ? `${brl2(l.orcamento_diario)}/dia` : "-",
      `7d: gasto ${brl2(l.gasto)}, contatos ${l.contatos}, conversas ${l.conversas_meta}, pix ${l.pix_gerados}, vendas ${l.vendas}, fat ${brl2(l.faturamento)}, lucro ${brl2(l.lucro)}, ROAS ${roas}, CPA ${cpa}`,
      o ? `ontem: gasto ${brl2(o.gasto)}, contatos ${o.contatos}, vendas ${o.vendas}, lucro ${brl2(o.lucro)}` : "ontem: sem gasto"
    ].join(" | ");
  }).join("\n");
}
async function rodarAgente(db2, donoId, manual = false) {
  const cfg = await lerCfg(db2, donoId);
  const modo = cfg.agente_modo === "desligado" ? manual ? "recomendar" : null : cfg.agente_modo;
  if (!modo) return { erro: "agente desligado" };
  const ia = await configIA(db2, donoId);
  if (!ia) return { erro: "Ligue uma IA no menu Agente de IA para o agente de tráfego funcionar." };
  const blocos = [];
  const existentes = /* @__PURE__ */ new Map();
  let gastoTotal = 0;
  for (const nivel of NIVEIS) {
    const sete = (await relatorioDe(db2, donoId, nivel, diaBR(-6), diaBR(0))).filter((l) => l.gasto > 0 || l.vendas > 0 || l.status === "ACTIVE").slice(0, 25);
    const ontem = new Map((await relatorioDe(db2, donoId, nivel, diaBR(-1), diaBR(-1))).map((l) => [l.id, l]));
    for (const l of sete) existentes.set(`${nivel}:${l.id}`, { nivel, linha: l });
    if (nivel === "campanha") gastoTotal = sete.reduce((a, l) => a + l.gasto, 0);
    blocos.push(`### ${nivel.toUpperCase()}S (id | nome | status | orçamento | números)
${sete.length ? tabela(sete, ontem) : "(nenhum)"}`);
  }
  if (gastoTotal === 0) return { erro: "Ainda não há gasto nos últimos 7 dias para analisar. Conecte o Meta e espere os dados chegarem." };
  const { data: conf } = await db2.from("configuracoes").select("taxa_percentual, taxa_fixa_centavos, imposto_venda_pct, imposto_meta_pct").eq("dono_id", donoId).maybeSingle();
  const { data: produtos } = await db2.from("produtos").select("nome, preco_centavos, custo_centavos").eq("dono_id", donoId).eq("ativo", true).limit(10);
  const tp = Number(conf?.taxa_percentual ?? 0);
  const tf = Number(conf?.taxa_fixa_centavos ?? 0);
  const iv = Number(conf?.imposto_venda_pct ?? 0);
  const im = Number(conf?.imposto_meta_pct ?? 0);
  const economia = (produtos ?? []).map((p) => {
    const lucro = p.preco_centavos - p.preco_centavos * tp / 100 - tf - (p.custo_centavos ?? 0) - p.preco_centavos * iv / 100;
    return `- ${p.nome}: preço ${brl2(p.preco_centavos)}, lucro por venda antes do anúncio ≈ ${brl2(Math.round(lucro))}, CPA máximo de empate ≈ ${brl2(Math.round(lucro / (1 + im / 100)))}`;
  }).join("\n");
  const { data: regras } = await db2.from("meta_regras").select("nome, ativa, nivel, acao, valor, condicoes, periodo").eq("dono_id", donoId);
  const { data: acoes } = await db2.from("meta_acoes").select("nome, acao, de, para, origem, criado_em").eq("dono_id", donoId).eq("ok", true).gte("criado_em", new Date(Date.now() - 7 * 864e5).toISOString()).order("criado_em", { ascending: false }).limit(20);
  const sistema = [
    "Você é um gestor de tráfego sênior especialista em produtos low ticket vendidos no X1 (anúncio do Meta que leva para o WhatsApp, onde um robô vende e gera o Pix).",
    "Analise os números e responda em português do Brasil, direto ao ponto, como um gestor experiente falaria com o dono.",
    `Princípios: não mate anúncio com pouco gasto; precisa de pelo menos 3 vendas para escalar; aumento de orçamento de no máximo ${cfg.aumento_max_pct}% por vez; não mexa em nada que gastou menos de ${brl2(cfg.gasto_min_centavos)}; no X1, custo por conversa alto e poucos contatos indicam criativo fraco; muitos contatos e poucos Pix indicam problema no funil/oferta, não no anúncio; use o lucro (já desconta gasto, taxas, impostos e custo do produto) como principal medida.`,
    'Responda SOMENTE com JSON: {"resumo": "texto com tópicos começando com • (máx. 180 palavras): situação geral, o que está dando lucro, o que está queimando dinheiro, criativos cansando, problemas no funil", "recomendacoes": [{"nivel": "campanha|conjunto|anuncio", "id": "id exato da tabela", "acao": "pausar|ativar|aumentar|diminuir", "valor_pct": número só para aumentar/diminuir, "motivo": "frase curta com os números"}], "revisao_regras": "1-3 frases dizendo se as regras automáticas parecem apertadas, frouxas ou ok, e o que mudar"}.',
    "No máximo 8 recomendações, só com boa justificativa nos números. Mudança de orçamento só em campanha/conjunto que tem orçamento diário. Use apenas ids que aparecem nas tabelas. Pode recomendar nada se estiver tudo bem."
  ].join("\n");
  const usuario2 = [
    `Hoje é ${diaBR(0)}. Gasto total dos últimos 7 dias: ${brl2(gastoTotal)}.`,
    `
## Economia dos produtos
${economia || "(sem produtos cadastrados)"}`,
    `
## Travas
teto diário total: ${cfg.teto_diario_centavos ? brl2(cfg.teto_diario_centavos) : "sem teto"}; aumento máximo: ${cfg.aumento_max_pct}%; gasto mínimo para mexer: ${brl2(cfg.gasto_min_centavos)}`,
    `
## Regras automáticas atuais
${(regras ?? []).map((r) => `- ${r.ativa ? "" : "(desligada) "}${r.nome}: ${r.nivel}, ${r.acao}${r.valor ? ` ${r.valor}` : ""}, período ${r.periodo}, condições ${JSON.stringify(r.condicoes)}`).join("\n") || "(nenhuma)"}`,
    `
## Ações dos últimos 7 dias
${(acoes ?? []).map((a) => `- ${a.criado_em.slice(0, 16)} ${a.nome}: ${a.acao} ${a.de}→${a.para} (${a.origem})`).join("\n") || "(nenhuma)"}`,
    `
## Dados
${blocos.join("\n\n")}`
  ].join("\n");
  let resposta;
  try {
    const r = await perguntarIA(ia, sistema, usuario2, 3e3);
    resposta = extrairJson(r.texto);
    await db2.from("ia_uso").insert({ dono_id: donoId, provedor: ia.provedor, modelo: ia.modelo, tokens_entrada: r.entrada, tokens_saida: r.saida });
  } catch (e) {
    return { erro: `A IA falhou: ${e.message}`.slice(0, 300) };
  }
  if (!resposta?.resumo) return { erro: "A IA não devolveu um relatório válido. Tente de novo." };
  const { data: rel } = await db2.from("agente_relatorios").insert({ dono_id: donoId, modo, texto: String(resposta.resumo).slice(0, 4e3), revisao_regras: resposta.revisao_regras ? String(resposta.revisao_regras).slice(0, 1e3) : null }).select("id").single();
  if (!rel) return { erro: "Não consegui salvar o relatório." };
  let aplicadas = 0;
  let sugeridas = 0;
  for (const rec of (resposta.recomendacoes ?? []).slice(0, 8)) {
    const alvo = existentes.get(`${rec.nivel}:${rec.id}`);
    if (!alvo || !["pausar", "ativar", "aumentar", "diminuir"].includes(rec.acao)) continue;
    const valor = rec.acao === "aumentar" || rec.acao === "diminuir" ? Math.round(Number(rec.valor_pct) || 20) : null;
    const { data: sug } = await db2.from("agente_sugestoes").insert({ relatorio_id: rel.id, dono_id: donoId, nivel: rec.nivel, objeto_id: rec.id, nome: alvo.linha.nome, acao: rec.acao, valor, motivo: String(rec.motivo ?? "").slice(0, 400) }).select("id").single();
    sugeridas++;
    if (modo === "automatico" && sug) {
      const res = await aplicarComTravas(db2, donoId, cfg, rec.nivel, alvo.linha, rec.acao, valor, "regra", { motivo: `agente IA: ${String(rec.motivo ?? "").slice(0, 200)}` });
      await db2.from("agente_sugestoes").update({ status: res.ok ? "aplicada" : res.bloqueado ? "bloqueada" : "falhou", resultado: res.texto }).eq("id", sug.id);
      if (res.ok) aplicadas++;
    }
  }
  await db2.from("trafego_config").upsert({ dono_id: donoId, agente_ultimo: diaBR(0) });
  await db2.from("avisos").insert({
    dono_id: donoId,
    tipo: "trafego",
    link: "/anuncios?aba=agente",
    texto: modo === "automatico" ? `Agente de tráfego: relatório pronto, ${aplicadas} ação(ões) aplicada(s) de ${sugeridas} recomendada(s).` : `Agente de tráfego: relatório pronto com ${sugeridas} recomendação(ões) esperando sua aprovação.`
  });
  return { ok: true, relatorio_id: rel.id, sugeridas, aplicadas };
}
async function aplicarSugestao(db2, donoId, sugestaoId) {
  const { data: s } = await db2.from("agente_sugestoes").select("*").eq("id", sugestaoId).eq("dono_id", donoId).maybeSingle();
  if (!s) return { erro: "Sugestão não encontrada." };
  if (s.status !== "pendente") return { erro: "Essa sugestão já foi resolvida." };
  const cfg = await lerCfg(db2, donoId);
  const linhas = await relatorioDe(db2, donoId, s.nivel, diaBR(-6), diaBR(0));
  const l = linhas.find((x) => x.id === s.objeto_id);
  if (!l) return { erro: "O item não existe mais no Meta." };
  const res = await aplicarComTravas(db2, donoId, { ...cfg, gasto_min_centavos: 0 }, s.nivel, l, s.acao, s.valor === null ? null : Number(s.valor), "painel", { motivo: `agente IA (aprovado): ${s.motivo ?? ""}`.slice(0, 250) });
  await db2.from("agente_sugestoes").update({ status: res.ok ? "aplicada" : res.bloqueado ? "bloqueada" : "falhou", resultado: res.texto }).eq("id", s.id);
  return res.ok ? { ok: true, texto: res.texto } : { erro: res.texto };
}

// supabase/functions/trafego/index.ts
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
async function usuario(req) {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data } = await db.auth.getUser(jwt);
  return data?.user?.id ?? null;
}
async function segredoRelogio() {
  const { data } = await db.from("motor_config").select("valor").eq("chave", "segredo_relogio").maybeSingle();
  return data?.valor ?? "";
}
async function painel(req) {
  const donoId = await usuario(req);
  if (!donoId) return json({ erro: "não autenticado" }, 401);
  const corpo = await req.json().catch(() => ({}));
  const acao = String(corpo.acao ?? "status");
  const { data: cfg } = await db.from("meta_config").select("token, usuario_nome, contas, ultimo_sync, erro").eq("dono_id", donoId).maybeSingle();
  if (acao === "status") {
    const { data: contas } = await db.from("meta_contas").select("id, nome, moeda, status").eq("dono_id", donoId).order("nome");
    return json({
      conectado: Boolean(cfg),
      usuario: cfg?.usuario_nome ?? null,
      escolhidas: cfg?.contas ?? [],
      contas: contas ?? [],
      ultimo_sync: cfg?.ultimo_sync ?? null,
      erro: cfg?.erro ?? null
    });
  }
  if (acao === "conectar") {
    const token = String(corpo.token ?? "").trim();
    if (token.length < 30) return json({ erro: "Cole o token de acesso do Meta." }, 400);
    let eu, contas;
    try {
      eu = await quemSou(token);
      contas = await contasDoToken(token);
    } catch (e) {
      return json({ erro: `O Meta recusou o token: ${e.message}` }, 400);
    }
    if (!contas.length) return json({ erro: "Esse token não tem acesso a nenhuma conta de anúncio. Dê acesso às contas para o usuário do sistema." }, 400);
    await db.from("meta_contas").delete().eq("dono_id", donoId);
    await db.from("meta_contas").insert(contas.map((c) => ({ id: c.id, dono_id: donoId, nome: c.name, moeda: c.currency, status: c.account_status })));
    const ativas = contas.filter((c) => c.account_status === 1).map((c) => c.id).slice(0, 10);
    const { error } = await db.from("meta_config").upsert({
      dono_id: donoId,
      token,
      usuario_nome: eu.name,
      contas: cfg?.contas?.length ? cfg.contas.filter((x) => contas.some((c) => c.id === x)) : ativas,
      ultimo_sync: null,
      erro: null,
      atualizado_em: (/* @__PURE__ */ new Date()).toISOString()
    });
    if (error) return json({ erro: "Não consegui salvar a conexão." }, 500);
    const sync = await sincronizarDono(db, donoId);
    return json({ ok: true, usuario: eu.name, contas: contas.length, sync });
  }
  if (!cfg) return json({ erro: "Conecte o Meta Ads primeiro." }, 400);
  if (acao === "escolher_contas") {
    const lista = (Array.isArray(corpo.contas) ? corpo.contas : []).map(String).slice(0, 25);
    const { data: validas } = await db.from("meta_contas").select("id").eq("dono_id", donoId).in("id", lista.length ? lista : ["-"]);
    await db.from("meta_config").update({ contas: (validas ?? []).map((v) => v.id), ultimo_sync: null }).eq("dono_id", donoId);
    return json(await sincronizarDono(db, donoId));
  }
  if (acao === "sincronizar") return json(await sincronizarDono(db, donoId));
  if (acao === "desconectar") {
    await db.from("meta_config").delete().eq("dono_id", donoId);
    return json({ ok: true });
  }
  if (acao === "agente_rodar") return json(await rodarAgente(db, donoId, true));
  if (acao === "aplicar_sugestao") return json(await aplicarSugestao(db, donoId, String(corpo.id ?? "")));
  if (acao === "regras_rodar") return json(await avaliarRegras(db, donoId));
  if (acao === "agir") {
    const nivel = String(corpo.nivel);
    if (!["campanha", "conjunto", "anuncio"].includes(nivel)) return json({ erro: "nível inválido" }, 400);
    const tipo = String(corpo.tipo);
    if (!["pausar", "ativar", "orcamento"].includes(tipo)) return json({ erro: "ação inválida" }, 400);
    try {
      return json(await agir(db, donoId, nivel, String(corpo.id ?? ""), tipo, Number(corpo.valor_centavos)));
    } catch (e) {
      return json({ erro: String(e.message).slice(0, 300) }, 400);
    }
  }
  return json({ erro: "ação desconhecida" }, 400);
}
async function cron(req) {
  const seg = await segredoRelogio();
  if (!seg || req.headers.get("x-segredo") !== seg) return json({ erro: "segredo inválido" }, 401);
  const inicio = Date.now();
  const { data: donos } = await db.from("meta_config").select("dono_id, ultimo_sync").limit(50);
  const resumo = {};
  for (const d2 of donos ?? []) {
    if (Date.now() - inicio > 11e4) break;
    try {
      const { count: regrasAtivas } = await db.from("meta_regras").select("id", { count: "exact", head: true }).eq("dono_id", d2.dono_id).eq("ativa", true);
      const idade = d2.ultimo_sync ? Date.now() - new Date(d2.ultimo_sync).getTime() : Infinity;
      if (idade > (regrasAtivas ? 14 : 55) * 6e4) await sincronizarDono(db, d2.dono_id);
      const regras = regrasAtivas ? await avaliarRegras(db, d2.dono_id) : null;
      const cfg = await lerCfg(db, d2.dono_id);
      let agente = null;
      if (cfg.agente_modo !== "desligado" && horaBR() >= cfg.agente_hora && cfg.agente_ultimo !== diaBR(0)) {
        await db.from("trafego_config").upsert({ dono_id: d2.dono_id, agente_ultimo: diaBR(0) });
        agente = await rodarAgente(db, d2.dono_id);
      }
      resumo[d2.dono_id.slice(0, 6)] = { regras, agente };
    } catch (e) {
      console.error("cron tráfego", d2.dono_id, e);
    }
  }
  return json({ ok: true, resumo });
}
async function agirInterno(req) {
  const seg = await segredoRelogio();
  if (!seg || req.headers.get("x-segredo") !== seg) return json({ erro: "segredo inválido" }, 401);
  const corpo = await req.json().catch(() => ({}));
  const donoId = String(corpo.dono_id ?? "");
  const nivel = String(corpo.nivel);
  const tipo = String(corpo.tipo);
  if (!donoId || !["campanha", "conjunto", "anuncio"].includes(nivel) || !["pausar", "ativar", "orcamento"].includes(tipo)) return json({ erro: "pedido inválido" }, 400);
  try {
    return json(await agir(db, donoId, nivel, String(corpo.id ?? ""), tipo, Number(corpo.valor_centavos), "painel", { motivo: String(corpo.motivo ?? "pedido pelo chat do assistente").slice(0, 200) }));
  } catch (e) {
    return json({ erro: String(e.message).slice(0, 300) }, 400);
  }
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const rota = new URL(req.url).pathname.replace(/^.*\/trafego/, "") || "/";
  try {
    if (rota === "/saude") return json({ ok: true, modulo: "trafego" });
    if (rota === "/painel" && req.method === "POST") return await painel(req);
    if (rota === "/cron" && req.method === "POST") return await cron(req);
    if (rota === "/agir_interno" && req.method === "POST") return await agirInterno(req);
    return json({ erro: "rota não encontrada" }, 404);
  } catch (e) {
    console.error(e);
    return json({ erro: "falha interna" }, 500);
  }
});
