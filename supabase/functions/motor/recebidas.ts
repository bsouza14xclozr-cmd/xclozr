// Áudios que o CLIENTE manda: baixa do WhatsApp (Evolution ou API oficial), guarda no bucket privado "recebidas"
// e troca a mensagem "[áudio]" da conversa por um player (o painel gera um link temporário para tocar).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { baixarMidiaOficial, credDoNumero } from "./oficial.ts";

export const PREFIXO_RECEBIDAS = "recebidas:";

type Dados = { donoId: string; contatoId: string; numeroId: string; mensagemId: string; waId: string | null; midiaOficial?: string | null };

async function baixarEvolution(cfg: Record<string, string>, instancia: string, waId: string) {
  const r = await fetch(`${(cfg.evolution_url ?? "").replace(/\/+$/, "")}/chat/getBase64FromMediaMessage/${encodeURIComponent(instancia)}`, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: cfg.evolution_apikey ?? "" },
    body: JSON.stringify({ message: { key: { id: waId } }, convertToMp4: false }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw new Error(`Evolution ${r.status}`);
  const j = await r.json();
  if (!j?.base64) throw new Error("áudio sem conteúdo");
  return { base64: String(j.base64), mime: String(j.mimetype || "audio/ogg").split(";")[0] };
}

function extensao(mime: string) {
  if (/ogg|opus/.test(mime)) return "ogg";
  if (/mpeg|mp3/.test(mime)) return "mp3";
  if (/mp4|m4a|aac/.test(mime)) return "m4a";
  if (/webm/.test(mime)) return "webm";
  if (/wav/.test(mime)) return "wav";
  return "ogg";
}

export async function guardarAudioRecebido(db: SupabaseClient, cfg: Record<string, string>, d: Dados) {
  try {
    let midia: { base64: string; mime: string };
    if (d.midiaOficial) {
      const cred = await credDoNumero(db, d.numeroId);
      if (!cred) throw new Error("número da API oficial sem token");
      midia = await baixarMidiaOficial(cred, d.midiaOficial);
    } else {
      if (!d.waId) throw new Error("mensagem sem id");
      const { data: num } = await db.from("numeros").select("instancia").eq("id", d.numeroId).maybeSingle();
      if (!num?.instancia) throw new Error("número sem instância");
      midia = await baixarEvolution(cfg, num.instancia, d.waId);
    }
    const mime = midia.mime.startsWith("audio/") ? midia.mime : "audio/ogg";
    const bin = atob(midia.base64.replace(/^data:[^,]+,/, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const caminho = `${d.donoId}/${d.contatoId}/${d.mensagemId}.${extensao(mime)}`;
    const { error } = await db.storage.from("recebidas").upload(caminho, bytes, { contentType: mime, upsert: true });
    if (error) throw new Error(error.message);
    await db.from("mensagens").update({ tipo: "audio", midia_url: `${PREFIXO_RECEBIDAS}${caminho}` }).eq("id", d.mensagemId);
  } catch (e) {
    console.error(`áudio recebido não foi guardado: ${(e as Error).message}`);
  }
}
