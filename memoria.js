'use strict';
/* Memória de estabelecimentos (v64). Cada decisão é um evento em paidAdj['cm64:id'] (amt 0, não mexe em saldo).
   As regras são recalculadas a partir dos eventos; state.catMemory continua sendo a mesma memória, só para
   regras sem dúvida, para o aparelho na versão anterior. Nada aqui muda valor, saldo, fatura ou limite. */

const CM_SCOPED = /\b(packs?|cursos?|hotmart|kiwify|udemy|alura)\b/; // curso/pack: uso varia, sempre pergunta
const CM_ORIGIN = { tx: 'Extrato', ctx: 'Fatura', entry: 'Lançamento', quick: 'Lançamento rápido', receipt: 'Comprovante', inbox: 'Caixa', queue: 'WhatsApp', rules: 'Regras' };

// Chave de busca: sem prefixo de maquininha, loja, parcela e cidade no fim. Nunca funde por pedaço de nome.
function cmMerchant(name) {
  const exact = norm(name);
  let key = exact.replace(/^(?:mp|pag|pagseguro|stone)\s*\*\s*/, '');
  for (let i = 0; i < 3; i++) key = key.replace(/\s+(?:-\s*)?(?:aracaju\s*[-/]?\s*se|loja\s*#?\d{1,5}|parc(?:ela)?\s*\d{1,2}\/\d{1,2})$/, '').trim();
  const blocked = !key || /^(pix|compra|despesa|pagamento|mp|outros|pagseguro)$/.test(key) || (/^\d+$/.test(key) && key !== '99') || /r\$|\d+,\d\d\b/.test(exact);
  return { exact, key, blocked };
}

const cmEvents = () => Object.entries(state.paidAdj || {}).filter(([k, x]) => k.startsWith('cm64:') && x && x.cm64).map(([id, x]) => ({ ...x.cm64, id }))
  .sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));

function cmFold() {
  const all = cmEvents(), undone = new Set(all.filter(e => e.kind === 'undo').map(e => e.ref)), rules = new Map();
  for (const e of all) {
    if (undone.has(e.id) || e.kind === 'undo' || e.kind === 'bulk') continue;
    let r = rules.get(e.key);
    if (e.kind === 'forget') { rules.set(e.key, { key: e.key, forgot: true, exacts: new Set(e.exacts) }); continue; }
    if (!r || r.forgot) rules.set(e.key, r = { key: e.key, exacts: new Set(r ? r.exacts : []), targets: new Set(), seen: new Set(), heads: new Map(), since: e.ts, origin: e.origin });
    if (r.cat && r.cat !== e.cat) { // correção: recomeça a contar. Ir e voltar em compras diferentes = estabelecimento que varia
      if (r.seen.has(e.cat) && e.t !== r.switched) r.varies = true;
      r.targets = new Set(); r.fixed = false; r.switched = e.t;
    }
    r.cat = e.cat; r.name = e.name; r.seen.add(e.cat); r.exacts.add(e.exact);
    if (e.kind === 'fix') { r.fixed = true; r.varies = false; } else r.targets.add(e.t);
    for (const p of e.parents || []) r.heads.delete(p);
    r.heads.set(e.id, e.cat);
  }
  for (const r of rules.values()) if (!r.forgot) r.conflict = new Set(r.heads.values()).size > 1; // dois aparelhos discordaram
  return rules;
}

// auto (regra aprendida) · rule (regra pronta) · own ("Outros" antigo) · suggest · ask
function cmResolve(name, text = name, rules = cmFold()) {
  const m = cmMerchant(name), r = m.blocked ? null : rules.get(m.key), mem = state.catMemory || {};
  const old = !m.blocked && Object.hasOwn(mem, m.exact) ? mem[m.exact] : null;
  if (r && !r.forgot) {
    if (r.conflict || r.varies || !CATS[r.cat] || (old && old !== r.cat)) return { mode: 'ask', why: 'varies' };
    const alias = r.exacts.has(m.exact);
    return { mode: alias && (r.fixed || r.targets.size >= 2) ? 'auto' : 'suggest', cat: r.cat, key: r.key, same: alias ? '' : r.name };
  }
  if (old && !(r && r.exacts.has(m.exact))) return old === 'outros' ? { mode: 'own', cat: 'outros' } : CATS[old] ? { mode: 'suggest', cat: old, key: m.key, same: '' } : { mode: 'ask' };
  const d = norm(text);
  if (CM_SCOPED.test(d)) return { mode: 'ask', why: 'scoped' };
  const hits = [...new Set(CAT_RULES.filter(([, re]) => re.test(d)).map(([c]) => c))];
  return hits.length === 1 ? { mode: 'rule', cat: hits[0] } : { mode: 'ask' };
}
// marca a compra classificada por regra aprendida (serve para contar aplicações; não ensina)
const cmMark = name => cmResolve(name).mode === 'auto' ? { cat64: { m: 'auto' } } : {};

function cmPush(ev) {
  const last = cmEvents().pop();
  (state.paidAdj ||= {})['cm64:' + uid()] = { amt: 0, acc: null, at: 0, cm64: { v: 1, ...ev, ts: Math.max(Date.now(), last ? last.ts + 1 : 0) } };
}
// state.catMemory segue a regra (ou fica sem ela quando há dúvida)
function cmProject(key, exacts = []) {
  const r = cmFold().get(key), mem = state.catMemory ||= {};
  const clear = !r || r.forgot || r.conflict || r.varies || CM_SCOPED.test(key);
  for (const x of new Set([...exacts, ...(r ? r.exacts : [])])) if (clear) delete mem[x]; else mem[x] = r.cat;
}

// Uma escolha feita pela pessoa. Mesma compra de novo não conta; "Outros" e curso só viram regra por "Usar sempre".
function cmConfirm({ name, cat, t, origin, fix = false }) {
  const m = cmMerchant(name);
  if (m.blocked || !EXP_CATS.includes(cat) || !t || (!fix && (cat === 'outros' || CM_SCOPED.test(m.key)))) return;
  const r = cmFold().get(m.key);
  if (!fix && r && !r.forgot && r.cat === cat && r.targets.has(t) && r.exacts.has(m.exact)) return;
  const mem = state.catMemory || {}, legacy = Object.hasOwn(mem, m.exact) ? mem[m.exact] : null;
  cmPush({ kind: fix ? 'fix' : 'confirm', key: m.key, exact: m.exact, name: String(name).trim(), cat, t, origin, legacy, parents: r && !r.forgot ? [...r.heads.keys()] : [] });
  if (mem[m.exact] !== undefined) delete mem[m.exact]; // a projeção abaixo regrava
  cmProject(m.key, [m.exact]);
}
// Lançamento desfeito: a evidência dele some junto
function cmDrop(t) { for (const e of cmEvents()) if (e.t === t && e.kind === 'confirm') { delete state.paidAdj[e.id]; cmProject(e.key, [e.exact]); } }

// Identidade da compra: parcelas da mesma compra contam uma vez
const cmTargetCard = c => c.link ? 'e:' + c.link : c.of > 1 ? `p:${c.cardId}|${norm(c.name)}|${c.amount}|${c.of}` : 'ctx:' + c.id;
const cmTargetTx = t => t.matched || 'tx:' + t.id;

// ---------- Itens do app ----------
const cmElig = { tx: x => x.amount < 0 && !x.own && !x.matched && x.type !== 'fatura', cardTx: x => x.amount > 0 && !x.link, entries: x => x.kind === 'expense' };
const cmAll = () => Object.entries(cmElig).flatMap(([k, ok]) => (state[k] || []).filter(ok).map(x => ({ k, x })));
const cmItem = (k, id) => (state[k] || []).find(x => x.id === id);
const cmCat = x => x.category || 'outros';

// Compras antigas que a regra poderia alterar. Só as que ninguém escolheu vêm marcadas.
function cmCandidates(rule) {
  return cmAll().filter(({ x }) => cmMerchant(x.name).key === rule.key && rule.exacts.has(norm(x.name)) && cmCat(x) !== rule.cat)
    .map(({ k, x }) => ({ k, id: x.id, date: x.date, before: cmCat(x), pre: cmCat(x) === 'outros' && !(x.cat64 && x.cat64.m === 'own'), n: x.installments || 1 }));
}
function cmApply(key, list) {
  const rule = cmFold().get(key); if (!rule || rule.forgot) return 'Essa regra mudou: confira de novo';
  const now = new Map(cmCandidates(rule).map(c => [c.k + c.id, c]));
  if (!list.length || list.some(c => !now.has(c.k + c.id) || now.get(c.k + c.id).before !== c.before)) return 'Os lançamentos mudaram: confira de novo';
  const changes = list.map(c => {
    const x = cmItem(c.k, c.id), mark = x.cat64 || null;
    x.category = rule.cat; x.cat64 = { m: 'bulk' };
    return { k: c.k, id: c.id, before: c.before, mark, after: rule.cat };
  });
  cmPush({ kind: 'bulk', key, cat: rule.cat, name: rule.name, changes });
  return '';
}
// Só a última ação, uma vez
function cmLast() { const last = cmEvents().pop(); return last && last.kind !== 'undo' ? last : null; }
function cmUndo() {
  const e = cmLast(); if (!e) return 'Nada para desfazer';
  for (const c of e.changes || []) { const x = cmItem(c.k, c.id); if (!x || cmCat(x) !== c.after) return 'Este lançamento mudou. Confira antes de desfazer'; }
  for (const c of e.changes || []) { const x = cmItem(c.k, c.id); x.category = c.before; if (c.mark) x.cat64 = c.mark; else delete x.cat64; }
  cmPush({ kind: 'undo', ref: e.id, key: e.key, name: e.name });
  if (e.kind !== 'bulk') {
    cmProject(e.key, e.exacts || [e.exact]);
    if (e.kind === 'forget') Object.assign(state.catMemory, e.legacy || {});
    else if (e.legacy && !cmFold().has(e.key)) state.catMemory[e.exact] = e.legacy;
  }
  return '';
}
function cmForget(key, exact) {
  const r = cmFold().get(key), exacts = [...new Set([...(r ? r.exacts : []), ...(exact ? [exact] : [])])], mem = state.catMemory || {};
  const legacy = Object.fromEntries(exacts.filter(x => Object.hasOwn(mem, x)).map(x => [x, mem[x]]));
  cmPush({ kind: 'forget', key, exacts, name: r ? r.name : exact, legacy, cat: r ? r.cat : mem[exact] });
  for (const x of exacts) delete mem[x];
}

// ---------- Telas ----------
const cmUi = { list: [], key: '' };
const cmName = n => state.hidden ? 'Estabelecimento oculto' : esc(n);
const cmCatName = c => (CATS[c] || { name: 'Categoria desconhecida' }).name;
const cmWhen = ts => shortDate(dayOfTs(ts));


// Regras aprendidas + as antigas (só o nome e a categoria)
function cmList() {
  const rules = cmFold(), mem = state.catMemory || {}, all = cmAll();
  const out = [...rules.values()].filter(r => !r.forgot).map(r => {
    const used = all.filter(({ x }) => x.cat64 && x.cat64.m === 'auto' && cmMerchant(x.name).key === r.key);
    return { ...r, status: r.conflict || r.varies ? 'Confira esta regra' : CM_SCOPED.test(r.key) && !r.fixed ? 'Pergunta' : r.fixed || r.targets.size >= 2 ? 'Aprendido' : 'Sugerido',
      applied: used.length, last: used.map(u => u.x.date).sort().pop() || '' };
  });
  for (const [exact, cat] of Object.entries(mem)) {
    const m = cmMerchant(exact), r = rules.get(m.key);
    if (!r || (r.forgot && !r.exacts.has(exact))) out.push({ key: m.key, name: exact, cat, legacy: true, exacts: new Set([exact]), status: 'Regra anterior', applied: 0 });
  }
  return out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
function sheetCm() {
  cmUi.list = cmList(); const last = cmLast();
  openSheet(`${sheetHead('Categorias aprendidas')}
    <p class="sheet-hint">Uma escolha sua vira sugestão. Duas, em compras diferentes, passam a ser aplicadas.</p>
    ${last ? `<button type="button" class="btn outline block" data-action="cm-undo">Desfazer última ação</button>` : ''}
    ${card(cmUi.list.length ? cmUi.list.map((r, i) => `<button class="item" data-action="cm-rule" data-i="${i}"><div class="ic">${ic((CATS[r.cat] || CATS.outros).icon)}</div><div class="grow"><div class="t">${cmName(r.name)}</div>
      <div class="s">${cmCatName(r.cat)} · ${r.status}</div></div></button>`).join('') : '<div class="empty">Você ainda não ensinou nenhuma categoria. Escolha uma ao registrar uma despesa.</div>')}`);
}
function sheetCmRule(i) {
  const r = cmUi.list[i]; if (!r) return sheetCm();
  cmUi.key = r.key; cmUi.i = i;
  const hist = cmEvents().filter(e => e.key === r.key).reverse();
  const what = { confirm: 'Você escolheu', fix: 'Você fixou', forget: 'Esquecida', bulk: 'Aplicada a anteriores', undo: 'Desfeita' };
  const kv = (k, v) => `<div class="kv"><span class="grow">${k}</span><b>${v}</b></div>`;
  openSheet(`${sheetHead('Regra')}<p class="sheet-hint"><b>${cmName(r.name)}</b></p>
    ${card(kv('Categoria', cmCatName(r.cat)) + kv('Situação', r.status)
      + (r.legacy ? '<p class="note">Regra anterior, data desconhecida. Vale como sugestão até você confirmar.</p>'
        : kv('Origem', CM_ORIGIN[r.origin] || '—') + kv('Aprendida em', cmWhen(r.since)) + kv('Compras confirmadas', r.targets.size) + kv('Aplicada sozinha', r.applied) + (r.last ? kv('Última vez', shortDate(r.last)) : ''))
      + (r.varies || r.conflict ? '<p class="note">Há duas categorias para este nome. O app pergunta até você fixar uma.</p>' : ''))}
    <form data-form="cm"><input type="hidden" name="i" value="${i}">
      ${field('Usar sempre a categoria', `<select name="cat">${EXP_CATS.map(k => `<option value="${k}" ${k === r.cat ? 'selected' : ''}>${CATS[k].name}</option>`).join('')}</select>`)}
      <div class="btns"><button class="btn primary">Usar sempre</button></div></form>
    <div class="btns">${r.legacy ? '' : '<button type="button" class="btn outline" data-action="cm-preview">Aplicar a anteriores</button>'}<button type="button" class="btn danger" data-action="cm-forget">Esquecer</button></div>
    ${hist.length ? `<div class="field-lbl mt-3">Histórico</div>${card(hist.map(e => `<div class="kv"><span class="grow">${cmWhen(e.ts)} · ${what[e.kind]}</span><b>${e.kind === 'bulk' ? e.changes.length : e.cat ? cmCatName(e.cat) : ''}</b></div>`).join(''))}` : ''}`);
}
function sheetCmPreview() {
  const rule = cmFold().get(cmUi.key); if (!rule) return sheetCm();
  const list = cmUi.cand = cmCandidates(rule);
  const months = [...new Set(list.map(c => ymOf(c.date)))].sort().map(monthYear).join(', ');
  openSheet(`${sheetHead('Aplicar a anteriores')}<p class="sheet-hint"><b>${cmName(rule.name)}</b> → ${cmCatName(rule.cat)}</p>
    ${list.length ? `<p class="sheet-hint">${list.length} lançamento${list.length > 1 ? 's' : ''} em ${months}. Valores e saldos não mudam.</p>
    <form data-form="cmbulk" id="cm-bulk">${card(list.map((c, i) => `<label class="field check"><input type="checkbox" name="c" value="${i}" ${c.pre ? 'checked' : ''}><span>${shortDate(c.date)} · ${cmCatName(c.before)} → ${cmCatName(rule.cat)}${c.n > 1 ? ` · parcelada em ${c.n}x, todas` : ''}</span></label>`).join(''))}
      <div class="btns"><button type="button" class="btn outline" data-action="close-sheet">Cancelar</button><button class="btn primary">Confirmar</button></div></form>`
      : '<p class="note">Nenhum lançamento elegível.</p>'}`);
}
// sugestão escrita no rótulo do campo: não pré-seleciona, quem escolhe é a pessoa
const cmHint = name => { const s = name ? cmResolve(name) : {}; return s.mode === 'suggest' ? ` · sugestão: ${cmCatName(s.cat)}` : ''; };
// linha da folha "Sem categoria": sugestão em um toque
function cmSuggestHtml(k, x, rules) {
  const s = cmResolve(x.name, x.name, rules);
  if (s.mode === 'ask') return s.why === 'varies' ? '<p class="note">Você já usou mais de uma categoria aqui: escolha a desta compra.</p>' : '';
  if (!s.cat || s.cat === 'outros') return '';
  return `<button type="button" class="btn outline block cm-use" data-action="cm-use" data-k="${k}" data-id="${esc(x.id)}" data-c="${s.cat}">${s.same ? `É o mesmo que ${state.hidden ? 'um já visto' : esc(s.same)}? Usar ${cmCatName(s.cat)}` : `Sugestão: usar ${cmCatName(s.cat)}`}</button>`;
}
// escolha explícita sobre um lançamento (formulário de edição ou sugestão da Caixa)
function cmChoose(k, x, cat, origin) {
  x.cat64 = { m: 'own' };
  if (cmElig[k](x) || (k === 'cardTx' && x.amount > 0)) cmConfirm({ name: x.name, cat, origin, t: k === 'tx' ? cmTargetTx(x) : k === 'cardTx' ? cmTargetCard(x) : 'e:' + x.id });
}

// só conta como escolha o que a pessoa tocou no campo de categoria
const cmTouched = e => { const f = e.target.closest && e.target.closest('form'); if (f && (e.target.closest('[data-chip="category"]') || ['cat', 'category'].includes(e.target.name))) f.dataset.cat = '1'; };
document.addEventListener('click', cmTouched, true);
document.addEventListener('change', cmTouched, true);
MENU_ITEMS.splice(1, 0, ['@cm', 'Categorias aprendidas', 'tag', 'estabelecimentos regras memória categoria']);
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const a = b.dataset.action;
  if (a === 'cm-open' || a === 'menu-cm') sheetCm();
  else if (a === 'cm-rule') sheetCmRule(+b.dataset.i);
  else if (a === 'cm-preview') sheetCmPreview();
  else if (a === 'cm-forget') {
    const r = cmUi.list[cmUi.i]; if (!r || !confirm('Esquecer esta regra? Os lançamentos não mudam.')) return;
    cmForget(r.key, r.legacy ? r.name : ''); save(); render(); sheetCm(); toast('Regra esquecida');
  } else if (a === 'cm-undo') { const err = cmUndo(); if (err) return toast(err); save(); render(); sheetCm(); toast('Desfeito'); }
  else if (a === 'cm-use') {
    const x = cmItem(b.dataset.k, b.dataset.id); if (!x) return;
    x.category = b.dataset.c; if (x.quick60) x.quick60 = { ...x.quick60, pend: false };
    cmChoose(b.dataset.k, x, b.dataset.c, b.dataset.k === 'tx' ? 'tx' : b.dataset.k === 'cardTx' ? 'ctx' : 'entry');
    save(); render(); sheetUncat(); toast('Categoria salva');
  }
});
document.addEventListener('submit', e => {
  const f = e.target; if (!f.dataset) return;
  if (f.dataset.form === 'cm') {
    e.preventDefault();
    const r = cmUi.list[+f.elements.i.value]; if (!r) return;
    cmConfirm({ name: r.name, cat: f.elements.cat.value, t: 'rules', origin: 'rules', fix: true });
    save(); render(); sheetCm(); toast('Regra salva');
  } else if (f.dataset.form === 'cmbulk') {
    e.preventDefault();
    const list = [...f.querySelectorAll('[name="c"]:checked')].map(i => cmUi.cand[+i.value]);
    if (!list.length) return toast('Marque pelo menos um lançamento');
    const err = cmApply(cmUi.key, list); if (err) return toast(err);
    save(); render(); sheetCm(); toast(`Aplicada a ${list.length} lançamento${list.length > 1 ? 's' : ''}`);
  }
});
