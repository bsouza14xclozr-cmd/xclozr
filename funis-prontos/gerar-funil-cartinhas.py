"""Gera o funil "Cartinhas da Esperança" (X1 com voz clonada) no formato de exportação do XClozr."""
import json

PROD = "b2ce530c-328c-4055-996d-ea0e172fd6cc"
URL = "https://xclozr.vercel.app/funis/cartinhas"
CHAVE = "bsouza14@gmail.com"
RECEBEDOR = "Bruno de Souza Carvalho"
PRECO = "R$13"

KIT = (
    "O que vem no kit:\n"
    "✅ *54 cartinhas* diferentes, cada uma com uma palavra e um versículo (Fé, Paz, Coragem, Esperança, Cura, Sabedoria, Proteção e muito mais)\n"
    "✅ 6 cartinhas por folha A4, é só recortar na linha tracejada\n"
    "✅ Plaquinha *\"Pegue uma palavra\"* em 2 tamanhos pra colocar junto da cesta\n"
    "✅ Guia de como imprimir e montar\n\n"
    "É um PDF: você imprime em casa, em papel comum, *quantas vezes quiser* 🖨️"
)

CONHECIMENTO = """PRODUTO: Cartinhas da Esperança — kit digital em PDF (13 páginas, A4), por R$ 13 no Pix.

O QUE VEM: 54 cartinhas diferentes, cada uma com "Para quando precisar de" + uma palavra (Fé, Paz, Coragem, Esperança, Cura, Sabedoria, Proteção, Amor, Alegria, Força, Gratidão, Perdão, Vitória, Luz, Conforto, Ânimo, Descanso, Provisão, Fidelidade, Graça, Misericórdia, Bondade, Paciência, Humildade, Oração, Louvor, Confiança, Renovo, Libertação, Salvação, Vida, Bênção, União, Família, Saúde, Direção e outras), um versículo curto e a referência bíblica (ex.: Fé — Hebreus 11:1; Coragem — Josué 1:9; Força — Filipenses 4:13). 6 cartinhas por folha A4, 9 folhas de cartinhas, com flores nas bordas. Plaquinha "Pegue uma palavra — Deus tem uma palavra para você hoje" em 2 tamanhos (grande para ficar em pé com papelão, pequena para cestas menores, mesas de EBD e visitas). Página "Como usar o seu kit".

COMO MONTAR: imprimir em tamanho real (100%, não "ajustar à página"), de preferência em cores; papel comum 75 g funciona, papel 180 g deixa mais firme. Recortar na linha tracejada; se quiser, dobrar ao meio (palavra na frente, versículo dentro). Colocar tudo misturado numa cesta ou recipiente bonito, com a plaquinha ao lado. Quando a cesta esvaziar, imprime só as páginas que faltam.
ONDE USAR: entrada da igreja (quem chega pega uma palavra), EBD e célula (cada um sorteia e lê para o grupo), visitas, encontros, retiros, cultos especiais, em casa (uma cartinha por dia na mesa do café), presentear.
CÓPIAS: compra uma vez e imprime quantas vezes quiser, para uso pessoal, familiar e na igreja. Não pode revender o arquivo.
ENTREGA: digital, o PDF chega automaticamente aqui no WhatsApp depois que o pagamento é confirmado. Não é impresso e não vai pelo correio.
PAGAMENTO: só Pix, pela chave e-mail. Depois de pagar, a pessoa manda o comprovante aqui e o kit é enviado.
VERSÍCULOS: adaptações com a referência bíblica para a leitura completa.
NÃO PROMETA o que não está no kit: cartinhas personalizadas com nome, versão impressa, envio pelo correio, outros temas. Garantia/reembolso: diga que vai confirmar com a equipe."""

INSTRUCOES = (
    'Você é quem vende as Cartinhas da Esperança no WhatsApp: cristão(ã), acolhedor(a), alegre e direto(a). '
    'Pode usar "Graça e paz" e "irmão(ã)" com moderação. Frases curtas, jeito de WhatsApp. Sempre termine convidando para gerar o Pix.'
)

OBJECOES = [
    ("impresso, digital, pdf, físico, fisico, correio, entrega em casa", "É digital, em PDF 📄 Você recebe aqui no WhatsApp e imprime em casa, em papel comum, quantas vezes quiser 🖨️ Posso te mandar o Pix?"),
    ("como funciona, como monta, montar, difícil, dificil, recortar, cortar", "Bem simples: imprime em tamanho real, recorta na linha tracejada e coloca numa cestinha com a plaquinha do lado ✂️ Em poucos minutos fica pronto! Posso te mandar o Pix?"),
    ("quantas, quantos modelos, quantas cartinhas, modelos", "São *54 cartinhas* diferentes, cada uma com uma palavra e um versículo, 6 por folha A4 💛 Posso te mandar o Pix?"),
    ("versículo, versiculo, palavras, quais palavras, temas", "Tem Fé, Paz, Coragem, Esperança, Cura, Sabedoria, Proteção, Amor, Força, Gratidão, Família, Saúde e muito mais, cada uma com o seu versículo 📖 Posso te mandar o Pix?"),
    ("papel, impressora, colorida, preto e branco, gráfica, grafica", "Papel comum A4 já funciona! Se quiser mais firme, usa um papel 180 g. Fica mais lindo colorido, mas imprime em qualquer impressora 🖨️ Posso te mandar o Pix?"),
    ("quantas vezes, copias, cópias, imprimir de novo, repor", "Quantas vezes quiser! Quando a cesta esvaziar, você imprime de novo só as páginas que faltam 🙌 Posso te mandar o Pix?"),
    ("caro, desconto, valor, preço, preco, agora não, agora nao, sem dinheiro, depois", "Entendo! Mas olha: são R$13 por 54 cartinhas, e você imprime quantas vezes quiser, menos de 25 centavos por cartinha 🙏 Posso te mandar o Pix?"),
    ("golpe, confiável, confiavel, seguro, verdade, medo", "Pode ficar tranquilo(a)! Assim que você me manda o comprovante, o kit chega aqui mesmo. E se der qualquer problema eu resolvo pessoalmente 🙏 Posso te mandar o Pix?"),
    ("cartão, cartao, boleto, crédito, credito, parcelar", "Por enquanto é só no Pix, e por isso é rapidinho ⚡ Posso te mandar o Pix?"),
    ("quando chega, demora, prazo, quanto tempo", "É rapidinho! Pagou, me manda o comprovante aqui e o kit chega na hora ⚡ Posso te mandar o Pix?"),
    ("amostra, exemplo, ver antes, foto, mostrar", "Claro! As fotos aqui em cima são do kit de verdade: a capa e uma das folhas com 6 cartinhas 😍 Posso te mandar o Pix pra você receber agora?"),
    ("presente, presentear, dar de presente, lembrancinha", "Fica um presente lindo! Dá pra montar uma cestinha ou entregar uma cartinha dentro de um cartão 💛 Posso te mandar o Pix?"),
]

MENU_OPCOES = ["Na entrada da igreja", "Na célula / EBD", "Em casa ou pra presentear", "Em visitas e eventos"]


def esp(s=2):
    return {"tipo": "espera", "segundos": s, "digitando": True}


def txt(t):
    return {"tipo": "texto", "texto": t}


def voz(t):
    return {"tipo": "voz", "texto": t}


def bloco(id_, tipo, config, x, y):
    return {"id": id_, "type": "bloco", "position": {"x": x, "y": y}, "data": {"tipo": tipo, "config": config}}


def objecoes(espera_min):
    return {
        "iaLigada": True,
        "objecoes": [{"palavras": p, "resposta": r} for p, r in OBJECOES],
        "msgReacao": f"🙏🙏 Amém! Quer que eu já te mande o Pix de {PRECO} pra você receber as cartinhas agora?",
        "esperarMin": espera_min,
        "naoEntendeu": f"Entendi! 🙏 Ficou com alguma dúvida? Se quiser, já te mando o Pix de {PRECO} e o kit chega rapidinho 😉",
        "iaInstrucoes": INSTRUCOES,
        "iaConhecimento": CONHECIMENTO,
        "palavrasCompra": "quero, sim, pode, pix, bora, manda, gera, como pago, como faço, vou querer, aceito, claro, ok",
    }


def pix(texto):
    return {
        "texto": texto,
        "modoPix": "chave",
        "botaoPix": False,
        "expiraMin": 1440,
        "produtoId": PROD,
        "esperarMin": 15,
        "chaveWhatsApp": CHAVE,
        "nomeRecebedor": RECEBEDOR,
        "esperarComprovanteMin": 30,
    }


DEMOS = {
    "demo_igreja": "Fica lindo na entrada da igreja! 😍 Uma cestinha com a plaquinha *\"Pegue uma palavra\"*: quem chega pega uma cartinha antes do culto e sai com um versículo no coração 💛",
    "demo_celula": "Perfeito pra célula e EBD! 😍 Cada pessoa sorteia uma cartinha e lê o versículo pro grupo, vira um momento lindo de partilha 💛",
    "demo_casa": "Que lindo! 😍 Em casa dá pra deixar a cestinha na mesa do café, uma palavra por dia pra começar o dia. E de presente fica um carinho enorme 💛",
    "demo_visitas": "Perfeito pra visitas e eventos! 😍 Leva a cestinha nas visitas, encontros, retiros e cultos especiais: cada pessoa leva uma palavra pra casa 💛",
}

nodes = [
    bloco("inicio", "inicio", {"atendenteIA": True}, 80, 200),
    bloco(
        "boas_vindas",
        "mensagem",
        {
            "itens": [
                esp(8),
                txt("Graça e paz, {nome}! 🙏 Que bom que você chamou!"),
                esp(3),
                voz(
                    "[warmly] Oi, {nome}! Que alegria você ter chamado aqui. Deixa eu te contar rapidinho: as Cartinhas da Esperança "
                    "são cinquenta e quatro cartinhas, cada uma com uma palavra e um versículo... fé, paz, coragem, cura, esperança. "
                    "Você imprime numa folha comum, recorta, coloca numa cestinha, e quem precisar de uma palavra especial é só pegar. "
                    "[excited] É muito lindo! Me conta aqui embaixo onde você pensa em usar, que eu te mostro certinho."
                ),
            ]
        },
        420,
        200,
    ),
    bloco("menu_tipo", "menu", {"texto": "Me conta: onde você pensa em usar as cartinhas? 👇", "opcoes": MENU_OPCOES, "esperarMin": 10, "msgInvalida": ""}, 760, 200),
]
y = -145
for id_, frase in DEMOS.items():
    nodes.append(bloco(id_, "mensagem", {"itens": [esp(2), txt(frase), esp(3), txt(KIT)]}, 1100, y))
    y += 260

nodes += [
    bloco(
        "oferta",
        "mensagem",
        {
            "itens": [
                esp(2),
                {"tipo": "imagem", "url": f"{URL}/01-capa.jpg", "legenda": "Essa é a capa do kit 😍"},
                esp(2),
                {"tipo": "imagem", "url": f"{URL}/02-cartinhas.jpg", "legenda": "E olha uma das folhas: 6 cartinhas, é só recortar ✂️"},
                esp(3),
                voz(
                    "[warmly] Olha só que coisa linda... cada cartinha tem uma palavra e o versículo, e você imprime quantas vezes quiser. "
                    "Quando a cesta esvaziar, é só imprimir de novo. E o kit completo, com as cinquenta e quatro cartinhas e a plaquinha, "
                    "sai só por treze reais. [excited] Quer que eu já te mande o Pix?"
                ),
                esp(3),
                txt(f"💌 *Cartinhas da Esperança* por *apenas {PRECO}*\n✅ PDF pronto pra imprimir, chega aqui no WhatsApp\n\nPosso te mandar o Pix agora?"),
            ]
        },
        1440,
        200,
    ),
    bloco("objecoes", "objecoes", objecoes(120), 1780, 200),
    bloco("reengaja", "mensagem", {"itens": [txt("{nome}, imagina a cestinha cheia de palavras de Deus pra quem chega... 😍 Ainda quer o kit? Me fala *SIM* que eu te mando o Pix 🙏")]}, 1780, 499),
    bloco("objecoes_2", "objecoes", objecoes(1440), 2100, 460),
    bloco("pix", "pix", pix(f"Aqui está o Pix de *{PRECO},00* 👇 Paga pela chave e-mail abaixo e me manda o comprovante aqui, que eu já te envio as cartinhas 🙌"), 2310, -80),
    bloco("marca_comprador", "acao", {"acoes": [{"tipo": "etiqueta_add", "valor": "comprou-cartinhas"}, {"tipo": "etiqueta_remover", "valor": "pix-pendente"}]}, 2460, -30),
    bloco("entrega", "entregar", {"texto": "Pagamento confirmado! Deus abençoe, {nome} 🙏 Aqui estão as suas *Cartinhas da Esperança* 👇\n\nDica: imprima em *tamanho real (100%)*, não em \"ajustar à página\" 😉", "produtoId": PROD}, 2800, -30),
    bloco(
        "agradecimento",
        "mensagem",
        {
            "itens": [
                esp(4),
                voz(
                    "[warmly] Oi! Passando aqui só pra te agradecer, viu? De coração. Suas cartinhas já estão aí em cima. "
                    "Uma dica: imprime em tamanho real, que elas saem do tamanho certinho. Depois é só recortar e montar a cestinha com a plaquinha do lado. "
                    "[excited] Vai ser uma bênção pra quem pegar uma palavra! Deus abençoe, tá bom?"
                ),
            ]
        },
        3140,
        -230,
    ),
    bloco("fechamento", "mensagem", {"itens": [txt("Qualquer dúvida na hora de imprimir ou montar, é só me chamar aqui! Deus abençoe 🙏💌")]}, 3480, -30),
    bloco("espera_posvenda", "esperar", {"unidade": "dias", "quantidade": 2, "cancelaSeResponder": False}, 3820, -30),
    bloco("posvenda", "mensagem", {"itens": [txt("{nome}, já montou a sua cestinha? 😍 Se puder, me manda uma *foto* aqui, vou amar ver como ficou! 💛")]}, 4160, -30),
    bloco("marca_pendente", "acao", {"acoes": [{"tipo": "etiqueta_add", "valor": "pix-pendente"}]}, 2460, 430),
    bloco(
        "rec_15min",
        "mensagem",
        {"itens": [esp(3), voz("[warmly] {nome}, vi que você ainda não conseguiu fazer o Pix... tá tudo bem? Se tiver qualquer dúvida, me fala aqui. A chave tá aí em cima, e assim que você me mandar o comprovante eu já te envio as cartinhas.")]},
        2800,
        430,
    ),
    bloco("espera_2h", "esperar", {"unidade": "minutos", "quantidade": 105, "cancelaSeResponder": False}, 3140, 430),
    bloco("cond_2h", "condicao", {"logica": "todas", "regras": [{"tipo": "pix_pendente", "valor": "", "operador": "sim"}]}, 3480, 430),
    bloco(
        "rec_2h",
        "mensagem",
        {"itens": [esp(3), voz("[warmly] Oi, {nome}! Passando de novo só pra lembrar das suas Cartinhas da Esperança. Imagina a cestinha na entrada, cada pessoa levando uma palavra de Deus pra casa... Se ainda quiser, é só pagar pela chave aí em cima e me mandar o comprovante.")]},
        3820,
        430,
    ),
    bloco("espera_24h", "esperar", {"unidade": "horas", "quantidade": 20, "cancelaSeResponder": False}, 4160, 430),
    bloco("cond_24h", "condicao", {"logica": "todas", "regras": [{"tipo": "pix_pendente", "valor": "", "operador": "sim"}]}, 4500, 430),
    bloco("rec_24h", "mensagem", {"itens": [txt(f"Passando só pra lembrar: as cartinhas ainda estão saindo por {PRECO} 🙏 Se não for o momento, tudo bem, que Deus te abençoe!")]}, 4840, 430),
    bloco("expirou", "mensagem", {"itens": [txt("{nome}, seu pedido expirou ⏳ Se ainda quiser as cartinhas, é só me mandar *QUERO* que eu te passo o Pix de novo 🙏")]}, 2460, 706),
    bloco("menu_lembrete_1", "menu", {"texto": "Oi, {nome}! Ainda está por aí? 😊 Me conta onde você quer usar as cartinhas, que eu te mostro tudinho 👇", "opcoes": MENU_OPCOES, "esperarMin": 180, "msgInvalida": ""}, 760, 520),
    bloco("menu_lembrete_2", "menu", {"texto": "Passando aqui de novo 🙏 Ainda quer conhecer as Cartinhas da Esperança? É só me dizer onde vai usar 👇", "opcoes": MENU_OPCOES, "esperarMin": 1320, "msgInvalida": ""}, 760, 840),
]

edges = []


def ligar(a, b, h="seguir"):
    edges.append({"id": f"e_{a}_{h}_{b}", "source": a, "target": b, "sourceHandle": h, "targetHandle": None})


demos = list(DEMOS)
ligar("inicio", "boas_vindas")
ligar("boas_vindas", "menu_tipo")
for menu in ("menu_tipo", "menu_lembrete_1", "menu_lembrete_2"):
    for i, d in enumerate(demos):
        ligar(menu, d, f"opcao_{i}")
ligar("menu_tipo", "menu_lembrete_1", "sem_resposta")
ligar("menu_lembrete_1", "menu_lembrete_2", "sem_resposta")
for d in demos:
    ligar(d, "oferta")
ligar("oferta", "objecoes")
ligar("objecoes", "pix", "comprar")
ligar("objecoes", "reengaja", "sem_resposta")
ligar("reengaja", "objecoes_2")
ligar("objecoes_2", "pix", "comprar")
ligar("pix", "marca_comprador", "pagou")
ligar("marca_comprador", "entrega")
ligar("entrega", "agradecimento")
ligar("agradecimento", "fechamento")
ligar("fechamento", "espera_posvenda")
ligar("espera_posvenda", "posvenda")
ligar("pix", "marca_pendente", "nao_pagou")
ligar("marca_pendente", "rec_15min")
ligar("rec_15min", "espera_2h")
ligar("espera_2h", "cond_2h")
ligar("cond_2h", "rec_2h", "sim")
ligar("rec_2h", "espera_24h")
ligar("espera_24h", "cond_24h")
ligar("cond_24h", "rec_24h", "sim")
ligar("pix", "expirou", "expirou")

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
    "nome": "Cartinhas da Esperança — X1 com voz",
    "grafo": {"nodes": nodes, "edges": edges},
    "referencias": {"produtos": {PROD: {"nome": "Cartinhas da Esperança", "preco_centavos": 1300}}, "funis": {}, "colunas": {}},
}
json.dump(saida, open("funis-prontos/funil-cartinhas-da-esperanca.json", "w"), ensure_ascii=False, indent=1)
print(len(nodes), "blocos,", len(edges), "ligações")
