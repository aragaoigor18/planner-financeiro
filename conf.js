'use strict';
/* Conferência do dia e da semana (v62). Só lê e leva aos fluxos existentes: não grava nada.
   Divergência de limite, faturas antigas, sem detalhamento e repetidas já são itens da Caixa: não contam duas vezes. */

const cfUi = { week: false };
const CF_STALE = 7; // dias sem saldo novo (conferido ou de extrato) até pedir conferência
MENU_ITEMS.splice(0, 0, ['conf', 'Conferência do dia', 'check', 'conferir hoje semana saldos faturas limites vencimentos em dia atenção']);
MENU_TABS.push('conf');

// Vencimentos: os da faixa do Início (dueItems) + atrasos mais antigos que ela não alcança + o resto da semana
function cfAgenda(t) {
  const d = dueItems(t), ym = ymOf(t), prev = ymAdd(ym, -1);
  const seen = d.late.concat(d.today, d.tomorrow).map(e => e.key);
  const floor = ymAdd(ym, -24); // shortcut: olha até 24 meses para trás, aumentar se existir conta mais antiga em aberto
  const firsts = [...state.entries.map(e => ymOf(e.date)), ...state.recurring.map(r => r.start), ...Object.keys(state.invoices || {}).map(k => k.split(':')[1])].filter(Boolean).sort();
  const unsure = new Set(state.cards.flatMap(c => limScan(c).review.map(x => `c:${c.id}:${x.ym}`))); // sem saber se foi paga: fica na Caixa
  const skip = state.skipInv || {}, old = [];
  for (let m = firsts[0] && firsts[0] > floor ? firsts[0] : floor; firsts.length && m < prev; m = ymAdd(m, 1))
    for (const e of eventsOf(m))
      if (e.kind === 'expense' && !e.paid && e.date < t && !unsure.has(e.key) && !skip[e.key]
        && (e.type !== 'recurring' || (state.recurring.find(r => r.id === e.ref) || {}).start)) old.push(e); // conta fixa sem início: não inventa dívida
  const end = dayOfTs(toDate(t).getTime() + 6 * 864e5 + 43200000), after = dayOfTs(toDate(t).getTime() + 2 * 864e5 + 43200000);
  const later = [...new Set([ym, ymOf(end)])].flatMap(m => eventsOf(m)).filter(e => e.kind === 'expense' && !e.paid && e.date >= after && e.date <= end && !seen.includes(e.key));
  return { late: old.concat(d.late), today: d.today, tomorrow: d.tomorrow, later, end };
}

// Lê tudo de uma vez. Cada fonte falha sozinha e vira "não foi possível verificar", nunca "em dia".
function cfRead() {
  const t = todayStr(), attention = [], unknown = [];
  const read = (what, fn) => { try { return fn(); } catch (e) { console.warn('conferência', what, e && e.message); unknown.push(`Não li ${what}.`); return null; } };
  const flag = (text, action, data = '') => attention.push({ text, action, data });
  const s = typeof syncState === 'function' ? syncState() : null;
  if (s && s[0] !== 'ok') unknown.push(`Sincronização: ${s[1]}. Pode haver dado do outro aparelho.`);
  if (typeof fqSt !== 'undefined' && (fqSt.err || (fqSt.bad || []).length)) unknown.push('A fila do WhatsApp não foi lida por inteiro.');
  if (typeof RC !== 'undefined' && !RC.ready) unknown.push('Comprovantes ainda carregando.');

  const due = read('os vencimentos', () => cfAgenda(t));
  if (due && due.late.length) flag(`${due.late.length} ${due.late.length > 1 ? 'contas vencidas' : 'conta vencida'}`, 'cf-pay', `data-ym="${ymOf(due.late[0].date)}"`);
  if (due && due.today.length) flag(`${due.today.length} ${due.today.length > 1 ? 'contas vencem' : 'conta vence'} hoje`, 'cf-pay', `data-ym="${ymOf(t)}"`);
  const inbox = read('a Caixa de entrada', () => ({ n: ibItems().length, rows: ibItems(), uncat: ibUncat().length }));
  if (inbox && inbox.n) flag(`${inbox.n} ${inbox.n > 1 ? 'pendências' : 'pendência'} na Caixa de entrada`, 'ib-inbox');

  const banks = state.accounts.map(a => read(`a conta ${a.name}`, () => {
    const bal = a.noBase ? null : accBal(a), day = a.noBase ? null : anchorDay(a);
    const age = day ? Math.round((toDate(t) - toDate(day)) / 864e5) : null;
    const name = esc(ibText(a.name));
    if (bal === null) flag(`${name}: saldo não informado`, 'mk', `data-id="${a.id}"`);
    else {
      if (bal < 0) flag(`${name}: saldo negativo`, 'mk', `data-id="${a.id}"`);
      if (age > CF_STALE) flag(`${name}: saldo sem atualização há ${age} dias`, 'mk', `data-id="${a.id}"`);
    }
    const lastTx = state.tx.filter(x => x.accountId === a.id).map(x => x.date).sort().pop() || null;
    return { a, bal, day, checked: mkWhen(a), lastTx };
  }));
  const cards = state.cards.map((c, i) => read(`o cartão ${c.name}`, () => {
    const ym = openInvoiceYm(c), inv = invoice(c, ym), mk = fmActive(c.id, ym), used = cardUsed(c);
    if (c.limit > 0 && used > c.limit) flag(`${esc(ibText(c.name))}: limite excedido`, 'open-card-id', `data-id="${c.id}" data-ym="${ym}"`);
    const imported = Object.entries(state.invoices || {}).filter(([k]) => k.startsWith(c.id + ':')).map(([, x]) => x.importedAt).filter(Boolean).sort().pop() || null;
    const ref = lrRef(c.id), lr = lrNow(c);
    return { c, i, ym, inv, mk, used, imported, diff: ref && lr.calc != null && lr.calc !== ref.lr57.bankC, review: limScan(c).review.length };
  }));
  const empty = !state.accounts.length && !state.cards.length;
  const status = attention.length ? 'warn' : unknown.length ? 'unknown' : empty ? 'empty' : 'ok';
  return { t, status, attention, unknown, due, inbox, banks, cards };
}

function viewConf() {
  const r = cfRead(), week = cfUi.week, br = d => d.split('-').reverse().join('/');
  const head = { ok: ['check', 'Em dia', 'Nada pendente nos dados que o Planner tem. Não consulta o banco.'], warn: ['warn', 'Atenção', ''], unknown: ['warn', 'Não foi possível verificar tudo', 'Sem pendência no que foi lido, mas falta conferir o que está abaixo.'], empty: ['wallet', 'Nada para conferir ainda', 'Cadastre uma conta ou um cartão.'] }[r.status];
  const kv = (k, v) => `<div class="kv"><span class="grow">${k}</span><b>${v}</b></div>`;
  const btn = (label, action, data = '') => `<button type="button" class="btn outline" data-action="${action}" ${data}>${label}</button>`;
  const status = card(`<div class="cf-status ${r.status}" role="status">${ic(head[0])}<span class="strong">${head[1]}</span></div>
    ${head[2] ? `<p class="note mt-0">${head[2]}</p>` : ''}
    ${r.attention.map(x => ibRow(`data-action="${x.action}" ${x.data}`, 'warn', x.text, 'Tocar para resolver')).join('')}
    ${r.unknown.map(x => `<p class="note">${esc(x)}</p>`).join('')}`);
  const list = (title, rows) => rows.length ? `<p class="strong">${title}</p>${rows.map(e => itemRow({ ...e, name: ibText(e.name) })).join('')}` : kv(title, 'nenhuma');
  const due = !r.due ? '' : `<h2 class="section-title">${week ? `Vencimentos até ${br(r.due.end)}` : 'Vencimentos até amanhã'}</h2>` + card(
    list('Vencidas', r.due.late) + list('Hoje', r.due.today) + list('Amanhã', r.due.tomorrow) + (week ? list('Depois', r.due.later) : ''));
  const inbox = `<h2 class="section-title">Caixa de entrada</h2>` + card(!r.inbox ? '<p class="note">Não foi possível verificar.</p>' : kv('Pendências', r.inbox.n)
    + `<div class="btns">${btn('Abrir Caixa', 'ib-inbox')}${r.inbox.uncat ? btn(`Classificar (${r.inbox.uncat})`, 'ib-uncat') : ''}</div>`);
  const banks = `<h2 class="section-title">Contas</h2>` + (r.banks.length ? r.banks.map(b => !b ? '' : card(
    `${kv(`<span class="strong">${esc(ibText(b.a.name))}</span>`, b.bal === null ? 'Não informado' : money(b.bal))}
    <p class="note mt-0">${b.checked || (b.day ? `Saldo de ${br(b.day)}, sem conferência` : 'Nunca conferido')}${b.lastTx ? ` · extrato com movimentos até ${br(b.lastTx)}` : ' · sem extrato importado'}</p>
    <div class="btns">${btn('Conferir saldo', 'mk', `data-id="${b.a.id}"`)}${week ? btn('Importar extrato', 'import', `data-id="${b.a.id}"`) : ''}</div>`)).join('') : card('<div class="empty">Nenhuma conta cadastrada.</div>'));
  const cards = `<h2 class="section-title">Cartões</h2>` + (r.cards.length ? r.cards.map(x => !x ? '' : card(
    `${kv(`<span class="strong">${esc(ibText(x.c.name))}</span>`, money(x.inv.total))}
    <p class="note mt-0">Fatura de ${monthYear(x.ym)} · ${esc(x.inv.status)} · vence ${br(x.inv.due)}<br>${x.mk ? `Conferida em ${br(dayOfTs(x.mk.at))}` : 'Ainda não conferida'}${x.imported ? ` · importada em ${br(x.imported)}` : ''}</p>
    ${x.c.limit > 0 ? kv('Limite disponível', money(x.c.limit - x.used)) : kv('Limite', 'não informado')}
    ${x.diff ? '<p class="note">Limite diferente da referência do banco.</p>' : ''}
    <div class="btns">${x.inv.paid ? btn('Abrir fatura', 'open-card-id', `data-id="${x.c.id}" data-ym="${x.ym}"`) : btn('Conferir fatura', 'fat', `data-id="${x.c.id}" data-ym="${x.ym}"`)}
    ${x.diff ? btn('Entender diferença', 'lr-why', `data-id="${x.c.id}"`) : ''}${x.review ? btn(`Faturas antigas (${x.review})`, 'lim', `data-id="${x.c.id}"`) : ''}
    ${week ? btn('Importar fatura', 'import-card', `data-id="${x.c.id}"`) : ''}</div>`)).join('') : card('<div class="empty">Nenhum cartão cadastrado.</div>'));
  return `${pageTitle('Conferência', 'home')}<div class="wrap cf">
    <div class="cf-bar"><div class="chips">${[[false, 'Hoje'], [true, 'Semana']].map(([w, l]) => `<button type="button" class="chip ${w === week ? 'on' : ''}" data-action="cf-mode" data-week="${w ? 1 : 0}" aria-pressed="${w === week}">${l}</button>`).join('')}</div></div>
    ${status}${due}${inbox}${banks}${cards}</div>`;
}

document.addEventListener('click', e => {
  const a = e.target.closest('[data-action^="cf-"]'); if (!a) return;
  const act = a.dataset.action;
  if (act === 'cf-mode') { cfUi.week = a.dataset.week === '1'; render(); }
  else if (act === 'cf-pay') { ui.tab = 'pay'; ui.payYm = a.dataset.ym; render(); scrollTo(0, 0); }
  else if (act === 'cf-open') { cfUi.week = false; ui.tab = 'conf'; render(); scrollTo(0, 0); }
});
