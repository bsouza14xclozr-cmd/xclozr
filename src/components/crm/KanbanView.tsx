"use client";

import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { brl } from "@/lib/dinheiro";
import {
  EVENTOS,
  nomeContato,
  tempoRelativo,
  type Contato,
} from "@/lib/crm/tipos";
import type { Crm } from "@/lib/crm/useCrm";
import { AbasCrm, EtiquetaChip, FILTRO_ORIGEM_VAZIO, FiltrosOrigem, inputCls, passaOrigem, type FiltroOrigem } from "./comum";
import { excluirLeads } from "./AcoesContato";
import { FichaContato } from "./FichaContato";

type DadosKanban = Pick<
  Crm,
  | "colunas"
  | "etiquetas"
  | "campos"
  | "contatos"
  | "carregando"
  | "erro"
  | "aoVivo"
  | "atualizarContato"
  | "removerContato"
  | "produtos"
  | "funis"
  | "instancias"
>;

function Cartao({
  c,
  crm,
  onAbrir,
  selecionando = false,
  marcado = false,
}: {
  c: Contato;
  crm: DadosKanban;
  onAbrir: () => void;
  selecionando?: boolean;
  marcado?: boolean;
}) {
  return (
    <li
      draggable={!selecionando}
      onDragStart={(e: DragEvent) => {
        e.dataTransfer.setData("text/contato", c.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      className={`rounded-xl border bg-cartao p-3 shadow-sm ${
        selecionando ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"
      } ${marcado ? "border-vermelho bg-vermelho/10" : "border-borda hover:border-[#3a404c]"}`}
    >
      <button
        type="button"
        onClick={onAbrir}
        aria-pressed={selecionando ? marcado : undefined}
        className="flex w-full flex-col gap-2 text-left"
      >
        <span className="flex items-start justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2">
            {selecionando && (
              <span
                aria-hidden
                className={`grid h-4 w-4 shrink-0 place-items-center rounded border text-[10px] font-bold ${
                  marcado ? "border-vermelho bg-vermelho text-fundo" : "border-suave"
                }`}
              >
                {marcado ? "✓" : ""}
              </span>
            )}
            <span className="truncate text-sm font-semibold">
              {nomeContato(c)}
            </span>
          </span>
          <span className="shrink-0 text-[11px] text-suave">
            {tempoRelativo(c.ultima_msg_em ?? c.criado_em)}
          </span>
        </span>
        {c.anuncio_nome && (
          <span className="truncate text-[11px] text-suave">
            via {c.anuncio_nome}
          </span>
        )}
        {c.etiquetas.length > 0 && (
          <span className="flex flex-wrap gap-1">
            {c.etiquetas.slice(0, 4).map((n) => (
              <EtiquetaChip
                key={n}
                nome={n}
                etiquetas={crm.etiquetas}
                pequeno
              />
            ))}
          </span>
        )}
        <span className="flex items-center justify-between gap-2 text-[11px]">
          {c.total_pago_centavos > 0 ? (
            <span className="font-semibold text-limao">
              {brl(c.total_pago_centavos)}
            </span>
          ) : (
            <span className="text-suave">sem compras</span>
          )}
          <span className="flex items-center gap-2">
            {c.pix_pendente && (
              <span className="font-semibold text-laranja">Pix pendente</span>
            )}
            {!c.robo_ativo && (
              <span className="font-semibold text-vermelho">robô pausado</span>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}

export function KanbanView({ crm }: { crm: DadosKanban }) {
  const [aberto, setAberto] = useState<string | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [filtroEtiqueta, setFiltroEtiqueta] = useState("");
  const [origem, setOrigem] = useState<FiltroOrigem>(FILTRO_ORIGEM_VAZIO);
  const idsInstancias = useMemo(() => crm.instancias.map((i) => i.id), [crm.instancias]);
  const [selecionando, setSelecionando] = useState(false);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [excluindo, setExcluindo] = useState(false);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const alternar = (id: string) =>
    setMarcados((m) => {
      const n = new Set(m);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const marcarVarios = (ids: string[], marcar: boolean) =>
    setMarcados((m) => {
      const n = new Set(m);
      for (const id of ids) {
        if (marcar) n.add(id);
        else n.delete(id);
      }
      return n;
    });
  const sairSelecao = () => {
    setSelecionando(false);
    setMarcados(new Set());
  };
  async function excluirMarcados() {
    setAviso(null);
    setExcluindo(true);
    try {
      const ids = [...marcados];
      const feitos = await excluirLeads(ids);
      if (feitos) {
        ids.forEach((id) => crm.removerContato(id));
        setAviso({ ok: true, texto: feitos === 1 ? "1 lead excluído." : `${feitos} leads excluídos.` });
        sairSelecao();
      }
    } catch (e) {
      setAviso({ ok: false, texto: (e as Error).message });
    } finally {
      setExcluindo(false);
    }
  }

  const filtrados = useMemo(() => {
    const b = busca.trim().toLowerCase();
    return crm.contatos.filter(
      (c) =>
        (!b ||
          nomeContato(c).toLowerCase().includes(b) ||
          c.telefone.includes(b.replace(/\D/g, "") || "§")) &&
        (!filtroEtiqueta || c.etiquetas.includes(filtroEtiqueta)) &&
        passaOrigem(c, origem, idsInstancias),
    );
  }, [crm.contatos, busca, filtroEtiqueta, origem, idsInstancias]);

  const semColuna = filtrados.filter(
    (c) =>
      !c.kanban_coluna_id ||
      !crm.colunas.some((k) => k.id === c.kanban_coluna_id),
  );
  const colunasVisiveis = [
    ...(semColuna.length
      ? [
          {
            id: "",
            nome: "Sem coluna",
            cor: "#a3aab6",
            ordem: -1,
            evento: null,
          },
        ]
      : []),
    ...crm.colunas,
  ];
  const contatoAberto = crm.contatos.find((c) => c.id === aberto) ?? null;

  const quadro = useRef<HTMLDivElement>(null);
  const [rolagem, setRolagem] = useState({ esq: false, dir: false });
  const medir = () => {
    const el = quadro.current;
    if (el)
      setRolagem({
        esq: el.scrollLeft > 4,
        dir: el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
      });
  };
  useEffect(() => {
    medir();
    window.addEventListener("resize", medir);
    return () => window.removeEventListener("resize", medir);
  }, [crm.colunas.length, crm.carregando]);
  const rolar = (lado: 1 | -1) =>
    quadro.current?.scrollBy({ left: lado * 300, behavior: "smooth" });

  const soltar = (e: DragEvent, colunaId: string) => {
    e.preventDefault();
    setSobre(null);
    const id = e.dataTransfer.getData("text/contato");
    if (id)
      void crm.atualizarContato(id, { kanban_coluna_id: colunaId || null });
  };

  return (
    <>
      <header className="flex flex-col gap-1.5">
        <h1 className="font-titulo text-3xl font-bold tracking-tight">CRM</h1>
        <p className="text-sm text-suave">
          Os contatos mudam de coluna sozinhos conforme a conversa avança. Você
          também pode arrastar.
        </p>
      </header>

      <AbasCrm atual="kanban" aoVivo={crm.aoVivo} />

      <div className="flex flex-wrap gap-3">
        <label htmlFor="busca-kanban" className="sr-only">
          Buscar contato
        </label>
        <input
          id="busca-kanban"
          type="search"
          className={`${inputCls} max-w-xs`}
          placeholder="Buscar por nome ou telefone"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <label htmlFor="filtro-etiqueta" className="sr-only">
          Filtrar por etiqueta
        </label>
        <select
          id="filtro-etiqueta"
          className={`${inputCls} max-w-[220px]`}
          value={filtroEtiqueta}
          onChange={(e) => setFiltroEtiqueta(e.target.value)}
        >
          <option value="">Todas as etiquetas</option>
          {crm.etiquetas.map((e) => (
            <option key={e.id} value={e.nome}>
              {e.nome}
            </option>
          ))}
        </select>
        <FiltrosOrigem opcoes={crm} valor={origem} onChange={setOrigem} />
        {!selecionando && (
          <button
            type="button"
            onClick={() => {
              setAviso(null);
              setSelecionando(true);
            }}
            className="min-h-11 rounded-[10px] border border-borda px-4 text-sm text-suave hover:bg-elevado hover:text-texto"
          >
            ☑ Selecionar
          </button>
        )}
      </div>

      {selecionando && (
        <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-vermelho/40 bg-lateral px-3 py-2 text-sm shadow-lg">
          <b>{marcados.size === 1 ? "1 selecionado" : `${marcados.size} selecionados`}</b>
          <span className="text-xs text-suave">Toque nos cartões para marcar</span>
          <button type="button" onClick={() => marcarVarios(filtrados.map((c) => c.id), true)} className="min-h-9 rounded-lg px-2 text-xs text-limao hover:underline">
            Marcar todos ({filtrados.length})
          </button>
          {marcados.size > 0 && (
            <button type="button" onClick={() => setMarcados(new Set())} className="min-h-9 rounded-lg px-2 text-xs text-suave hover:text-texto">
              Desmarcar
            </button>
          )}
          <span className="ml-auto flex gap-2">
            <button type="button" onClick={sairSelecao} className="min-h-9 rounded-[10px] border border-borda px-3 text-xs hover:bg-elevado">
              Cancelar
            </button>
            <button
              type="button"
              disabled={!marcados.size || excluindo}
              onClick={() => void excluirMarcados()}
              className="min-h-9 rounded-[10px] bg-vermelho px-3 text-xs font-bold text-fundo hover:brightness-110 disabled:opacity-50"
            >
              {excluindo ? "Excluindo…" : `Excluir ${marcados.size || ""}`.trim()}
            </button>
          </span>
        </div>
      )}
      {aviso && <p className={`text-sm ${aviso.ok ? "text-limao" : "text-vermelho"}`}>{aviso.texto}</p>}

      {crm.erro && <p className="text-sm text-vermelho">{crm.erro}</p>}
      {crm.carregando && <p className="text-sm text-suave">Carregando…</p>}

      {!crm.carregando && (
        <div className="relative">
          {rolagem.esq && (
            <button
              type="button"
              onClick={() => rolar(-1)}
              aria-label="Ver colunas da esquerda"
              className="absolute left-1 top-1/2 z-10 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-borda bg-cartao text-lg shadow-lg hover:bg-elevado"
            >
              ‹
            </button>
          )}
          {rolagem.dir && (
            <button
              type="button"
              onClick={() => rolar(1)}
              aria-label="Ver mais colunas"
              className="absolute right-1 top-1/2 z-10 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-borda bg-cartao text-lg shadow-lg hover:bg-elevado"
            >
              ›
            </button>
          )}
          <div
            ref={quadro}
            onScroll={medir}
            className="overflow-x-auto pb-3"
            style={{ height: "max(420px, calc(100vh - 290px))" }}
          >
            <div className="flex h-full min-w-max gap-4">
              {colunasVisiveis.map((col) => {
                const itens = col.id
                  ? filtrados.filter((c) => c.kanban_coluna_id === col.id)
                  : semColuna;
                const total = itens.reduce(
                  (s, c) => s + c.total_pago_centavos,
                  0,
                );
                const evento = EVENTOS.find((e) => e.valor === col.evento);
                return (
                  <section
                    key={col.id || "sem"}
                    aria-label={`Coluna ${col.nome}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setSobre(col.id || "sem");
                    }}
                    onDragLeave={() => setSobre(null)}
                    onDrop={(e) => soltar(e, col.id)}
                    className={`flex h-full w-64 shrink-0 flex-col gap-3 rounded-2xl border p-3 transition ${
                      sobre === (col.id || "sem")
                        ? "border-limao bg-limao-escuro/40"
                        : "border-borda bg-lateral"
                    }`}
                  >
                    <div className="flex flex-col gap-1 px-1">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="flex items-center gap-2 text-sm font-semibold">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ background: col.cor }}
                          />
                          {col.nome}
                        </h2>
                        <span className="flex items-center gap-1.5">
                          {selecionando && itens.length > 0 && (
                            <button
                              type="button"
                              onClick={() => marcarVarios(itens.map((c) => c.id), !itens.every((c) => marcados.has(c.id)))}
                              className="rounded-md px-1.5 py-0.5 text-[11px] text-limao hover:bg-elevado"
                            >
                              {itens.every((c) => marcados.has(c.id)) ? "desmarcar" : "marcar coluna"}
                            </button>
                          )}
                          <span className="rounded-full bg-elevado px-2 py-0.5 text-[11px] font-semibold text-suave">
                            {itens.length}
                          </span>
                        </span>
                      </div>
                      <span className="text-[11px] text-suave">
                        {evento
                          ? `Automático: ${evento.nome.toLowerCase()}`
                          : "Manual"}
                        {total > 0 && <> · {brl(total)}</>}
                      </span>
                    </div>
                    <ul className="flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto pr-1">
                      {itens.map((c) => (
                        <Cartao
                          key={c.id}
                          c={c}
                          crm={crm}
                          selecionando={selecionando}
                          marcado={marcados.has(c.id)}
                          onAbrir={() => (selecionando ? alternar(c.id) : setAberto(c.id))}
                        />
                      ))}
                      {itens.length === 0 && (
                        <li className="rounded-xl border border-dashed border-borda p-4 text-center text-xs text-suave">
                          Arraste contatos para cá
                        </li>
                      )}
                    </ul>
                  </section>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {!crm.carregando && crm.contatos.length === 0 && (
        <p className="text-sm text-suave">
          Ainda não há contatos. Quando o robô começar a atender, cada cliente
          aparece aqui na hora e vai mudando de coluna sozinho.
        </p>
      )}

      {contatoAberto && (
        <FichaContato
          key={contatoAberto.id}
          contato={contatoAberto}
          colunas={crm.colunas}
          etiquetas={crm.etiquetas}
          campos={crm.campos}
          onAtualizar={(p) => void crm.atualizarContato(contatoAberto.id, p)}
          onFechar={() => setAberto(null)}
          onExcluido={() => {
            crm.removerContato(contatoAberto.id);
            setAberto(null);
          }}
        />
      )}
    </>
  );
}
