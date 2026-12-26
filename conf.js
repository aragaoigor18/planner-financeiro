'use strict';
/* Conferência do dia e da semana (v62). Só lê e leva aos fluxos existentes: não grava nada.
   Divergência de limite, faturas antigas, sem detalhamento e repetidas já são itens da Caixa: não contam duas vezes. */

const cfUi = { week: false };
const CF_STALE = 7; // dias sem saldo novo (conferido ou de extrato) até pedir conferência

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

// Confiabilidade por instituição (v63). Estados: atenção > não verificado > desatualizado > confiável; 'info' não conta.
const CF_RANK = ['warn', 'unknown', 'stale', 'ok'];
const CF_WORD = { warn: 'Atenção', unknown: 'Não verificado', stale: 'Desatualizado', ok: 'Confiável', info: 'Sem avaliação' };
const cfWorst = list => CF_RANK.find(k => list.includes(k)) || 'info';
const cfAge = (t, day) => Math.round((toDate(t) - toDate(day)) / 864e5);
const cfBr = d => d.split('-').reverse().join('/');
// data válida e não futura; senão a dimensão vira "não verificado"
function cfDay(t, d) { if (typeof d !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(d) || dayOfTs(toDate(d).getTime()) !== d || d > t) throw new Error('data inválida'); return d; }
// Cada dimensão falha sozinha. fn devolve linhas [estado, texto, ação, atributos]
function cfDim(name, fn) {
  try { return fn().map(([st, text, action = '', data = '']) => ({ name, st, text, action, data })); }
  catch (e) { console.warn('conferência', name, e && e.name); return [{ name, st: 'unknown', text: 'Não foi possível verificar', action: 'cf-retry', data: '' }]; }
}

function cfAccount(t, a) {
  const id = `data-id="${esc(a.id)}"`, by = (day, text) => [cfAge(t, cfDay(t, day)) > CF_STALE ? 'stale' : 'ok', text, 'mk', id];
  return [
    ...cfDim('Saldo', () => {
      if (a.noBase) return [['warn', 'Saldo não informado', 'mk', id]];
      const bal = accBal(a), day = anchorDay(a);
      if (!Number.isFinite(bal)) throw new Error('saldo ilegível');
      return [...(bal < 0 ? [['warn', 'Saldo negativo', 'mk', id]] : []), by(day, `Saldo de ${cfBr(day)}`)];
    }),
    ...cfDim('Conferência', () => a.noBase ? [] : [mkCurrent(a) ? by(dayOfTs(a.baseAt), mkWhen(a)) : ['warn', 'Saldo nunca conferido com o banco', 'mk', id]]),
    ...cfDim('Extrato', () => {
      const last = state.tx.filter(x => x.accountId === a.id).map(x => x.date).sort().pop(); // o app não guarda quando o extrato foi importado
      return [['info', last ? `Último movimento em ${cfBr(last)} · data de importação indisponível` : 'Sem movimentos de extrato', 'import', id]];
    }),
  ];
}

function cfCard(t, c, inboxRows, month) { // v66: month = competência escolhida no fechamento
  const id = `data-id="${esc(c.id)}"`;
  let ym, inv;
  try { ym = month || openInvoiceYm(c); inv = invoice(c, ym); } catch (e) { console.warn('conferência fatura', e && e.name); }
  const at = `${id} data-ym="${ym}"`;
  const read = () => { if (!inv) throw new Error('fatura ilegível'); return inv; };
  const empty = v => !v.paid && !v.total && !v.mk && !v.items.length && !v.semDet;
  const by = day => cfAge(t, cfDay(t, day)) > CF_STALE ? 'stale' : 'ok';
  const dims = [
    ...cfDim('Fatura', () => {
      const v = read(), when = v.mk ? dayOfTs(v.mk.at) : '';
      if (v.paid) return [['info', 'Fatura paga', 'open-card-id', at]];
      if (empty(v)) return [['info', 'Sem compras registradas', 'open-card-id', at]];
      return [v.mk ? [by(when), `Total conferido em ${cfBr(when)}`, 'fat', at] : ['warn', 'Fatura ainda não conferida', 'fat', at]];
    }),
    ...cfDim('Detalhamento', () => {
      const v = read();
      if (v.paid) return [];
      const rows = typeof cmp67 === 'function' && cmp67(c, ym).n ? [['warn', 'Há compras para comparar', 'open-card-id', at]] : [];
      if (Math.abs(v.semDet) >= 0.01) rows.push(['warn', semDetLabel(v.semDet), 'open-card-id', at]);
      else if (v.mk) rows.push(['ok', 'Compras conferem com o total', 'open-card-id', at]);
      return rows;
    }),
    ...cfDim('Importação', () => {
      read();
      const d = ((state.invoices || {})[`${c.id}:${ym}`] || {}).importedAt;
      return [['info', d ? `Fatura importada em ${cfBr(cfDay(t, d))}` : 'Sem importação desta fatura', 'import-card', id]];
    }),
    ...cfDim('Limite', () => {
      const rows = [], old = limScan(c).review.length;
      if (old) rows.push(['warn', `${old} fatura${old > 1 ? 's' : ''} antiga${old > 1 ? 's' : ''} a conferir`, 'lim', id]);
      if (!(c.limit > 0)) return [...rows, ['warn', 'Limite não informado', 'cf-edit', id]];
      if (cardUsed(c) > c.limit) rows.push(['warn', 'Limite excedido', 'open-card-id', at]);
      const ref = lrRef(c.id), now = lrNow(c);
      if (!ref) return [...rows, ['warn', 'Sem limite informado pelo banco', 'lr-new', id]];
      const diff = ref.lr57.bankC !== now.calc, day = cfBr(dayOfTs(ref.at));
      if (diff) rows.push(['warn', 'Limite diferente da referência do banco', 'lr-why', id]);
      if (lrStale(ref, now)) rows.push(['stale', `Referência do banco de ${day} está antiga`, 'lr-new', id]);
      else if (!diff) rows.push(['ok', `Coincide com a referência de ${day}`, 'lr-new', id]);
      return rows;
    }),
    // repetida em qualquer mês, ou lacuna em outro mês: reaproveita as linhas da Caixa (não recontam)
    ...cfDim('Outras faturas', () => inboxRows.filter(r => r.card === c.id && r.action === 'ib-card' && (r.value == null || !r.data.includes(`data-ym="${ym}"`)))
      .map(r => ['warn', r.value == null ? 'Possível fatura repetida' : 'Fatura de outro mês sem detalhamento', 'ib-card', r.data])),
  ];
  return { ym, inv, dims };
}

// Junta conta e cartões do mesmo banco. O emissor do cartão é o gravado ou o que o app já usa para ligar cartão e conta.
function cfGroups(products) {
  const order = Object.keys(BANKS), map = new Map();
  for (const p of products) {
    let bank = p.x.bank;
    if (!bank && p.kind === 'card') { bank = cardBankGuess(p.x); p.guessed = !!bank; }
    const known = bank && bank !== 'outro' && BANKS[bank], key = known ? bank : `${p.kind}-${p.x.id}`;
    if (!map.has(key)) map.set(key, { key, label: known ? BANKS[bank].name : 'Instituição não identificada', at: known ? order.indexOf(bank) : order.length, products: [] });
    map.get(key).products.push(p);
  }
  return [...map.values()].sort((a, b) => a.at - b.at);
}

// Lê tudo de uma vez. Cada fonte falha sozinha e vira "não foi possível verificar", nunca "em dia".
function cfRead() {
  const t = todayStr(), attention = [], unknown = [];
  const read = (what, fn) => { try { return fn(); } catch (e) { console.warn('conferência', what, e && e.name); unknown.push(`Não li ${what}.`); return null; } };
  const flag = (text, action, data = '') => attention.push({ text, action, data });
  const s = read('a sincronização', () => typeof syncState === 'function' ? syncState() : null);
  if (s && s[0] !== 'ok') unknown.push(`Sincronização: ${s[1]}. Pode haver dado do outro aparelho.`);
  if (typeof fqSt !== 'undefined' && (fqSt.err || (fqSt.bad || []).length)) unknown.push('A fila do WhatsApp não foi lida por inteiro.');
  if (typeof RC !== 'undefined' && !RC.ready) unknown.push('Comprovantes ainda carregando.');

  const due = read('os vencimentos', () => cfAgenda(t));
  if (due && due.late.length) flag(`${due.late.length} ${due.late.length > 1 ? 'contas vencidas' : 'conta vencida'}`, 'cf-pay', `data-ym="${ymOf(due.late[0].date)}"`);
  if (due && due.today.length) flag(`${due.today.length} ${due.today.length > 1 ? 'contas vencem' : 'conta vence'} hoje`, 'cf-pay', `data-ym="${ymOf(t)}"`);
  const inbox = read('a Caixa de entrada', () => { const rows = ibItems(); return { n: rows.length, rows, uncat: ibUncat().length }; });
  if (inbox && inbox.n) flag(`${inbox.n} ${inbox.n > 1 ? 'pendências' : 'pendência'} na Caixa de entrada`, 'ib-inbox');

  // olho fechado: nenhum nome livre, só "Conta 1", "Cartão 1"
  const label = (kind, x, i) => state.hidden ? `${kind === 'acc' ? 'Conta' : 'Cartão'} ${i + 1}` : String(x.name);
  const products = [
    ...state.accounts.map((a, i) => ({ kind: 'acc', x: a, name: label('acc', a, i), dims: cfAccount(t, a) })),
    ...state.cards.map((c, i) => ({ kind: 'card', x: c, name: label('card', c, i), ...cfCard(t, c, inbox ? inbox.rows : []) })),
  ];
  for (const p of products) for (const d of p.dims) {
    const acc = p.kind === 'acc' && d.name === 'Saldo' && (d.st === 'warn' || d.st === 'stale'), over = d.text === 'Limite excedido';
    if (!acc && !over) continue;
    const text = over ? 'limite excedido' : d.st === 'stale' ? `saldo sem atualização há ${cfAge(t, anchorDay(p.x))} dias` : d.text.toLowerCase();
    flag(`${esc(p.name)}: ${text}`, d.action, d.data);
  }
  const groups = cfGroups(products);
  for (const g of groups) {
    const rows = g.products.flatMap(p => p.dims.map(d => ({ ...d, who: p.name })));
    g.status = cfWorst(rows.map(d => d.st));
    const first = rows.find(d => d.st === g.status);
    g.reason = g.status === 'ok' || g.status === 'info' ? '' : `${first.who}: ${first.text}`;
    if (unknown.length && (g.status === 'ok' || g.status === 'info')) { g.status = 'unknown'; g.reason = 'Há leitura incompleta, veja o topo da tela'; }
  }
  const worst = cfWorst(groups.map(g => g.status).concat(unknown.length ? 'unknown' : []));
  const status = attention.length ? 'warn' : worst !== 'info' ? worst : products.length ? 'ok' : 'empty';
  return { t, status, attention, unknown, due, inbox, products, groups };
}

const CF_BTN = { mk: 'Conferir saldo', fat: 'Conferir fatura', import: 'Importar extrato', 'import-card': 'Importar fatura', 'open-card-id': 'Abrir fatura',
  'lr-why': 'Entender diferença', 'lr-new': 'Informar limite do banco', lim: 'Faturas antigas', 'cf-edit': 'Informar limite', 'ib-card': 'Ver outra fatura', 'cf-retry': 'Tentar de novo' };
const cfOpen = new Map(); // instituições abertas ou fechadas à mão, só em memória
const cfIcon = st => st === 'ok' ? 'check' : st === 'info' ? 'wallet' : 'warn';

function cfProductHtml(p, week, btn, kv) {
  const amount = p.kind === 'acc' ? (p.x.noBase ? 'Não informado' : money(accBal(p.x))) : p.inv ? money(p.inv.total) : '—';
  const main = p.kind === 'acc' ? [['mk', `data-id="${esc(p.x.id)}"`], ...(week ? [['import', `data-id="${esc(p.x.id)}"`]] : [])]
    : [p.inv && p.inv.paid ? ['open-card-id', `data-id="${esc(p.x.id)}" data-ym="${p.ym}"`] : ['fat', `data-id="${esc(p.x.id)}" data-ym="${p.ym}"`], ...(week ? [['import-card', `data-id="${esc(p.x.id)}"`]] : [])];
  const fix = p.dims.filter(d => d.st !== 'ok' && d.st !== 'info' && d.action).map(d => [d.action, d.data]);
  const buttons = [...new Map([...main, ...fix].map(b => [b.join('|'), b])).values()];
  return `<div class="cf-prod">${kv(`<span class="strong">${esc(p.name)}</span>`, amount)}
    <p class="note mt-0">${p.kind === 'acc' ? 'Conta' : p.ym ? `Cartão · fatura de ${monthYear(p.ym)}, vence ${p.inv ? cfBr(p.inv.due) : '—'}` : 'Cartão'}${p.guessed ? ' · banco identificado pelo nome' : ''}</p>
    ${p.kind === 'card' && p.x.limit > 0 && p.inv ? kv('Limite disponível', money(p.x.limit - cardUsed(p.x))) : ''}
    ${p.dims.map(d => `<div class="cf-dim ${d.st}">${d.st === 'info' ? '<span class="cf-ic"></span>' : `<span class="cf-ic">${ic(cfIcon(d.st))}</span>`}<span class="grow">${d.text.startsWith(d.name + ' ') ? '' : `${d.name}: `}${esc(d.text)}${d.st === 'info' ? '' : ` <span class="cf-word">(${CF_WORD[d.st]})</span>`}</span></div>`).join('')}
    <div class="btns">${buttons.map(([a, data]) => btn(CF_BTN[a], a, data)).join('')}</div></div>`;
}

function viewConf() {
  const r = cfRead(), week = cfUi.week, br = cfBr;
  const perInst = !r.attention.length;
  const head = { ok: ['check', 'Em dia', 'Nada pendente nos dados que o Planner tem. Não consulta o banco.'], warn: ['warn', 'Atenção', perInst ? 'Veja o motivo em cada instituição abaixo.' : ''],
    stale: ['warn', 'Desatualizado', 'Há informação antiga. Veja em cada instituição abaixo.'],
    unknown: ['warn', 'Não foi possível verificar tudo', 'Sem pendência no que foi lido, mas falta conferir o que está abaixo.'], empty: ['wallet', 'Nada para conferir ainda', 'Cadastre uma conta ou um cartão.'] }[r.status];
  const kv = (k, v) => `<div class="kv"><span class="grow">${k}</span><b>${v}</b></div>`;
  const btn = (label, action, data = '') => `<button type="button" class="btn outline" data-action="${action}" ${data}>${label}</button>`;
  const status = card(`<div class="cf-status ${r.status}" role="status">${ic(head[0])}<span class="strong">${head[1]}</span></div>
    ${head[2] ? `<p class="note mt-0">${head[2]}</p>` : ''}
    ${r.attention.map(x => ibRow(`data-action="${x.action}" ${x.data}`, 'warn', x.text, 'Tocar para resolver')).join('')}
    ${r.unknown.map(x => `<p class="note">${esc(x)}</p>`).join('')}`);
  const hideNum = n => state.hidden ? String(n).replace(/\d+([.,]\d+)*/g, '••••') : n;
  const list = (title, rows) => rows.length ? `<p class="strong">${title}</p>${rows.map(e => itemRow({ ...e, name: hideNum(e.name) })).join('')}` : kv(title, 'nenhuma');
  const due = !r.due ? '' : `<h2 class="section-title">${week ? `Vencimentos até ${br(r.due.end)}` : 'Vencimentos até amanhã'}</h2>` + card(
    list('Vencidas', r.due.late) + list('Hoje', r.due.today) + list('Amanhã', r.due.tomorrow) + (week ? list('Depois', r.due.later) : ''));
  const inbox = `<h2 class="section-title">Caixa de entrada</h2>` + card(!r.inbox ? '<p class="note">Não foi possível verificar.</p>' : kv('Pendências', r.inbox.n)
    + `<div class="btns">${btn('Abrir Caixa', 'ib-inbox')}${r.inbox.uncat ? btn(`Classificar (${r.inbox.uncat})`, 'ib-uncat') : ''}</div>`);
  const none = k => r.products.some(p => p.kind === k) ? '' : card(`<div class="empty">${k === 'acc' ? 'Nenhuma conta cadastrada.' : 'Nenhum cartão cadastrado.'}</div>`);
  const inst = `<h2 class="section-title">Por instituição</h2>` + r.groups.map(g => `<details class="card cf-inst" data-key="${esc(g.key)}" ${cfOpen.get(g.key) ?? week ? 'open' : ''}>
    <summary class="cf-sum ${g.status}"><span class="cf-ic">${ic(cfIcon(g.status))}</span><span class="grow"><span class="strong">${esc(g.label)} · ${CF_WORD[g.status]}</span>${g.reason ? `<span class="note">${esc(g.reason)}</span>` : ''}</span><span class="cf-more" aria-hidden="true">${ic('right')}</span></summary>
    ${g.key === 'mercadopago' ? '<p class="note">Saldo de trabalho, separado das contas pessoais. Rendimento não conta como entrada de trabalho.</p>' : ''}
    ${g.products.map(p => cfProductHtml(p, week, btn, kv)).join('')}</details>`).join('') + none('acc') + none('card');
  return `${pageTitle('Conferência', 'home')}<div class="wrap cf">${typeof f66Row === 'function' ? card(f66Row()) : ''}
    <div class="cf-bar"><div class="chips">${[[false, 'Hoje'], [true, 'Semana']].map(([w, l]) => `<button type="button" class="chip ${w === week ? 'on' : ''}" data-action="cf-mode" data-week="${w ? 1 : 0}" aria-pressed="${w === week}">${l}</button>`).join('')}</div></div>
    ${status}${due}${inbox}${inst}</div>`;
}

// guarda o que a pessoa abriu ou fechou, para voltar igual depois de uma ação
document.addEventListener('click', e => { const s = e.target.closest('.cf-sum'); if (s) cfOpen.set(s.parentNode.dataset.key, !s.parentNode.open); });
document.addEventListener('click', e => {
  const a = e.target.closest('[data-action^="cf-"]'); if (!a) return;
  const act = a.dataset.action;
  if (act === 'cf-mode') { cfUi.week = a.dataset.week === '1'; cfOpen.clear(); render(); }
  else if (act === 'cf-pay') { ui.tab = 'pay'; ui.payYm = a.dataset.ym; render(); scrollTo(0, 0); }
  else if (act === 'cf-retry') render();
  else if (act === 'cf-edit') { if (state.hidden) toast('Mostre os valores para editar o cartão.'); else formCard(state.cards.find(c => c.id === a.dataset.id)); }
});

// v65: registra no Menu só depois de o arquivo inteiro carregar, sem duplicar; quem esperava a tela é redesenhado
function cfRegister() {
  if (MENU_ITEMS.some(m => m[0] === 'conf')) return;
  MENU_ITEMS.splice(0, 0, ['conf', 'Conferência do dia', 'check', 'conferir hoje semana saldos faturas limites vencimentos em dia atenção']);
  MENU_TABS.push('conf');
  if (['conf', 'menu'].includes(ui.tab) && !document.querySelector('#sheet-root .sheet')) render();
}
cfRegister();
