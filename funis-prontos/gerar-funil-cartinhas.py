"""Gera o funil "Cartinhas da Esperança" no formato de exportação do XClozr.

Segue a estrutura que o usuário definiu (03/12/2026): boas-vindas → como funciona (vídeo) → oferta → dúvidas/intenção
→ Pix pela chave e-mail (o cliente manda o comprovante e a IA confere nome, valor e chave) → lembretes em 15 min e 3 h → entrega do PDF → pós-venda.
"""
import json

PROD = "b2ce530c-328c-4055-996d-ea0e172fd6cc"
URL = "https://xclozr.vercel.app/funis/cartinhas"
PRECO = "R$ 10,00"

M01 = (
    "Oii! 💛 Seja muito bem-vindo(a)!\n\n"
    "Que alegria ter você por aqui!\n\n"
    "As Cartinhas da Esperança foram criadas para espalhar mensagens especiais de fé, carinho e esperança.\n\n"
    "São 54 modelos diferentes, prontinhos para imprimir, recortar e compartilhar! ✨\n\n"
    "Vou te mostrar como funciona. ❤️"
)
M02 = (
    "Olha que ideia especial! 🥰\n\n"
    "É muito simples preparar as suas:\n\n"
    "🖨️ Imprime em uma folha A4.\n"
    "✂️ Recorta as cartinhas.\n"
    "💛 Coloca em uma cestinha ou recipiente.\n\n"
    "Assim, cada pessoa pode retirar uma mensagem e receber uma palavra especial naquele momento.\n\n"
    "Você pode utilizar em casa, na igreja, em encontros ou presentear pessoas queridas!"
)
M03 = (
    "E sabe o melhor? ❤️\n\n"
    f"Você recebe os 54 modelos das Cartinhas da Esperança por apenas {PRECO}!\n\n"
    "📄 Arquivo digital em PDF.\n"
    "✨ Pronto para imprimir.\n"
    "💌 54 modelos diferentes.\n\n"
    "Você recebe diretamente pelo WhatsApp após a confirmação do pagamento.\n\n"
    "Quer garantir o seu? 🥰"
)
M04 = (
    "Que bom! ❤️ Vamos garantir suas Cartinhas da Esperança!\n\n"
    f"O valor é de apenas {PRECO}.\n\n"
    "Para realizar o pagamento, faça o PIX para a chave abaixo 👇\n\n"
    "Depois é só me mandar o comprovante aqui, que eu confiro e já te envio seu PDF! 🥰\n\n"
    "Qualquer dificuldade, pode me chamar!"
)
M05 = (
    "Aeee! Pagamento confirmado! 🥰💛\n\n"
    "Muito obrigado pela sua confiança!\n\n"
    "Agora suas 54 Cartinhas da Esperança já estão prontinhas para você!\n\n"
    "Estou enviando seu arquivo PDF aqui embaixo. ❤️"
)
M06 = (
    "Prontinho! Seu arquivo foi enviado! 💌\n\n"
    "Agora é só baixar, imprimir, recortar e começar a espalhar palavras de fé, carinho e esperança.\n\n"
    "Que essas cartinhas possam tocar muitos corações!\n\n"
    "Muito obrigado por fazer parte disso! ❤️"
)
LEMBRETE_1 = "Oi! 💛 Vi que você iniciou o pedido das Cartinhas da Esperança.\n\nConseguiu realizar o PIX? Se já pagou, é só me mandar o comprovante aqui.\n\nSe teve alguma dificuldade, posso te ajudar! 😊"
LEMBRETE_2 = (
    "Passando para saber se ainda deseja receber suas cartinhas. ❤️\n\n"
    "O arquivo completo com os 54 modelos continua disponível por R$ 10.\n\n"
    "Se quiser continuar, é só fazer o PIX na chave aí em cima e me mandar o comprovante! 💛"
)

# respostas prontas para as dúvidas (a IA usa estas e responde as outras pelo conhecimento abaixo)
OBJECOES = [
    ("físico, fisico, impresso, digital, pdf, correio, entrega em casa, chega em casa",
     "É um arquivo digital em PDF! 💛\n\nVocê recebe o arquivo pelo WhatsApp e pode imprimir em casa ou em uma papelaria.\n\nAssim, já fica com suas 54 cartinhas prontinhas para utilizar! 😊"),
    ("imprimir de novo, imprimir novamente, várias vezes, varias vezes, mais de uma vez, quantas vezes",
     "Sim! 🥰\n\nDepois de receber o PDF, você pode guardar o arquivo e imprimir novamente sempre que precisar.\n\nÉ muito prático!"),
    ("impressora, não tenho impressora, nao tenho impressora, sem impressora",
     "Não precisa ter impressora em casa! ❤️\n\nVocê pode baixar o arquivo PDF e levar até uma papelaria ou gráfica para imprimir."),
    ("na hora, recebe na hora, quando chega, demora, quanto tempo, prazo",
     "Sim! Assim que você me mandar o comprovante do PIX, eu confiro e envio seu PDF aqui pelo WhatsApp. 💛"),
    ("é só, so 10, só 10, só r$, preço, preco, valor, quanto custa, quanto é",
     f"Isso mesmo! 💛 São só {PRECO} pelos 54 modelos, em PDF pronto para imprimir. Quer garantir o seu? 🥰"),
    ("vou pensar, depois, mais tarde, agora não, agora nao, outra hora",
     "Claro! Sem problemas. ❤️\n\nEspero que essas cartinhas possam levar muitas palavras bonitas e momentos especiais para você e para outras pessoas.\n\nSe decidir adquirir, é só me chamar! 💛"),
    ("não quero, nao quero, não tenho interesse, nao tenho interesse, sem interesse",
     "Tudo bem! ❤️ Muito obrigado pelo seu tempo. Se mudar de ideia, é só me chamar aqui. Deus abençoe! 💛"),
]

CONHECIMENTO = f"""PRODUTO: Cartinhas da Esperança — arquivo digital em PDF com 54 modelos de cartinhas com mensagens especiais de fé, carinho e esperança. Preço: {PRECO} no Pix.

COMO USAR: imprime em folha A4, recorta as cartinhas e coloca em uma cestinha ou recipiente; cada pessoa retira uma mensagem e recebe uma palavra especial naquele momento. Dá para usar em casa, na igreja, em encontros ou presentear pessoas queridas.
IMPRESSÃO: não precisa ter impressora em casa: dá para levar o PDF numa papelaria ou gráfica. Pode guardar o arquivo e imprimir de novo sempre que precisar.
ENTREGA: digital, o PDF chega aqui no WhatsApp assim que o pagamento é conferido. Não é físico e não vai pelo correio.
PAGAMENTO: só Pix, pela chave e-mail bsouza14@gmail.com (titular: Bruno de Souza Carvalho). Depois de pagar, o cliente manda o comprovante (print ou PDF) aqui na conversa e o sistema confere o nome de quem recebeu, o valor e a chave antes de liberar.

PÓS-VENDA:
- Se disser que recebeu: "Que bom! 🥰 Espero que suas cartinhas levem muitas mensagens especiais para quem receber. Muito obrigado pela compra e por ajudar a espalhar esperança! 💛"
- Se não conseguiu baixar: "Não se preocupe! ❤️ Vou te ajudar. Você pode tocar no arquivo PDF enviado aqui na conversa e selecionar a opção de baixar ou salvar. Se continuar com dificuldade, me avise que te ajudo a receber o arquivo novamente! 😊"

NÃO PROMETA o que você não sabe (cartinhas personalizadas, versão impressa, outros temas, reembolso): diga que vai confirmar com a equipe."""

INSTRUCOES = (
    "Você atende quem chama pelas Cartinhas da Esperança: acolhedor(a), carinhoso(a) e direto(a), com emojis de coração. "
    "Entenda a intenção do cliente, não só palavras exatas. Depois de responder uma dúvida, pode retomar a compra de forma natural, "
    "mas sem repetir a oferta insistentemente. Se a pessoa disser que vai pensar ou que não quer, agradeça e encerre sem pressão. "
    "Não mande várias mensagens seguidas."
)


def esp(s=2):
    return {"tipo": "espera", "segundos": s, "digitando": True}


def txt(t):
    return {"tipo": "texto", "texto": t}


def bloco(id_, tipo, config, x, y):
    return {"id": id_, "type": "bloco", "position": {"x": x, "y": y}, "data": {"tipo": tipo, "config": config}}


nodes = [
    bloco("inicio", "inicio", {"atendenteIA": False}, 80, 200),
    bloco("boas_vindas", "mensagem", {"itens": [esp(4), txt(M01)]}, 420, 200),
    bloco(
        "como_funciona",
        "mensagem",
        {
            "itens": [
                esp(5),
                {"tipo": "imagem", "url": f"{URL}/01-capa.jpg", "legenda": ""},
                esp(2),
                {"tipo": "imagem", "url": f"{URL}/02-cartinhas.jpg", "legenda": ""},
                esp(4),
                txt(M02),
            ]
        },
        760,
        200,
    ),
    bloco("oferta", "mensagem", {"itens": [esp(5), txt(M03)]}, 1100, 200),
    bloco(
        "duvidas",
        "objecoes",
        {
            "iaLigada": True,
            "objecoes": [{"palavras": p, "resposta": r} for p, r in OBJECOES],
            "msgReacao": "🥰💛 Quer que eu já gere o seu PIX para você receber as cartinhas?",
            "esperarMin": 1440,
            "naoEntendeu": "Entendi! 💛 Ficou com alguma dúvida? Pode me perguntar o que quiser 😊",
            "iaInstrucoes": INSTRUCOES,
            "iaConhecimento": CONHECIMENTO,
            "palavrasCompra": "quero, vou comprar, como faço para comprar, como compro, comprar, sim, pode, pix, gera, manda, bora, aceito, quero garantir",
        },
        1440,
        200,
    ),
    bloco(
        "pix",
        "pix",
        {
            "texto": M04,
            "modoPix": "chave",
            "botaoPix": False,
            "chaveWhatsApp": "bsouza14@gmail.com",
            "nomeRecebedor": "Bruno de Souza Carvalho",
            "esperarComprovanteMin": 30,
            "expiraMin": 1440,
            "produtoId": PROD,
            "esperarMin": 15,
        },
        1780,
        200,
    ),
    bloco("marca_comprador", "acao", {"acoes": [{"tipo": "etiqueta_add", "valor": "comprou-cartinhas"}, {"tipo": "etiqueta_remover", "valor": "pix-pendente"}]}, 2120, -30),
    bloco("entrega", "entregar", {"texto": M05, "produtoId": PROD}, 2460, -30),
    bloco("depois_envio", "mensagem", {"itens": [esp(4), txt(M06)]}, 2800, -30),
    bloco("marca_pendente", "acao", {"acoes": [{"tipo": "etiqueta_add", "valor": "pix-pendente"}]}, 2120, 430),
    bloco("lembrete_1", "mensagem", {"itens": [esp(3), txt(LEMBRETE_1)]}, 2460, 430),
    bloco("espera_3h", "esperar", {"unidade": "minutos", "quantidade": 165, "cancelaSeResponder": False}, 2800, 430),
    bloco("cond_3h", "condicao", {"logica": "todas", "regras": [{"tipo": "pix_pendente", "valor": "", "operador": "sim"}]}, 3140, 430),
    bloco("lembrete_2", "mensagem", {"itens": [esp(3), txt(LEMBRETE_2)]}, 3480, 430),
]

edges = []


def ligar(a, b, h="seguir"):
    edges.append({"id": f"e_{a}_{h}_{b}", "source": a, "target": b, "sourceHandle": h, "targetHandle": None})


ligar("inicio", "boas_vindas")
ligar("boas_vindas", "como_funciona")
ligar("como_funciona", "oferta")
ligar("oferta", "duvidas")
ligar("duvidas", "pix", "comprar")
ligar("pix", "marca_comprador", "pagou")
ligar("marca_comprador", "entrega")
ligar("entrega", "depois_envio")
ligar("pix", "marca_pendente", "nao_pagou")  # 15 min sem pagar
ligar("marca_pendente", "lembrete_1")
ligar("lembrete_1", "espera_3h")
ligar("espera_3h", "cond_3h")
ligar("cond_3h", "lembrete_2", "sim")
# Pix expirado: não manda nada sozinho; gera outro só se o cliente pedir

ids = {n["id"] for n in nodes}
assert len(ids) == len(nodes), "id repetido"
assert sum(n["data"]["tipo"] == "inicio" for n in nodes) == 1
for e in edges:
    assert e["source"] in ids and e["target"] in ids, e
soltos = ids - {e["target"] for e in edges} - {"inicio"}
assert not soltos, soltos

saida = {
    "formato": "xclozr-funil",
    "versao": 1,
    "nome": "Cartinhas da Esperança",
    "grafo": {"nodes": nodes, "edges": edges},
    "referencias": {"produtos": {PROD: {"nome": "Cartinhas da Esperança", "preco_centavos": 1000}}, "funis": {}, "colunas": {}},
}
json.dump(saida, open("funis-prontos/funil-cartinhas-da-esperanca.json", "w"), ensure_ascii=False, indent=1)
print(len(nodes), "blocos,", len(edges), "ligações")
