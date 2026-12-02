import type { ReactNode } from "react";

export const CONTATO = "funkhddigital@gmail.com";
export const ATUALIZADO = "2 de dezembro de 2026";

export function Pagina({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl px-5 py-12 leading-relaxed">
      <p className="text-sm text-suave">XClozr</p>
      <h1 className="mt-1 text-2xl font-semibold">{titulo}</h1>
      <p className="mt-1 text-xs text-suave">Atualizado em {ATUALIZADO}</p>
      <div className="mt-8 flex flex-col gap-5 text-sm [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_a]:underline">
        {children}
      </div>
      <footer className="mt-12 flex gap-4 border-t border-borda pt-6 text-xs text-suave">
        <a href="/privacidade">Privacidade</a>
        <a href="/termos">Termos de uso</a>
        <a href="/exclusao-de-dados">Exclusão de dados</a>
      </footer>
    </main>
  );
}
