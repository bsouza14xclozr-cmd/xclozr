import type { Metadata } from "next";
import { CONTATO, Pagina } from "../Legal";

export const metadata: Metadata = { title: "Termos de uso" };

export default function Termos() {
  return (
    <Pagina titulo="Termos de uso">
      <p>Ao conversar com nossos números de WhatsApp e comprar um produto, você concorda com estes termos.</p>

      <h2>Produtos</h2>
      <p>Vendemos produtos digitais (arquivos em PDF e materiais semelhantes), entregues pelo próprio WhatsApp depois da confirmação do pagamento.</p>

      <h2>Pagamento e entrega</h2>
      <ul>
        <li>O pagamento é feito por Pix, com o valor informado na conversa antes da compra.</li>
        <li>A entrega é enviada na conversa assim que o pagamento é confirmado.</li>
        <li>Se o arquivo não chegar ou não abrir, responda na conversa que reenviamos.</li>
      </ul>

      <h2>Arrependimento</h2>
      <p>Você pode pedir o reembolso em até 7 dias depois da compra, conforme o Código de Defesa do Consumidor, pelo contato abaixo.</p>

      <h2>Atendimento automático</h2>
      <p>Parte das respostas é automática. Você pode pedir para falar com uma pessoa a qualquer momento na conversa.</p>

      <h2>Uso do material</h2>
      <p>O material comprado é para uso pessoal ou no seu ministério. Não é permitido revender ou redistribuir os arquivos.</p>

      <h2>Contato</h2>
      <p>
        <a href={`mailto:${CONTATO}`}>{CONTATO}</a>
      </p>
    </Pagina>
  );
}
