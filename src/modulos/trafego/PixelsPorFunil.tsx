"use client";

// Pixels extras + qual Pixel cada funil usa (vazio = Pixel principal).
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Card } from "@/components/ui";

const inputCls =
  "w-full min-h-11 rounded-[10px] border border-borda bg-fundo px-3 text-sm text-texto placeholder:text-suave/70 focus:border-limao focus:outline-none";
const btnPri = "min-h-11 rounded-[10px] bg-limao px-5 text-sm font-bold text-fundo hover:brightness-110 disabled:opacity-60";
const btnSec = "min-h-11 rounded-[10px] border border-borda bg-cartao px-4 text-sm hover:bg-elevado disabled:opacity-60";

type Extra = { id: string; nome: string; pixel_id: string; pixel_nome: string | null; test_code: string | null; ativo: boolean; erro: string | null; ultimo_envio: string | null };
type Funil = { id: string; nome: string; ativo: boolean; capi_pixel: string | null };

async function chamar<T>(corpo: Record<string, unknown>): Promise<T> {
  const { data, error } = await createClient().functions.invoke("conversoes/painel", { body: corpo });
  if (error) {
    let msg = "Algo deu errado.";
    try {
      const j = await (error as { context?: Response }).context?.json();
      if (j?.erro) msg = j.erro;
    } catch {
      /* sem corpo */
    }
    throw new Error(msg);
  }
  return data as T;
}

export function PixelsPorFunil({ principal }: { principal: string | null }) {
  const [extras, setExtras] = useState<Extra[] | null>(null);
  const [funis, setFunis] = useState<Funil[]>([]);
  const [disponivel, setDisponivel] = useState(true);
  const [form, setForm] = useState<{ id?: string; nome: string; pixel: string; token: string; teste: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);

  const carregar = useCallback(async () => {
    const supabase = createClient();
    const [x, f] = await Promise.all([
      supabase.from("capi_pixels").select("id, nome, pixel_id, pixel_nome, test_code, ativo, erro, ultimo_envio").order("criado_em"),
      supabase.from("funis").select("id, nome, ativo, capi_pixel").order("ativo", { ascending: false }).order("nome"),
    ]);
    if (x.error || f.error) {
      setDisponivel(false);
      return;
    }
    setExtras((x.data ?? []) as Extra[]);
    setFunis((f.data ?? []) as Funil[]);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega ao abrir
    void carregar();
  }, [carregar]);

  if (!disponivel || extras === null) return null;

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setMsg(null);
    setOcupado(true);
    try {
      const r = await chamar<{ pixel_nome: string | null }>({ acao: "extra_salvar", id: form.id, nome: form.nome, pixel_id: form.pixel, token: form.token, test_code: form.teste });
      setForm(null);
      setMsg({ ok: true, texto: `Pixel ${r.pixel_nome ? `“${r.pixel_nome}” ` : ""}salvo. Agora escolha abaixo quais funis mandam para ele.` });
      await carregar();
    } catch (err) {
      setMsg({ ok: false, texto: (err as Error).message });
    } finally {
      setOcupado(false);
    }
  }

  async function testar(id: string) {
    setMsg(null);
    try {
      await chamar({ acao: "extra_testar", id });
      setMsg({ ok: true, texto: "Evento de teste enviado! Confira em “Testar eventos” no Gerenciador de Eventos." });
    } catch (err) {
      setMsg({ ok: false, texto: (err as Error).message });
    }
  }

  async function remover(x: Extra) {
    if (!window.confirm(`Remover o Pixel “${x.nome}”? Os funis ligados a ele voltam a usar o Pixel principal.`)) return;
    await chamar({ acao: "extra_remover", id: x.id });
    await carregar();
  }

  async function alternar(x: Extra) {
    setExtras((l) => (l ?? []).map((y) => (y.id === x.id ? { ...y, ativo: !y.ativo } : y)));
    await createClient().from("capi_pixels").update({ ativo: !x.ativo }).eq("id", x.id);
  }

  async function escolher(funil: Funil, pixel: string) {
    const valor = pixel || null;
    setFunis((l) => l.map((f) => (f.id === funil.id ? { ...f, capi_pixel: valor } : f)));
    const { error } = await createClient().from("funis").update({ capi_pixel: valor }).eq("id", funil.id);
    if (error) setMsg({ ok: false, texto: "Não consegui salvar o Pixel desse funil." });
  }

  return (
    <Card title="🎯 Pixel por funil">
      <p className="text-sm text-suave">
        Vende produtos para públicos diferentes? Cadastre um Pixel para cada um e escolha em cada funil para onde vão o Lead, o Pix gerado e a Compra. Funil sem escolha usa o
        Pixel principal{principal ? ` (${principal})` : ""}.
      </p>

      {extras.length > 0 && (
        <ul className="flex flex-col gap-2">
          {extras.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-borda bg-fundo p-3 text-sm">
              <b>{x.nome}</b>
              <span className="text-suave">
                {x.pixel_nome ? `${x.pixel_nome} · ` : ""}
                {x.pixel_id}
              </span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${!x.ativo ? "bg-elevado text-suave" : x.erro ? "bg-[#241b0e] text-laranja" : "bg-limao/15 text-limao"}`}>
                {!x.ativo ? "● Pausado" : x.erro ? "● Com erro" : "● Ativo"}
              </span>
              <span className="ml-auto flex flex-wrap gap-2">
                <button type="button" className="text-xs text-suave hover:text-texto" onClick={() => void alternar(x)}>
                  {x.ativo ? "Pausar" : "Ligar"}
                </button>
                <button type="button" className="text-xs text-suave hover:text-texto" onClick={() => void testar(x.id)}>
                  Testar
                </button>
                <button
                  type="button"
                  className="text-xs text-limao hover:underline"
                  onClick={() => setForm({ id: x.id, nome: x.nome, pixel: x.pixel_id, token: "", teste: x.test_code ?? "" })}
                >
                  Editar
                </button>
                <button type="button" className="text-xs text-suave hover:text-vermelho" onClick={() => void remover(x)}>
                  Remover
                </button>
              </span>
              {x.erro && <span className="w-full text-xs text-laranja">Último erro do Meta: {x.erro}</span>}
            </li>
          ))}
        </ul>
      )}

      {form ? (
        <form onSubmit={salvar} className="grid gap-3 rounded-xl border border-borda bg-fundo p-4 sm:grid-cols-2">
          <input className={inputCls} value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Nome (ex.: Tarô)" required />
          <input className={inputCls} value={form.pixel} onChange={(e) => setForm({ ...form, pixel: e.target.value })} placeholder="ID do Pixel" inputMode="numeric" required />
          <input
            className={inputCls}
            type="password"
            value={form.token}
            onChange={(e) => setForm({ ...form, token: e.target.value })}
            placeholder={form.id ? "Novo token (deixe vazio para manter)" : "Token da API de Conversões desse Pixel"}
            autoComplete="off"
            required={!form.id}
          />
          <input className={inputCls} value={form.teste} onChange={(e) => setForm({ ...form, teste: e.target.value })} placeholder="Código de teste (opcional)" />
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" disabled={ocupado} className={btnPri}>
              {ocupado ? "Conferindo…" : "Salvar Pixel"}
            </button>
            <button type="button" className={btnSec} onClick={() => setForm(null)}>
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className={`${btnSec} self-start`} onClick={() => setForm({ nome: "", pixel: "", token: "", teste: "" })}>
          + Adicionar Pixel
        </button>
      )}

      {extras.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold">Qual Pixel cada funil usa</span>
          <ul className="flex flex-col divide-y divide-borda rounded-xl border border-borda bg-fundo text-sm">
            {funis.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className={f.ativo ? "" : "text-suave"}>
                  {f.nome}
                  {!f.ativo && " (desligado)"}
                </span>
                <select
                  className="ml-auto min-h-9 rounded-[8px] border border-borda bg-cartao px-2 text-sm"
                  value={f.capi_pixel ?? ""}
                  onChange={(e) => void escolher(f, e.target.value)}
                >
                  <option value="">Pixel principal</option>
                  {extras.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.nome}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </div>
      )}
      {msg && <p className={`text-sm ${msg.ok ? "text-limao" : "text-vermelho"}`}>{msg.texto}</p>}
    </Card>
  );
}
