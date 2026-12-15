// Prévia de ~20 s da música: corta o MP3 direto nos frames (sem reencodar), começando um pouco antes do refrão.

/** Duração (s) e posição de cada frame MP3. Pula a tag ID3v2 do começo. */
function frames(b: Uint8Array) {
  let i = 0;
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) {
    const tam = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
    i = 10 + tam + (b[5] & 0x10 ? 10 : 0);
  }
  const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] } as Record<number, number[]>;
  const lista: { ini: number; fim: number; seg: number }[] = [];
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) { i++; continue; }
    const ver = (b[i + 1] >> 3) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
    const layer = (b[i + 1] >> 1) & 3; // 1 = Layer III
    const bri = (b[i + 2] >> 4) & 15;
    const sri = (b[i + 2] >> 2) & 3;
    const pad = (b[i + 2] >> 1) & 1;
    if (ver === 1 || layer !== 1 || bri === 0 || bri === 15 || sri === 3) { i++; continue; }
    const kbps = (ver === 3 ? BR1 : BR2)[bri];
    const sr = SR[ver][sri];
    const amostras = ver === 3 ? 1152 : 576;
    const tam = Math.floor(((ver === 3 ? 144 : 72) * kbps * 1000) / sr) + pad;
    if (tam < 24 || i + tam > b.length) break;
    lista.push({ ini: i, fim: i + tam, seg: amostras / sr });
    i += tam;
  }
  return lista;
}

/** Corta [inicio, inicio+duracao] segundos do MP3. Devolve os bytes e a duração total da música. */
export function cortarMp3(b: Uint8Array, inicio: number, duracao: number) {
  const fs = frames(b);
  const total = fs.reduce((a, f) => a + f.seg, 0);
  if (!fs.length) throw new Error("não reconheci o MP3");
  const ini = Math.max(0, Math.min(inicio, Math.max(0, total - duracao)));
  let t = 0, a = -1, z = -1;
  for (let k = 0; k < fs.length; k++) {
    if (a < 0 && t >= ini) a = k;
    t += fs[k].seg;
    if (a >= 0 && t >= ini + duracao) { z = k; break; }
  }
  if (a < 0) a = 0;
  if (z < 0) z = fs.length - 1;
  return { bytes: b.slice(fs[a].ini, fs[z].fim), total };
}

/** Segundo em que começa o primeiro refrão, pela letra sincronizada do sunoapi.org (null se não der). */
export async function inicioDoRefrao(base: string, chave: string, taskId: string, audioId: string): Promise<number | null> {
  try {
    const r = await fetch(`${base}/generate/get-timestamped-lyrics`, {
      method: "POST",
      headers: { authorization: `Bearer ${chave}`, "content-type": "application/json" },
      body: JSON.stringify({ taskId, audioId }),
      signal: AbortSignal.timeout(20_000),
    });
    const j = await r.json().catch(() => ({}));
    const palavras: { word?: string; startS?: number }[] = j?.data?.alignedWords ?? [];
    const w = palavras.find((p) => /\[\s*(chorus|refr[aã]o)/i.test(String(p.word ?? "")));
    return w && typeof w.startS === "number" ? w.startS : null;
  } catch {
    return null;
  }
}
