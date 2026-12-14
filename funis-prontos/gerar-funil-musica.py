"""Gera o funil da Música Personalizada (R$ 13,90 ou 2 por R$ 20).

Fluxo: boas-vindas → amostra → 1 ou 2 músicas (2 = as 2 versões do mesmo clique no Suno) → perguntas (pra quem, quem é/ocasião, ritmo, voz, história)
→ Pix → Integração (função "musica" cria o pedido e a IA escreve a letra) → aviso "produzindo".
A entrega do áudio é feita pela função "musica" quando o script do Tampermonkey termina no Suno.

Uso: python3 gerar-funil-musica.py <ID_PRODUTO_1> <ID_PRODUTO_2> <SEGREDO_MUSICA> <URL_AMOSTRA>
"""
import json, sys, datetime

P1, P2, SEGREDO, AMOSTRA = sys.argv[1:5]
API = f"https://hwfhrjvzanmsvxxdyifh.supabase.co/functions/v1/musica?k={SEGREDO}&acao=pedido"
CHAVE, RECEBEDOR = "bsouza14@gmail.com", "Bruno de Souza Carvalho"

nodes, edges = [], []
def no(id, tipo, config, x, y, deletable=True):
    nodes.append({"id": id, "data": {"tipo": tipo, "config": config}, "type": "bloco", "position": {"x": x, "y": y}, "deletable": deletable})
def liga(a, b, h="seguir"):
    edges.append({"id": f"e_{a}_{h}_{b}", "source": a, "target": b, "sourceHandle": h, "targetHandle": None})
def esp(s): return {"tipo": "espera", "segundos": s, "digitando": True}
def txt(t): return {"tipo": "texto", "texto": t}
def msg(id, itens, x, y): no(id, "mensagem", {"itens": itens}, x, y)
def pergunta(id, texto, campo, x, y, espera=720):
    no(id, "pergunta", {"texto": texto, "tipoResposta": "texto", "salvarEm": campo, "esperarMin": espera,
                        "msgInvalida": "Não entendi 😅 Pode me responder de novo?", "tentativas": 2}, x, y)
def acao(id, acoes, x, y): no(id, "acao", {"acoes": acoes}, x, y)
def pix(id, valor, nome, produto, x, y):
    no(id, "pix", {"texto": f"Perfeito! 🎶 Aqui está o Pix de *{valor}* ({nome}) 👇\nÉ só pagar no app do seu banco. Assim que cair, nosso estúdio já começa a produzir e a música chega aqui em poucos minutos!",
                   "modoPix": "chave", "botaoPix": False, "expiraMin": 1440, "produtoId": produto, "esperarMin": 15,
                   "chaveWhatsApp": CHAVE, "nomeRecebedor": RECEBEDOR, "esperarComprovanteMin": 30}, x, y)

# ---------- abertura ----------
no("inicio", "inicio", {"atendenteIA": False}, 0, 300, False)
msg("boas_vindas", [
    esp(4), txt("Oi, {nome}! Tudo bem? 🎶\nQue bom que você chamou!"),
    esp(5), txt("Aqui a gente cria uma *música profissional e exclusiva* com o nome e a história de quem você ama ❤️\n\nVocê me conta a história, escolhe o ritmo, e a música fica pronta em *poucos minutos*, direto aqui no seu WhatsApp."),
    esp(3), txt("Olha um exemplo que fizemos pra uma mãe que fez 60 anos 👇"),
    esp(2), {"tipo": "audio", "url": AMOSTRA},
], 280, 300)
no("menu_qtd", "menu", {"texto": "💛 *Valores:*\n🎵 1 música: *R$ 13,90*\n🎵🎵 2 músicas: *R$ 20,00* (2 versões diferentes, com arranjos e vozes diferentes)\n\nQuantas você quer?",
                        "opcoes": ["1 música (R$ 13,90)", "2 músicas (R$ 20,00)"], "esperarMin": 30,
                        "msgInvalida": "Me responde só com *1* ou *2* 😊"}, 620, 300)
no("menu_qtd_lembrete", "menu", {"texto": "Oi, {nome}! Ainda tá por aí? 😊 Imagina a reação de quem vai ganhar essa música… 🥹\n\nQuer *1* música (R$ 13,90) ou *2* (R$ 20,00)?",
                                 "opcoes": ["1 música (R$ 13,90)", "2 músicas (R$ 20,00)"], "esperarMin": 600, "msgInvalida": "Me responde só com *1* ou *2* 😊"}, 620, 700)
liga("inicio", "boas_vindas"); liga("boas_vindas", "menu_qtd"); liga("menu_qtd", "menu_qtd_lembrete", "sem_resposta")
acao("qtd_1", [{"tipo": "campo_definir", "valor": "qtd", "valor2": "1"}], 960, 200)
acao("qtd_2", [{"tipo": "campo_definir", "valor": "qtd", "valor2": "2"}], 960, 420)
for m in ("menu_qtd", "menu_qtd_lembrete"):
    liga(m, "qtd_1", "opcao_0"); liga(m, "qtd_2", "opcao_1")

# ---------- perguntas (música 1 e música 2) ----------
def perguntas(n, x0, y, entrada_de, saida_para):
    p = f"m{n}_"
    pra_quem = "Pra quem é a música?" if n == 1 else "Pra quem é a *2ª música*?"
    ids = [f"{p}para", f"{p}quem", f"{p}estilo", f"{p}voz", f"{p}historia"]
    if n == 2:
        msg(f"{p}intro", [esp(3), txt("Agora vamos pra *2ª música* 🎵🎵")], x0 - 340, y)
        liga(entrada_de[0], f"{p}intro", entrada_de[1]); entrada_de = (f"{p}intro", "seguir")
    pergunta(ids[0], f"{pra_quem} Me fala o *nome* da pessoa 💛", ids[0], x0, y)
    pergunta(ids[1], "Que lindo! E quem é *{" + ids[0] + "}* pra você, e qual a ocasião? 🥰\n(ex.: minha mãe, aniversário de 60 anos · meu marido, bodas de 10 anos)", ids[1], x0 + 340, y)
    pergunta(ids[2], "Qual *ritmo* você quer? 🎸\nEx.: sertanejo, gospel, pagode, pop romântico, forró, MPB, rock…", ids[2], x0 + 680, y)
    pergunta(ids[3], "Prefere *voz masculina* ou *feminina*? 🎤", ids[3], x0 + 1020, y)
    pergunta(ids[4], "Agora a parte mais importante ❤️\nMe conta um pouco da história: apelidos, momentos marcantes, o que essa pessoa gosta, uma frase especial…\n\nPode escrever ou mandar *áudio* 🎙️ Quanto mais detalhes, mais emocionante fica!", ids[4], x0 + 1360, y)
    liga(entrada_de[0], ids[0], entrada_de[1])
    for a, b in zip(ids, ids[1:]): liga(a, b, "respondeu")
    liga(ids[4], saida_para, "respondeu")
    return ids

perguntas(1, 1300, 300, ("qtd_1", "seguir"), "cond_qtd")
liga("qtd_2", "m1_para")
no("cond_qtd", "condicao", {"logica": "todas", "regras": [{"tipo": "campo", "operador": "igual", "valor": "qtd", "valor2": "2"}]}, 3000, 300)
liga("cond_qtd", "pix_2", "sim")  # 2 músicas = as 2 versões que o Suno gera no mesmo clique

# ---------- Pix ----------
pix("pix_1", "R$ 13,90", "1 música personalizada", P1, 3340, 600)
pix("pix_2", "R$ 20,00", "2 músicas personalizadas", P2, 5400, 0)
liga("cond_qtd", "pix_1", "nao")

# ---------- pagou → cria o pedido ----------
acao("marca_comprador", [{"tipo": "etiqueta_add", "valor": "comprou-musica"}, {"tipo": "etiqueta_remover", "valor": "pix-pendente"}], 5740, 300)
no("criar_pedido", "integracao", {"metodo": "POST", "url": API, "headers": "", "corpo": '{"telefone": "{telefone}"}', "salvarEm": "musica_pedido"}, 6080, 300)
msg("produzindo", [
    esp(3), txt("✅ Pagamento confirmado! Muito obrigado, {nome}! 💛"),
    esp(4), txt("Nosso estúdio já está compondo a letra e produzindo a sua música 🎙️🎶\nEm poucos minutos ela chega aqui. Pode deixar o WhatsApp aberto!"),
], 6420, 300)
acao("avisar_erro", [{"tipo": "notificar", "valor": "⚠️ Música: o pedido do {telefone} não entrou na fila (Integração com erro). Confira o painel."}], 6420, 520)
msg("produzindo_erro", [esp(3), txt("✅ Pagamento confirmado! Muito obrigado, {nome}! 💛\nSua música já está com a nossa equipe e chega aqui em breve 🎶")], 6760, 520)
for p in ("pix_1", "pix_2"): liga(p, "marca_comprador", "pagou")
liga("marca_comprador", "criar_pedido"); liga("criar_pedido", "produzindo", "sucesso")
liga("criar_pedido", "avisar_erro", "erro"); liga("avisar_erro", "produzindo_erro")

# ---------- não pagou / expirou ----------
acao("marca_pendente", [{"tipo": "etiqueta_add", "valor": "pix-pendente"}], 5740, 800)
msg("rec_pix", [txt("{nome}, seu Pix ainda está aqui em cima 👆 Assim que pagar, a gente já começa a produzir a música pra *{m1_para}* 🎶")], 6080, 800)
no("espera_rec", "esperar", {"unidade": "horas", "quantidade": 3, "cancelaSeResponder": True}, 6420, 800)
no("cond_rec", "condicao", {"logica": "todas", "regras": [{"tipo": "pix_pendente", "valor": "", "operador": "sim"}]}, 6760, 800)
msg("rec_pix_2", [txt("Oi, {nome}! 🥹 Já imaginou a reação de *{m1_para}* ouvindo uma música feita só pra ela(e)? Seu Pix continua aqui em cima. Qualquer dúvida, me chama!")], 7100, 800)
for p in ("pix_1", "pix_2"): liga(p, "marca_pendente", "nao_pagou")
liga("marca_pendente", "rec_pix"); liga("rec_pix", "espera_rec"); liga("espera_rec", "cond_rec"); liga("cond_rec", "rec_pix_2", "sim")
msg("expirou", [txt("{nome}, seu Pix expirou ⏳ Se ainda quiser a música, me manda *QUERO* que eu gero um novo na hora 💛")], 5740, 1000)
for p in ("pix_1", "pix_2"): liga(p, "expirou", "expirou")

grafo = {"nodes": nodes, "edges": edges}
ids = {n["id"] for n in nodes}
assert len(ids) == len(nodes), "id repetido"
for e in edges: assert e["source"] in ids and e["target"] in ids, e
alc, fila = set(), ["inicio"]
while fila:
    x = fila.pop()
    if x in alc: continue
    alc.add(x); fila += [e["target"] for e in edges if e["source"] == x]
assert ids == alc, f"blocos soltos: {ids - alc}"

arq = {"formato": "xclozr-funil", "versao": 1, "exportado_em": datetime.datetime.now(datetime.timezone.utc).isoformat(),
       "nome": "Música Personalizada — R$ 13,90 ou 2 por R$ 20", "grafo": grafo,
       "referencias": {"produtos": {P1: {"nome": "Música Personalizada", "preco_centavos": 1390},
                                    P2: {"nome": "2 Músicas Personalizadas", "preco_centavos": 2000}}, "funis": {}, "colunas": {}}}
print(json.dumps(arq, ensure_ascii=False))
