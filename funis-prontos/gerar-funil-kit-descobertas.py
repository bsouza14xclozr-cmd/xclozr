"""Gera o funil humanizado do Kit Descobertas do Bebê (modelo: ENEM Bíblico X2 Atendimento Humanizado)."""
import json, datetime

IMG = "https://xclozr.vercel.app/funis/kit-descobertas/"
KIT = "6d1f3c2a-4b8e-4c1a-9d2e-0a1b2c3d4e01"   # Kit Descobertas do Bebê (0 a 12 meses) R$ 19,90
UP = "6d1f3c2a-4b8e-4c1a-9d2e-0a1b2c3d4e02"    # Kit Descobertas 1 a 2 Anos R$ 27,90
DOWN = "6d1f3c2a-4b8e-4c1a-9d2e-0a1b2c3d4e03"  # Kit Descobertas Essencial (0 a 6 meses) R$ 9,90
CHAVE, RECEBEDOR = "bsouza14@gmail.com", "Bruno de Souza Carvalho"

nodes, edges = [], []
def no(id, tipo, config, x, y, deletable=True):
    nodes.append({"id": id, "data": {"tipo": tipo, "config": config}, "type": "bloco",
                  "position": {"x": x, "y": y}, "deletable": deletable})
def liga(a, b, h="seguir"):
    edges.append({"id": f"e_{a}_{h}_{b}", "source": a, "target": b, "sourceHandle": h, "targetHandle": None})
def esp(s): return {"tipo": "espera", "segundos": s, "digitando": True}
def txt(t): return {"tipo": "texto", "texto": t}
def img(f, leg=""): return {"tipo": "imagem", "url": IMG + f, "legenda": leg}
def voz(t): return {"tipo": "voz", "texto": t}
def msg(id, itens, x, y): no(id, "mensagem", {"itens": itens}, x, y)
def pix(id, valor, nome, produto, x, y, esperar=15):
    no(id, "pix", {"texto": f"Aqui está o Pix de *{valor}* do {nome} 👇 É só copiar a chave e pagar no app do seu banco. Assim que cair, eu te mando tudo aqui mesmo 💛",
                   "modoPix": "chave", "botaoPix": False, "expiraMin": 1440, "produtoId": produto, "esperarMin": esperar,
                   "chaveWhatsApp": CHAVE, "nomeRecebedor": RECEBEDOR, "esperarComprovanteMin": 30}, x, y)
def cond_pendente(id, x, y):
    no(id, "condicao", {"logica": "todas", "regras": [{"tipo": "pix_pendente", "valor": "", "operador": "sim"}]}, x, y)

CONHECIMENTO = """PRODUTO: Kit Descobertas do Bebê (0 a 12 meses). Guia prático em PDF para mães, por R$ 19,90 no Pix. Chega num arquivo só, aqui no WhatsApp, logo depois do Pix: o kit + os 4 bônus (116 páginas no total). Dá para usar no celular ou imprimir.

O KIT (76 páginas, A4, colorido):
- 130 atividades de estimulação com o que a mãe já tem em casa, divididas em 5 faixas de idade com 26 atividades cada: 0 a 2 meses "Primeiros olhares"; 2 a 4 meses "Descobrindo as mãozinhas"; 4 a 6 meses "Rolando pelo mundo"; 6 a 9 meses "Sentado, curioso e a caminho"; 9 a 12 meses "Quase andando, quase falando".
- Cada atividade tem: a área que desenvolve (motor, motor fino, visual, auditivo, tátil, linguagem, cognitivo, socioemocional), materiais, duração e passo a passo curto.
- Exemplos: "Olho no olho", "Cartões de contraste", "De bruços no seu peito", "Segura o chocalho", "Rolar com ajuda", "Sentar em tripé", "Sons dos bichos", "Bolhas de sabão".
- Como usar: achar a faixa do bebê, fazer 1 atividade por dia, de poucos minutos, com ele acordado e tranquilo. Bebê prematuro usa a idade corrigida (o kit explica a conta).
- Regras de segurança, planejador semanal para imprimir e registro de descobertas.

OS 4 BÔNUS (vão de presente):
1. Guia da Mamãe Tranquila (12 págs.): 24 orientações acolhedoras sobre a saúde emocional da mãe no primeiro ano, em 4 capítulos, com sinais de alerta e onde buscar apoio. Valor de referência R$ 37.
2. Calendário de Vacinas 0 a 15 meses (9 págs.): o calendário do SUS (PNI) organizado por idade, com versão para marcar cada dose. Todas gratuitas no posto. Valor R$ 27.
3. Checklist do Enxoval Inteligente (9 págs.): 52 itens em 6 categorias, marcados como essencial, opcional ou dispensável, com quantidades. Valor R$ 27.
4. Manual de Marcos do Desenvolvimento (10 págs.): mês a mês, o que costuma aparecer em motor, linguagem, social e cognitivo, e quando conversar com o pediatra. Valor R$ 27.
Total dos bônus: R$ 118.

OUTROS PRODUTOS DA LINHA (só mencione se fizer sentido):
- Kit Descobertas 1 a 2 Anos (42 págs.): continuação com 60 atividades para o segundo ano, em 4 faixas de 15 atividades: 12 a 15 meses "Primeiros passos pelo mundo"; 15 a 18 meses "Eu consigo sozinho"; 18 a 21 meses "Faz de conta e frases curtinhas"; 21 a 24 meses "Quase dois anos de descobertas". Áreas: motor, motor fino, linguagem, cognitivo, autonomia, socioemocional. Exemplos: "Empurra e anda", "Torre de cinco", "Frases de duas palavras", "Cozinha de faz de conta", "Escova os dentes brincando". Tem planejador semanal. R$ 27,90, oferecido logo depois da compra do kit.
- Kit Descobertas Essencial (48 págs.): 78 atividades de 0 a 6 meses, nas 3 primeiras faixas do kit (0–2, 2–4 e 4–6 meses), com planejador semanal e sem os 4 bônus. R$ 9,90. Quem compra o Essencial pode depois levar o completo, que continua com as faixas de 6 a 9 e 9 a 12 meses e os bônus.

PAGAMENTO: só Pix, por isso a entrega é na hora. Não tem cartão nem boleto. Não é impresso e não vai pelo correio.

NÃO PROMETA: resultado garantido, "acelerar" ou "evitar atraso", diagnóstico, nem que substitui o pediatra. O kit é material educativo e de apoio. Qualquer dúvida de saúde, preocupação com o desenvolvimento, febre, vacina específica ou remédio: diga com carinho que quem pode avaliar é o pediatra ou o posto de saúde. Não sabemos sobre garantia e reembolso: diga que vai confirmar com a equipe."""

INSTRUCOES = """Você atende o Kit Descobertas do Bebê no WhatsApp: uma mãe falando com outra mãe, acolhedora, leve e paciente. Mensagens curtas, jeito de WhatsApp, emojis com moderação (💛🥰👶). Chame pelo nome quando souber.
Siga a ordem: acolher → conhecer (idade do bebê, o que a preocupa) → entender → recomendar → apresentar → convidar. Responda exatamente o que a mãe falou, sem repetir o discurso de vendas.
Antes de responder, veja em qual perfil ela está NA ÚLTIMA MENSAGEM:
1) CURIOSA (comenta, conta do bebê, ainda sem intenção de comprar): converse, valide o que ela sente, pergunte a idade do bebê ou o que ela gostaria de estimular. NÃO ofereça o Pix.
2) INTERESSADA (pergunta preço, como recebe, o que tem, se serve para a idade): responda com detalhes ligados ao que ela contou (ex.: cite a faixa e 2 atividades da idade do bebê dela). Pode terminar perguntando se ficou alguma dúvida, sem pedir o Pix em toda mensagem.
3) PRONTA PARA COMPRAR (diz que quer, pergunta como paga, pede o Pix): confirme em uma frase e diga que já vai mandar o Pix.
Regras: nunca termine duas mensagens seguidas oferecendo o Pix. Se ela disser que está sem dinheiro ou que vai pensar, acolha sem insistir; pode lembrar uma única vez que sai menos de R$ 0,07 por atividade, ou que existe a versão Essencial de 0 a 6 meses por R$ 9,90. Nunca dê orientação médica: para dúvidas de saúde, oriente com carinho a falar com o pediatra. Nunca diga que o kit garante resultado. Se não souber algo, diga que vai confirmar com a equipe."""

OBJECOES = [
    {"palavras": "impresso, físico, fisico, correio, entrega em casa, livro", "resposta": "É digital, em PDF 📄 Chega aqui no WhatsApp logo depois do Pix e você usa no celular ou imprime as páginas que quiser 🖨️"},
    {"palavras": "quantos meses, idade, recém-nascido, recem nascido, grávida, gravida, gestante, já tem 1 ano", "resposta": "Ele vai do nascimento aos 12 meses, dividido em 5 fases: 0–2, 2–4, 4–6, 6–9 e 9–12 meses 💛 Você abre na fase do seu bebê e já tem 26 atividades prontas pra ela. Grávida? Já chega preparada desde o primeiro dia 🥰"},
    {"palavras": "brinquedo, comprar material, materiais, precisa comprar", "resposta": "Não precisa comprar nada! As atividades usam o que você já tem em casa: pano, colher de pau, pote, espelho, sua voz e o chão da sala 😊"},
    {"palavras": "tempo, trabalho, não tenho tempo, nao tenho tempo, corrido", "resposta": "É pensado pra mãe cansada 😅 Uma atividade por dia, de poucos minutinhos, encaixada na troca de fralda, no banho ou depois da mamada. Já faz diferença 💛"},
    {"palavras": "prematuro, prematura", "resposta": "Serve sim 💛 O kit explica como usar a idade corrigida pra escolher a fase certa. E qualquer dúvida sobre o desenvolvimento dele, o pediatra é quem acompanha de perto, tá?"},
    {"palavras": "golpe, confiável, confiavel, seguro, verdade, medo", "resposta": "Pode ficar tranquila! A entrega é automática aqui mesmo, logo depois do Pix. Se acontecer qualquer problema, eu resolvo pessoalmente 💛"},
    {"palavras": "cartão, cartao, boleto, crédito, credito, parcelar", "resposta": "Por enquanto é só no Pix, e é por isso que chega na hora ⚡"},
    {"palavras": "quando chega, demora, prazo, quanto tempo chega", "resposta": "Chega na hora! Assim que o Pix cai, o kit e os 4 bônus vêm aqui no WhatsApp ⚡"},
    {"palavras": "bônus, bonus, vacina, enxoval, marcos", "resposta": "Vão 4 bônus de presente 🎁 Guia da Mamãe Tranquila, Calendário de Vacinas de 0 a 15 meses (o do SUS, organizado), Checklist do Enxoval Inteligente e Manual de Marcos do Desenvolvimento 💛"},
]

def objecoes(esperar):
    return {"iaLigada": True, "objecoes": OBJECOES, "msgReacao": "🥰💛 Ficou alguma dúvida sobre o kit?", "esperarMin": esperar,
            "naoEntendeu": "Entendi! 💛 Ficou com alguma dúvida? Pode me perguntar o que quiser sobre o kit 😊",
            "iaInstrucoes": INSTRUCOES, "iaConhecimento": CONHECIMENTO,
            "palavrasCompra": "quero, sim, pode, pix, bora, manda, gera, como pago, como faço, vou querer, aceito, claro, ok, quero sim"}

# ---------- abertura ----------
no("inicio", "inicio", {"atendenteIA": False}, 0, 200, False)
msg("boas_vindas", [esp(6), txt("Oi, {nome}! Tudo bem? 💛\nQue bom que você me chamou!")], 280, 200)
OPCOES = ["Ainda estou grávida", "0 a 3 meses", "4 a 6 meses", "7 a 12 meses"]
no("menu_idade", "menu", {"texto": "Me conta uma coisinha: quantos meses tem o seu bebê? Assim eu te mostro as atividades certinhas pra fase dele 😊",
                          "opcoes": OPCOES, "esperarMin": 10, "msgInvalida": ""}, 560, 200)
no("menu_lembrete", "menu", {"texto": "Oi, {nome}! Ainda está por aí? 😊 Me fala a idade do seu bebê que eu te mostro tudinho 👇",
                             "opcoes": OPCOES, "esperarMin": 180, "msgInvalida": ""}, 560, 560)
liga("inicio", "boas_vindas"); liga("boas_vindas", "menu_idade"); liga("menu_idade", "menu_lembrete", "sem_resposta")
FASES = [
    ("fase_gravida", "Que lindo! 🥰 Parabéns!\nChegar preparada faz toda diferença: desde os primeiros dias você já vai saber o que fazer com ele nos momentos acordado."),
    ("fase_0_3", "Ahh, fase dos primeiros olhares e sorrisos 🥹\nNessa idade, poucos minutinhos de olho no olho, conversa e de bruços no seu peito já estimulam muito."),
    ("fase_4_6", "Fase de rolar e descobrir as mãozinhas 🙌\nÉ quando ele começa a pegar tudo e quer explorar o mundo, e dá pra aproveitar demais!"),
    ("fase_7_12", "Fase de sentar, engatinhar e querer pegar tudo 😄\nAgora ele aprende muito brincando de esconde, empilhar e imitar você."),
]
for i, (fid, t) in enumerate(FASES):
    msg(fid, [esp(4), txt(t)], 900, -100 + i * 160)
    liga("menu_idade", fid, f"opcao_{i}"); liga("menu_lembrete", fid, f"opcao_{i}"); liga(fid, "demonstracao")

# ---------- apresentação com mockups ----------
msg("demonstracao", [
    esp(4), txt("Deixa eu te mostrar o que eu preparei pra vocês 💛"),
    esp(2), img("01-capa.jpg", "Esse é o Kit Descobertas do Bebê 👶"),
    esp(5), txt("São *130 atividades* de estimulação, do nascimento aos 12 meses, divididas em 5 fases:\n\n🌱 0 a 2 meses: primeiros olhares\n🙌 2 a 4 meses: descobrindo as mãozinhas\n🔄 4 a 6 meses: rolando pelo mundo\n🧸 6 a 9 meses: sentado, curioso e a caminho\n👣 9 a 12 meses: quase andando, quase falando"),
    esp(4), img("03-mae-e-bebe.jpg", "Uma atividade por dia, poucos minutinhos, no chão da sua casa 🥰"),
    esp(5), txt("Cada atividade mostra o que ela desenvolve (motor, linguagem, visão, tato, vínculo…), os materiais e o passo a passo bem simples.\n\nE é tudo com o que você já tem em casa: pano, pote, colher de pau, espelho e a sua voz 💛"),
    esp(3), img("04-por-dentro.jpg", "Olha como é por dentro 👆 Dá pra usar no celular ou imprimir"),
], 1240, 200)

msg("oferta", [
    esp(4), voz("[warmly] Olha, eu fiz esse kit pensando em mãe de verdade, sabe? Aquela que tá cansada, que dorme pouco... e que mesmo assim quer fazer o melhor pelo bebê. [softly] Não precisa de brinquedo caro, nem de horas livres. São poucos minutinhos por dia, com coisas que você já tem em casa, e cada atividade explica direitinho o que ela estimula. [excited] E ainda vai com quatro bônus de presente pra você!"),
    esp(4), txt("🎁 *Os 4 bônus que vão junto:*\n\n1️⃣ Guia da Mamãe Tranquila (~R$37~)\n2️⃣ Calendário de Vacinas de 0 a 15 meses (~R$27~)\n3️⃣ Checklist do Enxoval Inteligente (~R$27~)\n4️⃣ Manual de Marcos do Desenvolvimento (~R$27~)"),
    esp(3), img("02-kit-completo.jpg", "O kit completo + os 4 bônus 😍"),
    esp(4), txt("Só os bônus valem R$118, e vão de presente.\nO kit completo com tudo isso sai por *R$19,90* 🎉\n\nÉ digital, em PDF, e chega aqui no WhatsApp logo depois do Pix."),
    esp(3), txt("Se fizer sentido pra você, posso te explicar como receber 😊"),
], 1580, 200)
liga("demonstracao", "oferta")
no("objecoes", "objecoes", objecoes(120), 1920, -300)
liga("oferta", "objecoes")

# ---------- reengajamento e downsell ----------
msg("reengaja", [txt("{nome}, imagina daqui a uns meses olhar o registro e ver tudo o que ele aprendeu com você 🥹 Ainda quer o kit? Se quiser, me fala *SIM* que eu te mando o Pix 💛")], 1920, 500)
liga("objecoes", "reengaja", "sem_resposta")
no("objecoes_2", "objecoes", objecoes(600), 2260, 500)
liga("reengaja", "objecoes_2"); liga("objecoes_2", "pix", "comprar")
no("downsell", "downsell", {"produtoId": DOWN, "palavrasSim": "sim, quero, manda, bora, pode, aceito, claro, ok", "esperarMin": 240,
    "texto": "{nome}, sei que nem sempre é o momento de investir, e tá tudo bem 💛\n\nPor isso eu separei uma versão mais simples: o *Kit Essencial*, com as 78 atividades de 0 a 6 meses (sem os bônus), por *R$9,90*.\n\nQuer? É só responder *SIM* que eu te mando o Pix 😊"}, 2600, 500)
liga("objecoes_2", "downsell", "sem_resposta")
msg("despedida", [txt("Tudo bem, {nome}! Fica à vontade pra me chamar quando quiser 💛 Um cheirinho no seu bebê 🥰")], 2940, 700)
liga("downsell", "despedida", "recusou"); liga("downsell", "despedida", "sem_resposta")
pix("pix_down", "R$9,90", "Kit Essencial", DOWN, 2940, 400)
liga("downsell", "pix_down", "aceitou")
no("marca_essencial", "acao", {"acoes": [{"tipo": "etiqueta_add", "valor": "comprou-kit-essencial"}, {"tipo": "etiqueta_remover", "valor": "pix-pendente"}]}, 3280, 400)
no("entrega_down", "entregar", {"texto": "Pagamento confirmado! 💛 Aqui está o seu *Kit Descobertas Essencial* 👇 Comece pela fase do seu bebê!", "produtoId": DOWN}, 3620, 400)
liga("pix_down", "marca_essencial", "pagou"); liga("marca_essencial", "entrega_down")
msg("lembrete_down", [txt("Seu Pix de R$9,90 ainda está aqui em cima, tá? 😉 Qualquer dúvida, me chama 💛")], 3280, 600)
liga("pix_down", "lembrete_down", "nao_pagou")
# upgrade para o completo (dentro da janela de 24h)
no("espera_upgrade", "esperar", {"unidade": "horas", "quantidade": 20, "cancelaSeResponder": False}, 3960, 400)
liga("entrega_down", "espera_upgrade")
no("upgrade", "upsell", {"produtoId": KIT, "palavrasSim": "sim, quero, manda, bora, pode, gera, aceito, claro, ok", "esperarMin": 240,
    "texto": "Oi, {nome}! Já deu pra dar uma olhadinha no Essencial? 🥰\n\nQuando quiser seguir até o 1º aninho, o *Kit completo* tem as 130 atividades (0 a 12 meses) + os 4 bônus: Mamãe Tranquila, Vacinas, Enxoval e Marcos 🎁\n\nSai por *R$19,90*. Quer? É só responder *SIM* 💛"}, 4300, 400)
liga("espera_upgrade", "upgrade"); liga("upgrade", "pix", "aceitou")

# ---------- compra principal ----------
liga("objecoes", "pix", "comprar")
pix("pix", "R$19,90", "Kit Descobertas do Bebê", KIT, 2260, -300)
no("marca_comprador", "acao", {"acoes": [{"tipo": "etiqueta_add", "valor": "comprou-kit-descobertas"}, {"tipo": "etiqueta_remover", "valor": "pix-pendente"}]}, 2600, -300)
no("entrega", "entregar", {"texto": "Pagamento confirmado! 💛 Obrigada, {nome}! Aqui está o seu *Kit Descobertas do Bebê* com os 4 bônus 👇", "produtoId": KIT}, 2940, -300)
liga("pix", "marca_comprador", "pagou"); liga("marca_comprador", "entrega")
msg("agradecimento", [esp(4), voz("[warmly] Oi! Passando rapidinho só pra te agradecer, de coração. [excited] Seu kit já tá aí em cima, com os quatro bônus. Uma dica: abre direto na fase do seu bebê e escolhe uma atividade só pra hoje, tá? Faz quando ele estiver acordadinho e tranquilo, depois de mamar. [softly] E anota no registro de descobertas... daqui a uns meses você vai amar ver tudo que ele aprendeu com você.")], 3280, -300)
liga("entrega", "agradecimento")
no("espera_upsell", "esperar", {"unidade": "minutos", "quantidade": 1, "cancelaSeResponder": False}, 3620, -300)
liga("agradecimento", "espera_upsell")
msg("upsell_audio", [esp(3), voz("[warmly] Ah, e antes de você ir... deixa eu te contar uma coisa. O primeiro aninho passa voando, né? [laughs softly] E depois dele vem uma fase linda: ele começa a andar, a falar as primeiras palavrinhas, a querer fazer tudo sozinho. Por isso eu preparei o Kit Descobertas de um a dois anos, com sessenta atividades pra essa fase, no mesmo jeitinho desse. [excited] Pra quem levou o kit hoje, ele sai por vinte e sete e noventa. Se quiser já deixar guardado, é só me responder sim aqui embaixo, tá?")], 3960, -300)
liga("espera_upsell", "upsell_audio")
no("upsell", "upsell", {"produtoId": UP, "palavrasSim": "sim, quero, manda, bora, pode, gera, aceito, claro, ok", "esperarMin": 30,
    "texto": "👣 *Kit Descobertas 1 a 2 Anos*\n60 atividades para o segundo ano, em 4 fases (12–15, 15–18, 18–21 e 21–24 meses): andar, falar, imaginar e fazer sozinho, no mesmo formato do kit.\n\nSó hoje, pra quem levou o kit: *R$27,90*\n\nQuer que eu gere o Pix? É só responder *SIM* 😉"}, 4300, -300)
liga("upsell_audio", "upsell")
pix("pix_upsell", "R$27,90", "Kit Descobertas 1 a 2 Anos", UP, 4300, -560, esperar=30)
no("entrega_upsell", "entregar", {"texto": "Pagamento confirmado! 💛 Aqui está o seu *Kit Descobertas 1 a 2 Anos* 👇 Guarde pra quando ele fizer 1 aninho 🎂", "produtoId": UP}, 4640, -560)
msg("lembrete_upsell", [txt("Seu Pix do Kit 1 a 2 Anos ainda está aqui em cima, tá? 😉 Se não for o momento, sem problema nenhum, aproveite o kit! 💛")], 4640, -380)
liga("upsell", "pix_upsell", "aceitou"); liga("pix_upsell", "entrega_upsell", "pagou"); liga("pix_upsell", "lembrete_upsell", "nao_pagou")
msg("fechamento", [txt("Qualquer dúvida com as atividades, é só me chamar aqui! Aproveita cada descoberta 💛👶")], 4640, -200)
liga("upsell", "fechamento", "recusou"); liga("upsell", "fechamento", "sem_resposta"); liga("entrega_upsell", "fechamento")
no("espera_posvenda", "esperar", {"unidade": "horas", "quantidade": 20, "cancelaSeResponder": False}, 4980, -200)
msg("posvenda", [txt("{nome}, conseguiu fazer a primeira atividade com o bebê? 🥰 Me conta qual foi e como ele reagiu!"), esp(3),
                 txt("Se puder, manda uma foto ou um vídeo aqui 📸 Vou amar ver! E, com a sua permissão, mostro pra outras mamães que estão conhecendo o kit 💛")], 5320, -200)
liga("fechamento", "espera_posvenda"); liga("espera_posvenda", "posvenda")

# ---------- recuperação do Pix ----------
no("marca_pendente", "acao", {"acoes": [{"tipo": "etiqueta_add", "valor": "pix-pendente"}]}, 2600, 100)
liga("pix", "marca_pendente", "nao_pagou")
msg("rec_15min", [esp(3), voz("[warmly] Oi, tudo bem? Vi que o seu Pix ficou aqui pendente... [softly] Às vezes a gente se distrai com o bebê, né? Normal! Ele continua aqui em cima, é só copiar a chave e pagar no app do banco. Assim que cair, eu te mando o kit e os bônus na hora, tá bom?")], 2940, 100)
no("espera_2h", "esperar", {"unidade": "minutos", "quantidade": 105, "cancelaSeResponder": False}, 3280, 100)
cond_pendente("cond_2h", 3620, 100)
msg("rec_2h", [esp(3), voz("[warmly] Oi de novo! Só passando pra lembrar do seu kit, tá? São cento e trinta atividades pra fazer com o seu bebê, mais os quatro bônus... [softly] tudo por dezenove e noventa. Se tiver ficado alguma dúvida, me pergunta aqui que eu te ajudo.")], 3960, 100)
no("espera_20h", "esperar", {"unidade": "horas", "quantidade": 20, "cancelaSeResponder": False}, 4300, 100)
cond_pendente("cond_20h", 4640, 100)
liga("marca_pendente", "rec_15min"); liga("rec_15min", "espera_2h"); liga("espera_2h", "cond_2h"); liga("cond_2h", "rec_2h", "sim")
liga("rec_2h", "espera_20h"); liga("espera_20h", "cond_20h"); liga("cond_20h", "downsell", "sim")
msg("expirou", [txt("{nome}, seu Pix expirou ⏳ Se ainda quiser o kit, é só me mandar *QUERO* que eu gero um novo na hora 💛")], 2600, 280)
liga("pix", "expirou", "expirou")

arq = {"formato": "xclozr-funil", "versao": 1, "exportado_em": datetime.datetime.utcnow().isoformat() + "Z",
       "nome": "Kit Descobertas do Bebê — Atendimento Humanizado",
       "grafo": {"nodes": nodes, "edges": edges},
       "referencias": {"produtos": {KIT: {"nome": "Kit Descobertas do Bebê", "preco_centavos": 1990},
                                    UP: {"nome": "Kit Descobertas 1 a 2 Anos", "preco_centavos": 2790},
                                    DOWN: {"nome": "Kit Descobertas Essencial (0 a 6 meses)", "preco_centavos": 990}},
                       "funis": {}, "colunas": {}}}

# validação básica
ids = {n["id"] for n in nodes}
assert len(ids) == len(nodes), "id repetido"
assert sum(n["data"]["tipo"] == "inicio" for n in nodes) == 1
for e in edges: assert e["source"] in ids and e["target"] in ids, e
alc, fila = set(), ["inicio"]
while fila:
    x = fila.pop()
    if x in alc: continue
    alc.add(x); fila += [e["target"] for e in edges if e["source"] == x]
soltos = ids - alc
assert not soltos, soltos
json.dump(arq, open("funis-prontos/funil-kit-descobertas-do-bebe.json", "w"), ensure_ascii=False, indent=2)
print(len(nodes), "blocos,", len(edges), "setas")
