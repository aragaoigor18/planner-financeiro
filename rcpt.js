// ================= Comprovantes (v49) =================
// Entrada: Atalho do iOS (OCR no próprio iPhone) copia "PLANNER-COMPROVANTE v1 / texto / ---IMAGEM--- / base64"
// para a área de transferência; aqui o botão "Colar do Atalho" lê. Nada vai em URL, log ou serviço externo.
// Imagens e dados do comprovante ficam SÓ neste aparelho (IndexedDB). Nos dados sincronizados entra apenas,
// opcionalmente, rid (identificador do comprovante) no pagamento ou no lançamento avulso, para evitar duplicidade.
P.receipt = '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>';
P.image = '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4 18 5-5 4 4 3-3 4 4"/>';
P.clip = '<rect x="7" y="4" width="10" height="4" rx="1"/><path d="M8 6H6a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1h-2"/>';
MENU_ITEMS.splice(MENU_ITEMS.findIndex(m => m[0] === 'report') + 1, 0, ['rcpt', 'Comprovantes', 'receipt', 'comprovante atalho pix boleto imagem recibo']);
VIA.transferencia = 'Transferência';
const RC = { meta: [], ready: false };
const rcLive = () => RC.meta.filter(x => !x.del && !x.dupOf); // del: exclusão aguardando envio; dupOf: mesma imagem já veio de outro aparelho
const RC_VIA = { pix: 'Pix', boleto: 'Boleto', debito: 'Débito', credito: 'Crédito', transferencia: 'Transferência' };

// ---------- Armazenamento local ----------
function rcDb() {
  return rcDb.p ||= new Promise((ok, no) => {
    const r = indexedDB.open('planner-rcpt', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'id' }); r.result.createObjectStore('img'); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
async function rcTx(store, mode, fn) {
  const db = await rcDb();
  return new Promise((ok, no) => { const t = db.transaction(store, mode), s = t.objectStore(store), res = fn(s); t.oncomplete = () => ok(res && res.result); t.onerror = () => no(t.error); });
}
async function rcLoad() { try { RC.meta = (await rcTx('meta', 'readonly', s => s.getAll())) || []; } catch (e) { console.warn('comprovantes', e && e.name); RC.meta = []; } RC.ready = true; }
async function rcPut(m, blob, keepT) { if (!keepT) m.t = Date.now(); await rcTx('meta', 'readwrite', s => s.put(m)); if (blob) await rcTx('img', 'readwrite', s => s.put(blob, m.id)); const i = RC.meta.findIndex(x => x.id === m.id); i >= 0 ? RC.meta[i] = m : RC.meta.push(m); }
async function rcDel(id) { await rcTx('meta', 'readwrite', s => s.delete(id)); await rcTx('img', 'readwrite', s => s.delete(id)); RC.meta = RC.meta.filter(x => x.id !== id); }
const rcImg = id => rcTx('img', 'readonly', s => s.get(id));
// Terminou de ler os comprovantes: atualiza a contagem da caixa de entrada
rcLoad().then(() => { if ((ui.tab === 'home' || ui.tab === 'inbox') && !document.querySelector('#sheet-root .sheet') && !(typeof lk !== 'undefined' && lk.locked)) render(); });

// ---------- Leitura do texto (OCR feito pelo iPhone) ----------
const MES = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
function parseReceipt(text) {
  const t = String(text || ''), lines = t.split(/\r?\n/).map(s => s.trim()).filter(Boolean), n = norm(t), r = {};
  const money = s => { const m = s.match(/R\$\s*-?\s*([\d.]+,\d{2})/); return m ? parseMoney(m[1]) : null; };
  const vl = lines.find(l => /valor/i.test(l) && money(l)) || lines.find(l => money(l));
  if (vl) r.amount = money(vl); else { const i = lines.findIndex(l => /valor/i.test(l)); if (i >= 0 && lines[i + 1]) { const v = money(lines[i + 1]) ?? parseMoney(lines[i + 1]); if (v > 0) r.amount = v; } }
  let m = t.match(/\b(\d{2})\/(\d{2})\/(\d{4})\b/);
  if (m) r.date = `${m[3]}-${m[2]}-${m[1]}`;
  else if ((m = n.match(/\b(\d{1,2}) (?:de )?(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]* (?:de )?(\d{4})\b/))) r.date = `${m[3]}-${pad(MES[m[2]])}-${pad(+m[1])}`;
  if ((m = t.match(/\bE[0-9A-Za-z]{31}\b/))) r.ext = m[0]; // id fim a fim do Pix
  else {
    const i = lines.findIndex(l => /(id da transa|autentica|identificador|n[ºo°.]* (do )?comprovante|n[ºo°.]* de controle|id:)/i.test(l));
    if (i >= 0) { const after = lines[i].split(':').slice(1).join(':').trim() || lines[i + 1] || ''; const v = after.replace(/\s/g, ''); if (/^[0-9A-Za-z.\-/]{6,}$/.test(v)) r.ext = v; }
  }
  const KW = /^(nome do recebedor|quem recebeu|pago para|destinat[aá]rio|benefici[aá]rio|favorecido|recebedor|destino|para)\b\s*:?\s*/i;
  const ki = lines.findIndex(l => KW.test(l));
  if (ki >= 0) {
    const rest = lines[ki].replace(KW, '').trim(), v = rest.length > 1 ? rest : lines[ki + 1] || '';
    if (v && !/\d{3}\.\d{3}|\*{3}|^E[0-9A-Za-z]{31}$|R\$/.test(v)) r.name = v.slice(0, 60);
  }
  r.via = /\bpix\b/.test(n) ? 'pix' : /boleto/.test(n) ? 'boleto' : /\bted\b|\bdoc\b|transfer/.test(n) ? 'transferencia' : /debito/.test(n) ? 'debito' : /credito|cartao/.test(n) ? 'credito' : '';
  const pos = { itau: n.search(/\bitau\b/), santander: n.search(/santander/), mercadopago: n.search(/mercado ?pago/) };
  const found = Object.entries(pos).filter(([, p]) => p >= 0).sort((a, b) => a[1] - b[1]);
  r.bank = found.length ? found[0][0] : '';
  return r;
}

// ---------- Imagem: compressão legível e miniatura ----------
function loadImg(blob) { return new Promise((ok, no) => { const u = URL.createObjectURL(blob), im = new Image(); im.onload = () => { URL.revokeObjectURL(u); ok(im); }; im.onerror = () => { URL.revokeObjectURL(u); no(new Error('imagem')); }; im.src = u; }); }
async function shrink(im, max, q) {
  const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
  c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', q));
}
const blobToData = b => new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); });
async function sha256(buf) { const h = await crypto.subtle.digest('SHA-256', buf); return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join(''); }
async function makeDraft(bytes, text, file) {
  const hash = await sha256(bytes), im = await loadImg(new Blob([bytes]));
  let img; // cópia comprimida adaptativa: legível e até ~350 KB
  for (const [mx, q] of [[1400, 0.72], [1200, 0.65], [1000, 0.6], [900, 0.5], [800, 0.45]]) { img = await shrink(im, mx, q); if (img.size <= 350000) break; }
  const thumb = await blobToData(await shrink(im, 160, 0.6)), ch = await sha256(await img.arrayBuffer());
  const p = parseReceipt(text);
  return { id: uid(), at: Date.now(), hash, ch, thumb, text: String(text || '').slice(0, 4000), ...p, ...(file ? { file } : {}), unsure: ['amount', 'date', 'name', 'via', 'bank', 'ext'].filter(k => !p[k]), img };
}
function fromShortcut(s) {
  s = String(s || '');
  if (!/^\s*PLANNER-COMPROVANTE/.test(s)) throw new Error('formato');
  const [head, b64] = s.split('---IMAGEM---');
  let text = head.replace(/^\s*PLANNER-COMPROVANTE[^\n]*\n?/, ''), file = '';
  const fm = text.match(/^\s*ARQUIVO:\s*([^\n]+)\n?/); // v2: nome do original salvo no iCloud Drive
  if (fm) { file = fm[1].trim().slice(0, 200); text = text.slice(fm[0].length); }
  const bin = atob(String(b64 || '').replace(/[^A-Za-z0-9+/=]/g, ''));
  if (!bin.length) throw new Error('sem imagem');
  const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, text, file };
}

// ---------- Duplicidade ----------
// Bloqueia: mesmo id ou mesma imagem já guardada como comprovante. Mesmo id num pagamento/extrato: só vincula.
function rcDupBlock(d) {
  return rcLive().find(x => x.id !== d.id && ((d.ext && x.ext === d.ext) || (d.hash && x.hash === d.hash))) || null;
}
function rcExisting(ext) { // lançamento já registrado/importado com o mesmo id
  if (!ext) return null;
  const A = state.paidAdj || {}, k = Object.keys(A).find(k => A[k] && A[k].rid === ext);
  if (k && state.paid[k]) return { kind: 'ev', id: k };
  const e = state.entries.find(e => e.rid === ext || (e.work && e.work.ext === ext));
  if (e) return { kind: 'ev', id: 'e:' + e.id };
  const t = state.tx.find(t => t.ext === ext);
  return t ? { kind: 'tx', id: t.id } : null;
}
const rcLikely = d => rcLive().filter(x => x.id !== d.id && d.amount && Math.abs((x.amount || 0) - d.amount) < 0.01 && x.date && d.date && Math.abs(toDate(x.date) - toDate(d.date)) <= 864e5);

// ---------- Sugestões de vínculo ----------
function rcTargets(d, q) {
  const ym = ymOf(d.date || todayStr()), out = [], amt = d.amount || 0, near = (a, b, n) => a && b && Math.abs(toDate(a) - toDate(b)) <= n * 864e5;
  for (const m of [ymAdd(ym, -1), ym, ymAdd(ym, 1)]) for (const ev of eventsOf(m)) {
    if (ev.kind !== 'expense') continue;
    const ok = amt && Math.abs(ev.amount - amt) < 0.01 && near(ev.date, d.date, 20);
    out.push({ v: 'ev:' + ev.key, ok, paid: ev.paid, t: ev.name, s: `${ev.type === 'card' ? 'Fatura' : 'Conta'} · vence ${shortDate(ev.date)}${ev.paid ? ' · já paga (só vincula)' : ''}`, amount: ev.amount, date: ev.date });
  }
  for (const t of state.tx) if (t.amount < 0 && near(t.date, d.date || todayStr(), 31)) {
    const ok = amt && Math.abs(-t.amount - amt) < 0.01 && near(t.date, d.date, 3);
    out.push({ v: 'tx:' + t.id, ok, paid: true, t: t.name, s: `Extrato ${accName(t.accountId)} · ${shortDate(t.date)} · já importado (só vincula)`, amount: -t.amount, date: t.date });
  }
  const qq = norm(q || '');
  return out.filter(o => o.ok || (qq && norm(o.t).includes(qq)) || (!qq && false))
    .sort((a, b) => (b.ok - a.ok) || (a.paid - b.paid) || a.date.localeCompare(b.date)).slice(0, 12);
}

// ---------- Tela: aba Comprovantes ----------
function viewRcpt() {
  const ym = ui.rcYm ||= ymOf(todayStr()), f = ui.rcF || 'all';
  const nav = card(`<div class="monthnav month-pill"><button class="icon-btn" data-action="rc-ym" data-ym="${ymAdd(ym, -1)}" aria-label="Mês anterior">${ic('left')}</button><h2>${monthYear(ym)}</h2><button class="icon-btn" data-action="rc-ym" data-ym="${ymAdd(ym, 1)}" aria-label="Próximo mês">${ic('right')}</button></div>`);
  const pend = rcLive().filter(x => !x.link).length;
  return `${pageTitle('Comprovantes', 'menu')}
  <div class="wrap rcpt-page">
    ${nav}
    ${pend ? `<button class="alert-strip warn" data-action="rc-f" data-f="pending">${ic('warn')}<span class="grow"><b>${pend} comprovante${pend > 1 ? 's' : ''} pendente${pend > 1 ? 's' : ''}</b> sem vínculo · não mexem no saldo</span>${ic('right', 'chev')}</button>` : ''}
    <div class="btns"><button class="btn primary" data-action="rc-paste">${ic('clip')} Colar do Atalho</button><label class="btn outline">${ic('image')} Escolher imagem<input id="rc-file" type="file" accept="image/*" hidden></label></div>
    <label class="search mt-3">${ic('search')}<input id="rc-q" type="search" placeholder="Buscar destinatário, valor ou id" value="${esc(ui.rcQ || '')}" aria-label="Buscar comprovantes"></label>
    <div class="seg mt-2">${[['all', 'Todos'], ['linked', 'Vinculados'], ['pending', 'Pendentes']].map(([k, v]) => `<button data-action="rc-f" data-f="${k}" class="${f === k ? 'on' : ''}">${v}</button>`).join('')}</div>
    <div id="rc-list">${rcListHtml()}</div>
    <button class="link-row mt-3" data-action="rc-help"><span class="lr-ic">${ic('sparkle')}</span><span class="grow">Como configurar o Atalho no iPhone</span>${ic('right', 'chev')}</button>
    <div id="rc-cloud">${rcCloudLine()}</div>
  </div>`;
}
function rcListHtml() {
  if (!RC.ready) return '<p class="small mt-3">Carregando…</p>';
  const ym = ui.rcYm, f = ui.rcF || 'all', q = norm(ui.rcQ || '');
  const list = rcLive().filter(x => (f === 'pending' ? !x.link : f === 'linked' ? !!x.link : true))
    .filter(x => f === 'pending' || ymOf(x.date || ymOf(todayStr()) + '-01') === ym)
    .filter(x => !q || norm(`${x.name || ''} ${x.ext || ''} ${fmtInput(x.amount || 0)} ${BANKS[x.bank] ? BANKS[x.bank].name : ''}`).includes(q))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.at - a.at);
  if (!list.length) return emptyState('receipt', f === 'pending' ? 'Nenhum comprovante pendente' : `Nenhum comprovante em ${monthLabel(ym)}`, 'Compartilhe o comprovante do app do banco para o Atalho “Planner” e toque em Colar do Atalho.');
  return card(list.map(x => `<button class="item" data-action="rc-open" data-id="${x.id}">
    ${state.hidden || !x.thumb ? `<div class="ic">${ic('receipt')}</div>` : `<img class="rc-thumb" src="${x.thumb}" alt="">`}
    <div class="grow"><div class="t">${esc(x.name || 'Destinatário não lido')}</div><div class="s">${x.date ? shortDate(x.date) : 'sem data'} · ${RC_VIA[x.via] || 'forma ?'}${x.bank && BANKS[x.bank] ? ' · ' + BANKS[x.bank].name : ''}${x.link ? '' : ' · <span class="badge soon">pendente</span>'}</div></div>
    <div class="v">${money(x.amount || 0)}</div></button>`).join(''), 'list-card');
}

// ---------- Confirmação (nunca automática) ----------
function sheetRcptConfirm(d) {
  ui.rcDraft = d;
  const block = rcDupBlock(d), ex = rcExisting(d.ext), un = k => (d.unsure || []).includes(k) ? ' is-uncertain' : '';
  const acc = d.acc || (state.accounts.find(a => a.bank === d.bank) || {}).id || '';
  const likely = rcLikely(d);
  openSheet(`${sheetHead(d.edit ? 'Vincular comprovante' : 'Confirmar comprovante')}
  <form data-form="rc" id="rc-form">
    ${state.hidden ? `<p class="small">Imagem oculta (olho ligado).</p>` : `<button type="button" class="rc-prev" data-action="rc-zoom" aria-label="Ampliar imagem"><img id="rc-img" alt="Comprovante"></button>`}
    ${block ? `<div class="alert-strip mt-2">${ic('warn')}<span class="grow"><b>Comprovante já guardado</b> (${block.ext && block.ext === d.ext ? 'mesmo identificador' : 'mesma imagem'}). Não dá para registrar duas vezes.</span></div>` : ''}
    ${!block && likely.length ? `<div class="alert-strip warn mt-2">${ic('warn')}<span class="grow">Já existe comprovante de mesmo valor e data próxima. Confira se não é o mesmo.</span></div>` : ''}
    ${d.unsure && d.unsure.length ? `<p class="sheet-hint mt-2">Campos com borda laranja não foram lidos com certeza: confira antes de confirmar.</p>` : ''}
    <div class="fields2">
      ${field('Valor', `<input name="amount" inputmode="decimal" value="${d.amount ? fmtInput(d.amount) : ''}" placeholder="0,00" required>`, 'money' + un('amount'))}
      ${field('Data', `<input name="date" type="date" value="${d.date || todayStr()}" required>`, un('date').trim())}
    </div>
    ${field('Destinatário', `<input name="name" value="${esc(d.name || '')}" placeholder="Quem recebeu" required>`, un('name').trim())}
    <div class="fields2">
      ${field('Forma', `<select name="via"><option value="">Escolha</option>${Object.entries(RC_VIA).map(([k, v]) => `<option value="${k}" ${k === d.via ? 'selected' : ''}>${v}</option>`).join('')}</select>`, un('via').trim())}
      ${field('Banco', hasAccounts() ? `<select name="acc"><option value="">Não identificado</option>${state.accounts.map(a => `<option value="${a.id}" ${a.id === acc ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>` : `<input value="Sem contas cadastradas" disabled>`, un('bank').trim())}
    </div>
    ${field('Identificador', `<input name="ext" value="${esc(d.ext || '')}" placeholder="ID da transação (opcional)">`, un('ext').trim())}
    ${field('Categoria (só para despesa nova)' + cmHint(d.name), `<select name="cat"><option value="">Automática</option>${EXP_CATS.map(k => `<option value="${k}">${CATS[k].name}</option>`).join('')}</select>`)}
    <div class="section-title"><span class="grow">Vincular a</span></div>
    ${ex ? `<p class="sheet-hint">Este identificador já está num lançamento registrado ou importado: o comprovante só será vinculado, sem descontar de novo.</p>` : ''}
    <label class="search">${ic('search')}<input id="rc-find" type="search" placeholder="Buscar conta ou lançamento" aria-label="Buscar conta ou lançamento"></label>
    <div id="rc-targets">${rcTargetsHtml(d, '', ex)}</div>
    <div class="btns"><button class="btn primary block" ${block ? 'disabled' : ''}>Confirmar</button></div>
  </form>`);
  if (!state.hidden) rcShowImg(d, '#rc-img');
}
function rcTargetsHtml(d, q, ex) {
  const opt = (v, t, s, amount, extra = '') => `<label class="item rc-opt"><input type="radio" name="target" value="${esc(v)}" required ${extra}><div class="grow"><div class="t">${t}</div><div class="s">${s}</div></div>${amount != null ? `<div class="v">${money(amount)}</div>` : ''}</label>`;
  if (ex) {
    const lbl = ex.kind === 'tx' ? (state.tx.find(t => t.id === ex.id) || {}).name : (findEv(ex.id) || {}).name;
    return opt(`${ex.kind}:${ex.id}`, esc(lbl || 'Lançamento registrado'), 'Mesmo identificador · só vincula', null, 'checked') + opt('pending', 'Deixar pendente', 'Guarda o comprovante sem vincular e sem mexer no saldo', null);
  }
  const list = rcTargets(d, q);
  return `${list.length ? list.map(o => opt(o.v, esc(o.t), (o.ok ? '<span class="badge ok">compatível</span> ' : '') + o.s, o.amount)).join('') : `<p class="small">${q ? 'Nada encontrado com essa busca.' : 'Nenhuma conta ou lançamento com o mesmo valor. Busque acima ou escolha uma opção abaixo.'}</p>`}
    ${opt('avulso', 'Lançamento avulso', 'Cria uma despesa paga com estes dados (sai do banco escolhido)', null)}
    ${opt('pending', 'Deixar pendente', 'Guarda o comprovante sem vincular e sem mexer no saldo', null)}`;
}
async function rcShowImg(d, sel) {
  const blob = d.img || await rcImgAny(d), el = $(sel);
  if (blob && el) { const u = URL.createObjectURL(blob); el.onload = () => URL.revokeObjectURL(u); el.src = u; }
}
// Aplica o vínculo escolhido. Pagamento/lançamento já registrado ou extrato: só vincula (não desconta de novo).
function rcApply(d, target) {
  if (target === 'pending') return null;
  const [kind, ...rest] = target.split(':'), id = rest.join(':');
  const via = d.via === 'transferencia' ? 'transferencia' : d.via || undefined;
  if (kind === 'tx') return { kind: 'tx', id };
  if (kind === 'ev') {
    const ev = findEv(id); if (!ev) throw new Error('Conta não encontrada');
    if (!ev.paid) {
      if (via === 'credito') { const c = cardsForAcc(d.acc)[0]; if (!c) throw new Error('Cadastre um cartão para pagar no crédito'); applyPaid(ev, true, { via, acc: d.acc, pd: d.date, card: c.id, inMark: d.inMark }); }
      else applyPaid(ev, true, via ? { via, acc: d.acc, pd: d.date, inc: d.inc } : { pd: d.date, inc: d.inc });
    }
    const a = (state.paidAdj || {})[id]; if (a && d.ext && !a.rid) a.rid = d.ext;
    return { kind: 'ev', id };
  }
  // avulso: despesa paga com os dados do comprovante
  const en = { id: uid(), kind: 'expense', name: d.name, amount: d.amount, date: d.date, category: d.cat || guessCategory(d.name, -d.amount, d.name) || 'outros', accountId: d.acc || null, installments: 1, ...(d.ext ? { rid: d.ext } : {}), ...(d.cat ? { cat64: { m: 'own' } } : cmMark(d.name)) };
  if (d.cat) cmConfirm({ name: d.name, cat: d.cat, t: 'e:' + en.id, origin: 'receipt' });
  if (via === 'credito') { const c = cardsForAcc(d.acc)[0]; if (!c) throw new Error('Cadastre um cartão para lançar no crédito'); en.cardId = c.id; en.accountId = null; if (d.inMark) en.inMark = true; state.entries.push(en); return { kind: 'entry', id: en.id }; } // compra na fatura: não mexe no saldo agora
  en.createdAt65 = Date.now();
  state.entries.push(en);
  applyPaid({ key: 'e:' + en.id, kind: 'expense', amount: en.amount, accountId: en.accountId, date: en.date }, true, via ? { via, acc: d.acc, pd: d.date, inc: d.inc } : { inc: d.inc });
  return { kind: 'ev', id: 'e:' + en.id };
}
function rcLinkTxt(x) {
  if (!x.link) return 'Pendente · não mexe no saldo';
  if (x.link.kind === 'tx') { const t = state.tx.find(t => t.id === x.link.id); return t ? `Extrato · ${esc(t.name)} · ${shortDate(t.date)}` : 'Lançamento do extrato (não está mais aqui)'; }
  if (x.link.kind === 'entry') { const en = state.entries.find(e => e.id === x.link.id); return en ? `Compra no cartão · ${esc(en.name)}` : 'Compra (não está mais aqui)'; }
  const ev = findEv(x.link.id); return ev ? `${esc(ev.name)} · ${ev.paid ? 'paga' : 'em aberto'}` : 'Lançamento (não está mais aqui)';
}
function sheetRcpt(id) {
  const x = RC.meta.find(r => r.id === id); if (!x) return;
  openSheet(`${sheetHead('Comprovante')}
    ${state.hidden ? `<p class="small">Imagem oculta (olho ligado).</p>` : `<button type="button" class="rc-prev" data-action="rc-zoom" aria-label="Ampliar imagem"><img id="rc-img" alt="Comprovante"></button>`}
    ${card(`<div class="sum-lbl">${esc(x.name || 'Destinatário não lido')}</div><div class="sum-value">${money(x.amount || 0)}</div>
      <div class="kv"><span class="grow">Data</span><b>${x.date ? shortDate(x.date) : '—'}</b></div>
      <div class="kv"><span class="grow">Forma</span><b>${RC_VIA[x.via] || 'não informada'}</b></div>
      <div class="kv"><span class="grow">Banco</span><b>${esc(accName(x.acc) || (BANKS[x.bank] || {}).name || 'não identificado')}</b></div>
      ${x.ext ? `<div class="kv"><span class="grow">Identificador</span><b class="rc-id">${esc(x.ext)}</b></div>` : ''}
      <div class="kv"><span class="grow">Original no iCloud</span><b class="rc-id">${x.file ? esc(x.file) : 'não informado'}</b></div>
      <div class="kv"><span class="grow">Cópia no Planner</span><b>${rcCloudTxt(x)}</b></div>
      <div class="sep"></div>
      ${x.link && x.link.kind === 'ev' && findEv(x.link.id) ? linkRow('check', rcLinkTxt(x), '', 'rc-go', `data-key="${esc(x.link.id)}"`) : `<p class="small">${rcLinkTxt(x)}</p>`}`)}
    <div class="btns">${x.link ? '' : `<button class="btn primary" data-action="rc-link" data-id="${x.id}">Vincular agora</button>`}<button class="btn outline" data-action="rc-export" data-id="${x.id}">${ic('download')} Exportar imagem</button></div>
    <button class="btn ghost danger-text block" data-action="rc-del" data-id="${x.id}">Apagar anexo do Planner</button>
    ${x.file ? `<button class="btn ghost block" data-action="rc-orig" data-id="${x.id}">Apagar o original no iCloud…</button>` : ''}
    <p class="note text-center">Apagar o anexo não apaga o pagamento, não muda saldos e não apaga o original no iCloud.</p>`);
  if (!state.hidden) rcShowImg(x, '#rc-img');
}
// Na conta paga: atalho para o comprovante (só neste aparelho)
function rcptRowFor(key) { const x = rcLive().find(r => r.link && r.link.kind === 'ev' && r.link.id === key); return x ? linkRow('receipt', 'Ver comprovante', '', 'rc-open', `data-id="${x.id}"`) : ''; }
function sheetRcHelp() {
  openSheet(`${sheetHead('Atalho “Planner” no iPhone')}
    <p class="sheet-hint">O Atalho guarda o <b>original</b> no iCloud Drive e copia o texto e uma imagem para você colar aqui. A leitura do texto é feita no próprio iPhone. Monte uma vez no app Atalhos (ou atualize o que já existe):</p>
    <ol class="note steps">
      <li>Novo atalho, nome <b>Planner</b>. Em Detalhes, ligue <b>Mostrar na Planilha de Compartilhamento</b> e aceite <b>Imagens</b> e <b>PDFs</b>.</li>
      <li>Se vier PDF: <b>Criar Imagem da Página do PDF</b> (página 1). Chame o resultado de <b>Imagem</b>; se for imagem, use a própria Entrada.</li>
      <li><b>Extrair Texto da Imagem</b> (Imagem).</li>
      <li><b>Corresponder Texto</b> <code>R\$\s?[\d.]+,\d{2}</code> no Texto Extraído → <b>Obter Item da Lista</b> (primeiro) = <b>Valor</b>.</li>
      <li><b>Corresponder Texto</b> <code>(?:Para|Destino|Favorecido|Recebedor)\s*:?\s*([^\n]+)</code> → <b>Obter Grupo no Índice</b> 1 = <b>Destinatário</b> (se vier vazio, use “sem-nome”).</li>
      <li><b>Corresponder Texto</b> <code>E[0-9A-Za-z]{31}</code> → <b>Substituir Texto</b> <code>^.*(.{6})$</code> por <code>-$1</code> = <b>ID curto</b> (pode ficar vazio).</li>
      <li><b>Formatar Data</b> (Data Atual) <code>yyyy-MM</code> = <b>Mês</b> e <code>yyyy-MM-dd</code> = <b>Dia</b>.</li>
      <li><b>Texto</b>: <code>Dia-Valor-Destinatário ID curto</code> (sem barras) = <b>Nome</b>.</li>
      <li><b>Salvar Arquivo</b>: a <b>Entrada do Atalho</b> (original integral, sem reduzir) em iCloud Drive, caminho <code>Planner/Comprovantes/Mês/Nome</code>; desligue “Perguntar Onde Salvar” e “Substituir se o arquivo existir”.</li>
      <li><b>Redimensionar Imagem</b> (Imagem) largura 1200 → <b>Converter Imagem</b> em JPEG, qualidade média → <b>Codificar com Base64</b>.</li>
      <li><b>Texto</b>, nesta ordem: <code>PLANNER-COMPROVANTE v2</code>, na linha seguinte <code>ARQUIVO: Planner/Comprovantes/Mês/Nome</code>, depois o Texto Extraído, uma linha <code>---IMAGEM---</code> e o Texto Codificado.</li>
      <li><b>Copiar para a Área de Transferência</b> com <b>Somente Local</b> ligado e <b>Expirar</b> em 5 minutos. Por fim, <b>Mostrar Notificação</b>: “Abra o Planner › Comprovantes › Colar do Atalho”.</li>
    </ol>
    <p class="note">Uso: no app do banco, Compartilhar › Planner. Abra o Planner pelo ícone, vá em Comprovantes e toque em <b>Colar do Atalho</b>. Nada é confirmado sozinho; a área de transferência fica só neste iPhone, expira em poucos minutos e é limpa depois de ler.</p>
    ${card(`<div class="card-head">${ic('warn')}<span class="grow strong">Importante sobre o iCloud</span></div>
      <p class="note note-flush">O iCloud Drive <b>não substitui um backup independente</b> (apagar lá apaga em todos os aparelhos) e <b>não tem a criptografia do Planner</b>: o arquivo fica com a proteção comum do iCloud. O nome do arquivo traz <b>data, valor e destinatário</b>, ou seja, revela dado financeiro a quem acessar seu iCloud ou o app Arquivos.</p>
      <p class="note">No Planner fica uma cópia comprimida, <b>cifrada com a sua senha de sincronização</b>, visível no iPhone e no Mac. Apagar o anexo no Planner não apaga o pagamento nem o original no iCloud.</p>`)}`);
}
async function rcFromBytes(bytes, text, file) {
  try { const d = await makeDraft(bytes, text, file); sheetRcptConfirm(d); }
  catch (e) { toast('Não consegui ler a imagem. Tente de novo ou escolha a imagem.'); }
}
function sheetRcPasteBox() {
  openSheet(`${sheetHead('Colar do Atalho')}
    <p class="sheet-hint">Toque e segure no campo abaixo e escolha <b>Colar</b>.</p>
    <textarea id="rc-paste-box" rows="4" aria-label="Conteúdo copiado pelo Atalho"></textarea>
    <div class="btns"><button class="btn primary block" data-action="rc-paste-read">Ler comprovante</button></div>`);
}
function rcParsePasted(s) {
  try { const { bytes, text, file } = fromShortcut(s); rcFromBytes(bytes, text, file); try { navigator.clipboard && navigator.clipboard.writeText(''); } catch { /* limpar é opcional */ } }
  catch (e) { toast(e.message === 'formato' ? 'O que foi colado não veio do Atalho Planner.' : 'O Atalho não mandou a imagem.'); }
}

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const a = b.dataset.action, ds = b.dataset;
  if (!a.startsWith('rc-')) return;
  if (a === 'rc-ym') { ui.rcYm = ds.ym; render(); }
  else if (a === 'rc-f') { ui.rcF = ds.f; ui.tab = 'rcpt'; render(); }
  else if (a === 'rc-help') sheetRcHelp();
  else if (a === 'rc-orig') { const x = RC.meta.find(r => r.id === ds.id); if (x) openSheet(`${sheetHead('Apagar o original')}<p class="sheet-hint">O Planner não apaga arquivos do iCloud. Se quiser apagar o original, faça à mão, separado do Planner:</p><ol class="note steps"><li>Abra o app <b>Arquivos</b> › iCloud Drive.</li><li>Entre em <b>${esc(x.file.split('/').slice(0, -1).join(' › '))}</b>.</li><li>Toque e segure <b>${esc(x.file.split('/').pop())}</b> › Apagar.</li></ol><p class="note">Apagar no iCloud apaga em todos os aparelhos e não pode ser desfeito depois de 30 dias. O anexo e o pagamento no Planner continuam.</p>`); }
  else if (a === 'rc-sync') rcSyncNow(true);
  else if (a === 'rc-open') sheetRcpt(ds.id);
  else if (a === 'rc-go') { const ev = findEv(ds.key); if (ev) sheetEvent(ev); }
  else if (a === 'rc-zoom') { const src = ($('#rc-img') || {}).src; if (src) openSheet(`${sheetHead('Comprovante')}<img class="rc-full" src="${src}" alt="Comprovante ampliado">`); }
  else if (a === 'rc-paste') {
    let s = '';
    try { s = navigator.clipboard && navigator.clipboard.readText ? await navigator.clipboard.readText() : ''; } catch { s = ''; }
    s ? rcParsePasted(s) : sheetRcPasteBox();
  }
  else if (a === 'rc-paste-read') rcParsePasted(($('#rc-paste-box') || {}).value);
  else if (a === 'rc-link') { const x = RC.meta.find(r => r.id === ds.id); if (x) sheetRcptConfirm({ ...x, edit: true }); }
  else if (a === 'rc-export') {
    const x = RC.meta.find(r => r.id === ds.id), blob = x && await rcImgAny(x); if (!blob) return toast('Imagem indisponível agora (sem internet?)');
    const u = URL.createObjectURL(blob), l = document.createElement('a'); l.href = u; l.download = `comprovante-${(x && x.date) || 'sem-data'}.jpg`; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
  }
  else if (a === 'rc-del') {
    if (!confirm('Apagar este anexo do Planner (neste e nos outros aparelhos)? O pagamento continua, o saldo não muda e o original no iCloud não é apagado.')) return;
    const x = RC.meta.find(r => r.id === ds.id);
    if (x && x.ext) { for (const v of Object.values(state.paidAdj || {})) if (v && v.rid === x.ext) delete v.rid; for (const en of state.entries) if (en.rid === x.ext) delete en.rid; save(); }
    await rcRemove(ds.id); closeSheet(); render(); toast('Comprovante apagado');
  }
});
document.addEventListener('input', e => {
  if (e.target.id === 'rc-q') { ui.rcQ = e.target.value; const l = $('#rc-list'); if (l) l.innerHTML = rcListHtml(); }
  else if (e.target.id === 'rc-find' && ui.rcDraft) { const f = $('#rc-form'); const d = { ...ui.rcDraft, amount: parseMoney(f.amount.value), date: f.date.value }; $('#rc-targets').innerHTML = rcTargetsHtml(d, e.target.value, rcExisting(f.ext.value.trim())); }
});
document.addEventListener('change', async e => {
  if (e.target.id === 'rc-file' && e.target.files && e.target.files[0]) { const buf = new Uint8Array(await e.target.files[0].arrayBuffer()); e.target.value = ''; rcFromBytes(buf, ''); }
  else if (e.target.closest && e.target.closest('#rc-form') && ['amount', 'date', 'ext'].includes(e.target.name)) {
    const f = $('#rc-form'), d = { ...ui.rcDraft, amount: parseMoney(f.amount.value), date: f.date.value, ext: f.ext.value.trim() };
    $('#rc-targets').innerHTML = rcTargetsHtml(d, ($('#rc-find') || {}).value || '', rcExisting(d.ext));
  }
});
document.addEventListener('submit', async e => {
  const f = e.target; if (!f.dataset || f.dataset.form !== 'rc') return;
  e.preventDefault(); e.stopImmediatePropagation();
  const fd = Object.fromEntries(new FormData(f)), base = ui.rcDraft; if (!base) return;
  const d = { ...base, cat: fd.cat || '', inc: incOf(fd), inMark: fd.fat === '1', amount: parseMoney(fd.amount), date: fd.date, name: (fd.name || '').trim(), via: fd.via || '', acc: fd.acc || '', ext: (fd.ext || '').trim() };
  if (!(d.amount > 0)) return toast('Informe o valor');
  if (!d.name) return toast('Informe o destinatário');
  if (!fd.target) return toast('Escolha a que vincular (ou deixe pendente)');
  if (rcDupBlock(d)) return toast('Comprovante já guardado: não dá para registrar duas vezes');
  const ex = rcExisting(d.ext);
  if (ex && fd.target !== 'pending' && fd.target !== `${ex.kind}:${ex.id}`) return toast('Este identificador já está noutro lançamento: vincule a ele');
  let link;
  try { link = rcApply(d, fd.target); } catch (err) { return toast(err.message); }
  const { img, edit, unsure, inc, inMark, ...meta } = d;
  meta.bank = (state.accounts.find(a => a.id === d.acc) || {}).bank || d.bank || '';
  meta.link = link;
  try { await rcPut(meta, img); } catch (err) { return toast('Não consegui guardar o comprovante neste aparelho'); }
  ui.rcDraft = null; save(); closeSheet(); ui.rcYm = ymOf(d.date); render();
  toast(!link ? 'Comprovante guardado como pendente' : fd.target.startsWith('tx:') || (ex && fd.target === `${ex.kind}:${ex.id}`) ? 'Comprovante vinculado (sem descontar de novo)' : 'Comprovante confirmado');
});

// ================= Cópia sincronizada dos comprovantes (v50) =================
// Firestore users/{uid}/rcpt/{id} = { m: metadados cifrados, t } e users/{uid}/rcptc/{id}_{i} = { d: pedaço da
// imagem cifrada }. Mesma chave e mesma cifra (AES-GCM) da sincronização; nada sai sem cifrar. O id do documento é
// o id do comprovante: reenvio/migração regrava o mesmo documento (não duplica). Envio atômico (um commit).
// Tudo isolado: erro aqui nunca para login, abertura do app nem a sincronização financeira.
const RCS = { busy: false, err: '', at: 0, again: false };
const rcCfg = () => { try { const c = syncCfg(); return c && c.uid && c.encKey && !c.expired ? c : null; } catch { return null; } };
const rcDocs = c => `projects/${c.projectId}/databases/(default)/documents/users/${c.uid}/`;
const blobB64 = async b => { const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const b64Blob = s => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: 'image/jpeg' }); };
const rcPending = () => RC.meta.filter(m => !m.dupOf && (m.del || m.sv !== m.t || !m.isv));
function rcCloudTxt(x) { return !rcCfg() ? 'só neste aparelho (sem conta)' : x.isv && x.sv === x.t ? 'sincronizada e cifrada' : 'aguardando envio'; }
function rcCloudLine() {
  if (!rcCfg()) return `<p class="note">Sem conta conectada: os comprovantes ficam só neste aparelho. Apagar um anexo não apaga o pagamento.</p>`;
  const p = rcPending().length;
  return `<p class="note">${p ? `${p} comprovante${p > 1 ? 's' : ''} aguardando envio${RCS.err ? ` (${esc(rcErrTxt(RCS.err))})` : ''}. ` : 'Cópias cifradas em dia no iPhone e no Mac. '}${p || RCS.err ? '<button class="more" data-action="rc-sync">Tentar agora</button>' : ''}</p>`;
}
async function rcCommit(c, writes) {
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(c.projectId)}/databases/(default)/documents:commit`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + await fbToken(c), 'Content-Type': 'application/json' }, body: JSON.stringify({ writes }) });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(fsErr(j)); }
}
async function rcFsGet(c, path) { const d = await fsGet(c, path); return d && d.fields; }
// Envia um comprovante (imagem só se ainda não subiu) e confere lendo de volta antes de marcar como sincronizado
async function rcUpload(c, m) {
  const base = rcDocs(c), writes = [], { img, ...meta } = m;
  if (m.del) { // exclusão pedida pelo usuário: marca na nuvem e apaga os pedaços da imagem
    const em = await encryptState({ id: m.id, del: true, t: m.t }, c.encKey);
    for (let i = 0; i < (m.n || 8); i++) writes.push({ delete: base + `rcptc/${m.id}_${i}` });
    writes.push({ update: { name: base + 'rcpt/' + m.id, fields: { m: sv(em), t: iv(m.t) } } });
    await rcCommit(c, writes);
    await rcTx('meta', 'readwrite', s => s.delete(m.id)); RC.meta = RC.meta.filter(x => x.id !== m.id);
    return;
  }
  let n = m.n || 0;
  if (!m.isv) {
    const blob = await rcImg(m.id); if (!blob) throw new Error('imagem local ausente');
    const enc = await encryptState({ img: await blobB64(blob) }, c.encKey);
    n = Math.ceil(enc.length / CHUNK); if (n > 8) throw new Error('imagem grande demais');
    for (let i = 0; i < n; i++) writes.push({ update: { name: base + `rcptc/${m.id}_${i}`, fields: { d: sv(enc.slice(i * CHUNK, (i + 1) * CHUNK)) } } });
  }
  const { isv, sv: _sv, ...pub } = meta;
  const em = await encryptState({ ...pub, n }, c.encKey);
  writes.push({ update: { name: base + 'rcpt/' + m.id, fields: { m: sv(em), t: iv(m.t) } } });
  await rcCommit(c, writes);
  // validação: lê de volta, decifra e confere a imagem pelo hash antes de dar como sincronizada
  const back = await rcFsGet(c, 'rcpt/' + m.id);
  const bm = back && await decryptState(back.m.stringValue, c.encKey);
  if (!bm || bm.id !== m.id || bm.t !== m.t) throw new Error('conferência falhou');
  if (!m.isv) { const b = await rcFetchImg(c, m.id, n); if (!b || (m.ch && await sha256(await b.arrayBuffer()) !== m.ch)) throw new Error('conferência da imagem falhou'); }
  Object.assign(m, { n, isv: true, sv: m.t });
  await rcTx('meta', 'readwrite', s => s.put(m));
}
async function rcFetchImg(c, id, n) {
  let enc = '';
  for (let i = 0; i < n; i++) { const d = await rcFsGet(c, `rcptc/${id}_${i}`); if (!d) return null; enc += d.d.stringValue; }
  const o = await decryptState(enc, c.encKey);
  return o && o.img ? b64Blob(o.img) : null;
}
// Imagem: local se houver; senão baixa a cópia cifrada (outro aparelho) e guarda aqui
async function rcImgAny(x) {
  const local = await rcImg(x.id).catch(() => null); if (local) return local;
  const c = rcCfg(); if (!c || !x.isv || !x.n || !navigator.onLine) return null;
  try { const b = await rcFetchImg(c, x.id, x.n); if (b) await rcTx('img', 'readwrite', s => s.put(b, x.id)); return b; } catch { return null; }
}
async function rcList(c) {
  const out = []; let tok = '';
  do {
    const u = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(c.projectId)}/databases/(default)/documents/users/${c.uid}/rcpt?pageSize=300${tok ? '&pageToken=' + encodeURIComponent(tok) : ''}`;
    const r = await fetch(u, { headers: { Authorization: 'Bearer ' + await fbToken(c) } });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(fsErr(j));
    out.push(...(j.documents || [])); tok = j.nextPageToken || '';
  } while (tok);
  return out;
}
// Baixa o que mudou em outro aparelho (mais novo vence, por comprovante)
async function rcPull(c) {
  let changed = false;
  for (const d of await rcList(c)) {
    const id = d.name.split('/').pop(), t = +d.fields.t.integerValue, loc = RC.meta.find(x => x.id === id);
    if (loc && (loc.t || 0) >= t) continue;
    const m = await decryptState(d.fields.m.stringValue, c.encKey);
    if (m.del) { if (loc) { await rcDel(id); changed = true; } continue; } // apagado no outro aparelho
    const same = rcLive().find(x => x.id !== id && x.hash && x.hash === m.hash); // mesma imagem colada nos dois aparelhos
    if (same && !same.isv) { same.dupOf = id; await rcTx('meta', 'readwrite', s => s.put(same)); }
    await rcPut({ ...m, isv: true, sv: t, t }, null, true); changed = true;
  }
  return changed;
}
async function rcSyncNow(manual) {
  const c = rcCfg(); if (!c || !RC.ready) return;
  if (!navigator.onLine) { RCS.err = 'sem internet'; return rcPaintCloud(); }
  if (RCS.busy) { RCS.again = true; return; }
  RCS.busy = true; RCS.err = '';
  try {
    for (const m of RC.meta) if (!m.t) { m.t = m.at || Date.now(); await rcTx('meta', 'readwrite', s => s.put(m)); } // migração dos comprovantes da v49
    const changed = await rcPull(c);
    for (const m of rcPending()) { try { await rcUpload(c, m); } catch (e) { RCS.err = e.message; } } // um com problema não trava os outros
    RCS.at = Date.now();
    if (changed && ui.tab === 'rcpt') render();
  } catch (e) { RCS.err = e.message || 'erro'; }
  finally { RCS.busy = false; rcPaintCloud(); if (RCS.again) { RCS.again = false; setTimeout(rcSyncNow, 1500); } }
  if (manual) toast(RCS.err ? 'Anexos: ' + rcErrTxt(RCS.err) : 'Anexos em dia');
}
const rcErrTxt = m => /Sem permissão/.test(m || '') ? 'nuvem dos anexos indisponível no momento' : m; // não confundir com a sync financeira
function rcPaintCloud() { const el = $('#rc-cloud'); if (el) el.innerHTML = rcCloudLine(); }
// Apagar anexo: some aqui na hora; nos outros aparelhos, pela marca de exclusão enviada (sem apagar pagamento nem o original)
async function rcRemove(id) {
  const x = RC.meta.find(r => r.id === id); if (!x) return;
  if (!x.isv || !rcCfg()) return rcDel(id);
  await rcTx('img', 'readwrite', s => s.delete(id));
  const tomb = { id, del: true, n: x.n, t: Date.now() };
  await rcTx('meta', 'readwrite', s => s.put(tomb)); RC.meta = RC.meta.map(r => r.id === id ? tomb : r);
  rcSyncSoon();
}
function rcSyncSoon() { clearTimeout(RCS.timer); RCS.timer = setTimeout(() => rcSyncNow().catch(() => {}), 2000); }
const rcPut0 = rcPut;
rcPut = async (m, blob, keepT) => { await rcPut0(m, blob, keepT); if (!keepT) rcSyncSoon(); };
window.addEventListener('online', rcSyncSoon);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - RCS.at > 60000) rcSyncSoon(); });
setTimeout(() => rcSyncNow().catch(() => {}), 6000); // depois da abertura e da sincronização financeira
