// ==UserScript==
// @name         XClozr – Músicas no Suno (fila automática)
// @namespace    xclozr-suno
// @version      0.3.1
// @description  Pega os pedidos de música do XClozr, gera no Suno, baixa o MP3 oficial (1 download por versão entregue) e devolve para o robô entregar no WhatsApp.
// @match        https://suno.com/create*
// @run-at       document-start
// @grant        none
// @updateURL    https://xclozr.vercel.app/suno-auto.user.js
// @downloadURL  https://xclozr.vercel.app/suno-auto.user.js
// ==/UserScript==

(function () {
  'use strict';

  const API = 'https://hwfhrjvzanmsvxxdyifh.supabase.co/functions/v1/musica';
  const INTERVALO_FILA_MS = 20000;
  const LS = { chave: 'xclozr_musica_chave', ligado: 'xclozr_musica_ligado' };

  /* ------------------------------------------------------------- */
  /* Captura a resposta do Create (IDs das músicas)                 */
  /* ------------------------------------------------------------- */
  let aguardandoGeracao = null;
  const aguardandoMp3 = {};      // id da música → resolve(link do MP3)
  let bloquearArquivo = false;   // enquanto o script baixa, não deixa o Chrome salvar/abrir o arquivo

  // O Suno, depois de preparar o MP3, manda o navegador baixar o arquivo. O script só precisa do link:
  // bloqueia o "salvar arquivo" no PC durante o download feito pelo script.
  const ehArquivoSuno = (u) => /suno-data-uploads|amazonaws\.com|^blob:/i.test(String(u || ''));
  const cliqueOriginal = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (bloquearArquivo && ehArquivoSuno(this.href)) return;
    return cliqueOriginal.apply(this, arguments);
  };
  document.addEventListener('click', (e) => {
    const a = e.target && e.target.closest ? e.target.closest('a') : null;
    if (bloquearArquivo && a && ehArquivoSuno(a.href)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  const abrirOriginal = window.open;
  window.open = function (u) {
    if (bloquearArquivo && ehArquivoSuno(u)) return null;
    return abrirOriginal.apply(this, arguments);
  };
  const fetchOriginal = window.fetch;
  window.fetch = async function (...args) {
    const resp = await fetchOriginal.apply(this, args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
      if (url.includes('/api/generate/v2-web') && aguardandoGeracao) {
        resp.clone().json().then((j) => {
          const r = aguardandoGeracao; aguardandoGeracao = null;
          r(j && j.clips ? j.clips : null);
        }).catch(() => {});
      }
      const m = url.match(/\/download\/clip\/([0-9a-f-]{36})/);
      if (m) {
        resp.clone().json().then((j) => {
          if (j && j.download_url && aguardandoMp3[m[1]]) { aguardandoMp3[m[1]](j.download_url); delete aguardandoMp3[m[1]]; }
        }).catch(() => {});
      }
    } catch (e) { /* ignora */ }
    return resp;
  };

  /* ------------------------------------------------------------- */
  /* Utilidades                                                     */
  /* ------------------------------------------------------------- */
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
  const chave = () => localStorage.getItem(LS.chave) || '';

  async function api(acao, corpo) {
    const r = await fetchOriginal(`${API}?k=${encodeURIComponent(chave())}&acao=${acao}`, corpo
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) }
      : {});
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erro || ('XClozr ' + r.status));
    return j;
  }

  async function esperarElemento(seletor, timeout = 20000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const el = document.querySelector(seletor);
      if (el) return el;
      await esperar(300);
    }
    throw new Error('Não achei na página: ' + seletor);
  }

  function setValorNativo(el, valor) {
    const proto = Object.getPrototypeOf(el);
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, valor);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function setLetra(texto) {
    const div = document.querySelector('[aria-label="Lyrics editor"]');
    if (!div || !div.__lexicalEditor) throw new Error('Editor de letra não encontrado (abra a aba Advanced).');
    const ed = div.__lexicalEditor;
    const paragrafo = (t) => ({
      children: t ? [{ detail: 0, format: 0, mode: 'normal', style: '', text: t, type: 'text', version: 1 }] : [],
      direction: 'ltr', format: '', indent: 0, type: 'paragraph', version: 1, textFormat: 0, textStyle: ''
    });
    const estado = { root: { children: texto.split('\n').map(paragrafo), direction: 'ltr', format: '', indent: 0, type: 'root', version: 1 } };
    ed.setEditorState(ed.parseEditorState(JSON.stringify(estado)));
  }

  const temCaptcha = () => !!document.querySelector('iframe[src*="hcaptcha"], iframe[title*="hCaptcha" i]');

  function bip(freq = 880) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator(); o.frequency.value = freq; o.connect(ctx.destination);
      o.start(); setTimeout(() => { o.stop(); ctx.close(); }, 400);
    } catch (e) {}
  }

  async function statusClip(id) {
    const r = await fetchOriginal('/a/api/clip/' + id, { credentials: 'include' });
    if (!r.ok) throw new Error('Erro ao consultar música no Suno (' + r.status + ')');
    return r.json();
  }

  function linkAudio(clip) {
    if (clip.audio_url && !clip.audio_url.includes('/forbidden')) return clip.audio_url;
    const m = (clip.media_urls || [])[0];
    return m ? m.url : '';
  }

  function clicar(el) {
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup'].forEach((t) => el.dispatchEvent(new MouseEvent(t, { bubbles: true })));
    el.click();
  }
  async function esperarAte(fn, timeout, erro) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) { const v = fn(); if (v) return v; await esperar(300); }
    throw new Error(erro);
  }

  /** Download oficial do Suno em MP3 (Unlock & Download): gasta 1 download do plano por música. */
  async function baixarMp3Oficial(id, log) {
    bloquearArquivo = true;
    try {
      const linha = await esperarAte(() => { const a = document.querySelector(`a[href="/song/${id}"]`); return a && a.closest('.clip-row'); }, 20000, 'Música não apareceu na lista do Suno');
      const mais = linha.querySelector('button[aria-label="More options"]');
      if (!mais) throw new Error('Botão de opções da música não encontrado');
      clicar(mais);
      const itemDownload = await esperarAte(() => [...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent.trim() === 'Download'), 5000, 'Menu Download não abriu');
      clicar(itemDownload);
      // Dependendo da tela, "Download" abre a janela direto ou um submenu (M4A / MP3 / WAV…) que leva à janela
      let janela = await esperarAte(() => document.querySelector('[role="dialog"]'), 2000, '').catch(() => null);
      if (!janela) {
        itemDownload.dispatchEvent(new MouseEvent('pointerenter', { bubbles: true }));
        itemDownload.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
        itemDownload.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        const opcaoMp3 = await esperarAte(() => [...document.querySelectorAll('[role="menuitem"], [role="menu"] button, [data-radix-popper-content-wrapper] *')]
          .find((e) => e.textContent.trim() === 'MP3' && !e.closest('[role="dialog"]')), 5000, 'Opção MP3 do menu não apareceu');
        clicar(opcaoMp3.closest('[role="menuitem"]') || opcaoMp3);
        janela = await esperarAte(() => document.querySelector('[role="dialog"]'), 8000, 'Janela de download não abriu');
      }
      const mp3 = await esperarAte(() => [...janela.querySelectorAll('button')].find((b) => b.textContent.trim() === 'MP3'), 5000, 'Opção MP3 não encontrada');
      if (!mp3.querySelector('svg')) { mp3.click(); await esperar(400); } // clicar de novo desmarca
      const link = new Promise((resolve) => { aguardandoMp3[id] = resolve; });
      const botao = await esperarAte(() => [...janela.querySelectorAll('button')].find((b) => /^(Unlock & )?Download$/.test(b.textContent.trim()) && !b.disabled), 5000, 'Botão Download desativado (acabaram os downloads do plano?)');
      log('⬇️ Baixando MP3 oficial (' + botao.textContent.trim() + ')…');
      botao.click();
      const url = await Promise.race([link, esperar(90000).then(() => null)]);
      if (!url) throw new Error('O Suno não liberou o MP3 em 90s (downloads do plano?)');
      return url;
    } finally {
      delete aguardandoMp3[id];
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
      setTimeout(() => { bloquearArquivo = false; }, 4000);
    }
  }

  /* ------------------------------------------------------------- */
  /* Gera uma música no Suno                                        */
  /* ------------------------------------------------------------- */
  async function gerarMusica({ letra, estilo, titulo }, log) {
    if (!location.pathname.startsWith('/create')) throw new Error('Abra a página suno.com/create');
    const abaAdv = [...document.querySelectorAll('[role="tab"], button')].find((b) => b.textContent.trim() === 'Advanced');
    if (abaAdv && abaAdv.getAttribute('aria-selected') !== 'true') { abaAdv.click(); await esperar(800); }

    await esperarElemento('[aria-label="Lyrics editor"]');
    log('Preenchendo letra, estilo e título…');
    setLetra(letra);
    setValorNativo(await esperarElemento('textarea[aria-label="Styles"]'), estilo || '');
    setValorNativo(await esperarElemento('input[placeholder="Song Title (Optional)"]'), titulo || '');
    await esperar(1000);

    const botao = await esperarElemento('button[aria-label="Create song"]');
    if (botao.disabled) throw new Error('Botão Create desativado (sem créditos?)');

    const respostaCreate = new Promise((resolve) => { aguardandoGeracao = resolve; });
    log('Clicando em Create…');
    botao.click();

    let clips = null;
    const t0 = Date.now();
    let avisouCaptcha = false;
    while (!clips) {
      const r = await Promise.race([respostaCreate, esperar(1500).then(() => undefined)]);
      if (r !== undefined) { clips = r; break; }
      if (temCaptcha()) {
        if (!avisouCaptcha) { log('⚠️ Apareceu captcha — resolva na página que eu continuo sozinho.'); bip(660); avisouCaptcha = true; }
        continue;
      }
      if (Date.now() - t0 > 60000) { aguardandoGeracao = null; throw new Error('O Suno não respondeu ao Create em 60s.'); }
    }
    if (!clips || !clips.length) throw new Error('O Suno não devolveu músicas (créditos?).');

    const ids = clips.map((c) => c.id);
    log('Gerando ' + ids.length + ' versões…');

    const resultado = {};
    const inicio = Date.now();
    while (Object.keys(resultado).length < ids.length) {
      if (Date.now() - inicio > 8 * 60000) throw new Error('Demorou mais de 8 minutos para gerar.');
      await esperar(6000);
      for (const id of ids) {
        if (resultado[id]) continue;
        const c = await statusClip(id);
        if (c.status === 'complete') {
          resultado[id] = { suno_id: id, audio: linkAudio(c), capa: c.image_large_url || c.image_url || null, duracao: c.metadata && c.metadata.duration };
          log('✅ Versão pronta (' + Math.round(resultado[id].duracao || 0) + 's).');
        } else if (c.status === 'error') {
          resultado[id] = { erro: true };
          log('❌ Uma versão deu erro no Suno.');
        }
      }
    }
    const boas = Object.values(resultado).filter((r) => !r.erro && r.audio);
    if (!boas.length) throw new Error('Nenhuma versão ficou boa no Suno.');
    return boas;
  }

  /* ------------------------------------------------------------- */
  /* Fila automática                                                */
  /* ------------------------------------------------------------- */
  let rodando = false;
  let ocupado = false;
  let feitos = 0;

  async function cicloFila(log, atualizar) {
    if (!rodando || ocupado) return;
    if (!chave()) { log('Cole a chave do XClozr em ⚙️.'); return; }
    ocupado = true;
    try {
      const { pedido } = await api('proximo');
      if (!pedido) { atualizar('Aguardando pedidos…'); return; }
      log(`🎵 Pedido: "${pedido.titulo}"`);
      atualizar('Gerando "' + pedido.titulo + '"…');
      try {
        const geradas = await gerarMusica(pedido, log);
        const qtd = pedido.qtd === 2 ? 2 : 1; // comprou 1 → versão 1 · comprou 2 → as 2 versões
        const clips = [];
        for (const c of geradas.slice(0, qtd)) {
          await esperar(1500);
          clips.push({ ...c, audio: await baixarMp3Oficial(c.suno_id, log) });
        }
        log('Enviando ' + clips.length + ' versão(ões) em MP3 para o XClozr entregar no WhatsApp…');
        const r = await api('resultado', { id: pedido.id, clips });
        feitos++;
        log(r.entregue ? '📲 Entregue ao cliente!' : '⚠️ Música salva, mas a entrega falhou: ' + (r.erro || ''));
        bip(r.entregue ? 988 : 440);
      } catch (e) {
        log('ERRO: ' + e.message);
        bip(440);
        await api('falhou', { id: pedido.id, erro: e.message }).catch(() => {});
        await esperar(10000);
      }
    } catch (e) {
      log('Sem conexão com o XClozr: ' + e.message);
    } finally {
      ocupado = false;
      atualizar(null);
    }
  }

  /* ------------------------------------------------------------- */
  /* Painel                                                         */
  /* ------------------------------------------------------------- */
  function montarPainel() {
    if (document.getElementById('xz-painel')) return;
    const p = document.createElement('div');
    p.id = 'xz-painel';
    p.innerHTML = `
      <style>
        #xz-painel{position:fixed;right:16px;bottom:90px;width:330px;z-index:2147483647;background:#111;color:#eee;
          border:1px solid #333;border-radius:12px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 8px 30px #0008}
        #xz-painel header{padding:10px 12px;background:#e8572a;color:#fff;border-radius:12px 12px 0 0;font-weight:600;display:flex;justify-content:space-between;align-items:center;cursor:pointer}
        #xz-painel .c{padding:10px 12px;display:flex;flex-direction:column;gap:8px}
        #xz-painel input{width:100%;box-sizing:border-box;background:#1c1c1c;color:#eee;border:1px solid #333;border-radius:6px;padding:6px;font:inherit}
        #xz-painel button{background:#e8572a;color:#fff;border:0;border-radius:6px;padding:8px;font-weight:600;cursor:pointer}
        #xz-painel button.off{background:#2a7a43}
        #xz-painel .st{font-size:12px;color:#bbb}
        #xz-log{max-height:170px;overflow:auto;background:#000;border-radius:6px;padding:6px;font-size:12px;white-space:pre-wrap}
        #xz-cfg{display:none;flex-direction:column;gap:6px}
      </style>
      <header id="xz-topo"><span>🎵 XClozr Músicas</span><span id="xz-bolinha">⚪</span></header>
      <div class="c" id="xz-corpo">
        <div id="xz-cfg">
          <input id="xz-chave" placeholder="Chave do XClozr (segredo_musica)">
          <button id="xz-salvar">Salvar chave</button>
        </div>
        <button id="xz-ligar">▶️ Ligar fila automática</button>
        <div class="st" id="xz-status">Desligado. <a href="#" id="xz-abrircfg" style="color:#7cc4ff">⚙️ chave</a></div>
        <div id="xz-log">Pronto.</div>
      </div>`;
    document.body.appendChild(p);
    const $ = (id) => p.querySelector('#' + id);

    const log = (m) => {
      const l = $('xz-log');
      l.textContent += '\n' + new Date().toLocaleTimeString() + ' ' + m;
      const linhas = l.textContent.split('\n'); if (linhas.length > 80) l.textContent = linhas.slice(-80).join('\n');
      l.scrollTop = l.scrollHeight;
    };
    const atualizar = (txt) => {
      $('xz-bolinha').textContent = !rodando ? '⚪' : ocupado ? '🟠' : '🟢';
      $('xz-status').firstChild.textContent = (txt || (rodando ? `Ligado • ${feitos} entregue(s) nesta sessão.` : 'Desligado.')) + ' ';
    };

    $('xz-topo').onclick = () => { const c = $('xz-corpo'); c.style.display = c.style.display === 'none' ? 'flex' : 'none'; };
    $('xz-abrircfg').onclick = (e) => { e.preventDefault(); const c = $('xz-cfg'); c.style.display = c.style.display === 'flex' ? 'none' : 'flex'; $('xz-chave').value = chave(); };
    $('xz-salvar').onclick = async () => {
      localStorage.setItem(LS.chave, $('xz-chave').value.trim());
      try { const s = await api('status'); log('Chave ok. Fila: ' + JSON.stringify(s.fila)); $('xz-cfg').style.display = 'none'; }
      catch (e) { log('Chave não funcionou: ' + e.message); }
    };

    let timer = null;
    const ligar = (on) => {
      rodando = on;
      localStorage.setItem(LS.ligado, on ? '1' : '');
      $('xz-ligar').textContent = on ? '⏸️ Pausar fila' : '▶️ Ligar fila automática';
      $('xz-ligar').className = on ? 'off' : '';
      clearInterval(timer);
      if (on) {
        log('Fila ligada: verificando pedidos a cada ' + INTERVALO_FILA_MS / 1000 + 's.');
        cicloFila(log, atualizar);
        timer = setInterval(() => cicloFila(log, atualizar), INTERVALO_FILA_MS);
      } else log('Fila pausada.');
      atualizar(null);
    };
    $('xz-ligar').onclick = () => ligar(!rodando);

    if (!chave()) $('xz-cfg').style.display = 'flex';
    if (localStorage.getItem(LS.ligado) && chave()) setTimeout(() => ligar(true), 4000);
    atualizar(null);
  }

  const iniciar = () => { if (document.body) montarPainel(); else setTimeout(iniciar, 300); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
  window.__xclozrMusica = { gerarMusica };
})();
