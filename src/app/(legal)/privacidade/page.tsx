import type { Metadata } from "next";
import { CONTATO, Pagina } from "../Legal";

export const metadata: Metadata = { title: "Política de privacidade" };

export default function Privacidade() {
  return (
    <Pagina titulo="Política de privacidade">
      <p>
        Esta política explica como o XClozr trata os dados das pessoas que conversam com nossos números de WhatsApp para comprar produtos
        digitais. Seguimos a Lei Geral de Proteção de Dados (Lei 13.709/2018).
      </p>

      <h2>Quais dados coletamos</h2>
      <ul>
        <li>Seu número de WhatsApp e o nome do seu perfil.</li>
        <li>As mensagens, áudios, imagens e arquivos que você nos envia na conversa (por exemplo, o comprovante de pagamento).</li>
        <li>Dados do pedido: produto escolhido, valor e situação do pagamento Pix.</li>
        <li>Quando você chega por um anúncio, o identificador do anúncio informado pela Meta.</li>
      </ul>

      <h2>Para que usamos</h2>
      <ul>
        <li>Responder às suas mensagens, inclusive com atendimento automático.</li>
        <li>Gerar a cobrança Pix, confirmar o pagamento e entregar o produto comprado.</li>
        <li>Enviar lembretes sobre um pedido que você iniciou.</li>
        <li>Medir o resultado dos nossos anúncios (sem vender seus dados).</li>
      </ul>

      <h2>Com quem compartilhamos</h2>
      <p>
        Usamos fornecedores que processam os dados em nosso nome: Meta (WhatsApp Business Platform), o provedor de pagamentos Pix, a
        hospedagem do sistema (Supabase e Vercel) e, quando ativado, serviços de inteligência artificial para redigir respostas. Não vendemos
        nem alugamos seus dados.
      </p>

      <h2>Por quanto tempo guardamos</h2>
      <p>Guardamos as conversas e os pedidos enquanto forem necessários para o atendimento, a entrega e obrigações legais, e depois os apagamos.</p>

      <h2>Seus direitos</h2>
      <p>
        Você pode pedir acesso, correção ou exclusão dos seus dados, ou parar de receber mensagens a qualquer momento escrevendo &quot;SAIR&quot; na
        conversa. Veja como pedir a exclusão em <a href="/exclusao-de-dados">Exclusão de dados</a>.
      </p>

      <h2>Contato</h2>
      <p>
        Dúvidas sobre privacidade: <a href={`mailto:${CONTATO}`}>{CONTATO}</a>.
      </p>
    </Pagina>
  );
}
