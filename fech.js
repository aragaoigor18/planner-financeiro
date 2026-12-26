'use strict';
/* Fechamento mensal assistido (v66). Lê pela Conferência e pela Caixa, sem fórmula própria de saldo, fatura, limite ou retirada.
   Só grava ao confirmar: um registro "cl66:<id>" no paidAdj (amt 0, não mexe em saldo) e, se pedida, a retirada de sempre. */

const f66 = { ym: null, accepted: new Set(), away: null, ctx: null, draft: null };
const F66_ST = { ok: 'OK', atencao: 'Atenção', pendente: 'Pendente' };
const F66_RANK = { ok: 0, atencao: 1, pendente: 2 }, F66_IMP = { nenhum: 0, possivel: 1, incerto: 2 };
const F66_DOMAIN = { saldos: 'O saldo', faturas: 'A fatura', retiradas: 'A retirada', limites: 'O limite' };
// texto por código: serve à lista e ao histórico, sem guardar nomes nem valores no registro
const F66_TXT = {
  'saldo': 'Saldo conferido', 'sem-saldo': 'Saldo não informado', 'saldo-negativo': 'Revise o saldo', 'saldo-data': 'Saldo sem atualização recente',
  'nunca-conferido': 'Saldo sem conferência vigente', 'extrato': 'Movimentos do mês', 'fatura': 'Total da fatura', 'detalhe': 'Compras sem detalhamento ou ajuste',
  'importacao': 'Importação da fatura', 'antigas': 'Fatura antiga a conferir', 'sem-limite': 'Limite não informado', 'excedido': 'Confira o limite (uso acima)',
  'limite-perto': 'Limite perto do fim', 'sem-ref': 'Sem limite informado pelo banco', 'ref-diferente': 'Limite diferente da referência do banco',
  'ref-antiga': 'Referência do banco antiga', 'ref-ok': 'Referência do limite', 'repetida': 'Possível fatura repetida', 'caixa': 'Proposta esperando decisão',
  'categoria': 'Lançamentos sem categoria', 'recibo': 'Comprovante sem vínculo', 'envio': 'Falta sincronizar comprovantes', 'trabalho-repetido': 'Entrada de trabalho possivelmente repetida',
  'vencidas': 'Contas vencidas em aberto', 'hoje': 'Contas que vencem hoje', 'leitura': 'Informação que não foi possível ler', 'importacao-andamento': 'Importação esperando sua decisão',
  'extrato-split': 'Transferências para conferir no “Retirado”',
};
const f66Code = key => key.split('/')[0];
const f66Label = key => F66_TXT[f66Code(key)] || (f66Code(key).startsWith('erro-') ? 'Informação que não foi possível ler' : 'Pendência');
const f66Sig = r => canon([r.key, r.st, r.impact, r.day || '', r.facts ?? null]); // texto canônico inteiro: valor mudou, aceite cai
const f66MonthName = ym => monthYear(ym).toLowerCase();
const f66Br = d => d.split('-').reverse().join('/');
const f66Who = (kind, x) => { const list = kind === 'acc' ? state.accounts : state.cards; return state.hidden ? `${kind === 'acc' ? 'Conta' : 'Cartão'} ${list.indexOf(x) + 1}` : String(x.name); };

// ---------- Leitura (não grava nada) ----------
function f66DueYm(c, ym) { return [ym, ymAdd(ym, -1), ymAdd(ym, 1)].find(y => { try { return ymOf(invoice(c, y).due) === ym; } catch (e) { return false; } }) || ym; }

function f66Read(ym) {
  const map = new Map(), t = todayStr();
  // mesma chave = uma linha só: fica o estado pior e o impacto pior
  const add = (key, st, impact, text, action = '', data = '', day = '') => {
    const old = map.get(key);
    if (!old) return void map.set(key, { key, st, impact, text, action, data, day });
    if (F66_RANK[st] > F66_RANK[old.st]) Object.assign(old, { st, text, action, data, day });
    if (F66_IMP[impact] > F66_IMP[old.impact]) old.impact = impact;
  };
  const safe = (what, fn) => { try { fn(); } catch (e) { console.warn('fechamento', what, e && e.name); add('leitura/' + what, 'pendente', 'incerto', `Não foi possível ler ${what}`, 'f66-retry'); } };

  let r = null;
  safe('a conferência', () => { r = cfRead(); });
  if (r) {
    for (const u of r.unknown) {
      const k = /^Sincroniza/.test(u) ? 'sync' : /fila/.test(u) ? 'fila' : /Comprovantes/.test(u) ? 'comprovantes' : u;
      const own = k === 'sync' && /Sincronizando|aguardando envio/.test(u); // passageiro e deste aparelho: não vira risco a aceitar
      add('leitura/' + k, 'pendente', own || k === 'comprovantes' ? 'nenhum' : 'incerto', own ? 'Sincronização em andamento' : k === 'sync' ? 'Pode faltar informação do outro aparelho' : u, 'f66-retry');
    }
    const inboxRows = r.inbox ? r.inbox.rows : [];
    for (const p of r.products) safe(p.kind === 'acc' ? 'uma conta' : 'um cartão', () => p.kind === 'acc' ? f66Acc(add, p, ym, t) : f66Card(add, p, ym, t, inboxRows));
    safe('a Caixa de entrada', () => inboxRows.filter(x => !x.card && x.action !== 'wd-list').forEach((x, i) => {
      const raw = x.action === 'ib-prop' || x.action === 'rc-open', title = state.hidden ? x.sub : `${raw ? esc(x.title) : x.title} · ${esc(x.sub)}`;
      const id = (x.data.match(/="([^"]*)"/) || [])[1] || String(i);
      if (x.action === 'ib-uncat') add('categoria', 'pendente', 'nenhum', state.hidden ? 'Já registrados, falta classificar' : title, x.action);
      else if (x.action === 'rc-open') add('recibo/' + id, 'pendente', 'nenhum', title, x.action, x.data);
      else if (x.action === 'wk-dups') add('trabalho-repetido', 'pendente', 'possivel', state.hidden ? 'Entrada de trabalho possivelmente repetida' : title, x.action);
      else add('caixa/' + id, 'pendente', x.action === 'ib-prop' ? 'possivel' : 'incerto', title, x.action === 'ib-prop' ? x.action : 'ib-inbox', x.action === 'ib-prop' ? x.data : '');
    }));
    if (r.due) {
      if (r.due.late.length) add('vencidas', 'pendente', 'possivel', 'Contas vencidas em aberto (situação de hoje)', 'cf-pay', `data-ym="${ymOf(r.due.late[0].date)}"`);
      if (r.due.today.length) add('hoje', 'atencao', 'possivel', 'Contas que vencem hoje', 'cf-pay', `data-ym="${ymOf(t)}"`);
    }
  }
  safe('os comprovantes', () => {
    const n = typeof rcPending === 'function' ? rcPending().length : 0;
    if (n) add('envio', 'pendente', 'nenhum', rcCfg() ? 'Falta sincronizar comprovantes' : 'Comprovantes só neste aparelho', 'f66-rcpt');
  });
  safe('a importação', () => {
    const p = (typeof lt === 'object' && lt.p) || ui.pendingImport;
    if (p) add('importacao-andamento', 'pendente', 'incerto', 'Há uma importação esperando sua decisão', p.cardId ? 'import-card' : 'import', `data-id="${esc(p.cardId || p.accId || '')}"`);
  });
  safe('as retiradas', () => {
    for (const g of mpOut().pending) if (g.months.includes(ym))
      add('extrato-split/' + g.key, 'atencao', 'possivel', 'Há transferências do extrato para conferir. O “Retirado” está provisório', 'wd-list', `data-ym="${ym}"`);
  });
  const rows = [...map.values()];
  for (const x of f66Risks(rows)) try { x.facts = f66Facts(x.key, ym); } catch (e) { console.warn('evidência', f66Code(x.key), e && e.name); x.blocked = true; }
  return rows;
}
// v68: fatos financeiros de cada risco, em centavos, tirados dos próprios objetos. Fora: nome, ordem, olho, relógio.
const c68m = v => v == null || isNaN(v) ? null : Math.round(v * 100);
const sum68 = l => l.reduce((s, x) => s + (x.v || 0), 0);
const list68 = l => l.map(x => canon(x)).sort();
function f66Inv(c, ym) {
  const v = invoice(c, ym);
  return { ym, total: c68m(v.total), detalhe: c68m(v.detail), diferenca: c68m(v.semDet), paga: !!state.paid[`c:${c.id}:${ym}`], venc: v.due, marco: v.mk ? v.mk.fm : null,
    imp: state.invoices[`${c.id}:${ym}`] || null, itens: list68(v.items.map(x => ({ r: ref67(x), link: x.e.link ?? null }))) };
}
function f66Facts(key, ym) {
  const [code, a, b] = key.split('/'), t = todayStr();
  const acc = state.accounts.find(x => x.id === a), card = state.cards.find(x => x.id === a);
  if (code === 'saldo') return { amt: { saldo: acc.noBase ? null : c68m(accBal(acc)) }, sem: !!acc.noBase, base: c68m(acc.base), data: acc.balanceDate || null, em: acc.baseAt || 0, marco: (mkCurrent(acc) || {}).id || null, desfeito: acc.undoAt || 0 };
  if (card && ['fatura', 'detalhe', 'importacao'].includes(code)) {
    if (!b) return { amt: {}, cartao: card.id };
    const f = f66Inv(card, b);
    return { amt: code === 'detalhe' ? { diferenca: f.diferenca } : { total: f.total }, f };
  }
  if (code === 'antigas') { const l = limScan(card).review.map(x => ({ ym: x.ym, v: c68m(x.total) })); return { amt: { total: sum68(l) }, l: list68(l) }; }
  if (card && ['sem-limite', 'excedido', 'limite-perto', 'sem-ref', 'ref-diferente', 'ref-antiga'].includes(code)) {
    const r = lrRef(card.id), usado = c68m(cardUsed(card));
    return { amt: { usado, limite: c68m(card.limit) }, ref: r ? { id: r.key, em: r.at, banco: r.lr57.bankC } : null };
  }
  if (code === 'repetida') { const o = b && possibleDupOf(a, b); return { amt: {}, par: [b, o].filter(Boolean).map(m => ({ ...f66Inv(card, m), linhas: lines67(a, m) })) }; }
  if (code === 'caixa') {
    const e = (state.paidAdj || {})[a], p = e && (e.q59 || e.ib58);
    if (p) { const { name, ...r } = p; return { amt: { valor: p.cents ?? null }, p: r, decidida: !!(typeof fqSt !== 'undefined' && fqSt.dec[a.slice(4)]), parecidas: e.q59 ? ibSimilar(p).length : 0 }; }
    const row = ibItems().find(x => x.data.includes(`"${a}"`));
    return { amt: { valor: row ? c68m(row.value) : null } };
  }
  if (code === 'vencidas' || code === 'hoje') {
    const l = cfAgenda(t)[code === 'hoje' ? 'today' : 'late'].map(e => ({ k: e.key, d: e.date, v: c68m(e.amount), conta: e.accountId || null }));
    return { amt: { total: sum68(l) }, l: list68(l) };
  }
  if (code === 'trabalho-repetido') { const l = workDups().map(([e, x]) => ({ e: e.id, v: c68m(e.amount), d: e.date, t: x.id, tv: c68m(x.amount), td: x.date, conta: x.accountId })); return { amt: { total: sum68(l) }, l: list68(l) }; }
  if (code === 'extrato-split') {
    const g = mpOut().pending.find(x => x.key === a);
    const l = g.txs.map(x => ({ id: x.id, d: x.date, v: c68m(-x.amount), conta: x.accountId }));
    return { amt: { total: sum68(l) }, l: list68(l), partes: list68(g.legs.map(x => ({ w: x.w.id, d: x.w.date, dest: x.dest, v: x.c }))) };
  }
  if (code === 'importacao-andamento') {
    const p = (typeof lt === 'object' && lt.p) || ui.pendingImport, res = p.res || {};
    return { amt: { saldo: c68m(res.balance) }, tipo: p.type, alvo: p.cardId || p.accId || null, mes: p.ym || null,
      linhas: f66Hash((res.txs || res.lines || []).map(x => [x.date, c68m(x.amount)])), respostas: (typeof lt === 'object' && lt.ans) || null };
  }
  return { amt: {} };
}
const F66_NOUN = { saldo: 'O saldo', fatura: 'O total da fatura', detalhe: 'A diferença da fatura', excedido: 'O limite usado', 'limite-perto': 'O limite usado', 'ref-diferente': 'O limite usado',
  antigas: 'O total das faturas antigas', caixa: 'O valor da proposta', vencidas: 'O total vencido', hoje: 'O total de hoje', 'extrato-split': 'O total para conferir' };
function f66Msg(now, before) {
  if (!before) return 'Apareceu um risco novo. Revise antes de confirmar.';
  const a = (before.facts || {}).amt || {}, b = (now.facts || {}).amt || {}, noun = F66_NOUN[f66Code(now.key)] || 'Um dos itens', k = Object.keys(b).find(n => a[n] !== b[n]);
  return state.hidden || !k || a[k] == null || b[k] == null ? `${noun} mudou. Confira novamente.` : `${noun} mudou de ${money(a[k] / 100)} para ${money(b[k] / 100)}. Confira novamente.`;
}
// 6º campo do registro: o que foi aceito (a v67 lê só os cinco primeiros)
const f66Check68 = x => [x.key, x.st, x.impact, x.day || null, x.st !== 'ok', ...(x.st !== 'ok' && x.impact !== 'nenhum' ? [{ v: 1, amounts: (x.facts || {}).amt || {}, revision: f66Hash(f66Sig(x)) }] : [])];
function f66Acc(add, p, ym, t) {
  const a = p.x, data = `data-id="${esc(a.id)}"`, key = 'saldo/' + a.id;
  add(key, 'ok', 'nenhum', `${p.name}: saldo conferido`, 'mk', data);
  for (const d of p.dims) {
    if (d.name === 'Extrato') continue;
    if (d.st === 'ok') continue;
    add(key, 'atencao', d.st === 'unknown' ? 'incerto' : 'possivel', `${p.name}: ${d.text}`, 'mk', data);
    if (a.noBase) add(key, 'pendente', 'possivel', `${p.name}: saldo não informado`, 'mk', data);
  }
  const last = state.tx.filter(x => x.accountId === a.id && ymOf(x.date) === ym).map(x => x.date).sort().pop();
  add('extrato/' + a.id, 'ok', 'nenhum', `${p.name}: ${last ? `movimentos registrados até ${f66Br(last)}` : 'não encontrei movimentos deste mês'}`, 'import', data, last || '');
}
function f66Card(add, p, ym, t, inboxRows) {
  const c = p.x, id = `data-id="${esc(c.id)}"`, due = f66DueYm(c, ym), seen = new Set();
  const reads = [p, { ym: due, ...(due === p.ym ? p : cfCard(t, c, inboxRows, due)) }];
  const code = d => d.name === 'Fatura' ? 'fatura' : d.name === 'Detalhamento' ? 'detalhe' : d.name === 'Importação' ? 'importacao' : '';
  for (const read of reads) {
    if (seen.has(read.ym)) continue; seen.add(read.ym);
    const who = `${p.name} · fatura de ${f66MonthName(read.ym)}`, at = `${id} data-ym="${read.ym}"`;
    for (const d of read.dims) {
      if (!code(d)) continue;
      const key = `${code(d)}/${c.id}/${read.ym}`, day = (d.text.match(/(\d\d)\/(\d\d)\/(\d{4})/) || []).slice(1).reverse().join('-');
      if (d.st === 'unknown') add(key, 'pendente', 'incerto', `${who}: não foi possível ler`, 'open-card-id', at);
      else if (code(d) === 'fatura') add(key, d.st === 'warn' ? 'pendente' : d.st === 'stale' ? 'atencao' : 'ok', d.st === 'warn' || d.st === 'stale' ? 'possivel' : 'nenhum', `${who}: ${d.text}`, 'fat', at, day);
      else if (code(d) === 'detalhe') add(key, d.st === 'warn' ? 'atencao' : 'ok', d.st === 'warn' ? 'possivel' : 'nenhum', `${who}: ${d.text}`, 'open-card-id', at);
      else add(key, 'ok', 'nenhum', `${who}: ${d.text}`, 'import-card', id, day);
    }
  }
  for (const d of p.dims) {
    if (d.name === 'Outras faturas') {
      const m = d.data.match(/data-ym="(\d{4}-\d\d)"/), rep = /repetida/.test(d.text);
      add(`${rep ? 'repetida' : 'detalhe'}/${c.id}/${m ? m[1] : ''}`, rep ? 'pendente' : 'atencao', 'possivel', `${p.name}${m ? ` · fatura de ${f66MonthName(m[1])}` : ''}: ${d.text.toLowerCase()}`, 'ib-card', d.data);
    }
    if (d.name !== 'Limite') continue;
    const at = `${id} data-ym="${p.ym}"`, say = (k, st, imp, action, data = id) => add(`${k}/${c.id}`, st, imp, `${p.name}: ${d.text}`, action, data);
    if (d.st === 'unknown') say('erro-limite', 'pendente', 'incerto', 'f66-retry');
    else if (d.action === 'lim') say('antigas', 'pendente', 'possivel', 'lim');
    else if (d.action === 'cf-edit') say('sem-limite', 'atencao', 'nenhum', 'cf-edit');
    else if (d.text === 'Limite excedido') say('excedido', 'atencao', 'possivel', 'open-card-id', at);
    else if (d.action === 'lr-why') say('ref-diferente', 'atencao', 'possivel', 'lr-why');
    else if (d.st === 'stale') say('ref-antiga', 'atencao', 'incerto', 'lr-new');
    else if (d.st === 'ok') say('ref-ok', 'ok', 'nenhum', 'lr-new');
    else say('sem-ref', 'atencao', 'nenhum', 'lr-new');
  }
  if (c.limit > 0) {
    const used = cardUsed(c);
    if (used <= c.limit && limLevel(used, c.limit) === 'is-near') add('limite-perto/' + c.id, 'atencao', 'nenhum', `${p.name}: limite ${used >= c.limit ? 'esgotado' : 'perto do fim'}`, 'open-card-id', `${id} data-ym="${p.ym}"`);
  }
}
const f66Risks = rows => rows.filter(x => x.st !== 'ok' && x.impact !== 'nenhum');

// ---------- Registro, guardas e histórico ----------
function f66Hash(v) { // impressão estável e síncrona (FNV-1a) sobre o texto canônico; não é segurança
  const s = JSON.stringify(v, (k, x) => k === 'upd' || k === 'dev' ? undefined : x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(n => [n, x[n]])) : x);
  let a = 2166136261, b = 5381;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b, 33) ^ c; }
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36) + '-' + s.length;
}
function f66Guard() {
  const A = Object.entries(state.paidAdj || {}).sort(([a], [b]) => a < b ? -1 : 1);
  const adj = re => A.filter(([k]) => re.test(k)), byId = l => [...(l || [])].sort((a, b) => String(a.id) < String(b.id) ? -1 : 1);
  return {
    saldos: f66Hash([byId(state.accounts).map(a => [a.id, a.bank, !!a.noBase, a.base, a.baseAt, a.balanceDate, a.noBase ? null : Math.round(accBal(a) * 100)]), adj(/^m:/)]),
    faturas: f66Hash([byId(state.cards).map(c => [c.id, c.closingDay, c.dueDay]), byId(state.cardTx), state.invoices || {}, byId((state.entries || []).filter(e => e.cardId)),
      Object.entries(state.paid || {}).filter(([k]) => k.startsWith('c:')).sort(), state.skipInv || {}, adj(/^(fm|c|pc):/)]),
    retiradas: f66Hash(adj(/^w:/)),
    limites: f66Hash([byId(state.cards).map(c => [c.id, c.limit]), A.filter(([k, x]) => k.startsWith('lim:') || (x && x.lr57))]),
  };
}
const f66Events = () => Object.entries(state.paidAdj || {}).filter(([k, x]) => k.startsWith('cl66:') && x && x.cl66).map(([k, x]) => ({ id: k.slice(5), ...x.cl66 }))
  .sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
// pontas = eventos que ninguém depois cita; mais de uma = dois aparelhos gravaram sem se ver
function f66Heads(ev = f66Events()) { const used = new Set(ev.flatMap(e => e.prev || [])); return ev.filter(e => !used.has(e.id)); }
const f66Undone = (ev, id) => ev.some(e => e.kind === 'undo' && e.ref === id);
const f66Active = (ym, ev = f66Events()) => ev.filter(e => e.kind !== 'undo' && e.ym === ym && !f66Undone(ev, e.id)).pop() || null;
const f66Linked = (wid, ym, ev = f66Events()) => [...new Set(ev.map(e => e.ym))].find(m => m !== ym && (f66Active(m, ev) || {}).wd === wid) || null;
const f66Cents = w => ({ from: w.from, date: w.date, total: Math.round(w.total * 100), to: Object.fromEntries(Object.entries(w.to || {}).map(([k, v]) => [k, Math.round(v * 100)])) });

// monta o registro no `state` atual, sem gravar
function f66Record(id, ym, wid, put) {
  if ((state.paidAdj || {})['cl66:' + id]) return false;
  const rows = f66Read(ym);
  if (put) put();
  state.paidAdj ||= {};
  const ev = f66Events(), active = f66Active(ym, ev), w = wid && withdrawals().find(x => x.id === wid);
  if (wid && !w) throw new Error('retirada ausente');
  state.paidAdj['cl66:' + id] = { amt: 0, acc: null, at: 0, cl66: { v: 1, ym, ts: Date.now(), parent: active ? active.id : null, prev: f66Heads(ev).map(e => e.id),
    wd: wid || null, res: w ? f66Cents(w) : null, checks: rows.map(x => f66Check68(x)), guard: f66Guard() } };
  return true;
}
const f66UndoRec = e => ({ amt: 0, acc: null, at: 0, cl66: { v: 1, kind: 'undo', ref: e.id, ym: e.ym, ts: Date.now(), prev: [e.id] } });
// Sem sincronização: uma gravação só; se algo falhar, volta a cópia anterior inteira (inclusive o relógio da sincronização).
function f66Commit(id, ym, wid, put) {
  const backup = JSON.stringify(state);
  try {
    if (!f66Record(id, ym, wid, put)) return false;
    save();
    return true;
  } catch (e) {
    console.warn('fechamento gravar', e && e.name); state = JSON.parse(backup);
    toast('Não foi possível gravar. Nada foi alterado.'); return false;
  }
}

// ---------- v68: confirmação única entre aparelhos ----------
// Com sincronização, o registro só existe depois que o servidor aceita a cópia candidata contra a versão que este
// aparelho conferiu (a mesma condição updateTime do envio normal). A candidata nunca entra na junção automática.
const OP68 = 'planner.op68'; // id opaco da tentativa sem resposta: repetir usa o mesmo, nunca um novo
let busy68 = false;
const sync68 = () => { const c = typeof syncCfg === 'function' && syncCfg(); return c && c.uid ? c : null; };
const id68 = () => localStorage.getItem(OP68) || uid();
const has68 = id => !!((state.paidAdj || {})['cl66:' + id] || (state.paidAdj || {})['w:' + id]);
const off68 = () => { if (!sync68() || navigator.onLine) return false; toast(WAIT68); return true; }; // antes dos riscos: offline tem explicação própria
const seen68 = () => f66Hash([f66Events().map(e => e.id), withdrawals().map(w => [w.id, f66Cents(w)]).sort()]);
const WAIT68 = 'Conecte-se para conferir se o mês já foi fechado em outro aparelho. Sua divisão continua aqui.';
const CHANGED68 = 'O mês mudou no outro aparelho. Confira antes de continuar.';
function c68Build(build) { // cópia com o registro; síncrono: nenhum save ou redesenho vê a troca
  const real = state; holdSave = true; state = JSON.parse(JSON.stringify(real));
  try { if (build() === false) return null; trackTombs(real, state); return state; } finally { state = real; holdSave = false; }
}
// o: { id, seen, check(), build(), local(), done(), review() }
function confirm68(o) {
  if (sync68()) return remote68(o);
  if ((!o.check || o.check()) && o.local()) o.done();
}
async function remote68(o) {
  if (busy68) return;
  busy68 = true;
  const btns = [...document.querySelectorAll('#sheet-root .sheet button')].filter(b => !b.disabled);
  btns.forEach(b => b.disabled = true);
  const done = () => { localStorage.removeItem(OP68); o.done(); };
  const stop = text => toast(text);
  const review = () => { o.review(); toast(CHANGED68); };
  const settle = async () => { for (let i = 0; i < 80 && sy.busy; i++) await new Promise(r => setTimeout(r, 250)); if (!sy.busy) await syncNow('fech'); return !sy.busy && !sy.err; };
  try {
    let c = sync68();
    if (ui.gate || (typeof lk !== 'undefined' && lk.locked)) return;
    if (c.expired) return stop('Sessão expirada: entre de novo para confirmar. Sua divisão continua aqui.');
    if (!navigator.onLine) return stop(WAIT68);
    if (localStorage.getItem(FORCE_KEY) === '1') return stop('O backup restaurado ainda está subindo. Sincronize antes de confirmar.');
    const ok = await settle(); c = sync68();
    if (!ok || !c || isDirty(c) || !c.metaTime) return stop(WAIT68);
    if (has68(o.id)) return done(); // a tentativa anterior chegou ao servidor
    if (seen68() !== o.seen) return review();
    if (o.check && !o.check()) return;
    sy.busy = true; clearTimeout(sy.timer); // segura o envio normal e o de fechar o app
    const base = c.metaTime;
    let r, cand, rev, sent = false;
    try {
      const meta = await pullRemote(c, Infinity);
      if (meta && meta.time === c.metaTime && !(meta.app > APP_BUILD)) {
        if (seen68() !== o.seen || (o.check && !o.check())) return;
        cand = c68Build(o.build); if (!cand) return;
        localStorage.setItem(OP68, o.id);
        rev = meta.rev + 1; sent = true;
        r = await pushRemote(c, rev, c.metaTime, false, cand);
      }
    } catch (e) {
      console.warn('confirmação', e && e.name);
      if (!sent) return stop(WAIT68);
      sy.busy = false;
      const read = await settle(); // conflito ou resposta perdida: relê e procura o mesmo id
      if (read && has68(o.id)) return done();
      // outro gravou primeiro: o servidor recusa pela condição de versão ou pelas regras (rev repetida)
      if (read && (e.conflict || sync68().metaTime !== base)) { localStorage.removeItem(OP68); return review(); }
      return stop('Ainda não foi possível verificar o registro. Confira antes de tentar de novo.');
    } finally { sy.busy = false; }
    if (!r) { await settle(); return review(); }
    try { // alteração feita durante o envio é preservada e sobe depois
      applyRemoteState(curSeq() === r.seq ? cand : mergeStates(state, cand));
      updCfg(x => { x.rev = rev; x.metaTime = r.time; x.sentSeq = Math.max(x.sentSeq || 0, r.seq); x.lastOk = x.lastPushAt = new Date().toISOString(); x.lastErr = ''; });
    } catch (e) { console.warn('confirmação local', e && e.name); return stop('Registro confirmado na nuvem. Este aparelho vai baixar na próxima sincronização.'); }
    done();
  } finally {
    busy68 = false; btns.forEach(b => b.disabled = false);
    paintSync(); if (sync68() && isDirty(sync68())) scheduleSync(600);
  }
}

// Desfazer: só a última ação de fechamento, uma vez, e só se nada mudou. Nunca apaga a retirada.
function f66Blocks(e) {
  const ev = f66Events(), heads = f66Heads(ev);
  if (heads.length !== 1 || heads[0].id !== e.id || e.kind === 'undo' || f66Undone(ev, e.id)) return ['historico'];
  const now = f66Guard();
  return Object.keys(F66_DOMAIN).filter(k => !e.guard || e.guard[k] !== now[k]);
}
function f66Undo(id) {
  const e = f66Events().find(x => x.id === id); if (!e || f66Blocks(e).length) return false;
  const backup = JSON.stringify(state);
  try {
    state.paidAdj['cl66:u-' + id] = f66UndoRec(e);
    save(); return true;
  } catch (err) { console.warn('fechamento desfazer', err && err.name); state = JSON.parse(backup); toast('Não foi possível gravar. Nada foi alterado.'); return false; }
}
function f66WdState(e) {
  if (!e.wd) return 'Sem retirada vinculada';
  const w = withdrawals().find(x => x.id === e.wd);
  if (!w) return 'Retirada removida depois do fechamento';
  return f66Hash(f66Cents(w)) === f66Hash(e.res) ? 'Retirada vinculada' : 'Retirada alterada desde o fechamento';
}
const f66Accepted = e => (e.checks || []).some(c => c[4] && c[2] !== 'nenhum');

// ---------- Folha do fechamento ----------
const f66Btn = (label, action, data = '', cls = 'outline') => `<button type="button" class="btn ${cls} block mt-2" data-action="${action}" ${data}>${label}</button>`;
const F66_FIX = { mk: 'Conferir saldo', fat: 'Conferir fatura', import: 'Importar extrato', 'import-card': 'Importar fatura', 'open-card-id': 'Abrir fatura', 'lr-why': 'Entender diferença',
  'lr-new': 'Informar limite do banco', lim: 'Ver faturas antigas', 'cf-edit': 'Informar limite', 'ib-card': 'Ver a fatura', 'ib-prop': 'Decidir', 'ib-inbox': 'Abrir Caixa', 'ib-uncat': 'Classificar',
  'rc-open': 'Abrir comprovante', 'wk-dups': 'Revisar entradas', 'cf-pay': 'Ver contas', 'wd-list': 'Ver retiradas', 'f66-rcpt': 'Ver comprovantes', 'f66-retry': 'Ler de novo' };
const f66Item = x => `<li class="f66-item ${x.st}" data-key="${esc(x.key)}"><p><span class="f66-st">${F66_ST[x.st]}</span> ${state.hidden && /^(caixa|recibo)/.test(x.key) ? f66Label(x.key) : /^(caixa|recibo|categoria|trabalho-repetido)/.test(x.key) ? x.text : esc(x.text)}</p>
  ${x.action && F66_FIX[x.action] ? `<button type="button" class="btn ghost" data-action="${x.action}" ${x.data} data-f66="fix">${F66_FIX[x.action]}<span class="sr-only"> · ${f66Label(x.key)}</span></button>` : ''}</li>`;

function f66MpHtml(ym) {
  const mps = mpAccs();
  if (!mps.length) return card('<p class="note mt-0">Sem conta Mercado Pago cadastrada. Cadastre em Contas para registrar retirada; o mês pode ser fechado sem ela.</p>');
  try {
    const m = mpMonth(ym), kv = (k, v) => `<div class="kv"><span class="grow">${k}</span><b>${v}</b></div>`;
    return card(`<p class="strong mt-0">Mercado Pago · trabalho</p>${mps.map(a => kv(mps.length > 1 ? esc(f66Who('acc', a)) : 'Saldo hoje', a.noBase ? 'Não informado' : money(accBal(a)))).join('')}
      ${kv('Entradas de trabalho no mês', money(m.work))}${kv('Rendimentos confirmados', money(m.yld))}${kv(mw68Label(m, 'no mês'), money(m.out))}`);
  } catch (e) { return card('<p class="note mt-0">Não foi possível ler o Mercado Pago.</p>'); }
}
function sheetFech(ym = f66.ym || ymOf(todayStr())) {
  if (ym !== f66.ym) f66.accepted = new Set();
  f66.ym = ym; f66.away = null; f66.ctx = null; f66Back(false);
  const cur = ymOf(todayStr()), rows = f66Read(ym), risk = f66Risks(rows), org = rows.filter(x => x.st !== 'ok' && x.impact === 'nenhum'), done = rows.filter(x => x.st === 'ok');
  const ev = f66Events(), active = f66Active(ym, ev), name = f66MonthName(ym);
  f66.risks = new Map(risk.map(x => [x.key, x]));
  if (has68(localStorage.getItem(OP68))) localStorage.removeItem(OP68);
  f66.opId = id68(); f66.seen = seen68(); f66.shown = {};
  const okRisk = risk.every(x => f66.accepted.has(f66Sig(x)));
  const mps = new Set(mpAccs().map(a => a.id)), dests = state.accounts.filter(a => a.bank !== 'mercadopago');
  const wds = withdrawals().filter(w => mps.has(w.from) && (ymOf(w.date) === ym || ymOf(w.date) === ymAdd(ym, 1) || (active && active.wd === w.id)));
  for (const w of wds) f66.shown[w.id] = f66Hash(f66Cents(w));
  const group = (title, list) => list.length ? `<h4 class="section-title">${title}</h4><ul class="f66-list">${list.map(f66Item).join('')}</ul>` : '';
  const status = active ? `<p class="strong" role="status">${cap(name)} fechado${f66Accepted(active) ? ' com pendências aceitas' : ''}</p><p class="note mt-0">Fechar de novo cria uma nova revisão. Nenhuma retirada nova é criada sozinha.</p>` : '';
  openSheet(`${sheetHead(`Fechar ${name}`)}
    <div class="monthnav month-pill"><button type="button" class="icon-btn" data-action="f66-ym" data-ym="${ymAdd(ym, -1)}" aria-label="Mês anterior">${ic('left')}</button><h2>${monthYear(ym)}</h2><button type="button" class="icon-btn" data-action="f66-ym" data-ym="${ymAdd(ym, 1)}" aria-label="Próximo mês" ${ym >= cur ? 'disabled' : ''}>${ic('right')}</button></div>
    <p class="sheet-hint">Referência de ${name} · saldos de hoje${ym === cur ? ' · mês até hoje' : ''}. O Planner não consulta o banco.</p>
    ${f66Btn(state.hidden ? 'Mostrar valores' : 'Ocultar valores', 'f66-eye', '', 'ghost')}
    ${sync68() ? '' : '<p class="note">Sem sincronização: o Planner não confere se o mês foi fechado em outro aparelho.</p>'}
    ${status}${f66Heads(ev).length > 1 ? '<p class="alert-strip warn">O fechamento foi revisado em outro aparelho. Confira a lista antes de fechar de novo.</p>' : ''}
    ${f66MpHtml(ym)}
    ${group('Pode mudar seus números', risk)}${group('Para organizar', org)}
    ${!risk.length && !org.length ? '<p class="strong">Nenhuma divergência encontrada nos dados disponíveis. Confira a divisão.</p>' : ''}
    ${done.length ? `<details class="f66-done"><summary>Conferidos</summary><ul class="f66-list">${done.map(f66Item).join('')}</ul></details>` : ''}
    <h4 class="section-title">Decidir</h4>
    ${risk.length ? `<p>Há itens que podem mudar seus números: ${[...new Set(risk.map(x => f66Label(x.key).toLowerCase()))].join(', ')}.</p>
      <label class="field check"><input type="checkbox" id="f66-risk" ${okRisk ? 'checked' : ''}><span>Entendi os riscos e quero continuar</span></label>` : ''}
    ${org.length ? '<p class="note">Ao fechar, a organização fica para depois. Nada some da Caixa.</p>' : ''}
    ${typeof lt === 'object' && lt.undo && ltStamp() === lt.undo.stamp ? '<p class="note">Fechar encerra a chance de desfazer a última importação.</p>' : ''}
    ${mps.size && dests.length ? f66Btn(wds.length ? 'É outra transferência: registrar e fechar' : 'Registrar retirada e fechar', 'f66-new', '', wds.length ? 'outline' : 'primary') : ''}
    ${wds.map(w => f66Btn(`${active && active.wd === w.id ? 'Manter' : 'Vincular'} a retirada de ${shortDate(w.date)} (${money(w.amount)}) e fechar`, 'f66-link', `data-id="${esc(w.id)}"`, 'primary')).join('')}
    ${f66Btn('Fechar sem retirada', 'f66-none')}
    ${ev.length ? f66Btn('Histórico de fechamentos', 'f66-hist', '', 'ghost') : ''}`);
}
function f66RiskOk() { // relê tudo na hora de confirmar: o que não foi aceito como está agora impede a gravação
  const risk = f66Risks(f66Read(f66.ym));
  if (risk.some(x => x.blocked)) { sheetFech(); toast('Não consegui conferir um dos riscos. Nada foi gravado.'); return false; }
  const bad = risk.filter(x => !f66.accepted.has(f66Sig(x)));
  if (!bad.length) return true;
  const had = f66.accepted.size, before = f66.risks && f66.risks.get(bad[0].key);
  sheetFech(); toast(had ? f66Msg(bad[0], before) : 'Marque que entendeu os riscos para continuar.'); return false;
}
function f66Accept(on) { // o aceite vale para o que está desenhado; se algo mudou, redesenha antes
  if (!on) return void (f66.accepted = new Set());
  const now = f66Risks(f66Read(f66.ym)), shown = f66.risks || new Map();
  const diff = now.filter(x => !shown.has(x.key) || f66Sig(shown.get(x.key)) !== f66Sig(x));
  f66.accepted = new Set(now.filter(x => !diff.includes(x)).map(f66Sig));
  if (diff.length) { const before = shown.get(diff[0].key); sheetFech(); toast(f66Msg(diff[0], before)); }
}
function f66Done(id) {
  const e = f66Events().find(x => x.id === id); if (!e) return;
  f66.accepted = new Set(); // concluído: o aceite não vale para a próxima revisão
  openSheet(`${sheetHead(`${cap(f66MonthName(e.ym))} fechado${f66Accepted(e) ? ' com pendências aceitas' : ''}`)}
    <p role="status">${f66WdState(e)}. Registro guardado; o dinheiro continua no banco como você o deixou.</p>
    ${e.wd ? f66Btn('Ver a retirada', 'wd-edit', `data-id="${esc(e.wd)}"`) : ''}${f66Btn('Histórico de fechamentos', 'f66-hist')}${f66Btn('Concluir', 'close-sheet', '', 'primary')}`);
  render(); // a folha fica aberta, o fundo já mostra o resultado
}
const F66_AMT = { saldo: 'saldo', total: 'total', diferenca: 'diferença', usado: 'usado', limite: 'limite', valor: 'valor' };
function f66Amounts(ev68) {
  if (!ev68) return ' · Valor não registrado nesta revisão';
  return Object.entries(ev68.amounts || {}).filter(([, v]) => v != null).map(([k, v]) => ` · ${F66_AMT[k] || k} ${money(v / 100)}`).join('');
}
function sheetFechHist() {
  f66Back(false); f66.away = null;
  const ev = f66Events(), heads = f66Heads(ev), closes = ev.filter(e => e.kind !== 'undo').reverse(), when = ts => `${f66Br(dayOfTs(ts))} às ${hm(ts)}`;
  openSheet(`${sheetHead('Histórico de fechamentos')}
    ${heads.length > 1 ? '<p class="alert-strip warn">Há revisões feitas em dois aparelhos sem uma ver a outra. Revise o mês de novo; o desfazer fica bloqueado.</p>' : ''}
    ${closes.length ? closes.map(e => {
      const undone = ev.find(u => u.kind === 'undo' && u.ref === e.id), last = heads.length === 1 && heads[0].id === e.id, blocks = last ? f66Blocks(e) : [];
      const n = closes.filter(x => x.ym === e.ym && x.ts <= e.ts).length, res = e.res;
      return card(`<p class="strong mt-0">${cap(f66MonthName(e.ym))} · revisão ${n}</p><p class="note mt-0">Fechado em ${when(e.ts)}${f66Accepted(e) ? ' · com pendências aceitas' : ''}${undone ? ` · desfeito em ${when(undone.ts)}` : ''}</p>
        <p>${f66WdState(e)}${res ? `: ${f66Br(res.date)} · planejado ${money(res.total / 100)} · distribuído ${money(Object.values(res.to).reduce((s, v) => s + v, 0) / 100)}` : ''}</p>
        <details><summary>O que foi visto</summary><ul class="f66-list">${(e.checks || []).map(([key, st, impact, day, acc, ev68]) => `<li class="f66-item ${st}"><p><span class="f66-st">${F66_ST[st] || ''}</span> ${f66Label(key)}${day ? ` · ${f66Br(day)}` : ''}${acc ? ' · deixado para depois' : ''}${acc && impact !== 'nenhum' ? f66Amounts(ev68) : ''}</p></li>`).join('')}</ul></details>
        ${!last ? '' : !blocks.length ? `<p class="note">O mês será reaberto. A retirada registrada continuará nas contas.</p>${f66Btn('Desfazer fechamento', 'f66-undo', `data-id="${esc(e.id)}"`, 'danger')}`
          : `<p class="note">Não dá para desfazer: ${blocks.map(k => `${F66_DOMAIN[k].toLowerCase()} mudou`).join(', ')} depois do fechamento.</p>${f66Btn('Revisar novamente', 'f66-open', `data-ym="${e.ym}"`)}`}`);
    }).join('') : '<p>Nenhum fechamento registrado nesta cópia.</p>'}
    ${f66Btn('Voltar ao fechamento', 'f66-open', `data-ym="${f66.ym || ymOf(todayStr())}"`, 'ghost')}`);
}

// ---------- Retirada nova: o formulário de sempre, com confirmação e antes/depois ----------
function f66NewWd() {
  if (!f66RiskOk()) return;
  const ym = f66.ym, id = f66.opId;
  sheetWd();
  const f = $('#wd-form'); if (!f) return;
  f66.ctx = { ym, id };
  // um risco novo interrompeu a confirmação: a divisão digitada volta para revisão (as respostas de saldo são refeitas)
  if (f66.draft && f66.draft.ym === ym) for (const [k, v] of Object.entries(f66.draft.d)) if (/^(from|total|date|to_)/.test(k) && f.elements[k]) f.elements[k].value = v;
  f.querySelector('.btns').insertAdjacentHTML('beforebegin', `<input type="hidden" name="f66" value="1">
    <label class="field check"><input type="checkbox" name="done66" required><span>Já fiz a transferência no banco</span></label>`);
  f.querySelector('.btns .btn.primary').textContent = 'Registrar retirada e fechar';
  f.querySelector('.btns').insertAdjacentHTML('afterend', f66Btn('Voltar ao fechamento', 'f66-open', `data-ym="${ym}"`, 'ghost'));
  f66Paint();
}
// valida o que foi digitado: nada de ignorar valor inválido em silêncio
function f66Check(f) {
  const r = wdRead(f), d = r.d;
  const bad = Object.entries(d).some(([k, v]) => k.startsWith('to_') && String(v).trim() && !(/^\s*(R\$)?\s*[\d.,]+\s*$/.test(v)));
  const mp = mpAccs().some(a => a.id === d.from), dest = Object.keys(r.to).every(k => state.accounts.some(a => a.id === k && a.bank !== 'mercadopago'));
  const err = bad || /-/.test(d.total || '') ? 'Confira os valores digitados.' : r.err ? r.err : !mp || !dest ? 'Confira as contas.'
    : !/^\d{4}-\d\d-\d\d$/.test(d.date || '') || dayOfTs(toDate(d.date).getTime()) !== d.date ? 'Informe a data da transferência.' : d.date > todayStr() ? 'Registre só transferências já feitas no banco.' : '';
  return { ...r, err };
}
function f66Preview(r) {
  const orig = state.paidAdj, accs = state.accounts, read = () => accs.map(a => a.noBase ? null : Math.round(accBal(a) * 100)), before = read();
  let after;
  state.paidAdj = JSON.parse(JSON.stringify(orig || {}));
  try { putWithdrawal('_f66', r.d.from, r.d.date, r.total, r.to, r.d); after = read(); } finally { state.paidAdj = orig; }
  const sum = (list, mp) => { const l = list.filter((v, i) => mp === null || (accs[i].bank !== 'mercadopago') === !mp); return l.some(v => v === null) ? null : l.reduce((s, v) => s + v, 0); };
  return { before, after, personal: [sum(before, false), sum(after, false)], all: [sum(before, null), sum(after, null)] };
}
function f66Paint() {
  const f = $('#wd-form'), box = $('#wd-prev'); if (!f || !box || !f.elements.f66) return;
  const r = f66Check(f);
  if (r.err) { box.innerHTML = r.sum || r.total ? `<p class="small neg" role="status">${r.err}</p>` : ''; return; }
  if (state.hidden) { box.innerHTML = `<p class="note" role="status">Valores ocultos.</p>${f66Btn('Mostrar valores para ver o antes e depois', 'f66-eye-wd', '', 'ghost')}`; return; }
  const p = f66Preview(r), cell = v => v === null ? 'Não informado' : money(v / 100), tot = v => v === null ? 'Incompleto' : money(v / 100);
  const line = (k, a, b, fmt) => `<tr><th scope="row">${k}</th><td>${fmt(a)}</td><td><b>${fmt(b)}</b></td></tr>`;
  const mismatch = p.all[0] !== null && p.all[0] !== p.all[1], negative = state.accounts.some((a, i) => a.id === r.d.from && p.after[i] !== null && p.after[i] < 0);
  const inTx = state.tx.some(t => t.accountId === r.d.from && t.own && t.amount < 0 && Math.abs(toDate(t.date) - toDate(r.d.date)) <= 3 * 864e5);
  box.innerHTML = `<div class="pay-prev" role="status"><table class="f66-tbl"><thead><tr><th scope="col">Conta</th><th scope="col">Antes</th><th scope="col">Depois</th></tr></thead><tbody>
    ${state.accounts.map((a, i) => line(esc(a.name), p.before[i], p.after[i], cell)).join('')}
    ${line('Total pessoal', ...p.personal, tot)}${line('Total geral', ...p.all, tot)}</tbody></table>
    <p class="small">Planejado ${money(r.total)} · distribuído ${money(r.sum)} · não distribuído ${money(round2(r.total - r.sum))}</p></div>
    ${mismatch ? '<p class="note">A transferência já aparece em parte dos saldos. Confira quais contas já a incluíram.</p>' : ''}
    ${negative ? '<p class="small neg">O saldo do Mercado Pago ficaria abaixo de zero. Confirme no banco que a transferência aconteceu.</p>' : ''}
    ${inTx ? '<p class="note">Há saída parecida no extrato do Mercado Pago. Se a retirada já está lá, confira antes de registrar.</p>' : ''}`;
}
function f66Submit(f) {
  const ctx = f66.ctx; if (!ctx) return toast('Abra o fechamento de novo.');
  const r = f66Check(f); if (r.err) return toast(r.err);
  if (!f.elements.done66.checked) return toast('Confirme que a transferência já foi feita no banco.');
  f66.draft = { ym: ctx.ym, d: r.d };
  if (off68() || !f66RiskOk()) return;
  const mps = new Set(mpAccs().map(a => a.id));
  const same = withdrawals().filter(w => mps.has(w.from) && ymOf(w.date) === ymOf(r.d.date));
  if (same.length && !confirm('Já há retirada registrada neste mês. Esta é outra transferência, feita no banco?')) return;
  if (ymOf(r.d.date) !== ctx.ym && !confirm(`A data da transferência é de outro mês. Vincular mesmo assim ao fechamento de ${f66MonthName(ctx.ym)}?`)) return;
  const put = () => putWithdrawal(ctx.id, r.d.from, r.d.date, r.total, r.to, r.d);
  return confirm68({ id: ctx.id, seen: f66.seen, check: f66RiskOk,
    build: () => f66Record(ctx.id, ctx.ym, ctx.id, put), local: () => f66Commit(ctx.id, ctx.ym, ctx.id, put),
    done: () => { f66.ctx = null; f66.draft = null; render(); toast('Retirada registrada e mês fechado'); f66Done(ctx.id); },
    review: () => sheetFech(ctx.ym) });
}
function f66Link(wid) {
  if (off68() || !f66RiskOk()) return;
  const w = withdrawals().find(x => x.id === wid);
  if (!w || f66.shown[wid] !== f66Hash(f66Cents(w))) { sheetFech(); return toast('A retirada mudou. Confira de novo.'); }
  const other = f66Linked(wid, f66.ym);
  if (other) return toast(`Essa retirada já está no fechamento de ${f66MonthName(other)}. Desfaça aquele antes.`);
  if (ymOf(w.date) !== f66.ym && !confirm(`Essa retirada é de outro mês. Vincular ao fechamento de ${f66MonthName(f66.ym)}?`)) return;
  f66Close(wid);
}
function f66Close(wid) { // fechar sem criar retirada (com ou sem vínculo)
  const id = f66.opId, ym = f66.ym;
  return confirm68({ id, seen: f66.seen, check: f66RiskOk, build: () => f66Record(id, ym, wid), local: () => f66Commit(id, ym, wid),
    done: () => { toast('Mês fechado'); f66Done(id); }, review: () => sheetFech(ym) });
}

// ---------- Entradas, ida e volta ----------
function f66Row() {
  const ym = ymOf(todayStr()); let active = null; try { active = f66Active(ym); } catch (e) {}
  return linkRow('check', active ? `Ver fechamento de ${monthLabel(ym)}` : `Fechar ${monthLabel(ym)}`, '', 'f66-open');
}
function f66Back(show) {
  let b = $('#f66-back');
  if (!show) return void (b && b.remove());
  if (!b) { b = document.createElement('button'); b.id = 'f66-back'; b.type = 'button'; b.className = 'btn primary f66-back'; b.textContent = 'Voltar ao fechamento'; document.body.appendChild(b); }
}
function f66Return() {
  if (ui.gate || (typeof lk !== 'undefined' && lk.locked)) return;
  const away = f66.away; sheetFech();
  if (!away) return;
  const sheet = $('#sheet-root .sheet'), li = [...document.querySelectorAll('#sheet-root .f66-item')].find(x => x.dataset.key === away.key);
  if (li) { const d = li.closest('details'); if (d) d.open = true; const btn = li.querySelector('button'); if (btn) btn.focus({ preventScroll: true }); }
  if (sheet) sheet.scrollTop = away.scroll;
}
// antes de o fluxo existente trocar a folha: guarda onde estava
document.addEventListener('click', e => {
  const b = e.target.closest('[data-f66="fix"]'); if (!b) return;
  const sheet = b.closest('.sheet'), li = b.closest('.f66-item');
  f66.away = { key: li && li.dataset.key, scroll: sheet ? sheet.scrollTop : 0 };
}, true);
document.addEventListener('change', e => {
  if (e.target.id === 'f66-risk') f66Accept(e.target.checked);
  else if (e.target.closest('#wd-form')) f66Paint();
});
document.addEventListener('input', e => { if (e.target.closest('#wd-form')) f66Paint(); });
document.addEventListener('click', e => {
  if (e.target.closest('#f66-back')) return f66Return();
  const b = e.target.closest('[data-action]'); if (!b) return;
  const a = b.dataset.action;
  if (b.dataset.f66 === 'fix') {
    if (a === 'f66-retry') return sheetFech();
    if (a === 'f66-rcpt') { ui.tab = 'rcpt'; render(); scrollTo(0, 0); }
    if (['cf-pay', 'open-card-id', 'ib-card', 'ib-inbox', 'f66-rcpt'].includes(a)) closeSheet(); // estes trocam de tela; os outros abrem folha própria
    return f66Back(true);
  }
  if (a === 'f66-open') sheetFech(b.dataset.ym || ymOf(todayStr()));
  else if (a === 'f66-ym') sheetFech(b.dataset.ym);
  else if (a === 'f66-eye') { state.hidden = !state.hidden; save(); render(); const s = $('#sheet-root .sheet'), y = s ? s.scrollTop : 0; sheetFech(); $('#sheet-root .sheet').scrollTop = y; }
  else if (a === 'f66-eye-wd') { state.hidden = false; save(); render(); f66Paint(); }
  else if (a === 'f66-new') f66NewWd();
  else if (a === 'f66-none') { if (!off68() && f66RiskOk()) f66Close(null); }
  else if (a === 'f66-link') f66Link(b.dataset.id);
  else if (a === 'f66-hist') sheetFechHist();
  else if (a === 'f66-undo') {
    if (!confirm('Desfazer este fechamento? O mês será reaberto. A retirada registrada continuará nas contas.')) return;
    const e2 = f66Events().find(x => x.id === b.dataset.id); if (!e2) return sheetFechHist();
    const id = 'u-' + e2.id;
    confirm68({ id, seen: seen68(), build: () => { if (f66Blocks(e2).length) return false; state.paidAdj['cl66:' + id] = f66UndoRec(e2); },
      local: () => f66Undo(e2.id), done: () => { toast('Fechamento desfeito. A retirada continua nas contas.'); render(); sheetFechHist(); }, review: sheetFechHist });
  }
});
// telas que carregaram antes deste arquivo ganham os atalhos
if (['home', 'conf', 'inbox'].includes(ui.tab) && !document.querySelector('#sheet-root .sheet')) render();
