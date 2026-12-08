import { escritorio as officeView } from '/office.js';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const api = async (path, method = 'GET', body) => {
  const r = await fetch('/api' + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const raw = await r.text(); let j; try { j = JSON.parse(raw); } catch { j = raw; }
  if (!r.ok) throw new Error(j?.error || r.status); return j;
};
const toast = (m, ms = 4000) => { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => (t.style.display = 'none'), ms); };
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast('⚠ ' + e.message, 8000); } };
const fmt = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n ?? 0);
const money = (n) => 'R$ ' + (+n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fd = (el) => Object.fromEntries(new FormData(el));

let boot; let tab = location.hash.slice(1) || 'ideias'; let timer;
const TABS = [['ideias', '🔎 Ideias'], ['moldes', '🧬 Moldes'], ['producao', '⚙️ Produção'], ['escritorio', '🏢 Escritório'], ['canais', '📺 Canais'], ['painel', '📊 Painel'], ['config', '🔧 Configurações']];
const state = { hunt: null, huntQ: {} };

async function go(t) { tab = t; location.hash = t; clearInterval(timer);
  $('#nav').innerHTML = TABS.map(([k, l]) => `<button class="${k === t ? 'on' : ''}" data-t="${k}">${l}</button>`).join('');
  $('#nav').onclick = (e) => e.target.dataset.t && go(e.target.dataset.t);
  await VIEWS[t](); }

// ---------------- IDEIAS ----------------
async function ideias() {
  const q = state.huntQ;
  const molds = await api('/molds');
  $('#main').innerHTML = `<h1>Caçada de ideias</h1><p class="sub">Digite um nicho e o Genie varre o YouTube atrás de vídeos que performaram muito acima da média do próprio canal.</p>
  <form id="tf" class="card"><b>✍️ Produzir pelo título</b><div class="hint" style="margin:4px 0 10px">Digite ou cole os títulos, um por linha, sem precisar caçar. Cada linha vira um vídeo.</div>
  <label>Título(s)</label><textarea name="titles" rows="3" required placeholder="7 Things European Truckers Found Strange About American Truck Stops" style="width:100%"></textarea>
  <div class="row" style="margin-top:10px;align-items:flex-end"><div><label>Molde do canal</label><select name="moldId">${molds.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('') || '<option value="">(crie um molde)</option>'}</select></div>
  <div class="grow"><label>Notas (opcional)</label><input name="notes" placeholder="ângulo, fatos, o que evitar…"></div>
  <button class="b" data-a="queue">Colocar na fila</button><button class="b g" data-a="save">Só salvar a ideia</button></div></form>
  <form id="f" class="card row"><div class="grow"><label>Nicho / palavra-chave (qualquer idioma)</label><input name="query" required value="${esc(q.query || '')}" placeholder="ex.: cold war aviation, sleep stories, aquarium"></div>
  <div><label>Tipo</label><select name="kind"><option value="long">Vídeos longos</option><option value="short">Shorts virais</option><option value="channels">Canais em alta</option></select></div>
  <div><label>Janela</label><select name="days"><option value="30">30 dias</option><option value="90" selected>90 dias</option><option value="365">1 ano</option></select></div>
  <div><label>Idioma</label><select name="lang"><option value="">Qualquer</option><option value="en">Inglês</option><option value="pt">Português</option><option value="es">Espanhol</option></select></div>
  <div style="width:110px"><label>Outlier mín. (x)</label><input name="minMultiplier" type="number" step="0.5" value="3"></div>
  <div style="width:130px"><label>Máx. inscritos (0=tudo)</label><input name="maxSubs" type="number" value="0"></div>
  <button class="b" id="go">Caçar</button></form>
  <div class="hint" style="margin:-6px 0 14px">Cada caçada usa ~130 unidades da cota diária da API do YouTube (10.000/dia por padrão).</div>
  <div id="res"></div>
  <div class="row" style="margin-top:26px;align-items:center"><h2 style="margin:0">🔥 Outliers em alta</h2><select id="fmold" style="width:auto;min-width:230px"></select><span class="meta" id="fmeta"></span><button class="b sm g" id="frefresh">↻ Atualizar</button></div>
  <div class="row" id="ffilters" style="margin:12px 0"></div><div id="feed"></div>
  <h2 style="margin-top:30px">💡 Ideias salvas</h2><div id="saved" class="grid"></div>`;
  $('#tf').onsubmit = guard(async (e) => { e.preventDefault(); const v = fd(e.target); const act = e.submitter?.dataset.a || 'queue';
    const ideas = v.titles.split('\n').map((x) => x.trim()).filter(Boolean).map((title) => ({ title, channel: 'manual', notes: v.notes || '' }));
    if (!ideas.length) return toast('Digite pelo menos um título.');
    if (act === 'save') { for (const i of ideas) await api('/ideas', 'POST', i); toast(`${ideas.length} ideia(s) salva(s)`); e.target.reset(); return renderSaved(); }
    if (!v.moldId) { toast('Crie um molde primeiro.'); return go('moldes'); }
    await api('/jobs', 'POST', { moldId: v.moldId, ideas }); toast(`${ideas.length} vídeo(s) na fila de produção`); go('producao'); });
  $('#f').onsubmit = guard(async (e) => { e.preventDefault(); const v = fd(e.target); $('#go').disabled = true; $('#go').textContent = 'Caçando…';
    try { state.huntQ = v; const kind = v.kind === 'channels' ? 'long' : v.kind;
      const r = await api('/hunt', 'POST', { ...v, kind, days: +v.days, minMultiplier: +v.minMultiplier, maxSubs: +v.maxSubs });
      state.hunt = { ...r, mode: v.kind }; renderHunt(); } finally { $('#go').disabled = false; $('#go').textContent = 'Caçar'; } });
  if (state.hunt) renderHunt(); renderSaved(); loadFeed();
}
function renderHunt() {
  const h = state.hunt;
  if (h.mode === 'channels') { $('#res').innerHTML = h.channels.length ? `<div class="card"><table><tr><th>Canal</th><th>Outliers</th><th>Melhor</th><th>Inscritos</th><th>Exemplos</th></tr>${h.channels.map((c) => `<tr><td><a style="color:var(--a2)" target=_blank href="https://youtube.com/channel/${c.channelId}">${esc(c.channel)}</a></td><td>${c.hits}</td><td>${c.best}x</td><td>${fmt(c.subs)}</td><td class="meta">${esc(c.titles.slice(0, 2).join(' · '))}</td></tr>`).join('')}</table></div>` : empty(); return; }
  $('#res').innerHTML = h.items.length ? `<div class="grid">${h.items.map((v, i) => card(v, i, h.mode === 'short')).join('')}</div>` : empty();
  $('#res').onclick = guard(async (e) => { const i = e.target.dataset.save; if (i !== undefined) { const v = h.items[i]; await api('/ideas', 'POST', { id: v.id, title: v.title, videoId: v.id, channel: v.channel, thumb: v.thumb, multiplier: v.multiplier, views: v.views }); toast('Ideia salva'); renderSaved(); }
    const j = e.target.dataset.prod; if (j !== undefined) produce([h.items[j]]); });
}
const empty = () => '<div class="card meta">Nada acima desse multiplicador. Baixe o “outlier mín.”, amplie a janela ou tente outro termo.</div>';
const ago = (d) => { const n = Math.floor((Date.now() - new Date(d)) / 864e5); return n <= 0 ? 'hoje' : n === 1 ? 'ontem' : n < 30 ? `há ${n} dias` : n < 365 ? `há ${Math.floor(n / 30)} mês(es)` : `há ${Math.floor(n / 365)} ano(s)`; };
const dur = (s) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '');
const card = (v, i, short) => `<div class="vid ${short ? 'short' : ''}"><div class="th"><img src="${esc(v.thumb)}" loading="lazy"><span class="mult">${fmt(v.multiplier)}x</span>${v.secs ? `<span class="dur">${dur(v.secs)}</span>` : ''}</div><div class="bd"><div class="tt">${esc(v.title)}</div>
<div class="meta">${esc(v.channel)} · ${fmt(v.subs)} inscritos<br>${fmt(v.views)} views vs ${fmt(v.baseline ?? v.avg)} média · ${ago(v.published)}${v.source ? ` · <span class="tag">${v.source}</span>` : ''}</div>
<div class="row" style="margin-top:auto"><button class="b sm" data-prod="${i}">Produzir</button><button class="b sm g" data-save="${i}">Salvar</button><a class="b sm g" style="text-decoration:none;display:inline-block" target=_blank href="https://youtu.be/${v.id}">Abrir</a></div></div></div>`;
const ff = { bucket: 'recent', type: 'long', lang: '', min: 3, q: '', mold: localStorage.getItem('feedMold') || '' }; let FMOLDS = []; let FEED = { items: [] }; let fshown = 24;
const feedQ = () => '/feed' + (ff.mold ? '?mold=' + ff.mold : '');
async function loadFeed() {
  FMOLDS = await api('/molds'); if (ff.mold && !FMOLDS.some((m) => m.id === ff.mold)) ff.mold = '';
  FEED = await api(feedQ()); drawFeed();
  const stale = !FEED.updated || Date.now() - FEED.updated > 12 * 36e5;
  if ((stale || FEED.running) && !FEED.error) { if (!FEED.running) FEED = await api('/feed/refresh', 'POST', { mold: ff.mold }); pollFeed(); }
}
function pollFeed() { clearTimeout(pollFeed.t); const step = async () => { if (tab !== 'ideias') return;
    try { FEED = await api(feedQ()); drawFeed(); } catch { /* tenta de novo */ }
    if (FEED.running || FEED._fail) pollFeed.t = setTimeout(step, 3000); }; pollFeed.t = setTimeout(step, 2000); }
function drawFeed() {
  if (!$('#feed')) return;
  const langs = [...new Set(FEED.items.map((v) => v.lang).filter(Boolean))].sort();
  $('#fmeta').textContent = FEED.running ? '⏳ buscando no Nexlev e no YouTube… (~1–2 min)' : FEED.updated ? 'atualizado ' + new Date(FEED.updated).toLocaleString('pt-BR') + ' · ' + Object.entries(FEED.sources || {}).map(([k, n]) => `${k}: ${n}`).join(' · ') : (ff.mold ? 'Ainda sem busca para este canal — clique em Atualizar.' : '');
  if ($('#fmold')) $('#fmold').innerHTML = `<option value="">🌐 Geral (todos os nichos)</option>${FMOLDS.map((m) => `<option value="${m.id}" ${ff.mold === m.id ? 'selected' : ''}>📺 ${esc(m.name)}</option>`).join('')}`;
  $('#frefresh').disabled = FEED.running;
  $('#ffilters').innerHTML = `<div><label>Período</label><select data-f="bucket"><option value="recent" ${ff.bucket === 'recent' ? 'selected' : ''}>Últimos 14 dias</option><option value="classic" ${ff.bucket === 'classic' ? 'selected' : ''}>Clássicos (score altíssimo)</option></select></div>
  <div><label>Formato</label><select data-f="type"><option value="long" ${ff.type === 'long' ? 'selected' : ''}>Longos</option><option value="shorts" ${ff.type === 'shorts' ? 'selected' : ''}>Shorts</option></select></div>
  <div><label>Idioma</label><select data-f="lang"><option value="">Todos</option>${langs.map((l) => `<option ${ff.lang === l ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
  <div style="width:100px"><label>Score mín. (x)</label><input data-f="min" type="number" value="${ff.min}"></div>
  <div class="grow"><label>Buscar no título/canal</label><input data-f="q" value="${esc(ff.q)}"></div>`;
  const items = FEED.items.filter((v) => v.bucket === ff.bucket && (v.type || 'long') === ff.type && (!ff.lang || v.lang === ff.lang) && v.multiplier >= ff.min && (!ff.q || (v.title + v.channel).toLowerCase().includes(ff.q.toLowerCase()))).sort((a, b) => b.multiplier - a.multiplier);
  FEED.view = items;
  const w = FEED.running ? [] : (FEED.warnings || []).concat(FEED.error ? [FEED.error] : []);
  $('#feed').innerHTML = (w.length ? `<div class="hint" style="color:var(--wa);margin-bottom:8px">⚠ ${esc(w.join(' · '))}</div>` : '') +
    (items.length ? `<div class="grid">${items.slice(0, fshown).map((v, i) => card(v, i, ff.type === 'shorts').replace('data-prod="', 'data-fprod="').replace('data-save="', 'data-fsave="')).join('')}</div>${items.length > fshown ? `<div style="text-align:center;margin-top:14px"><button class="b g" id="more">Mostrar mais (${items.length - fshown})</button></div>` : ''}` : `<div class="card meta">${FEED.running ? 'Carregando…' : 'Nada com esses filtros.'}</div>`);
}
document.addEventListener('change', guard(async (e) => { if (e.target.id !== 'fmold') return; ff.mold = e.target.value; localStorage.setItem('feedMold', ff.mold); fshown = 24; await loadFeed(); }));
document.addEventListener('input', (e) => { const k = e.target.dataset?.f; if (!k) return; ff[k] = k === 'min' ? +e.target.value || 0 : e.target.value; fshown = 24; if (k === 'q' || k === 'min') { clearTimeout(drawFeed.t); drawFeed.t = setTimeout(() => { drawFeed(); $(`[data-f=${k}]`)?.focus(); }, 400); } else drawFeed(); });
document.addEventListener('click', guard(async (e) => {
  if (e.target.id === 'frefresh') { FEED = await api('/feed/refresh', 'POST', { mold: ff.mold }); drawFeed(); pollFeed(); }
  if (e.target.id === 'more') { fshown += 24; drawFeed(); }
  const d = e.target.dataset; const v = d.fprod !== undefined ? FEED.view[d.fprod] : d.fsave !== undefined ? FEED.view[d.fsave] : null; if (!v) return;
  if (d.fprod !== undefined) produce([{ ...v, videoId: v.id }]);
  else { await api('/ideas', 'POST', { id: v.id, title: v.title, videoId: v.id, channel: v.channel, thumb: v.thumb, multiplier: v.multiplier, views: v.views }); toast('Ideia salva'); renderSaved(); }
}));
async function renderSaved() {
  const ideas = await api('/ideas'); const el = $('#saved'); if (!el) return;
  el.innerHTML = ideas.length ? ideas.map((v) => `<div class="vid"><div class="th">${v.thumb ? `<img src="${esc(v.thumb)}">` : ''}${v.multiplier ? `<span class="mult">${v.multiplier}x</span>` : ''}</div><div class="bd"><div class="tt">${esc(v.title)}</div><div class="meta">${esc(v.channel || 'manual')}</div><div class="row" style="margin-top:auto"><button class="b sm" data-p="${v.id}">Produzir</button><button class="b sm d" data-x="${v.id}">Remover</button></div></div></div>`).join('') : '<div class="meta">Nenhuma ainda.</div>';
  el.onclick = guard(async (e) => { if (e.target.dataset.x) { await api('/ideas/' + e.target.dataset.x, 'DELETE'); renderSaved(); } if (e.target.dataset.p) produce([ideas.find((i) => i.id === e.target.dataset.p)]); });
}
async function produce(ideas, own = false) {
  const molds = await api('/molds'); if (!molds.length) { toast('Crie um molde primeiro.'); return go('moldes'); }
  const d = document.createElement('dialog'); d.style.cssText = 'background:var(--p);color:var(--t);border:1px solid var(--b);border-radius:12px;padding:20px;min-width:380px';
  d.innerHTML = `<h3 style="margin-top:0">${own ? 'Vídeo com roteiro pronto' : `Produzir ${ideas.length} vídeo(s)`}</h3><label>Molde do canal</label><select id="m">${molds.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select>
  <label style="margin-top:10px">${own ? 'Título (opcional — se vazio, o Genie cria um)' : 'Título-base (editável)'}</label><input id="t" value="${esc(ideas[0].title)}">
  ${own ? `<label style="margin-top:10px">Roteiro completo (só a narração)</label><textarea id="sc" rows="10" style="width:100%" placeholder="Cole aqui o roteiro pronto. O Genie não reescreve: cria título/descrição, a thumbnail e o vídeo a partir dele."></textarea>` : ''}<div class="row" style="margin-top:14px"><button class="b" id="ok">Colocar na fila</button><button class="b g" id="no">Cancelar</button></div>`;
  document.body.append(d); d.showModal(); $('#no', d).onclick = () => d.remove();
  $('#ok', d).onclick = guard(async () => { if (own && !$('#sc', d).value.trim()) return toast('Cole o roteiro.'); await api('/jobs', 'POST', { moldId: $('#m', d).value, ideas: ideas.map((x, i) => ({ ...x, title: i ? x.title : $('#t', d).value, ...(own ? { script: $('#sc', d).value } : {}) })) }); d.remove(); toast('Na fila de produção'); go('producao'); });
}

// ---------------- MOLDES ----------------
async function moldes() {
  const molds = await api('/molds');
  $('#main').innerHTML = `<h1>Moldes</h1><p class="sub">A ficha de cada canal. Cada canal escolhe suas skills (roteiro e thumbnail) e o estilo do vídeo; o resto já vem configurado nelas.</p>
  <div class="row" style="margin-bottom:14px"><button class="b" id="new">+ Novo molde</button></div><div class="grid" id="ml">${molds.map((m) => `<div class="card" style="margin:0"><b>${esc(m.name)}</b><div class="meta">${esc(m.niche)} · ${esc(m.language)}</div><div class="meta">Estilo do vídeo: <b>${esc(m.brollzeroChannel || '—')}</b></div><div class="meta">Roteiro: ${esc(m.scriptSkill || '—')} · Thumb: ${esc(m.thumbSkill || '—')}</div><div class="row" style="margin-top:10px"><button class="b sm g" data-e="${m.id}">Editar</button><button class="b sm d" data-x="${m.id}">Excluir</button></div></div>`).join('') || '<div class="meta">Nenhum molde.</div>'}</div><div id="ed"></div>`;
  $('#new').onclick = () => edit({});
  $('#ml').onclick = guard(async (e) => { if (e.target.dataset.e) edit(molds.find((m) => m.id === e.target.dataset.e)); if (e.target.dataset.x && confirm('Excluir molde?')) { await api('/molds/' + e.target.dataset.x, 'DELETE'); moldes(); } });
}
async function edit(m) {
  const [skills, estilos] = await Promise.all([api('/skills'), api('/estilos')]);
  const sel = (name, label, opts, cur, hint = '') => `<div class="grow"><label>${label}</label><select name="${name}"><option value="">— nenhum —</option>${(opts.some((o) => o.v === cur) || !cur ? opts : [...opts, { v: cur, t: cur + ' (não encontrado)' }]).map((o) => `<option value="${esc(o.v)}" ${o.v === cur ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}</select>${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
  const sk = (re) => skills.filter((x) => re.test(x.name)).map((x) => ({ v: x.name, t: x.name }));
  const cur = estilos.find((x) => x.id === (m.brollzeroChannel || ''));
  const inp = (k, l, ph = '', t = 'input') => `<div class="grow"><label>${l}</label><${t} name="${k}" placeholder="${esc(ph)}" ${t === 'input' ? `value="${esc(m[k] ?? '')}"` : ''}>${t === 'textarea' ? esc(m[k] ?? '') + '</textarea>' : ''}</div>`;
  $('#ed').innerHTML = `<form class="card" id="mf" style="margin-top:16px"><h3 style="margin-top:0">${m.id ? 'Editar' : 'Novo'} molde</h3><input type="hidden" name="id" value="${m.id || ''}">
  <div class="row">${inp('name', 'Nome do canal / molde', 'ex.: Foxhole Files')}${inp('niche', 'Nicho', 'ex.: militar, forças especiais')}${inp('language', 'Idioma do vídeo', 'en, pt, es…')}</div>
  <div class="row" style="margin-top:10px">${inp('searchTerms', 'Termos de busca do nicho (em inglês, separados por vírgula)', 'ex.: truck driver, trucker, semi truck, lorry driver')}</div>
  <div class="row" style="margin-top:10px">${inp('excludeTerms', 'Palavras a excluir dos resultados (em inglês, separadas por vírgula)', 'ex.: tow, simulator, game, toy, F1')}</div>
  <div class="hint">Usados na aba Ideias para buscar outliers e vídeos em alta só deste canal (Nexlev + YouTube API). Até 3 termos.</div>
  <div class="row" style="margin-top:10px">${inp('product', 'Produto / CTA', 'ex.: e-book de sobrevivência no link fixado', 'textarea')}</div>
  <div class="row" style="margin-top:12px">${sel('scriptSkill', 'Skill de roteiro', sk(/roteir|script/i), m.scriptSkill)}${sel('thumbSkill', 'Skill de thumbnail', sk(/thumb|miniatura/i), m.thumbSkill)}<div style="width:140px"><label>Tamanho (caracteres)</label><input name="scriptChars" type="number" value="${m.scriptChars || 12000}"></div></div>
  <div class="row" style="margin-top:12px">${sel('brollzeroChannel', 'Estilo do vídeo', estilos.map((x) => ({ v: x.id, t: x.id })), m.brollzeroChannel || '', esc(cur?.sobre || 'Perfil de edição do brollzero (pasta channels). Define fontes de b-roll, visual, voz e regras do Curador.'))}</div>
  <div class="row" style="margin-top:12px">${inp('trelloBoard', 'Trello: board (URL)', 'https://trello.com/b/…')}${inp('trelloList', 'Trello: coluna do card', 'ex.: Editar Video')}</div>
  <div class="hint">Se preenchidos, o Genie cria sozinho o card (título, descrição e thumbnail como capa) assim que roteiro, SEO e thumb ficam prontos. Vazio = não cria.</div>
  <details style="margin-top:12px"><summary class="meta" style="cursor:pointer">Avançado</summary><div class="row" style="margin-top:10px"><div><label>Renderizador</label><select name="renderer"><option value="brollzero" ${m.renderer !== 'custom' && m.renderer !== 'none' ? 'selected' : ''}>brollzero (seu pipeline)</option><option value="custom" ${m.renderer === 'custom' ? 'selected' : ''}>Comando próprio</option><option value="none" ${m.renderer === 'none' ? 'selected' : ''}>Só roteiro+thumb</option></select></div>${inp('customRenderCmd', 'Comando de render (se “próprio”)', 'ex.: python meu_render.py {script} {out}')}</div></details>
  <div class="hint">Variáveis do comando: {script} {out} {dir} {style}</div><div class="row" style="margin-top:14px"><button class="b">Salvar molde</button><button type="button" class="b g" id="cx">Cancelar</button></div></form>`;
  $('#cx').onclick = () => ($('#ed').innerHTML = '');
  $('#mf').onsubmit = guard(async (e) => { e.preventDefault(); const v = fd(e.target); if (!v.id) delete v.id; v.scriptChars = +v.scriptChars; await api('/molds', 'POST', { ...m, ...v }); toast('Molde salvo'); moldes(); });
  $('#ed').scrollIntoView({ behavior: 'smooth' });
}

// ---------------- PRODUÇÃO (quadro estilo Trello) ----------------
const COLS = [['ready', 'Pronto para começar', '#8b8ba3'], ['prod', 'Produzindo', '#22d3ee'], ['post', 'Pronto para postar', '#34d399'], ['done', 'Postado', '#8b5cf6']];
const colOf = (j) => j.posted ? 'done' : j.status === 'done' ? 'post' : j.status === 'ready' ? 'ready' : 'prod';
function copyBtn(id) { return `<button class="b sm g" data-copy="${id}">Copiar</button>`; }
async function openCard(id) {
  const [d, jobs] = await Promise.all([api(`/jobs/${id}/detail`), api('/jobs')]); const j = jobs.find((x) => x.id === id);
  const o = document.createElement('div'); o.style.cssText = 'position:fixed;inset:0;background:#000b;z-index:50;overflow:auto;padding:30px'; document.body.appendChild(o);
  const dl = (k, label) => `<a class="b sm g" style="text-decoration:none;display:inline-block" href="/media/${id}/${k}?dl=1">⬇ ${label}</a>`;
  o.innerHTML = `<div class="card" style="max-width:760px;margin:0 auto"><div class="row" style="justify-content:space-between;align-items:center"><h3 style="margin:0">Pacote para postar</h3><button class="b sm g" id="cx">Fechar ✕</button></div>
  <label style="margin-top:12px">Título</label><div class="row"><input id="f-t" class="grow" value="${esc(d.title)}" readonly>${copyBtn('f-t')}</div>
  <label style="margin-top:12px">Descrição</label><textarea id="f-d" readonly style="min-height:200px">${esc(d.description)}</textarea><div class="row" style="margin-top:6px">${copyBtn('f-d')}</div>
  <label style="margin-top:12px">Tags</label><div class="row"><input id="f-g" class="grow" value="${esc(d.tags.join(', '))}" readonly>${copyBtn('f-g')}</div>
  <label style="margin-top:12px">Thumbnail</label>
  ${d.hasThumb ? `<img src="/media/${id}/thumb" style="max-width:100%;border-radius:8px;margin-bottom:6px"><div class="row">${dl('thumb', 'Baixar thumbnail')}<button class="b sm g" id="gent">🔄 Gerar de novo</button></div>` : `<div class="hint" style="margin:0 0 6px">${d.thumbPrompt ? 'A imagem ainda não foi gerada.' : 'Sem prompt de thumbnail.'}</div>${d.thumbPrompt ? `<button class="b sm" id="gent">🎨 Gerar imagem (GPT Image)</button>` : ''}`}
  ${d.thumbPrompt ? `<textarea id="f-p" readonly style="min-height:90px;margin-top:6px">${esc(d.thumbPrompt)}</textarea><div class="row" style="margin-top:6px">${copyBtn('f-p')}${dl('thumbmd', 'Pacote da thumb (.md)')}</div>` : ''}
  <div class="row" style="margin-top:16px">${d.hasVideo ? dl('video', 'Baixar vídeo (.mp4)') : ''}${dl('roteiro', 'Roteiro (.txt)')}</div>
  <div class="row" style="margin-top:16px">${j?.posted ? `${d.cleaned ? `<span class="meta">🗑 Arquivos pesados apagados (${(d.cleaned.bytes / 1e9).toFixed(1)} GB liberados)</span>` : `<button class="b d" id="clean">🗑 Apagar vídeo e arquivos pesados</button>`}<button class="b g" id="unpost">Desmarcar como postado</button>` : `<button class="b" id="post">✓ Já postei</button><button class="b d" id="postclean">✓ Já postei e apagar o vídeo</button>`}</div></div>`;
  o.onclick = guard(async (e) => {
    if (e.target === o || e.target.id === 'cx') return o.remove();
    const c = e.target.dataset.copy; if (c) { await navigator.clipboard.writeText($('#' + c, o).value); toast('Copiado ✓', 1500); }
    if (e.target.id === 'gent') { const b = e.target; b.disabled = true; b.textContent = 'Gerando… (1–3 min)'; try { await api(`/jobs/${id}/thumb`, 'POST'); o.remove(); openCard(id); } catch (er) { b.disabled = false; b.textContent = '🎨 Gerar imagem (GPT Image)'; throw er; } }
    const wipe = async () => { const r = await api(`/jobs/${id}/cleanup`, 'POST'); toast(`🗑 ${(r.freed / 1e9).toFixed(1)} GB liberados ✓`, 6000); };
    if (e.target.id === 'postclean') { if (!confirm('Apagar o vídeo (.mp4) e os arquivos de áudio/temporários deste vídeo do seu computador?\n\nIsso NÃO tem volta. Ficam guardados: título, descrição, tags, roteiro e thumbnail.')) return; await api(`/jobs/${id}/posted`, 'POST', { done: true }); await wipe(); o.remove(); drawBoard(); }
    if (e.target.id === 'clean') { if (!confirm('Apagar o vídeo (.mp4) e os arquivos de áudio/temporários? Isso NÃO tem volta. Título, descrição, roteiro e thumbnail ficam.')) return; await wipe(); o.remove(); drawBoard(); }
    if (e.target.id === 'post') { await api(`/jobs/${id}/posted`, 'POST', { done: true }); o.remove(); drawBoard(); }
    if (e.target.id === 'unpost') { await api(`/jobs/${id}/posted`, 'POST', { done: false }); o.remove(); drawBoard(); }
  });
}
let drawBoard = () => {};
async function producao() {
  const draw = drawBoard = guard(async () => {
    if (tab !== 'producao') return;
    const jobs = await api('/jobs'); const el = $('#jl'); if (!el) return;
    const card = (j, col) => {
      const thumb = j.thumb ? `<img src="/media/${j.id}/thumb" style="width:100%;border-radius:8px 8px 0 0;display:block;aspect-ratio:16/9;object-fit:cover">` : '';
      const pr = j.progress;
      let body = `<div style="font-weight:600;line-height:1.3">${esc(j.title)}</div><div class="meta">${esc(j.moldName)}</div>`;
      if (j.warning) body += `<div style="color:#ffcc00;font-size:12px;margin-top:4px">${esc(j.warning)}</div>`;
      if (col === 'ready') body += `<div class="row" style="margin-top:8px"><button class="b sm" data-go="${j.id}">▶ Produzir</button><button class="b sm d" data-x="${j.id}">Remover</button></div>`;
      if (col === 'prod') body += `<div class="steps">${j.steps.map((s) => `<i class="${s.status}">${s.name}</i>`).join('')}</div>`
        + (j.status === 'queued' ? `<div class="meta">${j.steps.find((x) => x.name === 'thumbnail')?.status === 'done' ? 'Roteiro e thumb prontos · aguardando o Curador…' : 'Na fila…'}</div>` : '') + (j.status === 'running' && pr ? `<div class="meta">${esc(pr.label || pr.stage || '')} ${pr.pct != null ? Math.round(pr.pct) + '%' : ''}</div>` : '')
        + (j.error ? `<div style="color:var(--er);font-size:12px">${esc(j.error)}</div>` : '')
        + `<div class="row" style="margin-top:6px">${j.status === 'error' ? `<button class="b sm" data-r="${j.id}">Tentar de novo</button>` : ''}<button class="b sm d" data-x="${j.id}">Remover</button></div>`;
      if (col === 'post') body += `<div class="row" style="margin-top:8px"><button class="b sm" data-open="${j.id}">📦 Abrir pacote</button></div>`;
      if (col === 'done') { const p = j.posted; body += `<div class="meta" style="margin-top:4px">${p.channel ? esc(p.channel) + ' · ' : ''}${p.publishedAt ? new Date(p.publishedAt).toLocaleDateString('pt-BR') : 'postado manualmente'}</div>${p.views != null ? `<div><b>${fmt(p.views)}</b> <span class="meta">views</span></div>` : '<div class="meta">views: aparecem ao acompanhar o canal em Canais</div>'}<div class="row" style="margin-top:6px"><button class="b sm g" data-open="${j.id}">Pacote</button>${p.url ? `<a class="b sm g" style="text-decoration:none" target=_blank href="${p.url}">Abrir no YouTube</a>` : ''}</div>`; }
      return `<div class="kc" style="background:var(--p2);border:1px solid var(--b);border-radius:10px;overflow:hidden;margin-bottom:10px">${thumb}<div style="padding:10px">${body}</div></div>`;
    };
    const by = Object.fromEntries(COLS.map((c) => [c[0], []])); jobs.sort((a, b) => a.created - b.created).forEach((j) => by[colOf(j)].push(j));
    const prevScroll = el.scrollLeft;
    el.innerHTML = COLS.map(([k, name, color]) => `<div style="flex:1 1 250px;min-width:250px;background:var(--p);border:1px solid var(--b);border-radius:12px;padding:12px;align-self:flex-start"><div class="row" style="align-items:center;margin-bottom:10px"><span style="width:9px;height:9px;border-radius:50%;background:${color}"></span><b>${name}</b><span class="tag">${by[k].length}</span></div>${by[k].map((j) => card(j, k)).join('') || '<div class="meta">—</div>'}</div>`).join('');
    el.scrollLeft = prevScroll; $('#pall').style.display = by.ready.length ? '' : 'none'; $('#pall').textContent = `▶ Produzir tudo (${by.ready.length})`;
  });
  $('#main').innerHTML = `<div class="row" style="align-items:center;justify-content:space-between"><div><h1>Produção</h1><p class="sub" style="margin-bottom:14px">Roteiro → título/SEO → thumbnail → voz e edição. Um vídeo por vez, em segundo plano.</p></div><div class="row"><button class="b g" id="pown">📝 Vídeo com roteiro pronto</button><button class="b" id="pall" style="display:none"></button></div></div><div id="jl" style="display:flex;gap:12px;overflow-x:auto;align-items:flex-start"></div>`;
  $('#pown').onclick = () => produce([{ title: '' }], true);
  $('#pall').onclick = guard(async () => { await api('/jobs/start-all', 'POST'); draw(); });
  $('#jl').onclick = guard(async (e) => { const d = e.target.dataset;
    if (d.go) await api(`/jobs/${d.go}/start`, 'POST'); if (d.r) await api(`/jobs/${d.r}/retry`, 'POST');
    if (d.open) return openCard(d.open);
    if (d.x && confirm('Remover?')) await api('/jobs/' + d.x, 'DELETE'); draw(); });
  await draw(); timer = setInterval(draw, 3000);
}

// ---------------- UPLOAD ----------------
async function upload() {
  const [jobs, chans, ups] = await Promise.all([api('/jobs'), api('/channels'), api('/uploads')]);
  const used = new Set(ups.map((u) => u.jobId)); const ready = jobs.filter((j) => j.status === 'done' && j.video && !used.has(j.id));
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  $('#main').innerHTML = `<h1>Upload</h1><p class="sub">Agende os vídeos prontos e envie pela API oficial do YouTube. Os agendados sobem como privados e viram públicos na data marcada.</p>
  <div class="card"><div class="row"><b>Canais conectados</b>${chans.map((c) => `<span class="tag ok">${esc(c.title)} <a href="#" data-dc="${c.id}" style="color:var(--er)">✕</a></span>`).join('') || '<span class="meta">nenhum</span>'}<button class="b sm" id="conn">+ Conectar canal</button></div><div class="hint">O login abre em outra janela do navegador. Nenhuma senha passa pelo Genie.</div></div>
  <div class="card"><b>Agendar vídeos prontos (${ready.length})</b>${ready.length ? `<form id="sf"><table>${ready.map((j) => `<tr><td style="width:30px"><input type="checkbox" name="j" value="${j.id}" checked style="width:auto"></td><td>${esc(j.title)}</td><td class="meta">${esc(j.moldName)}</td></tr>`).join('')}</table>
  <div class="row" style="margin-top:10px"><div><label>Canal</label><select name="channelId">${chans.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join('')}</select></div><div><label>Início</label><input type="date" name="startDate" value="${tomorrow}"></div>
  <div style="width:90px"><label>Por dia</label><input type="number" name="perDay" value="2" min="1"></div><div><label>Horários</label><input name="hours" value="10,18"></div><button class="b">Agendar</button></div></form>` : '<div class="meta">Nada pronto ainda.</div>'}</div>
  <h3>Fila de upload</h3><div class="card"><table><tr><th>Vídeo</th><th>Canal</th><th>Publica em</th><th>Status</th><th></th></tr>${ups.sort((a, b) => a.publishAt.localeCompare(b.publishAt)).map((u) => { const j = jobs.find((x) => x.id === u.jobId); const c = chans.find((x) => x.id === u.channelId);
    return `<tr><td>${esc(j?.title || u.jobId)}</td><td>${esc(c?.title || '—')}</td><td>${new Date(u.publishAt).toLocaleString('pt-BR')}</td><td><span class="tag ${u.status === 'sent' ? 'ok' : u.status === 'error' ? 'er' : 'wa'}">${u.status}</span>${u.error ? `<div class="meta" style="color:var(--er)">${esc(u.error)}</div>` : ''}</td>
    <td>${u.status === 'sent' ? `<a style="color:var(--a2)" target=_blank href="${u.url}">ver</a>` : `<button class="b sm" data-s="${u.id}">Upload</button> <button class="b sm d" data-x="${u.id}">✕</button>`}</td></tr>`; }).join('') || '<tr><td colspan=5 class="meta">Vazia.</td></tr>'}</table></div>`;
  $('#conn').onclick = guard(async () => { const { url } = await api('/auth/start'); window.open(url, 'genie-auth', 'width=520,height=700'); toast('Faça login na janela que abriu; depois volte aqui e recarregue.', 9000); const iv = setInterval(async () => { if ((await api('/channels')).length !== chans.length) { clearInterval(iv); upload(); } }, 2500); });
  $('#main').onclick = guard(async (e) => { const d = e.target.dataset;
    if (d.dc) { e.preventDefault(); if (confirm('Desconectar canal?')) { await api('/channels/' + d.dc, 'DELETE'); upload(); } }
    if (d.x) { await api('/uploads/' + d.x, 'DELETE'); upload(); }
    if (d.s) { e.target.disabled = true; e.target.textContent = 'Enviando…'; const r = await api(`/uploads/${d.s}/send`, 'POST'); toast(r.status === 'sent' ? 'Enviado ✓' : 'Falhou: ' + r.error, 8000); upload(); } });
  $('#sf')?.addEventListener('submit', guard(async (e) => { e.preventDefault(); const v = fd(e.target); if (!v.channelId) return toast('Conecte um canal primeiro.');
    await api('/uploads/schedule', 'POST', { jobIds: [...e.target.querySelectorAll('[name=j]:checked')].map((x) => x.value), channelId: v.channelId, startDate: v.startDate, perDay: +v.perDay, hours: v.hours }); upload(); }));
}

// ---------------- PAINEL ----------------
async function painel() {
  $('#main').innerHTML = '<h1>Painel</h1><p class="sub">Carregando canais…</p>';
  const { rows, revenue } = await api('/dashboard');
  const tot = rows.reduce((a, r) => a + (r.adsense28 || 0) + r.sales + r.deals, 0);
  $('#main').innerHTML = `<h1>Painel</h1><p class="sub">Todos os canais em um lugar. AdSense dos últimos 28 dias (via YouTube Analytics); vendas e parcerias você lança abaixo.</p>
  <div class="kpi"><div><b>${money(tot)}</b><span>Receita total (AdSense 28d + vendas + parcerias)</span></div><div><b>${fmt(rows.reduce((a, r) => a + r.views, 0))}</b><span>Views totais</span></div><div><b>${fmt(rows.reduce((a, r) => a + r.subs, 0))}</b><span>Inscritos</span></div><div><b>${rows.length}</b><span>Canais</span></div></div>
  <div class="grid">${rows.map((r) => `<div class="card" style="margin:0"><div class="row"><img src="${esc(r.thumb)}" width=36 height=36 style="border-radius:50%"><b>${esc(r.title)}</b></div>
  ${r.err ? `<div class="meta" style="color:var(--er)">${esc(r.err)}</div>` : ''}<table style="margin-top:8px"><tr><td class="meta">Views (28d)</td><td>${r.views28 == null ? '—' : fmt(r.views28)}</td></tr><tr><td class="meta">Inscritos</td><td>${fmt(r.subs)} <span class="meta">(+${r.subs28 ?? 0})</span></td></tr>
  <tr><td class="meta">AdSense (28d)</td><td>${r.adsense28 == null ? '—' : money(r.adsense28)}</td></tr><tr><td class="meta">Vendas</td><td>${money(r.sales)}</td></tr><tr><td class="meta">Parcerias</td><td>${money(r.deals)}</td></tr></table></div>`).join('') || '<div class="card meta">Este painel usa canais conectados por login (OAuth), que não estão mais disponíveis. Use a aba Canais.</div>'}</div>
  <h3>Lançar vendas / parcerias</h3><form id="rf" class="card row"><div><label>Canal</label><select name="channelId">${rows.map((r) => `<option value="${r.id}">${esc(r.title)}</option>`).join('')}</select></div><div><label>Tipo</label><select name="kind"><option value="venda">Venda</option><option value="parceria">Parceria</option></select></div>
  <div style="width:130px"><label>Valor (R$)</label><input name="amount" type="number" step="0.01" required></div><div class="grow"><label>Nota</label><input name="note" placeholder="ex.: e-book Hotmart, 12 vendas"></div><button class="b">Lançar</button></form>
  <div class="card"><table>${revenue.slice(0, 15).map((r) => `<tr><td>${r.date}</td><td>${esc(rows.find((x) => x.id === r.channelId)?.title || '')}</td><td>${r.kind}</td><td>${money(r.amount)}</td><td class="meta">${esc(r.note || '')}</td><td><button class="b sm d" data-x="${r.id}">✕</button></td></tr>`).join('') || '<tr><td class="meta">Nenhum lançamento.</td></tr>'}</table></div>`;
  $('#rf').onsubmit = guard(async (e) => { e.preventDefault(); await api('/revenue', 'POST', fd(e.target)); painel(); });
  $('#main').onclick = guard(async (e) => { if (e.target.dataset.x) { await api('/revenue/' + e.target.dataset.x, 'DELETE'); painel(); } });
}

// ---------------- CONFIG ----------------
async function config() {
  const s = (await api('/boot')).settings; const f = (k, l, h = '', t = 'text') => `<div class="grow"><label>${l}</label><input name="${k}" type="${t}" value="${esc(s[k])}">${h ? `<div class="hint">${h}</div>` : ''}</div>`;
  $('#main').innerHTML = `<h1>Configurações</h1><p class="sub">Chaves ficam só neste computador (pasta <code>data/</code>).</p>
  <form id="cf" class="card"><div class="row">${f('ytApiKey', 'YouTube Data API Key', 'Google Cloud → APIs → YouTube Data API v3 → Credenciais → Chave de API (usada na Caçada).')}</div>
  <div class="row" style="margin-top:10px">${f('googleClientId', 'Google OAuth Client ID', 'Credenciais → ID do cliente OAuth → “Aplicativo da Web”. URI de redirecionamento: http://localhost:' + boot.port + '/auth/google/callback')}${f('googleClientSecret', 'Google OAuth Client Secret')}</div>
  <div class="row" style="margin-top:10px">${f('brollzeroDir', 'Pasta do brollzero')}${f('codexAccounts', 'Contas do codex no brollzero', 'Ex.: c5 (só a conta logada) ou c1,c5. Vazio = todas.')}${f('workDir', 'Pasta dos vídeos gerados')}</div>
  <div class="row" style="margin-top:10px">${f('geminiKey', 'Gemini API Key (juiz grátis do Curador)', 'aistudio.google.com → Get API key. Com a chave, o Curador usa o Gemini primeiro e, se a cota do dia acabar, volta para o Codex sozinho.')}${f('geminiModel', 'Modelo do Gemini', 'gemini-2.5-flash (padrão) ou gemini-2.5-flash-lite')}${f('geminiRpm', 'Chamadas por minuto', 'Limite do plano grátis (10 no Flash).')}</div>
  <div class="row" style="margin-top:10px">${f('prepParalelo', 'Roteiro/thumb ao mesmo tempo', 'Padrão 2. Quantos vídeos escrevem roteiro e thumb em paralelo enquanto o Curador de outro roda.')}${f('curadorParalelo', 'Curador: chamadas ao mesmo tempo', 'Padrão 6 (era 3). Se aparecer erro de limite da conta, baixe para 4.')}${f('curadorCandidatos', 'Curador: candidatos por cena', 'Padrão 4 (era 6). Menos = mais rápido.')}</div>
  <div class="row" style="margin-top:10px">${f('claudeModel', 'Modelo do Claude (vazio = padrão)')}<div style="width:200px"><label>Limite de uploads / 24h por canal</label><input name="uploadsPerDay" type="number" value="${s.uploadsPerDay}"><div class="hint">Cota padrão da API ≈ 6/dia. Se o Google liberar mais, aumente.</div></div></div>
  <div class="row" style="margin-top:10px">${f('thumbCmd', 'Comando que gera a imagem da thumbnail (opcional)', 'Variáveis: {prompt} (arquivo com o prompt) {out} (png) {dir}. Sem isso, o Genie salva o prompt em thumbnail.md.')}</div>
  <div class="row" style="margin-top:14px"><button class="b">Salvar</button></div></form>`;
  $('#cf').onsubmit = guard(async (e) => { e.preventDefault(); const v = fd(e.target); v.uploadsPerDay = +v.uploadsPerDay; await api('/settings', 'POST', v); toast('Salvo ✓'); });
}

// ---------------- CANAIS (rede) ----------------
const nf = { channel: '', sort: 'date', type: '', q: '', view: 'cards' }; let NET = [];
async function canais() {
  $('#main').innerHTML = `<h1>Rede de canais</h1><p class="sub">Todos os canais conectados e todos os vídeos postados, com data e views, para organizar a rede num lugar só.</p><div class="meta">Carregando…</div>`;
  NET = await api('/network'); drawNet();
  if (NET.length && NET.every((c) => !c.updated)) refreshNet();
}
const watchBar = () => `<div class="card"><div class="row" style="align-items:flex-end"><div class="grow"><label>Acompanhar um canal pelo link (sem precisar ser dono)</label><input id="wurl" placeholder="https://youtube.com/@nomedocanal"></div><button class="b" id="wadd">+ Acompanhar canal</button></div><div class="hint">Usa só a chave de API do YouTube (Configurações). Mostra os vídeos públicos, a data e as views atuais. Vídeos privados/agendados não aparecem.</div></div>`;
function bindWatch() {
  const add = $('#wadd'); if (add) add.onclick = guard(async () => { const url = $('#wurl').value.trim(); if (!url) return; add.disabled = true; add.textContent = 'Buscando…'; try { NET = await api('/watch', 'POST', { url }); NET = await api('/network'); toast('Canal adicionado ✓'); } finally { drawNet(); } });
  $('#main').querySelectorAll('[data-wx]').forEach((b) => (b.onclick = guard(async (e) => { e.stopPropagation(); if (confirm('Parar de acompanhar este canal?')) { await api('/watch/' + b.dataset.wx, 'DELETE'); NET = await api('/network'); drawNet(); } })));
}
const refreshNet = guard(async () => { const b = $('#nrefresh'); if (b) { b.disabled = true; b.textContent = 'Atualizando…'; } NET = await api('/network/refresh', 'POST'); drawNet(); });
function drawNet() {
  if (tab !== 'canais') return;
  if (!NET.length) { $('#main').innerHTML = `<h1>Rede de canais</h1>${watchBar()}<div class="card meta">Nenhum canal ainda. Cole o link de um canal acima.</div>`; bindWatch(); return; }
  const day = 864e5, now = Date.now();
  const stats = NET.map((c) => { const pub = c.videos.filter((v) => !v.scheduled); const last = pub[0]?.published;
    const v28 = pub.filter((v) => now - new Date(v.published) < 28 * day); const sched = c.videos.filter((v) => v.scheduled).length;
    return { ...c, last, since: last ? Math.floor((now - new Date(last)) / day) : null, posts7: pub.filter((v) => now - new Date(v.published) < 7 * day).length, views28: v28.reduce((a, v) => a + v.views, 0), sched }; });
  let rows = NET.flatMap((c) => c.videos.map((v) => ({ ...v, ch: c.title, chId: c.id }))).filter((v) => (!nf.channel || v.chId === nf.channel) && (!nf.type || (nf.type === 'shorts' ? v.secs <= 60 : v.secs > 60)) && (!nf.q || v.title.toLowerCase().includes(nf.q.toLowerCase())));
  rows.sort(nf.sort === 'views' ? (a, b) => b.views - a.views : (a, b) => new Date(b.published) - new Date(a.published));
  const upd = Math.min(...NET.map((c) => c.updated || 0));
  $('#main').innerHTML = `<h1>Rede de canais</h1><p class="sub">Todos os canais conectados e todos os vídeos postados, com data e views.</p>
  ${watchBar()}<div class="kpi"><div><b>${NET.length}</b><span>Canais ativos</span></div><div><b>${fmt(stats.reduce((a, c) => a + c.subs, 0))}</b><span>Inscritos somados</span></div><div><b>${fmt(stats.reduce((a, c) => a + c.totalViews, 0))}</b><span>Views totais</span></div><div><b>${stats.reduce((a, c) => a + c.posts7, 0)}</b><span>Vídeos nos últimos 7 dias</span></div><div><b>${stats.reduce((a, c) => a + c.sched, 0)}</b><span>Agendados</span></div></div>
  <div class="grid" style="margin-bottom:18px">${stats.map((c) => `<div class="card" data-ch="${c.id}" style="margin:0;cursor:pointer;${nf.channel === c.id ? 'border-color:var(--a)' : ''}"><div class="row" style="align-items:center"><img src="${esc(c.thumb)}" width=34 height=34 style="border-radius:50%"><b>${esc(c.title)}</b>${c.watched ? `<span class="tag">acompanhando</span><a href="#" data-wx="${c.id}" style="color:var(--er);margin-left:auto">✕</a>` : ''}</div>
    ${c.error ? `<div class="meta" style="color:var(--er)">${esc(c.error)}</div>` : ''}<table style="margin-top:6px"><tr><td class="meta">Inscritos</td><td>${fmt(c.subs)}</td></tr><tr><td class="meta">Vídeos</td><td>${c.videoCount} <span class="meta">(+${c.posts7} em 7d${c.sched ? ', ' + c.sched + ' agend.' : ''})</span></td></tr>
    <tr><td class="meta">Views (vídeos de 28d)</td><td>${fmt(c.views28)}</td></tr><tr><td class="meta">Último post</td><td>${c.last ? ago(c.last) : '—'} ${c.since === null || c.since > 3 ? '<span class="tag wa">parado</span>' : '<span class="tag ok">ativo</span>'}</td></tr></table></div>`).join('')}</div>
  <div class="row" style="margin-bottom:12px"><div><label>Canal</label><select data-n="channel"><option value="">Todos</option>${NET.map((c) => `<option value="${c.id}" ${nf.channel === c.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select></div>
  <div><label>Formato</label><select data-n="type"><option value="">Todos</option><option value="long" ${nf.type === 'long' ? 'selected' : ''}>Longos</option><option value="shorts" ${nf.type === 'shorts' ? 'selected' : ''}>Shorts</option></select></div>
  <div><label>Visual</label><select data-n="view"><option value="cards">Cards</option><option value="list" ${nf.view === 'list' ? 'selected' : ''}>Lista</option></select></div>
  <div><label>Ordenar por</label><select data-n="sort"><option value="date">Mais recentes</option><option value="views" ${nf.sort === 'views' ? 'selected' : ''}>Mais views</option></select></div>
  <div class="grow"><label>Buscar título</label><input data-n="q" value="${esc(nf.q)}"></div><button class="b g" id="ncsv">Exportar CSV</button><button class="b" id="nrefresh">↻ Atualizar</button></div>
  <div class="hint" style="margin:-6px 0 10px">${rows.length} vídeos · atualizado ${upd ? new Date(upd).toLocaleString('pt-BR') : 'nunca'} · fonte: YouTube Data API</div>
  ${nf.view === 'cards' ? `<div class="grid">${rows.slice(0, 300).map((v) => `<a class="vid" style="text-decoration:none;color:inherit" target=_blank href="https://youtu.be/${v.id}"><div class="th"><img loading="lazy" src="${esc(v.thumb)}"><span class="dur">${dur(v.secs)}</span></div><div class="bd"><div class="tt">${esc(v.title)}</div><div class="meta">${esc(v.ch)}</div><div class="row" style="justify-content:space-between;align-items:center;margin-top:auto"><span class="meta">${v.scheduled ? 'agendado ' : ''}${new Date(v.published).toLocaleDateString('pt-BR')} · ${v.scheduled ? '' : ago(v.published)}</span><b>${fmt(v.views)} views</b></div></div></a>`).join('') || '<div class="meta">Nenhum vídeo.</div>'}</div>` : `<div class="card"><table><tr><th></th><th>Vídeo</th><th>Canal</th><th>Data</th><th>Views</th><th>Likes</th><th>Coment.</th><th>Status</th></tr>${rows.slice(0, 300).map((v) => `<tr><td style="width:90px"><img src="${esc(v.thumb)}" width=80 style="border-radius:4px"></td><td><a style="color:var(--t);text-decoration:none" target=_blank href="https://youtu.be/${v.id}">${esc(v.title)}</a><div class="meta">${dur(v.secs)}${v.secs <= 60 ? ' · Short' : ''}</div></td><td class="meta">${esc(v.ch)}</td><td>${new Date(v.published).toLocaleDateString('pt-BR')}<div class="meta">${v.scheduled ? 'agendado' : ago(v.published)}</div></td><td><b>${fmt(v.views)}</b></td><td class="meta">${fmt(v.likes)}</td><td class="meta">${fmt(v.comments)}</td><td><span class="tag ${v.scheduled ? 'wa' : v.privacy === 'public' ? 'ok' : ''}">${v.scheduled ? 'agendado' : v.privacy}</span></td></tr>`).join('') || '<tr><td colspan=8 class="meta">Nenhum vídeo.</td></tr>'}</table></div>`}`;
  $('#nrefresh').onclick = refreshNet; bindWatch();
  $('#ncsv').onclick = () => { const csv = ['canal,data,views,likes,comentarios,status,titulo,url', ...rows.map((v) => [v.ch, v.published.slice(0, 10), v.views, v.likes, v.comments, v.scheduled ? 'agendado' : v.privacy, v.title, 'https://youtu.be/' + v.id].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' })); a.download = 'rede-de-canais.csv'; a.click(); };
  $('#main').querySelectorAll('[data-ch]').forEach((el) => (el.onclick = () => { nf.channel = nf.channel === el.dataset.ch ? '' : el.dataset.ch; drawNet(); }));
  $('#main').querySelectorAll('[data-n]').forEach((el) => (el.onchange = el.oninput = () => { nf[el.dataset.n] = el.value; if (el.dataset.n === 'q') { clearTimeout(drawNet.t); drawNet.t = setTimeout(() => { drawNet(); $('[data-n=q]').focus(); }, 350); } else drawNet(); }));
}

const VIEWS = { ideias, moldes, producao, escritorio: () => officeView({ api, $, esc, tick: (fn, ms) => { timer = setInterval(fn, ms); } }), canais, painel, config };
(async () => { boot = await api('/boot'); $('#foot').textContent = 'v0.1 · roda no seu PC'; go(VIEWS[tab] ? tab : 'ideias'); })();
