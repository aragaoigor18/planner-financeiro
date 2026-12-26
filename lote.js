'use strict';
/* Importação como rede de segurança (v61): prévia, vínculo com o que já foi lançado e desfazer o lote.
   A prévia roda o MESMO importador numa cópia do estado, sem gravar. Campos novos: tx.alias (ids da mesma
   movimentação vinda de outro arquivo), cardTx.link (compra lançada casada; '' = é outra) e paidAdj 'i61:<tx>'
   (movimento esquecido aplicado no saldo quando o arquivo não traz saldo final). */

const lt = { p: null, sig: '', undo: null, ans: {}, pg: 0, only: false };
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
    for (const l of lines) l.def = l.cands.length ? '' : null; // v67: na fatura nada vem marcado
    const inv = c && state.invoices[`${c.id}:${ym}`];
    const same = !!inv && lines.length === old.length && lines.every(l => have.has(l.id)) && (p.res.total == null || Math.abs(inv.total - p.res.total) < 0.005);
    // v67: outras competências parecidas com este arquivo; cada uma pede uma decisão
    const mineL = lines.map(l => l.t);
    const dups = !c || same ? [] : Object.keys(state.invoices).filter(k => k.startsWith(c.id + ':')).map(k => k.split(':')[1]).filter(y => y !== ym).sort()
      .map(y => {
        const theirs = lines67(c.id, y), pool = {};
        for (const l of mineL) pool[txSig(l)] = (pool[txSig(l)] || 0) + 1;
        const only = theirs.filter(t => !(pool[txSig(t)]-- > 0));
        return alike67(theirs, mineL) ? { ym: y, only, common: theirs.length - only.length, lock: lock67(c.id, y) } : null;
      }).filter(Boolean);
    const paidDest = !!inv && !same && !!state.paid[`c:${c.id}:${ym}`];
    return { card: c, ym, lines, have, missing: old.filter(t => !ids.has(t.id)), same, dups, paidDest };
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
    const dups = plan.dups || [];
    for (const d of dups) if (ch['c' + d.ym] === 'replace' && !d.lock) dropImport67(c.id, d.ym);
    const r = applyInvoiceImport(c, res, { link, keep });
    for (const d of dups) if (ch['c' + d.ym] === 'keep') keep67(c.id, plan.ym, d.ym);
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
  const ask = res.balance != null || acc.noBase ? { list: [], missing: [] } : ltBalance(acc, added, dec, ch.ans || {});
  return { acc, r, added, ask: ask.list, missing: ask.missing };
}
// v68: arquivo sem saldo final — cada movimento que pode mudar o saldo tem resposta própria (sem padrão)
function ltCovered(acc, added, dec) {
  const mp = mpOut(), ids = new Set([...Object.keys(dec.link), ...mp.covered]); // já ligado a lançamento/retirada
  const used = new Set(Object.values(dec.link));
  for (const t of added) { // o outro lado de uma retirada (entrada na conta pessoal) já está no saldo pelo registro
    if (ids.has(t.id) || !t.own || t.amount <= 0) continue;
    const hit = Object.entries(state.paidAdj || {}).find(([k, x]) => /^w:[^:]+:/.test(k) && !used.has(k) && x.acc === acc.id && Math.abs(x.amt - t.amount) < 0.005
      && ltDays(((state.paidAdj['w:' + x.of] || {}).wd || {}).date || t.date, t.date) <= 3);
    if (hit) { used.add(hit[0]); ids.add(t.id); }
  }
  return { ids, doubt: new Set(mp.pending.flatMap(g => g.txs.map(t => t.id))) };
}
function ltBalance(acc, added, dec, ans) {
  const cov = ltCovered(acc, added, dec), list = [], missing = [], A = state.paidAdj ||= {};
  const rows = added.filter(t => !t.matched && t.amount && !cov.ids.has(t.id) && !A['i61:' + t.id] && inAnchor(acc.id, t.date) !== true)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  for (const t of rows) {
    const before = accBal(acc), choice = ans[t.id];
    if (choice === 'apply') {
      if (!(Date.now() > (acc.baseAt || 0))) throw new Error('relógio do aparelho antes do saldo informado');
      A['i61:' + t.id] = { amt: t.amount, acc: acc.id, at: Date.now(), pd: t.date };
    } else if (choice !== 'hist') missing.push(t.id);
    list.push({ t, before, after: accBal(acc), choice, doubt: cov.doubt.has(t.id) });
  }
  return { list, missing };
}
function ltAskHtml(acc, list) {
  if (!list.length) return '';
  const left = list.filter(x => !x.choice).length, show = lt.only && left ? list.filter(x => !x.choice) : list;
  const pages = Math.ceil(show.length / 10); lt.pg = Math.min(Math.max(lt.pg, 0), pages - 1);
  const since = shortDate(anchorDay(acc));
  const rows = show.slice(lt.pg * 10, lt.pg * 10 + 10).map(x => {
    const t = x.t, v = Math.abs(t.amount), inc = t.amount > 0, n = list.indexOf(x);
    const radio = (val, label) => `<label class="field check"><input type="radio" name="q${n}" value="${val}" data-q="${esc(t.id)}" ${x.choice === val ? 'checked' : ''}><span>${label}</span></label>`;
    return `<fieldset class="lt-q"><legend>${shortDate(t.date)} · ${state.hidden ? 'Movimento' : `${ltName(t)} · ${inc ? 'entrada' : 'saída'} de ${money(v)}`}</legend>
      <p class="note mt-0">Este movimento já estava no saldo informado de ${since}?</p>
      ${x.doubt ? '<p class="note">Parece transferência de uma retirada já registrada, que já saiu do saldo. Se for a mesma, escolha "Já estava".</p>' : ''}
      ${radio('hist', 'Já estava · só guardar no extrato')}
      ${radio('apply', state.hidden ? 'Ainda não estava · atualizar o saldo' : `Ainda não estava · ${inc ? 'somar' : 'descontar'} no saldo`)}
      ${state.hidden ? '' : `<p class="small">Saldo antes ${money(x.before)} · se já estava ${money(x.before)} · se não estava ${money(round2(x.before + t.amount))}${x.choice ? ` · acumulado ${money(x.after)}` : ''}</p>`}</fieldset>`;
  }).join('');
  const nav = (label, q, off) => `<button type="button" class="btn outline" data-action="lt-q" data-q="${q}" ${off ? 'disabled' : ''}>${label}</button>`;
  return `<p class="strong">O que entra no saldo?</p>
    <p class="sheet-hint">O arquivo não traz saldo final. Responda cada movimento.</p>
    <p role="status">${left ? `Falta decidir: ${left} de ${list.length}. Prévia incompleta.` : 'Tudo respondido.'}</p>
    <div class="btns">${nav(lt.only ? 'Ver todos' : 'Falta decidir', 'only', !left && !lt.only)}${nav('Próxima pendência', 'next', !left)}</div>
    ${rows}
    ${pages > 1 ? `<div class="btns">${nav('Anterior', 'prev', !lt.pg)}<span class="note">Página ${lt.pg + 1} de ${pages}</span>${nav('Próxima', 'fwd', lt.pg >= pages - 1)}</div>` : ''}`;
}
// Saldo, fatura e limite pelos motores do próprio app
function ltMeasure(ym, cardId, also = []) {
  return {
    ...Object.fromEntries(state.accounts.map(a => ['a' + a.id, { label: 'Saldo ' + a.name, v: a.noBase ? null : accBal(a) }])),
    ...Object.fromEntries(state.cards.flatMap(c => [
      ...(c.id === cardId ? [ym, ...also].map(y => ['f' + c.id + y, { label: `Fatura de ${monthYear(y)}`, v: invoice(c, y).total }]) : []),
      ...(c.limit ? [['l' + c.id, { label: 'Limite disponível ' + c.name, v: round2(c.limit - cardUsed(c)) }]] : []),
    ])),
  };
}
function ltSim(p, plan, ch) {
  const real = state, stamp = ltStamp(), cardId = p.type === 'card' ? p.cardId || p.newId : null;
  const also = (plan.dups || []).map(d => d.ym), before = ltMeasure(plan.ym, cardId, also);
  holdSave = true; state = JSON.parse(JSON.stringify(real));
  try {
    const out = ltRun(p, plan, ch);
    const card = cardId && state.cards.find(c => c.id === cardId);
    return { out, before, after: ltMeasure(plan.ym, cardId, also), added: card ? invoice(card, plan.ym).added : [], changed: ltStamp() !== stamp };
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
  p.newId = uid(); lt.p = p; lt.sig = ''; lt.ans = {}; lt.pg = 0; lt.only = false;
  ltPaint();
}
function ltPaint() {
  const box = $('#lt-box'), p = lt.p; if (!box || !p) return;
  const ch = ltChoices();
  ltTarget(p);
  const plan = ltPlan(p);
  // contexto mudou (outro cartão, dado novo da nuvem): as respostas anteriores não valem mais
  const sig = JSON.stringify([hashStr(ltStamp()), p.cardId, plan.ym, plan.lines.map(l => [l.id, l.seen, l.def, l.cands.map(c => c.key)]), (plan.missing || []).map(t => t.id)]);
  if (lt.sig && sig !== lt.sig) { for (const k in ch) delete ch[k]; lt.ans = {}; }
  lt.sig = sig;
  ch.ans = lt.ans; // respostas de saldo ficam fora da página: paginar e filtrar não perde nada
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
  const yn = y => monthYear(y);
  for (const d of plan.dups || []) {
    const v = ch['c' + d.ym];
    extra += `<p class="sheet-hint"><b>Esta fatura de ${yn(plan.ym)} também parece com a de ${yn(d.ym)}.</b> ${d.common} compra(s) em comum, ${d.only.length} só na de ${yn(d.ym)}.</p>`
      + radio('c' + d.ym, 'keep', v === 'keep', 'São faturas diferentes. Manter as duas')
      + (d.lock ? `<p class="note">Não dá para substituir a de ${yn(d.ym)}: ela ${d.lock}.</p>` : radio('c' + d.ym, 'replace', v === 'replace', `É a mesma fatura. Substituir a de ${yn(d.ym)}`))
      + (v === 'replace' && !d.lock && d.only.length ? `<p class="note">Somem: ${d.only.slice(0, 8).map(t => `${ltName(t)} · ${money(t.amount)}`).join('; ')}${d.only.length > 8 ? ` e mais ${d.only.length - 8}` : ''}</p><label class="field check"><input type="checkbox" name="x${d.ym}" value="1" ${ch['x' + d.ym] ? 'checked' : ''}><span>Este arquivo é a fatura inteira: pode apagar essas compras</span></label>` : '');
  }
  if (plan.paidDest) extra += `<p class="sheet-hint"><b>A fatura de ${yn(plan.ym)} está paga</b> e este arquivo é diferente do importado. Desmarque o pagamento antes de trocar.</p>`;
  if (sim.added.length && !plan.same) extra += `<p class="note">${sim.added.length} compra(s) lançada(s) à mão somam além do total do arquivo. Depois de importar, use "Comparar compras" na fatura.</p>`;
  const acc = p.type !== 'card' && state.accounts.find(a => a.id === p.accId);
  if (acc && out.ask) extra += ltAskHtml(acc, out.ask);
  if (acc && p.res.balance != null && mkCurrent(acc) && (p.res.balanceDate || todayStr()) === acc.balanceDate && Math.abs(p.res.balance - acc.base) >= 0.005 && news.length)
    extra += `<p class="sheet-hint">Você conferiu este saldo no mesmo dia (${money(acc.base)}); o arquivo traz ${money(p.res.balance)}.</p>${radio('mk', 'keep', ch.mk !== 'file', 'Manter o conferido')}${radio('mk', 'file', ch.mk === 'file', 'Usar o do arquivo')}`;
  const impact = Object.entries(sim.after).map(([k, x]) => {
    const b = sim.before[k], was = b ? b.v : null;
    return `<div class="kv"><span class="grow">${esc(ibText(x.label))}</span><b>${was === x.v ? val(x.v) + ' (não muda)' : `${val(was)} → ${val(x.v)}`}</b></div>`;
  }).join('');
  const picks = ask.map(l => ch['l' + l.i] ?? l.def).filter(v => v && v !== 'new'), twice = !plan.same && new Set(picks).size < picks.length; // um destino por linha
  const dups = plan.dups || [], swaps = dups.filter(d => ch['c' + d.ym] === 'replace');
  const open67 = plan.paidDest || swaps.length > 1 || dups.some(d => !ch['c' + d.ym]) || swaps.some(d => d.lock || (d.only.length && !ch['x' + d.ym]));
  const pending = open67 || twice || ask.some(l => !(ch['l' + l.i] ?? l.def)) || (plan.missing && plan.missing.length && !plan.same && !ch.miss) || (out.missing && out.missing.length > 0);
  const nothing = !sim.changed;
  const count = p.type === 'card' ? plan.lines.length - news.length : plan.lines.filter(l => l.seen).length;
  box.innerHTML = nothing ? `<p class="sheet-hint">Nada novo: este arquivo já foi importado. Nada será alterado.</p>` : `<form id="lt-form" autocomplete="off">
    <p class="note">${news.length} novo(s) · ${count} já importado(s)${out.r && out.r.matched ? ` · ${out.r.matched} conta(s) marcada(s) como paga(s)` : ''}</p>
    ${rows ? `<p class="strong">Conferir vínculos</p>${rows}` : ''}
    ${forgot.length ? `<p class="strong">Não estavam lançados (${forgot.length})</p>${forgot.slice(0, 30).map(t => `<div class="kv"><span class="grow">${shortDate(t.date)} · ${ltName(t)}${isRideName(t.name) ? ' <span class="badge soon">Uber/99</span>' : ''}</span><b>${money(Math.abs(t.amount))}</b></div>`).join('')}${forgot.length > 30 ? `<p class="note">e mais ${forgot.length - 30}</p>` : ''}` : ''}
    ${extra}
    <p class="strong">Depois de importar</p>${impact}
    <button type="button" class="btn primary block" data-action="confirm-import" ${pending ? 'disabled' : ''}>Importar</button>
    ${pending ? `<p class="note">${plan.paidDest ? 'A fatura de destino está paga.' : swaps.length > 1 ? 'Só dá para substituir uma fatura por vez.' : twice ? 'Duas linhas apontam para o mesmo lançamento: escolha outra opção em uma delas.' : 'Responda as perguntas acima para importar.'}</p>` : ''}
  </form>`;
}
function ltConfirm() {
  const p = lt.p; if (!p || !$('#lt-form')) return;
  const sig = lt.sig; ltPaint();
  if (lt.sig !== sig) return toast('Os dados mudaram: confira a prévia de novo');
  const btn = $('#lt-form [data-action="confirm-import"]'); if (!btn || btn.disabled) return;
  btn.disabled = true; // toque duplo
  const ch = { ...ltChoices(), ans: lt.ans }, before = ltSnap();
  holdSave = true;
  let out;
  try { out = ltRun(p, ltPlan(p), ch); if (out.missing && out.missing.length) throw new Error('falta resposta'); }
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
document.addEventListener('change', e => {
  if (!(e.target.closest('#lt-form') || e.target.id === 'imp-card' || e.target.id === 'imp-ym')) return;
  const q = e.target.dataset.q, val = e.target.value;
  if (q) lt.ans[q] = val;
  ltPaint();
  if (q) { const el = [...document.querySelectorAll('#lt-box [data-q]')].find(x => x.dataset.q === q && x.value === val); if (el) el.focus(); }
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action="lt-q"]'); if (!b) return;
  const q = b.dataset.q;
  if (q === 'only') { lt.only = !lt.only; lt.pg = 0; } else if (q === 'next') { lt.only = true; lt.pg = 0; } else lt.pg += q === 'fwd' ? 1 : -1;
  ltPaint();
  const el = $(q === 'next' ? '#lt-box .lt-q input' : `#lt-box [data-action="lt-q"][data-q="${q}"]`); if (el) el.focus();
});
document.addEventListener('click', e => {
  if (!e.target.closest('[data-action="lt-undo"]')) return;
  const err = ltUndo(); if (err) return toast(err);
  render(); closeSheet(); toast('Importação desfeita');
});

// ================= v67: comparar compras da fatura =================
// Uma linha do banco só é a sua compra quando você disser. link '' = é outra; in67[ref] true = já está no total.
function cmp67(c, ym) {
  const none = { pairs: [], cover: [], n: 0 }, inv = invoice(c, ym);
  if (inv.paid) return none;
  const free = inv.items.filter(x => !x.imp && !x.cov);
  const near67 = x => free.filter(m => m.p.of === x.p.of && Math.abs(m.p.amount - x.p.amount) < 0.05 && ltDays(m.e.date, x.e.date) <= 7);
  const pairs = inv.items.filter(x => x.imp && !x.proj && !x.e.man && x.p.amount > 0 && x.e.link !== '')
    .map(x => ({ x, cands: near67(x), lost: !!x.e.link })).filter(o => o.cands.length || o.lost);
  const busy = new Set(pairs.flatMap(o => o.cands.map(m => m.e.id)));
  const imp = state.invoices[`${c.id}:${ym}`];
  // "já está no total?" só faz sentido com total do banco e compra feita até a importação
  const cover = inv.kind === 'bank' || inv.kind === 'legacy'
    ? free.filter(x => !busy.has(x.e.id) && (imp.in67 || {})[ref67(x)] === undefined && x.e.date <= (imp.importedAt || todayStr())) : [];
  return { pairs, cover, n: pairs.length + cover.length };
}
const cmpBtn67 = (c, ym) => { const n = cmp67(c, ym).n; return n ? `<button class="btn outline block mt-2" data-action="cmp67" data-id="${esc(c.id)}" data-ym="${ym}">Comparar compras (${n})</button>` : ''; };
function do67(c, ym, k) { // uma escolha, no estado corrente
  const [op, a, b] = k.split('~'), t = state.cardTx.find(x => x.id === a), inv = state.invoices[`${c.id}:${ym}`];
  if (op === 'link' && t) t.link = b;
  else if (op === 'no' && t) t.link = '';
  else if (inv && (op === 'in' || op === 'out')) inv.in67 = { ...inv.in67, [a]: op === 'in' };
}
function try67(c, ym, k) { // antes/depois numa cópia, sem gravar
  const real = state, read = () => { const i = invoice(c, ym); return { total: i.total, gap: i.semDet, free: c.limit ? round2(c.limit - cardUsed(c)) : null }; };
  const before = read();
  holdSave = true; state = JSON.parse(JSON.stringify(real));
  try { do67(c, ym, k); return { before, after: read() }; }
  finally { state = real; holdSave = false; }
}
const c67 = { cid: null, ym: null, stamp: null };
function sheetCmp67(cid, ym) {
  const c = state.cards.find(x => x.id === cid); if (!c) return;
  const q = cmp67(c, ym), inv = invoice(c, ym);
  Object.assign(c67, { cid, ym, stamp: ltStamp() });
  const who = x => `${esc(state.hidden ? 'Compra' : x.e.name)} · ${shortDate(x.e.date)} · ${money(x.p.amount)}${x.p.of > 1 ? ` · ${x.p.n}/${x.p.of}` : ''}`;
  const arrow67 = (a, b) => a === b ? `${money(a)} (não muda)` : `${money(a)} → ${money(b)}`;
  const btn = (k, label) => {
    const s = try67(c, ym, k);
    return `<button type="button" class="btn outline block mt-2 c67-opt" data-action="c67" data-k="${esc(k)}"><span><b>${label}</b><span class="small">Fatura ${arrow67(s.before.total, s.after.total)}${c.limit ? ` · disponível ${arrow67(s.before.free, s.after.free)}` : ''}</span></span></button>`;
  };
  const pairs = q.pairs.map(o => card(`<div class="card-title">É a mesma compra?</div><p class="small">No banco: ${who(o.x)}</p>${o.lost ? '<p class="note">O vínculo anterior não confere mais.</p>' : ''}
    ${o.cands.map(m => btn(`link~${o.x.imp}~${m.e.id}`, `Vincular a: ${who(m)}`)).join('')}${btn(`no~${o.x.imp}`, 'É outra compra')}`)).join('');
  const cover = q.cover.map(x => card(`<div class="card-title">Já está no total do banco?</div><p class="small">Você lançou: ${who(x)}</p>
    ${btn(`in~${ref67(x)}`, 'Já está no total do banco')}${btn(`out~${ref67(x)}`, 'É uma compra a mais')}`)).join('');
  openSheet(`${sheetHead('Comparar compras')}
    <p class="sheet-hint"><b>${esc(c ? tlSafe(c.name, 'Cartão') : 'Cartão')}</b> · ${monthYear(ym)} · fatura ${money(inv.total)}. Nada muda até você escolher.</p>
    ${pairs}${cover}${q.n ? '' : '<p class="sheet-hint">Nada para comparar nesta fatura.</p>'}
    ${lt.undo && lt.undo.c67 ? '<button type="button" class="btn ghost block mt-2" data-action="c67-undo">Desfazer a última escolha</button>' : ''}
    <button type="button" class="btn primary block mt-2" data-action="close-sheet">${q.n ? 'Revisar depois' : 'Pronto'}</button>`);
}
function choose67(k) {
  const c = state.cards.find(x => x.id === c67.cid); if (!c) return;
  if (ltStamp() !== c67.stamp) { toast('Os dados mudaram: confira de novo'); return sheetCmp67(c67.cid, c67.ym); }
  if (k.startsWith('in~') && try67(c, c67.ym, k).after.gap < -0.005 && !confirm('Isso passa do total do banco e vai aparecer um ajuste de conciliação. Confirmar?')) return;
  const before = ltSnap();
  do67(c, c67.ym, k);
  try { save(); } catch (e) { Object.assign(state, JSON.parse(before)); console.error(e); return toast('Sem espaço para gravar. Nada foi alterado.'); }
  lt.undo = { before, stamp: ltStamp(), c67: true };
  render(); sheetCmp67(c67.cid, c67.ym);
}
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action="cmp67"], [data-action="c67"], [data-action="c67-undo"], [data-action="keep67"]');
  if (!el) return;
  const ds = el.dataset;
  if (ds.action === 'cmp67') sheetCmp67(ds.id, ds.ym);
  else if (ds.action === 'c67') { el.disabled = true; choose67(ds.k); }
  else if (ds.action === 'keep67') { keep67(ds.id, ds.ym, ds.dup); save(); render(); toast('As duas faturas ficam'); }
  else { const err = ltUndo(); if (err) return toast(err); render(); sheetCmp67(c67.cid, c67.ym); }
});
