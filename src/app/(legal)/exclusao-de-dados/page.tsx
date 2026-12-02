import type { Metadata } from "next";
import { CONTATO, Pagina } from "../Legal";

export const metadata: Metadata = { title: "Exclusão de dados" };

export default function ExclusaoDeDados() {
  return (
    <Pagina titulo="Como pedir a exclusão dos seus dados">
      <p>Você pode pedir que apaguemos todos os dados que temos sobre você (número, nome, conversas e pedidos) de duas formas:</p>
      <ul>
        <li>
          Pelo WhatsApp: na mesma conversa em que comprou, envie a mensagem <b>&quot;APAGAR MEUS DADOS&quot;</b> e nossa equipe faz a exclusão.
        </li>
        <li>
          Por e-mail: escreva para <a href={`mailto:${CONTATO}`}>{CONTATO}</a> com o assunto &quot;Exclusão de dados&quot; e informe o número de WhatsApp
          usado.
        </li>
      </ul>
      <p>
        Apagamos os dados em até 15 dias e confirmamos pelo mesmo canal. Registros que a lei nos obriga a guardar (como os de pagamento) são
        mantidos só pelo prazo exigido.
      </p>
    </Pagina>
  );
}
