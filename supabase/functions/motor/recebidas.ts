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
  if (!j?.base64) throw new Error("mídia sem conteúdo");
  return { base64: String(j.base64), mime: String(j.mimetype || "application/octet-stream").split(";")[0] };
}

function extensao(mime: string) {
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

/** Baixa, guarda no bucket e devolve o áudio (para transcrever). Nunca lança: em falha devolve null. */
export async function guardarAudioRecebido(db: SupabaseClient, cfg: Record<string, string>, d: Dados): Promise<{ bytes: Uint8Array; mime: string } | null> {
  return guardarMidiaRecebida(db, cfg, d, "audio");
}

/** Foto que o cliente mandou (ex.: fotos do videoclipe): guarda no bucket privado para você ver em Conversas. */
export async function guardarImagemRecebida(db: SupabaseClient, cfg: Record<string, string>, d: Dados, documento = false) {
  return guardarMidiaRecebida(db, cfg, d, documento ? "arquivo" : "imagem");
}

async function guardarMidiaRecebida(db: SupabaseClient, cfg: Record<string, string>, d: Dados, tipo: "audio" | "imagem" | "arquivo"): Promise<{ bytes: Uint8Array; mime: string } | null> {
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
    // documento que na verdade é foto vira "imagem"; PDF e outros ficam como "arquivo"
    if (tipo === "arquivo" && midia.mime.startsWith("image/")) tipo = "imagem";
    const mime =
      tipo === "imagem" ? (midia.mime.startsWith("image/") ? midia.mime : "image/jpeg")
      : tipo === "arquivo" ? (midia.mime || "application/pdf")
      : midia.mime.startsWith("audio/") ? midia.mime : "audio/ogg";
    const bin = atob(midia.base64.replace(/^data:[^,]+,/, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const caminho = `${d.donoId}/${d.contatoId}/${d.mensagemId}.${extensao(mime)}`;
    const { error } = await db.storage.from("recebidas").upload(caminho, bytes, { contentType: mime, upsert: true });
    if (error) throw new Error(error.message);
    await db.from("mensagens").update({ tipo, midia_url: `${PREFIXO_RECEBIDAS}${caminho}` }).eq("id", d.mensagemId);
    return { bytes, mime };
  } catch (e) {
    console.error(`${tipo} recebido não foi guardado: ${(e as Error).message}`);
    return null;
  }
}

/**
 * Transforma o áudio do cliente em texto, para o robô entender como se ele tivesse digitado.
 * 1º ElevenLabs (mesma chave da voz clonada) · 2º OpenAI Whisper ou Gemini (chave do Agente de IA).
 * Devolve null se não houver chave ou se falhar (aí o funil segue como antes: pede para escrever).
 */
export async function transcreverAudio(db: SupabaseClient, donoId: string, bytes: Uint8Array, mime: string): Promise<string | null> {
  const arquivo = new Blob([bytes as BlobPart], { type: mime });
  const nome = `audio.${extensao(mime)}`;
  const limpar = (t: unknown) => {
    const s = String(t ?? "").replace(/\s+/g, " ").trim();
    return s.length >= 2 ? s.slice(0, 4000) : null;
  };
  try {
    const { data: voz } = await db.from("voz_config").select("apikey").eq("dono_id", donoId).maybeSingle();
    if (voz?.apikey) {
      const f = new FormData();
      f.append("model_id", "scribe_v1");
      f.append("language_code", "por");
      f.append("tag_audio_events", "false");
      f.append("file", arquivo, nome);
      const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": voz.apikey }, body: f, signal: AbortSignal.timeout(25_000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && limpar(j?.text)) return limpar(j.text);
      console.error(`transcrição ElevenLabs falhou: ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
    }
  } catch (e) {
    console.error(`transcrição ElevenLabs: ${(e as Error).message}`);
  }
  try {
    const { data: ia } = await db.from("ia_config").select("provedor, modelo, chave").eq("dono_id", donoId).maybeSingle();
    if (ia?.chave && ia.provedor === "openai") {
      const f = new FormData();
      f.append("model", "whisper-1");
      f.append("language", "pt");
      f.append("file", arquivo, nome);
      const r = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { authorization: `Bearer ${ia.chave}` }, body: f, signal: AbortSignal.timeout(25_000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) return limpar(j?.text);
    } else if (ia?.chave && ia.provedor === "gemini") {
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(ia.modelo)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": ia.chave },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data: btoa(bin) } }, { text: "Transcreva este áudio em português, palavra por palavra. Responda só com a transcrição." }] }] }),
        signal: AbortSignal.timeout(25_000),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) return limpar((j.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join(""));
    }
  } catch (e) {
    console.error(`transcrição IA: ${(e as Error).message}`);
  }
  return null;
}
