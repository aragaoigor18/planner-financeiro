'use strict';
/* Importação como rede de segurança (v61): prévia, vínculo com o que já foi lançado e desfazer o lote.
   A prévia roda o MESMO importador numa cópia do estado, sem gravar. Campos novos: tx.alias (ids da mesma
   movimentação vinda de outro arquivo), cardTx.link (compra lançada casada; '' = é outra) e paidAdj 'i61:<tx>'
   (movimento esquecido aplicado no saldo quando o arquivo não traz saldo final). */

const lt = { p: null, sig: '', undo: null };
const LT_KEYS = ['tx', 'cardTx', 'invoices', 'paid', 'paidAdj', 'accounts', 'cards', 'entries', 'profile', 'skipInv'];
const ltSnap = () => JSON.stringify(Object.fromEntries(LT_KEYS.map(k => [k, state[k]])));
const ltStamp = () => JSON.stringify(Object.fromEntries(LT_KEYS.map(k => [k, state[k]])), (k, v) => k === 'upd' || k === 'dev' ? undefined : v);
const ltDays = (a, b) => Math.abs(toDate(a) - toDate(b)) / 864e5;
const ltWords = s => reconWords(String(s || '')).filter(w => !/^\d+$/.test(w));
const ltName = x => esc(ibText(x.name || x.label || 'Lançamento'));

// ids determinísticos das linhas, iguais aos do importador (ocorrência conta repetições legítimas)
function ltBankLines(accId, res) {
  const occ = {};
  return res.txs.filter(t => t.date <= todayStr()).map(t => {
    const base = t.extId ? 'x' + t.extId : `${t.date}|${t.amount}|${norm(t.label + t.name).replace(/\s/g, '')}`;
    occ[base] = (occ[base] || 0) + 1;
    return { t, id: accId + '-' + hashStr(base + '#' + occ[base]) };
  });
}
const ltCardId = (cardId, ym, l, occ) => {
  const base = `${l.date}|${l.amount}|${norm(l.name)}|${l.n}/${l.of}`;
  occ[base] = (occ[base] || 0) + 1;
  return cardId + '-' + ym + '-' + hashStr(base + '#' + occ[base]);
};

// Lançado no Planner (pago ou não) que pode ser esta linha do extrato
function ltBankCands(acc, t) {
  const A = state.paidAdj || {}, used = new Set(state.tx.map(x => x.matched).filter(Boolean)), out = [];
  const mine = id => !state.accounts.length || anchorOf(id).id === acc.id;
  const dateOf = (k, x) => x.pd || (x.wd || (x.of && (A['w:' + x.of] || {}).wd) || {}).date || (findEv(k) || {}).date || dayOfTs(x.at);
  for (const [k, x] of Object.entries(A)) {
    if (!/^[ercw]:/.test(k) || !x || !x.amt || x.recon || x.pending || used.has(k) || Math.abs(x.amt - t.amount) >= 0.005 || !mine(x.acc)) continue;
    let ev = null; try { ev = findEv(k); } catch { }
    const date = dateOf(k, x);
    if (ltDays(date, t.date) <= 7) out.push({ key: k, date, name: (ev && ev.name) || 'Pagamento registrado' });
  }
  for (const e of state.entries) {
    const key = 'e:' + e.id;
    if (e.cardId || state.paid[key] || used.has(key) || (e.kind === 'income' ? e.amount : -e.amount).toFixed(2) !== t.amount.toFixed(2)) continue;
    if ((e.accountId && !mine(e.accountId)) || ltDays(e.date, t.date) > 7) continue;
    out.push({ key, date: e.date, name: e.name });
  }
  return out;
}
// Compra lançada à mão que pode ser esta linha da fatura
function ltCardCands(c, ym, l) {
  return state.entries.filter(e => e.cardId === c.id && !e.first && ltDays(e.date, l.date) <= 7
    && installmentsOf(e, c).some(p => p.ym === ym && p.of === l.of && Math.abs(p.amount - l.amount) < 0.005))
    .map(e => ({ key: e.id, date: e.date, name: e.name }));
}
// Sugere o vínculo só quando é um para um e a data é próxima; o resto quem decide é a pessoa
function ltSuggest(lines, near_) {
  const want = {};
  for (const l of lines) for (const c of l.cands) want[c.key] = (want[c.key] || 0) + 1;
  for (const l of lines) l.def = l.cands.length === 1 && want[l.cands[0].key] === 1 && ltDays(l.cands[0].date, l.t.date) <= near_ ? 'link|' + l.cands[0].key : l.cands.length ? '' : null;
}

function ltPlan(p) {
  if (p.type === 'card') {
    const c = state.cards.find(x => x.id === p.cardId), ym = p.ym, occ = {};
    const old = c ? state.cardTx.filter(t => t.cardId === c.id && t.ym === ym) : [];
    const lines = p.res.lines.map((l, i) => ({ i, t: l, id: ltCardId(c ? c.id : p.newId, ym, l, occ) }));
    const have = new Set(old.map(t => t.id)), ids = new Set(lines.map(l => l.id));
    for (const l of lines) l.cands = !c || have.has(l.id) || l.t.amount <= 0 ? [] : ltCardCands(c, ym, l.t);
    ltSuggest(lines, 3);
    const inv = c && state.invoices[`${c.id}:${ym}`];
    const same = !!inv && lines.length === old.length && lines.every(l => have.has(l.id)) && (p.res.total == null || Math.abs(inv.total - p.res.total) < 0.005);
    return { card: c, ym, lines, have, missing: old.filter(t => !ids.has(t.id)), same };
  }
  const acc = state.accounts.find(a => a.id === p.accId) || { id: p.newId };
  const all = ltBankLines(acc.id, p.res), seen = new Set(), mineTx = state.tx.filter(t => t.accountId === acc.id);
  for (const t of mineTx) { seen.add(t.id); for (const a of t.alias || []) seen.add(a); }
  // linhas já reconhecidas pelo id "ocupam" o seu lançamento antes da busca por parecidos
  const claimed = new Set(mineTx.filter(t => all.some(l => l.id === t.id || (t.alias || []).includes(l.id))).map(t => t.id));
  const lines = all.map((l, i) => ({ ...l, i, seen: seen.has(l.id), cands: [], dup: [] }));
  for (const l of lines) {
    if (l.seen) continue;
    l.dup = mineTx.filter(o => !claimed.has(o.id) && Math.abs(o.amount - l.t.amount) < 0.005 && o.date === l.t.date && !(o.ext && l.t.extId && o.ext !== l.t.extId));
    if (!l.dup.length) l.cands = ltBankCands(acc, l.t);
  }
  ltSuggest(lines.filter(l => !l.seen && !l.dup.length), 1);
  const taken = new Set();
  for (const l of lines) if (l.dup.length) {
    const w = ltWords(l.t.label + ' ' + l.t.name);
    const hit = l.dup.find(o => !taken.has(o.id) && ltWords(o.label + ' ' + o.name).some(x => w.includes(x)));
    if (hit) taken.add(hit.id);
    l.def = hit ? 'same|' + hit.id : '';
  }
  return { acc, lines };
}

// Aplica de verdade no estado corrente (a cópia, na prévia). Não grava.
function ltRun(p, plan, ch) {
  const res = JSON.parse(JSON.stringify(p.res));
  if (p.type === 'card') {
    if (plan.same) return { card: plan.card };
    let c = state.cards.find(x => x.id === p.cardId);
    if (c && !c.bank && res.bank !== 'outro') c.bank = res.bank; // próximas faturas já caem neste cartão
    if (!c) { const b = BANKS[res.bank] || BANKS.outro; c = { id: p.newId, name: b.name, bank: res.bank, last4: '', color: b.color, closingDay: res.closingDay || 1, dueDay: res.dueDay, limit: res.limit || 0 }; state.cards.push(c); }
    if (!c.last4) c.last4 = res.lines.map(l => l.last4).filter(Boolean).pop() || '';
    if (!p.res.due) res.due = `${plan.ym}-${pad2(Math.min(c.dueDay || 10, dim(plan.ym)))}`;
    const link = {};
    for (const t of state.cardTx) if (t.cardId === c.id && t.ym === plan.ym && t.link !== undefined) link[t.id] = t.link;
    for (const l of plan.lines) if (l.cands.length) { const v = ch['l' + l.i] ?? l.def; if (v) link[l.id] = v.startsWith('link|') ? v.slice(5) : ''; }
    const keep = ch.miss === 'keep' ? state.cardTx.filter(t => plan.missing.some(m => m.id === t.id)) : [];
    const r = applyInvoiceImport(c, res);
    state.cardTx.push(...keep);
    if (keep.length && res.source === 'sheet') state.invoices[`${c.id}:${plan.ym}`].total = round2(state.cardTx.filter(t => t.cardId === c.id && t.ym === plan.ym).reduce((s, t) => s + t.amount, 0));
    for (const t of state.cardTx) if (t.cardId === c.id && link[t.id] !== undefined) t.link = link[t.id];
    return { card: c, r };
  }
  let acc = state.accounts.find(a => a.id === p.accId);
  if (!acc) { acc = { id: p.newId, bank: p.bank, name: BANKS[p.bank].name, base: 0, baseAt: Date.now(), balanceDate: null, noBase: res.balance == null }; state.accounts.push(acc); }
  if (res.holder && !state.profile.fullName) state.profile.fullName = res.holder;
  const dec = { skip: new Set(), alias: {}, link: {}, decided: new Set(), keepMk: ch.mk !== 'file' };
  for (const l of plan.lines) {
    if (l.seen || l.def === null) continue;
    const v = ch['l' + l.i] ?? l.def;
    dec.decided.add(l.id);
    if (v.startsWith('same|')) { dec.skip.add(l.id); (dec.alias[v.slice(5)] ||= []).push(l.id); }
    else if (v.startsWith('link|')) dec.link[l.id] = v.slice(5);
  }
  const before = new Set(state.tx.map(t => t.id));
  const r = applyImport(acc, res, dec);
  const added = state.tx.filter(t => !before.has(t.id));
  // arquivo sem saldo final: o esquecido posterior ao saldo informado só entra no saldo se a pessoa mandar
  const loose = res.balance != null || acc.noBase ? [] : added.filter(t => !t.matched);
  const after = loose.filter(t => inAnchor(acc.id, t.date) === false), sameDay = loose.filter(t => inAnchor(acc.id, t.date) === 'ask');
  for (const t of [...(ch.bal === '0' ? [] : after), ...(ch.day === '0' ? sameDay : [])])
    (state.paidAdj ||= {})['i61:' + t.id] = { amt: t.amount, acc: acc.id, at: Date.now(), pd: t.date };
  return { acc, r, added, after, sameDay };
}
// Saldo, fatura e limite pelos motores do próprio app
function ltMeasure(ym, cardId) {
  return {
    ...Object.fromEntries(state.accounts.map(a => ['a' + a.id, { label: 'Saldo ' + a.name, v: a.noBase ? null : accBal(a) }])),
    ...Object.fromEntries(state.cards.flatMap(c => [
      ...(c.id === cardId ? [['f' + c.id, { label: `Fatura de ${monthYear(ym)}`, v: invoice(c, ym).total }]] : []),
      ...(c.limit ? [['l' + c.id, { label: 'Limite disponível ' + c.name, v: round2(c.limit - cardUsed(c)) }]] : []),
    ])),
  };
}
function ltSim(p, plan, ch) {
  const real = state, stamp = ltStamp(), cardId = p.type === 'card' ? p.cardId || p.newId : null;
  const before = ltMeasure(plan.ym, cardId);
  holdSave = true; state = JSON.parse(JSON.stringify(real));
  try {
    const out = ltRun(p, plan, ch);
    return { out, before, after: ltMeasure(plan.ym, cardId), changed: ltStamp() !== stamp };
  } finally { state = real; holdSave = false; }
}

function ltChoices() {
  const f = $('#lt-form'), ch = {};
  if (f) for (const [k, v] of new FormData(f)) ch[k] = v;
  return ch;
}
// Lê os seletores da folha de importação para saber em que cartão/mês a fatura vai
function ltTarget(p) {
  if (p.type !== 'card') return;
  const sel = $('#imp-card'), pick = $('#imp-ym');
  if (sel) p.cardId = sel.value || null;
  const c = state.cards.find(x => x.id === p.cardId);
  p.ym = pick ? pick.value : p.res.due ? ymOf(p.res.due) : ymAdd(ymOf(p.res.lines.map(l => l.date).sort().pop()), 1);
  if (!c) p.cardId = null;
}
function ltStart(p) {
  p.newId = uid(); lt.p = p; lt.sig = '';
  ltPaint();
}
function ltPaint() {
  const box = $('#lt-box'), p = lt.p; if (!box || !p) return;
  const ch = ltChoices();
  ltTarget(p);
  const plan = ltPlan(p);
  // contexto mudou (outro cartão, dado novo da nuvem): as respostas anteriores não valem mais
  const sig = JSON.stringify([p.cardId, plan.ym, plan.lines.map(l => [l.id, l.seen, l.def, l.cands.map(c => c.key)]), (plan.missing || []).map(t => t.id)]);
  if (lt.sig && sig !== lt.sig) for (const k in ch) delete ch[k];
  lt.sig = sig;
  const sim = ltSim(p, plan, ch), out = sim.out;
  const news = plan.lines.filter(l => p.type === 'card' ? !plan.have.has(l.id) : !l.seen);
  const ask = news.filter(l => l.def !== null);
  const val = v => v === null ? 'não informado' : money(v);
  const opt = (v, t, sel) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${t}</option>`;
  const rows = plan.same ? '' : ask.map(l => {
    const sel = ch['l' + l.i] ?? l.def;
    const opts = (l.dup || []).length
      ? l.dup.map(o => opt('same|' + o.id, `Já importado: ${ltName(o)}`, sel)).join('')
      : l.cands.map(c => opt('link|' + c.key, `Vincular a: ${ltName(c)} · ${shortDate(c.date)}`, sel)).join('');
    return field(`${ltName(l.t)} · ${shortDate(l.t.date)} · ${money(Math.abs(l.t.amount))}`, `<select name="l${l.i}">${opt('', 'Escolha', sel)}${opts}${opt('new', 'É outro lançamento', sel)}</select>`, 'lt-row');
  }).join('');
  const forgot = plan.same ? [] : p.type === 'card' ? news.filter(l => l.def === null && l.t.amount > 0).map(l => l.t) : (out.added || []).filter(t => !t.matched && t.amount < 0 && t.type !== 'fatura' && !t.own && !ask.some(l => l.id === t.id));
  const radio = (name, v, on, label) => `<label class="field check"><input type="radio" name="${name}" value="${v}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
  let extra = '';
  if (plan.missing && plan.missing.length && !plan.same) extra += `<p class="sheet-hint">${plan.missing.length} compra(s) da importação anterior não estão neste arquivo (arquivo parcial?):<br>${plan.missing.slice(0, 5).map(t => `${ltName(t)} · ${money(t.amount)}`).join('<br>')}</p>${radio('miss', 'keep', ch.miss === 'keep', 'Manter essas compras')}${radio('miss', 'drop', ch.miss === 'drop', 'Substituir pela nova')}`;
  if (out.after && out.after.length) extra += `<p class="sheet-hint">O arquivo não traz saldo final. ${out.after.length} movimento(s) posterior(es) ao saldo informado:</p>${radio('bal', '1', ch.bal !== '0', 'Aplicar no saldo')}${radio('bal', '0', ch.bal === '0', 'Só mostrar no extrato')}`;
  if (out.sameDay && out.sameDay.length) extra += `<p class="sheet-hint">${out.sameDay.length} movimento(s) no mesmo dia do saldo informado já estavam nele?</p>${radio('day', '1', ch.day === '1', 'Sim, já estavam')}${radio('day', '0', ch.day === '0', 'Não, aplicar')}`;
  const acc = p.type !== 'card' && state.accounts.find(a => a.id === p.accId);
  if (acc && p.res.balance != null && mkCurrent(acc) && (p.res.balanceDate || todayStr()) === acc.balanceDate && Math.abs(p.res.balance - acc.base) >= 0.005 && news.length)
    extra += `<p class="sheet-hint">Você conferiu este saldo no mesmo dia (${money(acc.base)}); o arquivo traz ${money(p.res.balance)}.</p>${radio('mk', 'keep', ch.mk !== 'file', 'Manter o conferido')}${radio('mk', 'file', ch.mk === 'file', 'Usar o do arquivo')}`;
  const impact = Object.entries(sim.after).map(([k, x]) => {
    const b = sim.before[k], was = b ? b.v : null;
    return `<div class="kv"><span class="grow">${esc(ibText(x.label))}</span><b>${was === x.v ? val(x.v) + ' (não muda)' : `${val(was)} → ${val(x.v)}`}</b></div>`;
  }).join('');
  const picks = ask.map(l => ch['l' + l.i] ?? l.def).filter(v => v && v !== 'new'), twice = !plan.same && new Set(picks).size < picks.length; // um destino por linha
  const pending = twice || ask.some(l => !(ch['l' + l.i] ?? l.def)) || (plan.missing && plan.missing.length && !plan.same && !ch.miss) || (out.sameDay && out.sameDay.length && !ch.day);
  const nothing = !sim.changed;
  const count = p.type === 'card' ? plan.lines.length - news.length : plan.lines.filter(l => l.seen).length;
  box.innerHTML = nothing ? `<p class="sheet-hint">Nada novo: este arquivo já foi importado. Nada será alterado.</p>` : `<form id="lt-form" autocomplete="off">
    <p class="note">${news.length} novo(s) · ${count} já importado(s)${out.r && out.r.matched ? ` · ${out.r.matched} conta(s) marcada(s) como paga(s)` : ''}</p>
    ${rows ? `<p class="strong">Conferir vínculos</p>${rows}` : ''}
    ${forgot.length ? `<p class="strong">Não estavam lançados (${forgot.length})</p>${forgot.slice(0, 30).map(t => `<div class="kv"><span class="grow">${shortDate(t.date)} · ${ltName(t)}${isRideName(t.name) ? ' <span class="badge soon">Uber/99</span>' : ''}</span><b>${money(Math.abs(t.amount))}</b></div>`).join('')}${forgot.length > 30 ? `<p class="note">e mais ${forgot.length - 30}</p>` : ''}` : ''}
    ${extra}
    <p class="strong">Depois de importar</p>${impact}
    <button type="button" class="btn primary block" data-action="confirm-import" ${pending ? 'disabled' : ''}>Importar</button>
    ${pending ? `<p class="note">${twice ? 'Duas linhas apontam para o mesmo lançamento: escolha outra opção em uma delas.' : 'Responda as perguntas acima para importar.'}</p>` : ''}
  </form>`;
}
function ltConfirm() {
  const p = lt.p; if (!p || !$('#lt-form')) return;
  const sig = lt.sig; ltPaint();
  if (lt.sig !== sig) return toast('Os dados mudaram: confira a prévia de novo');
  const btn = $('#lt-form [data-action="confirm-import"]'); if (!btn || btn.disabled) return;
  btn.disabled = true; // toque duplo
  const ch = ltChoices(), before = ltSnap();
  holdSave = true;
  let out;
  try { out = ltRun(p, ltPlan(p), ch); }
  catch (e) { Object.assign(state, JSON.parse(before)); console.error(e); return toast('Não consegui importar. Nada foi alterado.'); }
  finally { holdSave = false; }
  try { save(); }
  catch (e) { Object.assign(state, JSON.parse(before)); console.error(e); return toast('Sem espaço para gravar. Nada foi alterado.'); }
  lt.undo = { before, stamp: ltStamp() }; lt.p = null; ui.pendingImport = null;
  if (p.type === 'card') { ui.tab = 'cards'; ui.cardIdx = state.cards.indexOf(out.card); ui.cardYm = p.ym; }
  else {
    ui.tab = 'ext'; ui.extMode = 'conta'; ui.extAcc = out.acc.id;
    const last = p.res.txs.map(t => t.date).filter(d => d <= todayStr()).sort().pop();
    if (last) ui.extYm = ymOf(last);
  }
  render();
  openSheet(`${sheetHead('Importado ✓')}
    <p class="sheet-hint">${p.type === 'card' ? `Fatura de ${monthYear(p.ym)}: ${p.res.lines.length} lançamentos.` : `${out.r.added} lançamento(s) novo(s), ${out.r.skipped} já existiam.`}</p>
    <div class="btns"><button type="button" class="btn outline" data-action="lt-undo">Desfazer importação</button><button type="button" class="btn primary" data-action="close-sheet">Pronto</button></div>`);
}
function ltUndo() {
  const u = lt.undo;
  if (!u) return 'Nada para desfazer';
  if (ltStamp() !== u.stamp) return 'Algo mudou depois da importação: não dá para desfazer com segurança';
  Object.assign(state, JSON.parse(u.before));
  save(); lt.undo = null;
  return '';
}
document.addEventListener('change', e => { if (e.target.closest('#lt-form') || e.target.id === 'imp-card' || e.target.id === 'imp-ym') ltPaint(); });
document.addEventListener('click', e => {
  if (!e.target.closest('[data-action="lt-undo"]')) return;
  const err = ltUndo(); if (err) return toast(err);
  render(); closeSheet(); toast('Importação desfeita');
});
