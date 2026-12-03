// Rotas do painel para conectar números (chips) via Evolution API.
// A apikey da Evolution fica só no servidor (motor_config) — nunca volta para o navegador.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { configMotor } from "./envio.ts";
import { graph, GRAPH } from "./oficial.ts";

const EVENTOS = ["MESSAGES_UPSERT", "CONNECTION_UPDATE"];

type Cfg = Record<string, string>;

function base(cfg: Cfg) {
  return (cfg.evolution_url ?? "").trim().replace(/\/+$/, "");
}

async function evo(cfg: Cfg, metodo: string, rota: string, corpo?: unknown) {
  const r = await fetch(`${base(cfg)}${rota}`, {
    method: metodo,
    headers: { "content-type": "application/json", apikey: cfg.evolution_apikey ?? "" },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    signal: AbortSignal.timeout(20_000),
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

function urlWebhook(cfg: Cfg) {
  return `${Deno.env.get("SUPABASE_URL")}/functions/v1/motor/evolution?segredo=${encodeURIComponent(cfg.segredo_webhook ?? "")}`;
}

async function definirWebhook(cfg: Cfg, inst: string) {
  const url = urlWebhook(cfg);
  const novo = await evo(cfg, "POST", `/webhook/set/${encodeURIComponent(inst)}`, {
    webhook: { enabled: true, url, byEvents: false, base64: false, events: EVENTOS },
  });
  if (novo.ok) return true;
  // formato das versões 2.0/2.1
  const antigo = await evo(cfg, "POST", `/webhook/set/${encodeURIComponent(inst)}`, {
    enabled: true,
    url,
    webhookByEvents: false,
    webhookBase64: false,
    events: EVENTOS,
  });
  return antigo.ok;
}

function qrDe(d: any): string | null {
  const b = d?.base64 ?? d?.qrcode?.base64 ?? null;
  if (!b || typeof b !== "string") return null;
  return b.startsWith("data:") ? b : `data:image/png;base64,${b}`;
}

function telefoneDe(d: any): string | null {
  const jid: string | undefined = d?.ownerJid ?? d?.owner ?? d?.instance?.owner ?? d?.instance?.wuid;
  return jid ? jid.split("@")[0].split(":")[0] : null;
}

async function estadoEvolution(cfg: Cfg, inst: string) {
  const r = await evo(cfg, "GET", `/instance/connectionState/${encodeURIComponent(inst)}`);
  if (r.status === 404) return "inexistente";
  const s = r.dados?.instance?.state ?? r.dados?.state ?? null;
  return s === "open" ? "conectado" : s === "connecting" ? "conectando" : "desconectado";
}

export async function rotasNumeros(db: SupabaseClient, donoId: string, corpo: any) {
  const acao = String(corpo.acao ?? "");
  let cfg = await configMotor(db);
  const configurada = Boolean(base(cfg) && cfg.evolution_apikey);

  // Só o dono principal do painel mexe no servidor da Evolution.
  if (cfg.dono_admin && cfg.dono_admin !== donoId && acao === "config") return { status: 403, dados: { erro: "sem permissão" } };

  if (acao === "status") {
    // diagnóstico dos números da API oficial (registro na Meta), só nos logs
    const { data: oficiais } = await db.from("whatsapp_oficial").select("phone_number_id, waba_id, token").eq("dono_id", donoId);
    for (const o of oficiais ?? []) {
      const perm = await graph(o.token, "GET", `/me?fields=id,name,permissions`).catch((e) => ({ dados: String(e) }));
      console.log(`[oficial] token: ${JSON.stringify((perm as { dados: unknown }).dados).slice(0, 600)}`);
      const contas = await graph(o.token, "GET", `/me/assigned_whatsapp_business_accounts?fields=id,name`).catch((e) => ({ dados: String(e) }));
      console.log(`[oficial] contas: ${JSON.stringify((contas as { dados: unknown }).dados).slice(0, 400)}`);
      if (o.waba_id) {
        // inscreve na conta o app dono deste token (o mesmo que tem o webhook); é idempotente
        const sub = await graph(o.token, "POST", `/${o.waba_id}/subscribed_apps`).catch((e) => ({ dados: String(e) }));
        console.log(`[oficial] inscrever ${o.waba_id}: ${JSON.stringify((sub as { dados: unknown }).dados).slice(0, 300)}`);
        const a = await graph(o.token, "GET", `/${o.waba_id}/subscribed_apps`).catch((e) => ({ dados: String(e) }));
        console.log(`[oficial] apps ${o.waba_id}: ${JSON.stringify((a as { dados: unknown }).dados).slice(0, 500)}`);
      }
      const r = await graph(o.token, "GET", `/${o.phone_number_id}?fields=display_phone_number,status,platform_type,code_verification_status,name_status,account_mode,quality_rating`).catch((e) => ({ dados: String(e) }));
      console.log(`[oficial] diag ${o.phone_number_id}: ${JSON.stringify((r as { dados: unknown }).dados).slice(0, 500)}`);
    }
    let host: string | null = null;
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
      ...(cfg.dono_admin ? [] : [{ chave: "dono_admin", valor: donoId }]),
    ];
    const { error } = await db.from("motor_config").upsert(linhas, { onConflict: "chave" });
    if (error) return { status: 500, dados: { erro: "Não consegui salvar." } };
    // reaplica o webhook nos números que já existem (caso o endereço tenha mudado)
    cfg = await configMotor(db);
    const { data: nums } = await db.from("numeros").select("instancia").eq("dono_id", donoId);
    for (const n of nums ?? []) await definirWebhook(cfg, n.instancia).catch(() => false);
    return { status: 200, dados: { ok: true, servidor: new URL(url).host } };
  }

  /* ---------------- API oficial (Cloud API da Meta) ---------------- */
  if (acao === "oficial_info") {
    if (!cfg.oficial_verify_token) {
      const tk = crypto.randomUUID().replace(/-/g, "");
      await db.from("motor_config").upsert([{ chave: "oficial_verify_token", valor: tk }], { onConflict: "chave" });
      cfg = await configMotor(db);
    }
    return {
      status: 200,
      dados: { webhook: `${Deno.env.get("SUPABASE_URL")}/functions/v1/motor/oficial`, verify_token: cfg.oficial_verify_token },
    };
  }

  if (acao === "oficial_conectar") {
    const pid = String(corpo.phone_number_id ?? "").replace(/\D/g, "");
    const waba = String(corpo.waba_id ?? "").replace(/\D/g, "") || null;
    const token = String(corpo.token ?? "").trim();
    const appSecret = String(corpo.app_secret ?? "").trim() || null;
    const nome = String(corpo.nome ?? "").trim().slice(0, 60) || "API oficial";
    if (!pid || !token) return { status: 400, dados: { erro: "Informe o ID do número (Phone number ID) e o token." } };
    const info = await graph(token, "GET", `/${pid}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,name_status`);
    if (!info.ok) {
      const m = info.dados?.error?.message ?? `erro ${info.status}`;
      return { status: 400, dados: { erro: `A Meta recusou: ${String(m).slice(0, 200)}. Confira o Phone number ID e se o token tem as permissões whatsapp_business_messaging e whatsapp_business_management.` } };
    }
    const telefone = String(info.dados?.display_phone_number ?? "").replace(/\D/g, "");
    // assina o app nos eventos da conta (para o webhook receber as mensagens)
    let assinou = false;
    if (waba) assinou = (await graph(token, "POST", `/${waba}/subscribed_apps`)).ok;

    const { data: existente } = await db.from("whatsapp_oficial").select("numero_id, dono_id").eq("phone_number_id", pid).maybeSingle();
    if (existente && existente.dono_id !== donoId) return { status: 400, dados: { erro: "Esse número já está conectado em outra conta." } };
    let numeroId = existente?.numero_id as string | undefined;
    if (!numeroId) {
      const { data: novo, error } = await db
        .from("numeros")
        .insert({ dono_id: donoId, nome, instancia: `oficial-${pid}`, telefone, status: "conectado", conectado_em: new Date().toISOString(), provedor: "oficial" })
        .select("id")
        .single();
      if (error || !novo) return { status: 500, dados: { erro: "Não consegui salvar o número." } };
      numeroId = novo.id;
    } else {
      await db.from("numeros").update({ status: "conectado", telefone, nome }).eq("id", numeroId);
    }
    const { error: e2 } = await db
      .from("whatsapp_oficial")
      .upsert({ numero_id: numeroId, dono_id: donoId, phone_number_id: pid, waba_id: waba, token, app_secret: appSecret, atualizado_em: new Date().toISOString() }, { onConflict: "numero_id" });
    if (e2) return { status: 500, dados: { erro: "Não consegui guardar o token." } };
    return {
      status: 200,
      dados: {
        ok: true,
        id: numeroId,
        telefone,
        nome_verificado: info.dados?.verified_name ?? null,
        qualidade: info.dados?.quality_rating ?? null,
        assinou_webhook: assinou,
      },
    };
  }

  // troca a foto de perfil de um número da API oficial (corpo.url = imagem JPG/PNG quadrada, mín. 640px)
  if (acao === "oficial_foto") {
    const { data: n } = await db.from("numeros").select("id, provedor").eq("id", String(corpo.numero_id ?? "")).eq("dono_id", donoId).maybeSingle();
    if (n?.provedor !== "oficial") return { status: 400, dados: { erro: "Escolha um número da API oficial." } };
    const { data: cred } = await db.from("whatsapp_oficial").select("phone_number_id, token").eq("numero_id", n.id).maybeSingle();
    if (!cred) return { status: 400, dados: { erro: "Número sem token salvo." } };
    const img = await fetch(String(corpo.url ?? ""), { signal: AbortSignal.timeout(30_000) }).catch(() => null);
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
      signal: AbortSignal.timeout(60_000),
    });
    const upDados = await up.json().catch(() => null);
    const handle = upDados?.h;
    if (!handle) return { status: 400, dados: { erro: `A Meta recusou a imagem: ${JSON.stringify(upDados).slice(0, 200)}` } };
    const r = await graph(cred.token, "POST", `/${cred.phone_number_id}/whatsapp_business_profile`, { messaging_product: "whatsapp", profile_picture_handle: handle });
    if (!r.ok) return { status: 400, dados: { erro: `A Meta não trocou a foto: ${JSON.stringify(r.dados).slice(0, 200)}` } };
    const perfil = await graph(cred.token, "GET", `/${cred.phone_number_id}/whatsapp_business_profile?fields=profile_picture_url`);
    return { status: 200, dados: { ok: true, foto: perfil.dados?.data?.[0]?.profile_picture_url ?? null } };
  }

  // ações num número da API oficial (não passam pela Evolution)
  if (["estado", "desconectar", "apagar", "qr"].includes(acao)) {
    const { data: n } = await db.from("numeros").select("id, provedor, status").eq("id", String(corpo.numero_id ?? "")).eq("dono_id", donoId).maybeSingle();
    if (n?.provedor === "oficial") {
      const { data: cred } = await db.from("whatsapp_oficial").select("phone_number_id, token").eq("numero_id", n.id).maybeSingle();
      if (acao === "apagar") {
        await db.from("numeros").delete().eq("id", n.id);
        return { status: 200, dados: { ok: true } };
      }
      if (acao === "desconectar") {
        await db.from("numeros").update({ status: "desconectado" }).eq("id", n.id);
        return { status: 200, dados: { ok: true } };
      }
      if (acao === "qr") {
        // não tem QR: "conectar de novo" só reativa o número
        await db.from("numeros").update({ status: "conectado" }).eq("id", n.id);
        return { status: 200, dados: { conectado: true, qr: null } };
      }
      // estado: confere o token e a qualidade na Meta
      const info = cred ? await graph(cred.token, "GET", `/${cred.phone_number_id}?fields=display_phone_number,quality_rating,status,platform_type,code_verification_status,name_status,account_mode`) : null;
      // diagnóstico: aparece nos logs da função (status do registro do número na Meta)
      console.log(`[oficial] estado ${cred?.phone_number_id}: ${JSON.stringify(info?.dados ?? null).slice(0, 400)}`);
      const status = info?.ok ? (n.status === "desconectado" ? "desconectado" : "conectado") : "desconectado";
      await db.from("numeros").update({ status, qualidade: info?.dados?.quality_rating ?? null }).eq("id", n.id);
      return { status: 200, dados: { status, qualidade: info?.dados?.quality_rating ?? null, erro: info && !info.ok ? info.dados?.error?.message ?? null : null } };
    }
  }

  if (!configurada) return { status: 400, dados: { erro: "Configure o servidor da Evolution primeiro." } };

  if (acao === "criar") {
    const nome = String(corpo.nome ?? "").trim().slice(0, 60) || "Chip";
    const inst = `xc-${donoId.slice(0, 6)}-${crypto.randomUUID().slice(0, 8)}`;
    const r = await evo(cfg, "POST", "/instance/create", {
      instanceName: inst,
      integration: "WHATSAPP-BAILEYS",
      qrcode: true,
      groupsIgnore: true,
      webhook: { enabled: true, url: urlWebhook(cfg), byEvents: false, base64: false, events: EVENTOS },
    });
    if (!r.ok) {
      const msg = typeof r.dados === "object" ? JSON.stringify(r.dados?.response?.message ?? r.dados?.message ?? r.dados).slice(0, 200) : String(r.dados).slice(0, 200);
      return { status: 400, dados: { erro: `A Evolution não criou a instância (${r.status}): ${msg}` } };
    }
    await definirWebhook(cfg, inst).catch(() => false);
    const { data: linha, error } = await db
      .from("numeros")
      .insert({ dono_id: donoId, nome, instancia: inst, status: "conectando" })
      .select("id")
      .single();
    if (error || !linha) return { status: 500, dados: { erro: "Instância criada, mas não consegui salvar no painel." } };
    let qr = qrDe(r.dados?.qrcode ?? r.dados);
    if (!qr) {
      const c = await evo(cfg, "GET", `/instance/connect/${encodeURIComponent(inst)}`);
      qr = qrDe(c.dados);
    }
    return { status: 200, dados: { id: linha.id, qr } };
  }

  const { data: numero } = await db.from("numeros").select("id, instancia, status").eq("id", String(corpo.numero_id ?? "")).eq("dono_id", donoId).maybeSingle();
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
    await db.from("numeros").update({ status: "conectando" }).eq("id", numero.id);
    return { status: 200, dados: { conectado: false, qr: qrDe(c.dados) } };
  }

  if (acao === "estado") {
    const estado = await estadoEvolution(cfg, inst);
    const status = estado === "inexistente" ? "desconectado" : estado;
    const patch: Record<string, unknown> = { status };
    if (status === "conectado") {
      const f = await evo(cfg, "GET", `/instance/fetchInstances?instanceName=${encodeURIComponent(inst)}`);
      const item = Array.isArray(f.dados) ? f.dados[0] : f.dados;
      const tel = telefoneDe(item);
      if (tel) patch.telefone = tel;
      if (numero.status !== "conectado") patch.conectado_em = new Date().toISOString();
    }
    await db.from("numeros").update(patch).eq("id", numero.id);
    return { status: 200, dados: { status, telefone: patch.telefone ?? null } };
  }

  if (acao === "desconectar") {
    await evo(cfg, "DELETE", `/instance/logout/${encodeURIComponent(inst)}`);
    await db.from("numeros").update({ status: "desconectado" }).eq("id", numero.id);
    return { status: 200, dados: { ok: true } };
  }

  if (acao === "apagar") {
    await evo(cfg, "DELETE", `/instance/logout/${encodeURIComponent(inst)}`).catch(() => null);
    await evo(cfg, "DELETE", `/instance/delete/${encodeURIComponent(inst)}`).catch(() => null);
    await db.from("numeros").delete().eq("id", numero.id);
    return { status: 200, dados: { ok: true } };
  }

  return { status: 400, dados: { erro: "ação desconhecida" } };
}
