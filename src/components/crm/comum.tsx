"use client";

import Link from "next/link";
import type { Etiqueta } from "@/lib/crm/tipos";

export const inputCls =
  "w-full min-h-10 rounded-[10px] border border-borda bg-fundo px-3 text-sm text-texto placeholder:text-suave/70 focus:border-limao focus:outline-none";
export const areaCls =
  "w-full rounded-[10px] border border-borda bg-fundo p-3 text-sm leading-relaxed text-texto placeholder:text-suave/70 focus:border-limao focus:outline-none";

export function EtiquetaChip({
  nome,
  etiquetas,
  ativa = true,
  onClick,
  pequeno,
}: {
  nome: string;
  etiquetas: Etiqueta[];
  ativa?: boolean;
  onClick?: () => void;
  pequeno?: boolean;
}) {
  const cor = etiquetas.find((e) => e.nome === nome)?.cor ?? "#a3aab6";
  const classe = `inline-flex items-center gap-1.5 rounded-full border font-medium ${pequeno ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-1 text-xs"}`;
  const estilo = ativa
    ? { borderColor: `${cor}66`, background: `${cor}1f`, color: cor }
    : { borderColor: "#262b35", background: "transparent", color: "#a3aab6" };
  const conteudo = (
    <>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: ativa ? cor : "#a3aab6" }} />
      {nome}
    </>
  );
  return onClick ? (
    <button type="button" aria-pressed={ativa} onClick={onClick} className={`${classe} min-h-8`} style={estilo}>
      {conteudo}
    </button>
  ) : (
    <span className={classe} style={estilo}>
      {conteudo}
    </span>
  );
}

export function AbasCrm({ atual, aoVivo }: { atual: "kanban" | "contatos" | "configurar"; aoVivo: boolean }) {
  const abas = [
    { id: "kanban", nome: "Kanban", href: "/crm" },
    { id: "contatos", nome: "Contatos", href: "/crm/contatos" },
    { id: "configurar", nome: "Colunas, etiquetas e campos", href: "/crm/configurar" },
  ] as const;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <nav aria-label="Seções do CRM" className="flex flex-wrap gap-1 rounded-xl border border-borda bg-cartao p-1">
        {abas.map((a) => (
          <Link
            key={a.id}
            href={a.href}
            aria-current={atual === a.id ? "page" : undefined}
            className={`flex min-h-10 items-center rounded-lg px-4 text-sm ${atual === a.id ? "bg-elevado font-semibold text-texto" : "text-suave hover:text-texto"}`}
          >
            {a.nome}
          </Link>
        ))}
      </nav>
      <span className="flex items-center gap-2 text-xs text-suave" role="status">
        <span className={`h-2 w-2 rounded-full ${aoVivo ? "bg-limao" : "bg-suave"}`} />
        {aoVivo ? "Atualizando ao vivo" : "Conectando…"}
      </span>
    </div>
  );
}

/* -------- filtros por produto, funil e instância (Contatos e Kanban) -------- */
export type FiltroOrigem = { produto: string; funil: string; instancia: string };
export const FILTRO_ORIGEM_VAZIO: FiltroOrigem = { produto: "", funil: "", instancia: "" };

type OpcoesOrigem = {
  produtos: { id: string; nome: string }[];
  funis: { id: string; nome: string }[];
  instancias: { id: string; nome: string }[];
};

/** O contato passa no filtro? (com "só quem pagou", o produto conta só se foi pago) */
export function passaOrigem(
  c: { produtos_pix: string[]; produtos_pagos: string[]; funil_id: string | null; variante: string | null; numero_id: string | null },
  f: FiltroOrigem,
  instanciasExistentes: string[],
  soPagos = false,
) {
  if (f.produto && !(soPagos ? c.produtos_pagos : c.produtos_pix).includes(f.produto)) return false;
  if (f.funil && c.funil_id !== f.funil && c.variante !== f.funil) return false;
  if (f.instancia === "_sem") return !c.numero_id || !instanciasExistentes.includes(c.numero_id);
  if (f.instancia && c.numero_id !== f.instancia) return false;
  return true;
}

export function FiltrosOrigem({ opcoes, valor, onChange }: { opcoes: OpcoesOrigem; valor: FiltroOrigem; onChange: (v: FiltroOrigem) => void }) {
  const cls = `${inputCls} max-w-[210px]`;
  return (
    <>
      <label htmlFor="f-produto" className="sr-only">
        Produto
      </label>
      <select id="f-produto" className={cls} value={valor.produto} onChange={(e) => onChange({ ...valor, produto: e.target.value })}>
        <option value="">📦 Todos os produtos</option>
        {opcoes.produtos.map((p) => (
          <option key={p.id} value={p.id}>
            📦 {p.nome}
          </option>
        ))}
      </select>
      <label htmlFor="f-funil" className="sr-only">
        Funil
      </label>
      <select id="f-funil" className={cls} value={valor.funil} onChange={(e) => onChange({ ...valor, funil: e.target.value })}>
        <option value="">🧭 Todos os funis</option>
        {opcoes.funis.map((f) => (
          <option key={f.id} value={f.id}>
            🧭 {f.nome}
          </option>
        ))}
      </select>
      {opcoes.instancias.length > 0 && (
        <>
          <label htmlFor="f-instancia" className="sr-only">
            Instância
          </label>
          <select id="f-instancia" className={cls} value={valor.instancia} onChange={(e) => onChange({ ...valor, instancia: e.target.value })}>
            <option value="">📱 Todas as instâncias</option>
            {opcoes.instancias.map((n) => (
              <option key={n.id} value={n.id}>
                📱 {n.nome}
              </option>
            ))}
            <option value="_sem">📱 Número removido</option>
          </select>
        </>
      )}
    </>
  );
}
