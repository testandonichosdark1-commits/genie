// Aba "Escritório": um mapa em pixel art (estilo Gather) onde cada etapa da produção é um personagem na sua mesa,
// com o % real de cada etapa. Sem dependências: tudo desenhado em <canvas>.

const S = 3;            // escala dos pixels
const W = 400, H = 232; // tamanho lógico do mapa

// Cada estação = uma etapa. src: de onde vem o estado (step do Genie ou stage do brollzero).
const ROLES = [
  { id: 'roteiro',     name: 'Roteirista',        icon: '✍️', verb: 'escrevendo o roteiro', src: ['step', 'roteiro'],        hair: '#3b2a1a', shirt: '#8b5cf6', acc: 'glasses',    w: 10 },
  { id: 'thumbnail',   name: 'Designer de thumb', icon: '🎨', verb: 'criando a thumbnail',  src: ['step', 'thumbnail'],      hair: '#d9822b', shirt: '#ec4899', acc: 'beret',      w: 5 },
  { id: 'narracao',    name: 'Narrador',          icon: '🎙️', verb: 'gravando a narração',  src: ['stage', 'narracao'],      hair: '#222',    shirt: '#0ea5e9', acc: 'headset',    w: 5 },
  { id: 'transcricao', name: 'Transcritor',       icon: '👂', verb: 'marcando as palavras', src: ['stage', 'transcricao'],   hair: '#6b4423', shirt: '#14b8a6', acc: 'phones',     w: 4 },
  { id: 'plano',       name: 'Diretor de cena',   icon: '🗺️', verb: 'planejando as cenas',  src: ['stage', 'plano'],         hair: '#111',    shirt: '#f59e0b', acc: 'none',       w: 8 },
  { id: 'footage',     name: 'Pesquisador',       icon: '🔎', verb: 'caçando footage',      src: ['stage', 'footage'],       hair: '#8a5a2b', shirt: '#22c55e', acc: 'none',       w: 12 },
  { id: 'selecao',     name: 'Curador',           icon: '⚖️', verb: 'escolhendo as cenas',  src: ['stage', 'selecao'],       hair: '#999',    shirt: '#64748b', acc: 'glasses',    w: 26 },
  { id: 'render',      name: 'Editor',            icon: '🎬', verb: 'renderizando o vídeo', src: ['stage', 'render'],        hair: '#c0392b', shirt: '#ef4444', acc: 'cap',        w: 25 },
];
// posição de cada mesa (canto superior esquerdo da mesa)
const POS = [[26, 52], [122, 52], [218, 52], [314, 52], [26, 150], [122, 150], [218, 150], [314, 150]];

// sprite 12x10 (cabeça + tronco); H cabelo, S pele, E olho, M boca, C camisa
const SPRITE = [
  '..HHHHHHHH..',
  '.HHHHHHHHHH.',
  '.HHSSSSSSHH.',
  '.HSSESSESSH.',
  '..SSSSSSSS..',
  '..SSSMMSSS..',
  '...CCCCCC...',
  '.CCCCCCCCCC.',
  'CCCCCCCCCCCC',
  'CCCCCCCCCCCC',
];

const fmtT = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// ---- estado de cada estação a partir do job (ou do modo demonstração) ----
function stationStates(job) {
  const out = {};
  const steps = Object.fromEntries((job?.steps || []).map((s) => [s.name, s]));
  const prog = job?.progress?.stages || {};
  const videoStep = steps.video;
  for (const r of ROLES) {
    const [kind, key] = r.src; let st = { state: 'pending', pct: null, note: '', t0: null };
    if (kind === 'step') {
      const s = steps[key]; if (s) st = { state: s.status === 'error' ? 'error' : s.status, pct: s.status === 'done' ? 100 : null, note: '', t0: s.t0 || null, t1: s.t1 || null };
    } else {
      const p = prog[key];
      if (p) st = { state: p.state, pct: p.state === 'done' ? 100 : p.pct, note: p.note || '', t0: p.since ? p.since * 1000 : null };
      else if (videoStep?.status === 'done' || job?.status === 'done') st = { state: 'done', pct: 100, note: '' };
      else if (videoStep?.status === 'running' && key === 'narracao') st = { state: 'running', pct: null, note: 'iniciando', t0: videoStep.t0 };
      if (videoStep?.status === 'error' && st.state === 'running') st.state = 'error';
    }
    out[r.id] = st;
  }
  return out;
}

const overall = (sts) => { let a = 0, t = 0; for (const r of ROLES) { t += r.w; const s = sts[r.id]; a += r.w * (s.state === 'done' ? 1 : s.pct != null ? s.pct / 100 : 0); } return Math.round(100 * a / t); };

// ---- modo demonstração: um job falso que avança sozinho ----
function demoJob(t0) {
  const el = (Date.now() - t0) / 1000, seq = [['roteiro', 9], ['thumbnail', 6], ['narracao', 8], ['transcricao', 4], ['plano', 7], ['footage', 10], ['selecao', 14], ['render', 14]];
  let acc = 0; const steps = [], stages = {};
  for (const [id, dur] of seq) {
    const f = Math.min(1, Math.max(0, (el - acc) / dur)), state = f >= 1 ? 'done' : f > 0 ? 'running' : 'pending';
    if (id === 'roteiro' || id === 'thumbnail') steps.push({ name: id, status: state, t0: state !== 'pending' ? t0 + acc * 1000 : null });
    else stages[id] = { state, pct: f * 100, note: state === 'running' ? `${Math.round(f * 100)}% concluído` : '', since: (t0 + acc * 1000) / 1000 };
    acc += dur;
  }
  steps.push({ name: 'video', status: el > 27 ? (el > acc ? 'done' : 'running') : 'pending', t0: t0 + 27000 });
  return { id: 'demo', title: '7 Things Truckers Found Strange (demonstração)', status: el > acc ? 'done' : 'running', steps, progress: { stages }, logTail: '' };
}

export async function escritorio({ api, $, esc, tick }) {
  const st = { demo: false, demoT0: Date.now(), jobs: [], sel: null, moldName: '' };
  $('#main').innerHTML = `<h1>Escritório</h1><p class="sub">Cada etapa da produção é uma pessoa na sua mesa. A barra mostra o andamento real; o brollzero reporta o % do que está fazendo.</p>
  <div class="row" style="margin-bottom:10px;align-items:flex-end"><div class="grow"><label>Vídeo</label><select id="of"></select></div><button class="b g" id="demo">▶ Demonstração</button></div>
  <canvas id="office" width="${W * S}" height="${H * S}" style="width:100%;max-width:${W * S}px;border-radius:12px;border:1px solid var(--b);image-rendering:pixelated;background:#3f7d3a"></canvas>
  <div class="card" style="margin-top:10px"><div class="row"><b id="otitle" class="grow">—</b><span class="tag" id="ostat"></span></div><div class="meta" id="olog" style="margin-top:6px;font-family:ui-monospace,monospace;white-space:pre-wrap"></div></div>`;
  const cv = $('#office'), ctx = cv.getContext('2d');

  const load = async () => {
    st.jobs = await api('/jobs');
    const sel = $('#of'); if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = st.jobs.map((j) => `<option value="${j.id}">${esc(j.title)} — ${j.status}</option>`).join('') || '<option value="">(nenhum vídeo na fila: use a Demonstração)</option>';
    const run = st.jobs.find((j) => j.status === 'running') || st.jobs.slice().sort((a, b) => b.created - a.created)[0];
    sel.value = st.sel && st.jobs.some((j) => j.id === st.sel) ? st.sel : (cur && st.jobs.some((j) => j.id === cur) ? cur : run?.id || '');
    st.sel = sel.value;
  };
  $('#of').onchange = (e) => { st.sel = e.target.value; };
  $('#demo').onclick = () => { st.demo = !st.demo; st.demoT0 = Date.now(); $('#demo').textContent = st.demo ? '■ Parar demonstração' : '▶ Demonstração'; };
  await load(); tick(load, 2500);

  // ---------------- desenho ----------------
  const px = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x * S), Math.round(y * S), Math.round(w * S), Math.round(h * S)); };
  const txt = (s, x, y, size, color, align = 'left', bold = true) => { ctx.fillStyle = color; ctx.font = `${bold ? 'bold ' : ''}${size * S}px ui-monospace, Menlo, monospace`; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(s, x * S, y * S); };
  const emoji = (e, x, y, size) => { ctx.font = `${size * S}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.fillText(e, x * S, y * S); };

  function tree(x, y) { px(x + 6, y + 18, 4, 8, '#6b4a2b'); px(x, y + 4, 16, 16, '#2f6b2f'); px(x + 3, y, 10, 8, '#3d8a3a'); px(x + 2, y + 8, 5, 4, '#4aa046'); }
  function background(t) {
    px(0, 0, W, H, '#3f7d3a');
    for (let i = 0; i < 160; i++) { const x = (i * 53) % W, y = (i * 97) % H; px(x, y, 2, 1, i % 3 ? '#478a41' : '#37702f'); }
    px(0, 0, W, 34, '#a9744a'); for (let x = 0; x < W; x += 20) px(x, 0, 1, 34, '#9a6a43'); px(0, 33, W, 2, '#7d5535'); // piso de madeira
    px(150, 6, 100, 22, '#3949ab'); px(152, 8, 96, 18, '#4a5ac4'); px(185, 11, 30, 12, '#2c3a8c'); // tapete + sofá
    px(20, 7, 26, 18, '#4a2f1b'); px(24, 10, 8, 12, '#6b7ce0'); px(34, 10, 8, 12, '#6b7ce0'); // mesa de reunião
    tree(2, 36); tree(380, 36); tree(2, 196); tree(380, 196);
    px(345, 8, 38, 20, '#e8e1d2'); px(347, 10, 12, 8, '#7fb5d6'); px(361, 10, 8, 8, '#7fb5d6'); px(349, 26, 6, 4, '#222'); px(371, 26, 6, 4, '#222'); // trailer/caminhão
    txt('GENIE · ESTÚDIO', 200, 31, 5, '#fff3d6', 'center');
  }
  function sprite(x, y, role, stt, f) {
    const pal = { H: role.hair, S: '#f1c9a5', E: '#1b1b1b', M: '#b5524a', C: stt.state === 'pending' ? shade(role.shirt) : role.shirt };
    const bob = stt.state === 'running' ? (f % 2) : 0;
    SPRITE.forEach((row, ry) => [...row].forEach((ch, rx) => { if (ch !== '.') px(x + rx, y + ry + bob, 1, 1, pal[ch]); }));
    if (stt.state === 'pending') { px(x + 3, y + 3 + bob, 2, 1, '#f1c9a5'); px(x + 7, y + 3 + bob, 2, 1, '#f1c9a5'); } // olhos fechados
    const a = role.acc;
    if (a === 'glasses') { px(x + 2, y + 3 + bob, 4, 1, '#111'); px(x + 6, y + 3 + bob, 4, 1, '#111'); px(x + 5, y + 3 + bob, 2, 1, '#111'); }
    if (a === 'headset' || a === 'phones') { px(x + 1, y + 1 + bob, 10, 1, '#222'); px(x, y + 2 + bob, 2, 4, '#222'); px(x + 10, y + 2 + bob, 2, 4, '#222'); if (a === 'headset') px(x + 1, y + 5 + bob, 4, 1, '#222'); }
    if (a === 'cap') { px(x + 1, y + bob, 10, 2, '#1d4ed8'); px(x + 6, y + 2 + bob, 6, 1, '#1d4ed8'); }
    if (a === 'beret') { px(x + 1, y + bob, 9, 2, '#be185d'); px(x + 4, y - 1 + bob, 3, 1, '#be185d'); }
  }
  function shade(c) { return '#' + c.slice(1).match(/../g).map((h) => Math.round(parseInt(h, 16) * 0.55).toString(16).padStart(2, '0')).join(''); }

  function station(i, role, s, f, now) {
    const [x, y] = POS[i]; const active = s.state === 'running', done = s.state === 'done', err = s.state === 'error';
    px(x - 4, y + 22, 72, 2, 'rgba(0,0,0,.18)');
    sprite(x + 18, y - 4, role, s, f);                                      // pessoa atrás da mesa
    px(x, y + 12, 48, 18, '#7a4f2e'); px(x, y + 12, 48, 3, '#9b6a42'); px(x, y + 28, 48, 2, '#5c3a20');  // mesa
    const glow = err ? '#ef4444' : done ? '#34d399' : active ? '#22d3ee' : '#27303a';
    px(x + 14, y + 4, 22, 11, '#1a1f26'); px(x + 15, y + 5, 20, 8, glow); px(x + 23, y + 15, 4, 2, '#1a1f26');  // monitor
    if (active) for (let l = 0; l < 3; l++) px(x + 17, y + 6 + ((l * 3 + Math.floor(now / 250)) % 7), 8 + ((l * 5) % 9), 1, '#e6fbff');
    if (done) { px(x + 20, y + 8, 2, 2, '#fff'); px(x + 22, y + 10, 2, 2, '#fff'); px(x + 24, y + 6, 2, 5, '#fff'); }
    if (err) txt('!', x + 25, y + 9, 8, '#fff', 'center');
    const hy = y + 13 + (active ? (f % 2) : 0);
    px(x + 14, hy, 4, 2, '#f1c9a5'); px(x + 32, hy + (active ? ((f + 1) % 2) - (f % 2) : 0), 4, 2, '#f1c9a5'); // mãos no teclado
    px(x + 12, y + 17, 26, 3, '#cfd6dd');                                  // teclado
    // etiqueta de nome
    const dot = err ? '#ef4444' : active ? '#34d399' : done ? '#22d3ee' : '#6b7280';
    px(x - 6, y - 14, 60, 9, 'rgba(15,15,25,.82)'); px(x - 4, y - 11, 3, 3, dot);
    txt(role.name, x + 1, y - 9.5, 4.1, '#fff');
    emoji(role.icon, x + 62, y - 9.5, 7);
    // barra de progresso
    const by = y + 33, bw = 66;
    px(x - 6, by, bw, 8, 'rgba(15,15,25,.85)');
    const pct = done ? 100 : s.pct;
    if (pct != null) { px(x - 5, by + 1, (bw - 2) * pct / 100, 6, err ? '#ef4444' : done ? '#34d399' : '#22d3ee'); }
    else if (active) { const o = (now / 40) % (bw - 2); px(x - 5 + o * 0.6, by + 1, 18, 6, '#22d3ee'); }
    txt(pct != null ? `${Math.round(pct)}%` : active ? fmtT(now - (s.t0 || now)) : '—', x - 3 + bw / 2, by + 4.2, 4.6, pct != null && pct > 55 ? '#06222a' : '#e8f7fb', 'center');
    // balão de fala
    if (active) {
      const msg = s.note || role.verb; const w = Math.min(70, 8 + msg.length * 2.6);
      px(x + 24 - w / 2 + 8, y - 28, w, 11, '#fff'); px(x + 30, y - 18, 3, 3, '#fff');
      txt(msg.length > 26 ? msg.slice(0, 25) + '…' : msg, x + 32, y - 22.3, 3.8, '#111', 'center', false);
    } else if (s.state === 'pending') txt(f % 2 ? 'z' : 'Z', x + 36, y - 6, 5, '#e5e7eb');
    else if (done) txt('✓', x + 38, y - 6, 7, '#34d399', 'center');
  }

  function frame() {
    if (!document.getElementById('office')) return;               // saiu da aba: encerra o loop
    const now = Date.now(), f = Math.floor(now / 280);
    const job = st.demo ? demoJob(st.demoT0) : st.jobs.find((j) => j.id === st.sel) || null;
    const sts = stationStates(job);
    background(now);
    ROLES.forEach((r, i) => station(i, r, sts[r.id], f, now));
    const tot = job ? overall(sts) : 0;
    px(0, H - 14, W, 14, 'rgba(10,10,20,.88)'); px(6, H - 9, 300, 5, '#2a2a3c'); px(6, H - 9, 300 * tot / 100, 5, '#8b5cf6');
    txt(job ? `Progresso total  ${tot}%` : 'Nenhum vídeo em produção', 312, H - 6.5, 5, '#fff');
    const j = job;
    $('#otitle').textContent = j ? j.title : '—';
    const stat = $('#ostat'); stat.textContent = j ? j.status : ''; stat.className = 'tag ' + (j?.status === 'done' ? 'ok' : j?.status === 'error' ? 'er' : j?.status === 'running' ? 'run' : 'wa');
    $('#olog').textContent = j?.error ? '⚠ ' + j.error : (j?.logTail || '').trim().split('\n').slice(-4).join('\n');
    requestAnimationFrame(() => setTimeout(frame, 120));
  }
  frame();
}
