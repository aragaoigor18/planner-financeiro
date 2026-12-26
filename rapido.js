'use strict';
/* Lançamento rápido e modelos frequentes (v60).
   Lançamento = entry comum com quick60:{ via, at, pend } (pend = "a classificar").
   Modelo = paidAdj['qt60:<id>'] = { amt: 0, at, qt60:{ title, cents|null, pay, name, cat, ride, who, n } } — amt 0: não mexe em nada. */

const qr = { op: '', undo: null, sig: '' };
const QR_VIA = { pix: 'Pix', debito: 'Débito', credito: 'Crédito' };
const qrTitle = m => esc(ibText(m.title)) + (m.cents ? ' · ' + money(m.cents / 100) : '');
const qrModels = () => Object.entries(state.paidAdj || {}).filter(([k, x]) => k.startsWith('qt60:') && x && x.qt60)
  .map(([key, x]) => ({ key, at: x.at, ...x.qt60 })).sort((a, b) => a.title.localeCompare(b.title));
// "Pagar com": forma + conta/cartão numa escolha só ("pix:<conta>", "credito:<cartão>")
function qrPays() {
  const accs = state.accounts.length ? state.accounts : [{ id: '', name: 'saldo' }];
  return [...['pix', 'debito'].flatMap(v => accs.map(a => [`${v}:${a.id}`, `${QR_VIA[v]} · ${a.name}`])), ...state.cards.map(c => [`credito:${c.id}`, `Crédito · ${c.name}`])];
}
const qrLast = () => state.entries.filter(e => e.quick60).sort((a, b) => b.quick60.at - a.quick60.at || String(b.id).localeCompare(String(a.id)))[0] || null;
const qrPayOf = e => `${e.quick60.via}:${(e.cardId || e.accountId) || ''}`;

function sheetQuick(preset) {
  const last = qrLast(), pays = qrPays();
  const p = preset || { cents: last ? Math.round(last.amount * 100) : null, pay: last ? qrPayOf(last) : '', name: '', cat: '', ride: '', who: 'eu', n: 1 };
  const pay = pays.some(([v]) => v === p.pay) ? p.pay : preset ? '' : pays[0][0];
  const hid = state.hidden, models = qrModels(), undo = qr.undo && state.entries.find(e => e.id === qr.undo.id);
  qr.op = uid();
  const opt = (v, t, sel) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(t)}</option>`;
  openSheet(`${sheetHead('Lançamento rápido')}
  ${models.length ? `<div class="chips qr-models">${models.map(m => `<button type="button" class="chip" data-action="qr-apply" data-key="${esc(m.key)}">${qrTitle(m)}</button>`).join('')}</div>` : ''}
  <form data-form="quick" id="qr-form" autocomplete="off">
    ${field('Valor total', `<input name="amount" inputmode="decimal" placeholder="${hid ? '••••' : '0,00'}" class="${hid ? 'qr-mask' : ''}" value="${!hid && p.cents ? fmtInput(p.cents / 100) : ''}">`, 'money')}
    ${field('Pagar com', `<select name="pay"><option value="">Escolha</option>${pays.map(([v, t]) => opt(v, t, pay)).join('')}</select>`)}
    <div class="fields2">
      ${field('Tipo', `<select name="ride">${opt('', 'Despesa', p.ride || '')}${opt('uber', 'Corrida Uber', p.ride)}${opt('99', 'Corrida 99', p.ride)}</select>`)}
      ${field('Data', `<input name="date" type="date" max="${todayStr()}" value="${todayStr()}">`)}
    </div>
    <div id="qr-who" ${p.ride ? '' : 'hidden'}>${field('Quem usou', `<select name="who">${opt('eu', whoLabel('eu'), p.who || 'eu')}${opt('esposa', ridePartner(), p.who)}</select>`)}</div>
    <details class="qr-more" ${p.n > 1 || p.name || p.cat ? 'open' : ''}><summary>Descrição, categoria, parcelas, comprovante</summary>
      ${field('Descrição (opcional)', `<input name="name" maxlength="100" value="${esc(ibText(p.name || ''))}">`)}
      ${field('Categoria', `<select name="cat"><option value="">A classificar</option>${EXP_CATS.map(k => opt(k, CATS[k].name, p.cat)).join('')}</select>`)}
      <div id="qr-inst" class="fields2">
        ${field('Parcelas', `<input name="n" type="number" inputmode="numeric" min="1" max="120" value="${p.n || 1}">`)}
        ${field('1ª fatura (opcional)', '<input name="first" type="month">')}
      </div>
      ${field('Comprovante (opcional)', '<input name="file" type="file" accept="image/*">')}
      <button type="button" class="btn outline block" data-action="qr-save-model">Salvar como modelo</button>
    </details>
    <div id="qr-prev" aria-live="polite"></div>
    <button class="btn primary block">Registrar</button>
  </form>
  <div class="btns"><button type="button" class="btn ghost" data-action="qr-models">Modelos</button><button type="button" class="btn ghost" data-action="qr-full">Formulário completo</button></div>
  ${undo ? `<button type="button" class="btn ghost danger-text block" data-action="qr-undo">Desfazer o último (${money(undo.amount)})</button>` : ''}`);
  qr.sig = ''; qrPaint();
}
function qrRead(f) {
  const d = Object.fromEntries(new FormData(f));
  const [via, dest = ''] = String(d.pay || '').split(':'), ride = d.ride || '', credit = via === 'credito';
  const money_ = parseMoney(d.amount), cents = Number.isFinite(money_) ? Math.round(money_ * 100) : 0;
  return { via, dest, credit, ride, who: d.who || 'eu', cents, date: d.date, name: (d.name || '').trim(), cat: ride ? 'transporte' : d.cat || '', chose: !ride && f.dataset.cat === '1',
    n: credit && !ride ? Math.max(1, Math.min(120, Math.floor(+d.n) || 1)) : 1, first: credit && !ride ? d.first || '' : '',
    inc: d.inc == null ? undefined : d.inc === '1', det: d.det == null ? undefined : d.det === '1', other: d.other === '1', file: d.file };
}
// Monta o lançamento e diz o que ele faria, sem gravar nada
function qrPlan(v) {
  if (!v.via) return { err: 'Escolha como pagou' };
  if (!(v.cents > 0) || v.cents > 999999999 || v.n > v.cents) return { err: 'Informe o valor' };
  if (!v.date || v.date > todayStr()) return { err: 'Use a data de hoje ou anterior' };
  const card_ = v.credit && state.cards.find(c => c.id === v.dest);
  if (v.credit ? !card_ : v.dest ? !state.accounts.some(a => a.id === v.dest) : hasAccounts()) return { err: 'Escolha como pagou' };
  const amount = v.cents / 100;
  const known = !v.cat && v.name ? cmResolve(v.name) : {}, auto = known.mode === 'auto' ? { cat: known.cat, mark: { cat64: { m: 'auto' } } } : { mark: {} }; // v64: regra aprendida
  const en = { id: 'qr60-' + qr.op, kind: 'expense', name: v.ride ? (v.ride === '99' ? '99' : 'Uber') : v.name || 'Despesa', amount, date: v.date, category: v.cat || auto.cat || 'outros', ...(v.chose && v.cat ? { cat64: { m: 'own' } } : auto.mark),
    accountId: v.credit ? null : v.dest || null, cardId: v.credit ? v.dest : null, installments: v.n,
    quick60: { via: v.via, at: Date.now(), pend: !v.cat && !auto.cat }, ...(v.ride ? { ride: { app: v.ride, who: v.who, at: new Date().toISOString() } } : {}) };
  let parts = [], ask = false, note = '';
  if (v.credit) {
    if (v.first) {
      const err = pcCheck(card_, en.date, v.n, v.first, 0, firstYm(en, card_)); if (err) return { err };
      Object.assign(en, { first: v.first, paidN: 0, invShift: monthsBetween(invoiceYmFor(card_, en.date), v.first) });
    }
    parts = installmentsOf(en, card_);
    const k = `c:${card_.id}:${parts[0].ym}`;
    if (state.paid[k] || (state.skipInv || {})[k]) return { err: `A fatura de ${monthYear(parts[0].ym)} já está paga ou excluída: use o formulário completo` };
    const marks = parts.map(x => fmActive(card_.id, x.ym)).filter(Boolean);
    ask = marks.some(m => dayOfTs(m.at) === en.date);
    if (ask && v.det) en.inMark = true;
    const total = v.n > 1 ? `${v.n}x de ${money(parts[parts.length - 1].amount)} · 1ª em ${monthYear(parts[0].ym)}, última em ${monthYear(parts[parts.length - 1].ym)}.` : `Fatura de ${monthYear(parts[0].ym)}.`;
    const m0 = fmActive(card_.id, parts[0].ym);
    note = total + ' O saldo não muda. ' + (m0 && (v.date < dayOfTs(m0.at) || (ask && v.det)) ? 'Já está na fatura conferida: só detalha, não soma.'
      : !m0 && ['bank', 'legacy'].includes(invoice(card_, parts[0].ym).kind) ? 'Soma à fatura. Se já estava no total do banco, marque em "Comparar compras".' : ask && v.det === undefined ? '' : 'Entra na fatura uma vez.');
  }
  const anchor = v.credit ? false : inAnchor(v.dest || null, v.date);
  if (!v.credit) {
    const acc = state.accounts.find(a => a.id === v.dest);
    note = anchor === true || (anchor === 'ask' && v.inc) ? 'Já está no saldo informado: fica só no histórico.' : anchor === 'ask' && v.inc === undefined ? '' : `Sai ${acc ? 'de ' + esc(acc.name) : 'do saldo'} uma vez.`;
  }
  // parecidos: lançamentos, extrato/fatura importados (ibSimilar) e propostas da caixa/WhatsApp, inclusive já decididas
  const sim = ibSimilar({ name: en.name, via: v.via, cents: v.cents, date: v.date, n: v.n }).map(s => `${ibText(s.name)} · ${shortDate(s.date)}`);
  for (const x of Object.values(state.paidAdj || {})) {
    const q = x && (x.q59 || x.ib58);
    if (q && q.status !== 'discarded' && q.cents === v.cents && q.date && near(q.date, v.date, 3)) sim.push(`${q.status === 'waiting' ? 'Proposta aguardando' : 'Proposta já lançada'}: ${ibText(q.name)} · ${shortDate(q.date)}`);
  }
  if (known.mode === 'suggest') note += ` Sugestão de categoria: ${CATS[known.cat].name}.`;
  return { en, anchor, ask, sim: [...new Set(sim)], note };
}
const qrSig = (v, p) => JSON.stringify([v.cents, v.via, v.dest, v.date, v.n, v.first, p.err || [p.anchor, p.ask, p.sim]]);
function qrPaint() {
  const f = $('#qr-form'); if (!f) return;
  let v = qrRead(f);
  f.querySelector('#qr-who').hidden = !v.ride;
  f.querySelector('#qr-inst').hidden = !v.credit || !!v.ride;
  let p = qrPlan(v);
  const sig = qrSig(v, p);
  if (sig !== qr.sig) { v = { ...v, inc: undefined, det: undefined, other: false }; p = qrPlan(v); } // mudou o contexto: responder de novo
  qr.sig = sig;
  const radio = (name, val, on, label) => `<label class="field check"><input type="radio" name="${name}" value="${val}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
  $('#qr-prev').innerHTML = p.err ? `<p class="note">${esc(p.err)}</p>` :
    (p.sim.length ? `<p class="sheet-hint"><b>Parece repetido:</b><br>${p.sim.map(esc).join('<br>')}</p><label class="field check"><input type="checkbox" name="other" value="1" ${v.other ? 'checked' : ''}><span>É outra compra: registrar assim mesmo</span></label>` : '')
    + (p.anchor === 'ask' ? `<p class="sheet-hint">Este valor já está no saldo que você informou hoje?</p>${radio('inc', '1', v.inc === true, 'Sim, já está no saldo')}${radio('inc', '0', v.inc === false, 'Não, descontar')}` : '')
    + (p.ask ? `<p class="sheet-hint">Esta compra já estava na fatura que você conferiu?</p>${radio('det', '1', v.det === true, 'Sim, só detalhar')}${radio('det', '0', v.det === false, 'Não, somar')}` : '')
    + `<p class="note">${p.note}</p>`;
}
const qrEv = e => ({ key: 'e:' + e.id, kind: 'expense', name: e.name, amount: e.amount, accountId: e.accountId, date: e.date });
// Retrato do que o desfazer depende: se algo disso mudar, não desfaz sozinho
function qrStamp(id) {
  const e = state.entries.find(x => x.id === id); if (!e) return '';
  const key = 'e:' + id, a = state.accounts.find(x => x.id === e.accountId) || state.profile;
  const inv = e.cardId ? Object.keys(state.paid).filter(k => k.startsWith(`c:${e.cardId}:`)).sort() : [];
  const marks = Object.entries(state.paidAdj || {}).filter(([k, x]) => k.startsWith('fm:') && x && x.fm && x.fm.card === e.cardId).map(([k, x]) => [k, x.at, x.fm.undoAt || 0]).sort();
  const linked = Object.values(state.paidAdj || {}).some(x => { const q = x && (x.q59 || x.ib58); return q && (q.target === 'entry|' + id || q.target === 'ev|' + key); });
  const { upd, dev, ...own } = e; // carimbos de sincronização não contam
  const adj = (state.paidAdj || {})[key];
  return JSON.stringify([own, !!state.paid[key], adj && [adj.amt, adj.acc, adj.at, !!adj.recon], e.cardId ? null : a && a.baseAt, inv, marks, linked, state.tx.some(t => t.matched === key)]);
}
// Uma confirmação, uma gravação. Devolve '' ou o motivo de não ter registrado.
function qrCommit(v, p) {
  if (p.err) return p.err;
  if (p.sim.length && !v.other) return 'Confirme que é outra compra';
  if (p.anchor === 'ask' && v.inc === undefined) return 'Diga se já está no saldo informado';
  if (p.ask && v.det === undefined) return 'Diga se já está na fatura';
  const en = p.en;
  if (state.entries.some(x => x.id === en.id) || (state.tomb || {})['entries|' + en.id]) return 'Este lançamento já foi registrado';
  state.entries.push(en);
  if (!en.cardId) applyPaid(qrEv(en), true, { via: v.via, acc: en.accountId, pd: en.date, inc: !!v.inc });
  if (v.chose && v.cat) cmConfirm({ name: en.name, cat: v.cat, t: 'e:' + en.id, origin: 'quick' });
  save();
  qr.undo = { id: en.id, stamp: qrStamp(en.id), rid: null };
  return '';
}
function qrUndo() {
  const u = qr.undo, e = u && state.entries.find(x => x.id === u.id);
  if (!e) return 'Nada para desfazer';
  if (qrStamp(e.id) !== u.stamp) return 'Algo mudou depois do lançamento: confira e apague pelo próprio item';
  if (!e.cardId) applyPaid(qrEv(e), false);
  state.entries = state.entries.filter(x => x.id !== e.id);
  cmDrop('e:' + e.id);
  save();
  if (u.rid) rcRemove(u.rid).catch(() => {});
  qr.undo = null;
  return '';
}
async function qrAttach(file, en) {
  const bytes = await file.arrayBuffer(), im = await loadImg(new Blob([bytes]));
  let img; for (const [mx, q] of [[1400, 0.72], [1000, 0.6], [800, 0.45]]) { img = await shrink(im, mx, q); if (img.size <= 350000) break; }
  const id = ('qr' + uid()).slice(0, 24);
  await rcPut({ id, at: Date.now(), hash: await sha256(bytes), ch: await sha256(await img.arrayBuffer()), thumb: await blobToData(await shrink(im, 160, 0.6)), text: '', amount: en.amount, date: en.date, name: en.name, via: en.quick60.via, ext: '', bank: '', acc: en.accountId || '',
    link: en.cardId ? { kind: 'entry', id: en.id } : { kind: 'ev', id: 'e:' + en.id } }, img);
  return id;
}
function sheetQuickDone(en) {
  openSheet(`${sheetHead('Registrado ✓')}${card(`<div class="sum-lbl">${esc(ibText(en.name))}</div><div class="sum-value">${money(en.amount)}</div>
    <div class="small">${shortDate(en.date)} · ${QR_VIA[en.quick60.via]}${en.installments > 1 ? ` · ${en.installments}x` : ''}${en.quick60.pend ? ' · a classificar' : ''}</div>`)}
    <div class="btns"><button type="button" class="btn outline" data-action="qr-undo">Desfazer</button><button type="button" class="btn primary" data-action="close-sheet">Pronto</button></div>
    <button type="button" class="btn ghost block" data-action="qr-new">Outro lançamento</button>`);
}

// ---------- Modelos ----------
function sheetModels() {
  const list = qrModels();
  openSheet(`${sheetHead('Modelos frequentes')}
    ${card(list.map(m => `<button class="item" data-action="qr-edit" data-key="${esc(m.key)}"><div class="ic">${ic(m.ride ? 'car' : 'repeat')}</div><div class="grow"><div class="t">${esc(ibText(m.title))}</div><div class="s">${esc((qrPays().find(x => x[0] === m.pay) || [, 'Escolher forma ao usar'])[1])}</div></div><div class="v">${m.cents ? money(m.cents / 100) : 'variável'}</div></button>`).join('') || '<div class="empty">Nenhum modelo ainda.</div>')}
    <button type="button" class="btn primary block" data-action="qr-edit">Novo modelo</button>
    <button type="button" class="btn ghost block" data-action="qr-new">Voltar ao lançamento</button>`);
}
function sheetModel(key, from) {
  const old = key && (state.paidAdj || {})[key], m = (old && old.qt60) || from || { title: '', cents: null, pay: '', name: '', cat: '', ride: '', who: 'eu', n: 1 };
  if (state.hidden) return toast('Mostre os valores para editar modelos');
  const opt = (v, t, sel) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(t)}</option>`;
  openSheet(`${sheetHead(old ? 'Editar modelo' : 'Novo modelo')}
  <form data-form="qrmodel" autocomplete="off"><input type="hidden" name="key" value="${esc(key || '')}">
    ${field('Nome do modelo', `<input name="title" required maxlength="40" value="${esc(m.title || '')}">`)}
    ${field('Valor (vazio = perguntar)', `<input name="amount" inputmode="decimal" value="${m.cents ? fmtInput(m.cents / 100) : ''}">`, 'money')}
    ${field('Pagar com', `<select name="pay"><option value="">Escolher ao usar</option>${qrPays().map(([v, t]) => opt(v, t, m.pay)).join('')}</select>`)}
    ${field('Tipo', `<select name="ride">${opt('', 'Despesa', m.ride)}${opt('uber', 'Corrida Uber', m.ride)}${opt('99', 'Corrida 99', m.ride)}</select>`)}
    ${field('Quem usa (corrida)', `<select name="who">${opt('eu', whoLabel('eu'), m.who)}${opt('esposa', ridePartner(), m.who)}</select>`)}
    ${field('Descrição (opcional)', `<input name="name" maxlength="100" value="${esc(m.name || '')}">`)}
    ${field('Categoria', `<select name="cat"><option value="">A classificar</option>${EXP_CATS.map(k => opt(k, CATS[k].name, m.cat)).join('')}</select>`)}
    ${field('Parcelas (crédito)', `<input name="n" type="number" min="1" max="120" value="${m.n || 1}">`)}
    <div class="btns"><button type="button" class="btn outline" data-action="qr-models">Cancelar</button><button class="btn primary">Salvar modelo</button></div>
    ${old ? `<button type="button" class="btn ghost danger-text block" data-action="qr-del" data-key="${esc(key)}">Excluir modelo</button>` : ''}
  </form>`);
}
function qrSaveModel(d) {
  const title = (d.title || '').trim(), money_ = parseMoney(d.amount), cents = d.amount && Number.isFinite(money_) && money_ > 0 ? Math.round(money_ * 100) : null;
  if (!title) return 'Dê um nome ao modelo';
  if (d.amount && cents === null) return 'Valor inválido';
  const credit = String(d.pay).startsWith('credito:');
  (state.paidAdj ||= {})[d.key || 'qt60:' + uid()] = { amt: 0, acc: null, at: Date.now(), qt60: { title, cents, pay: d.pay || '', name: (d.name || '').trim(), cat: d.ride ? '' : d.cat || '', ride: d.ride || '', who: d.who || 'eu', n: credit && !d.ride ? Math.max(1, Math.min(120, Math.floor(+d.n) || 1)) : 1 } };
  save(); return '';
}

document.addEventListener('input', e => { if (e.target.closest('#qr-form')) qrPaint(); });
document.addEventListener('change', e => { if (e.target.closest('#qr-form')) qrPaint(); });
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action^="qr-"]'); if (!b) return;
  const a = b.dataset.action, key = b.dataset.key, m = key && ((state.paidAdj || {})[key] || {}).qt60;
  if (a === 'qr-new') sheetQuick();
  else if (a === 'qr-apply' && m) { sheetQuick(m); const f = $('#qr-form'); if (!m.cents && f) f.elements.amount.focus(); }
  else if (a === 'qr-full') formEntry('expense');
  else if (a === 'qr-models') sheetModels();
  else if (a === 'qr-edit') sheetModel(key);
  else if (a === 'qr-save-model') { const v = qrRead($('#qr-form')); sheetModel('', { title: v.name, cents: v.cents || null, pay: v.via ? `${v.via}:${v.dest}` : '', name: v.name, cat: v.ride ? '' : v.cat, ride: v.ride, who: v.who, n: v.n }); }
  else if (a === 'qr-del' && confirm('Excluir este modelo? Os lançamentos feitos com ele continuam.')) { delete state.paidAdj[key]; save(); sheetModels(); toast('Modelo excluído'); }
  else if (a === 'qr-undo') { const err = qrUndo(); if (err) return toast(err); render(); closeSheet(); toast('Lançamento desfeito'); }
});
document.addEventListener('submit', async e => {
  const f = e.target, type = f.dataset && f.dataset.form;
  if (type === 'qrmodel') { e.preventDefault(); const err = qrSaveModel(Object.fromEntries(new FormData(f))); if (err) return toast(err); sheetModels(); return toast('Modelo salvo'); }
  if (type !== 'quick') return;
  e.preventDefault();
  const btn = f.querySelector('.btn.primary'); if (btn.disabled) return;
  const v = qrRead(f), p = qrPlan(v);
  if (qrSig(v, p) !== qr.sig) { qrPaint(); return toast('Os dados mudaram: confira antes de registrar'); }
  btn.disabled = true; // toque duplo
  const err = qrCommit(v, p);
  if (err) { btn.disabled = false; return toast(err); }
  render(); sheetQuickDone(p.en);
  if (v.file && v.file.size) { // falha no anexo nunca impede o lançamento
    try { const rid = await qrAttach(v.file, p.en); if (!state.entries.some(x => x.id === p.en.id)) await rcRemove(rid); else if (qr.undo && qr.undo.id === p.en.id) qr.undo.rid = rid; } // desfeito antes de anexar: não sobra órfão
    catch (err2) { console.warn('comprovante', err2.message); toast('Lançado. O comprovante não foi guardado.'); }
  }
});
