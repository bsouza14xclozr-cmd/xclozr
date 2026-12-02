import type { Metadata } from "next";
import { ResumoCliente } from "./ResumoCliente";

export const metadata: Metadata = { title: "Resumo" };

export default function ResumoPage() {
  return <ResumoCliente />;
}
