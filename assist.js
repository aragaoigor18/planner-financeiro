/* Versão 51: Assistente do Planner.
   Perguntas prontas e registro guiado, sem IA externa e sem conversa livre: cada resposta vem das mesmas
   funções que as outras telas usam (eventsOf, accBal, mpMonth, rideStats, reportData, payPreview, applyPaid);
   nada é calculado em paralelo. Nenhum dado muda sem o toque em Confirmar.
   A conversa fica só na memória desta sessão (não vai para o aparelho nem para a nuvem) e some ao bloquear,
   ao sair, ao fechar o app ou em "Nova conversa". Os valores são guardados como números e escritos com money()
   a cada desenho: o olho (ocultar valores) vale para a conversa inteira, inclusive o que já foi mostrado. */
P.chat = '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z"/><path d="M8.5 8.5h7M8.5 11.5h4.5"/>';
MENU_ITEMS.splice(0, 0, ['assist', 'Assistente do Planner', 'chat', 'perguntar pergunta ajuda chat registrar paguei quanto']);
MENU_TABS.push('assist');

const AS = { msgs: [], flow: null, undo: null, n: 0 };
function asClear() { AS.msgs = []; AS.flow = null; AS.undo = null; }
// Bloquear limpa a conversa (sem mudar nada do bloqueio em si); sair recarrega a página e a memória some junto
if (typeof showLock === 'function') { const _showLock = showLock; showLock = (...a) => { asClear(); return _showLock(...a); }; }

const AS_QUESTIONS = [
  ['Contas', [['week', 'O que vence nesta semana?'], ['late', 'Tenho contas atrasadas?'], ['invoice', 'Qual a próxima fatura?']]],
  ['Saldos', [['balance', 'Qual meu saldo disponível?'], ['mp', 'Como está o Mercado Pago?']]],
  ['Mês', [['month', 'Como está meu mês?'], ['rides', 'Quanto gastei com Uber no mês?'], ['work', 'Quanto entrou de trabalho no mês?'], ['norcpt', 'Pagamentos sem comprovante']]],
  ['Registrar', [['pay', 'Registrar um pagamento']]],
];
const asLabel = id => { for (const [, l] of AS_QUESTIONS) for (const [k, t] of l) if (k === id) return t; return ''; };
const fmtDay = s => toDate(s).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// Uma resposta = { title, period, rows: [[rótulo, número | texto, detalhe?]], total?, note?, go: [aba, rótulo] }
const asRow = (label, v, sub = '') => [label, v, sub];
const evRows = l => l.map(e => asRow(e.name, e.amount, `${evStatus(e)[0]} · vence ${fmtDay(e.date)}`));

function asAnswer(id) {
  const t = todayStr(), ym = ymOf(t), mes = monthYear(ym);
  if (id === 'week') {
    const end = addDays(t, 6), yms = [...new Set([ym, ymOf(end)])];
    const l = yms.flatMap(eventsOf).filter(e => e.kind === 'expense' && !e.paid && e.date >= t && e.date <= end);
    return { title: l.length ? `${l.length} conta${l.length > 1 ? 's' : ''} a pagar nesta semana` : 'Nada a pagar nesta semana', period: `${fmtDay(t)} a ${fmtDay(end)}`, rows: evRows(l), total: l.length > 1 ? round2(l.reduce((s, e) => s + e.amount, 0)) : null, go: ['pay', 'Abrir Pagamentos'] };
  }
  if (id === 'late') { // mesma regra do Início: mês anterior e atual, despesa não paga com data antes de hoje
    const l = [...eventsOf(ymAdd(ym, -1)), ...eventsOf(ym)].filter(e => !e.paid && e.kind === 'expense' && e.date < t);
    return { title: l.length ? `${l.length} conta${l.length > 1 ? 's' : ''} vencida${l.length > 1 ? 's' : ''} sem pagamento` : 'Nenhuma conta atrasada', period: `${cap(monthLabel(ymAdd(ym, -1)))} e ${monthLabel(ym)}, até hoje`, rows: evRows(l), total: l.length > 1 ? round2(l.reduce((s, e) => s + e.amount, 0)) : null, go: ['pay', 'Abrir Pagamentos'] };
  }
  if (id === 'invoice') { // próxima fatura não paga de cada cartão (mês atual e 2 seguintes)
    const rows = [];
    for (const c of state.cards) for (let k = 0; k <= 2; k++) { const ev = eventsOf(ymAdd(ym, k)).find(e => e.type === 'card' && e.ref === c.id && !e.paid); if (ev) { rows.push(asRow(c.name, ev.amount, `vence ${fmtDay(ev.date)}${invoice(c, ev.ym).mk ? ' · conferida com o banco' : ''}`)); break; } }
    return { title: !state.cards.length ? 'Nenhum cartão cadastrado' : rows.length ? 'Próxima fatura de cada cartão' : 'Nenhuma fatura em aberto', period: `${cap(monthLabel(ym))} a ${monthLabel(ymAdd(ym, 2))}`, rows, go: ['cards', 'Abrir Cartões'] };
  }
  if (id === 'balance') {
    const rows = hasAccounts() ? state.accounts.map(a => asRow(a.name, a.noBase ? 'não informado' : accBal(a), mkWhen(a))) : [];
    return { title: 'Saldo disponível nas contas', period: `agora (${fmtDay(t)})`, rows, total: totalBalance(), totalLabel: 'Total', note: state.accounts.some(a => a.noBase) ? 'Conta com saldo não informado entra no total só com o que foi registrado nela.' : '', go: ['@accounts', 'Abrir Contas bancárias'] };
  }
  if (id === 'mp') {
    if (!mpAccs().length) return { title: 'Nenhuma conta Mercado Pago cadastrada', period: '', rows: [], go: ['@accounts', 'Abrir Contas bancárias'] };
    const m = mpMonth(ym);
    return { title: 'Mercado Pago · trabalho', period: mes, rows: [...mpAccs().map(a => asRow(`Saldo ${a.name}`, a.noBase ? 'não informado' : accBal(a), 'agora')), asRow('Entradas de trabalho', m.work), asRow('Rendimentos', m.yld, 'separado do trabalho'), asRow(mw68Label(m, 'no mês'), m.out, `${m.wds.length} retirada${m.wds.length === 1 ? '' : 's'}`)], go: ['home', 'Abrir Início'] };
  }
  if (id === 'month') { // os números do Relatório do mês
    const D = reportData(ym), b = D.bills;
    return { title: 'Resumo do mês', period: mes, rows: [asRow('Entradas', D.s.in), asRow('Saídas', D.s.out), asRow('Faturas pagas', D.s.fatura), asRow('Resultado', D.res), asRow('Contas do mês (total)', b.tot), asRow('Contas do mês já pagas', b.done), asRow('Cartões no mês', D.cardTot)], note: D.empty ? 'Ainda não há movimentos neste mês.' : 'Entradas, saídas e resultado vêm do extrato importado, como no Relatório.', go: ['report', 'Abrir Relatório do mês'] };
  }
  if (id === 'rides') {
    const r = rideStats(ym);
    return { title: `${r.list.length} corrida${r.list.length === 1 ? '' : 's'} no mês`, period: mes, rows: [asRow('Uber', r.app.uber || 0), asRow('99', r.app['99'] || 0)], total: r.tot, totalLabel: 'Total', go: ['rides', 'Abrir Corridas'] };
  }
  if (id === 'work') {
    if (!mpAccs().length) return { title: 'Nenhuma conta Mercado Pago cadastrada', period: '', rows: [], note: 'As entradas de trabalho são contadas na conta Mercado Pago.', go: ['@accounts', 'Abrir Contas bancárias'] };
    return { title: 'Entradas de trabalho', period: mes, rows: [asRow('Recebido no Mercado Pago', mpMonth(ym).work)], note: 'Mesma conta do cartão Mercado Pago do Início: extrato e entradas registradas, sem contar duas vezes.', go: ['home', 'Abrir Início'] };
  }
  if (id === 'norcpt') {
    if (typeof RC === 'undefined' || !RC.ready) return { title: 'Os comprovantes ainda estão carregando', period: '', rows: [], note: 'Toque de novo em alguns segundos.', go: ['rcpt', 'Abrir Comprovantes'] };
    const has = new Set(rcLive().filter(r => r.link && r.link.kind === 'ev').map(r => r.link.id));
    const l = eventsOf(ym).filter(e => e.kind === 'expense' && e.paid && !has.has(e.key));
    return { title: l.length ? `${l.length} pagamento${l.length > 1 ? 's' : ''} sem comprovante` : 'Todos os pagamentos do mês têm comprovante', period: mes, rows: l.map(e => asRow(e.name, e.amount, `pago · ${fmtDay(e.date)}`)), go: ['rcpt', 'Abrir Comprovantes'] };
  }
  return null;
}

// ---------- Frases digitadas: só palavras-chave; o que não reconhecer mostra as opções ----------
function asIntent(q) {
  const n = norm(q);
  if (/\b(paguei|pagar|pague|registrar|registra|quitei)\b/.test(n) && !/comprovante/.test(n)) return ['pay', n.replace(/\b(paguei|pagar|pague|registrar|registra|quitei|um|uma|o|a|conta|de|da|do|pagamento)\b/g, ' ').trim()];
  const map = [[/comprovante/, 'norcpt'], [/atras|vencid/, 'late'], [/semana|vence|vencem|a pagar/, 'week'], [/fatura|cartao/, 'invoice'],
    [/mercado ?pago|\bmp\b/, 'mp'], [/uber|\b99\b|corrida/, 'rides'], [/trabalho|recebi|receita|entrou/, 'work'], [/saldo|disponivel|quanto tenho/, 'balance'], [/\bmes\b|resumo|como esta/, 'month']];
  for (const [re, id] of map) if (re.test(n)) return [id];
  return null;
}
function asAsk(id, typed) {
  AS.msgs.push({ me: true, text: typed || asLabel(id) });
  if (id === 'pay') return asPayStart('');
  const a = asAnswer(id); if (a) AS.msgs.push({ ans: a });
}
function asTyped(q) {
  q = String(q || '').trim().slice(0, 120); if (!q) return;
  const it = asIntent(q);
  if (!it) { AS.msgs.push({ me: true, text: q }, { ans: { title: 'Não reconheci essa frase', period: '', rows: [], note: 'O assistente não conversa livremente nem inventa respostas. Escolha uma das perguntas abaixo ou escreva, por exemplo, “contas atrasadas”, “saldo” ou “paguei energia”.' } }); return; }
  if (it[0] === 'pay') { AS.msgs.push({ me: true, text: q }); return asPayStart(it[1]); }
  asAsk(it[0], q);
}

// ---------- Registro guiado de pagamento: conta → forma → banco (→ cartão) → resumo → Confirmar ----------
// Reaproveita o "Marcar como pago" (applyPaid + payPreview). Data do pagamento: hoje.
function asOpenBills() {
  const t = todayStr(), ym = ymOf(t);
  return [...eventsOf(ymAdd(ym, -1)).filter(e => e.date < t), ...eventsOf(ym), ...eventsOf(ymAdd(ym, 1))].filter(e => e.kind === 'expense' && !e.paid);
}
function asPayStart(words) {
  AS.undo = null;
  const all = asOpenBills();
  if (!all.length) { AS.flow = null; AS.msgs.push({ ans: { title: 'Não há conta em aberto para registrar', period: 'mês anterior, atual e próximo', rows: [], go: ['pay', 'Abrir Pagamentos'] } }); return; }
  const ws = norm(words).split(' ').filter(w => w.length > 2);
  const hit = ws.length ? all.filter(e => ws.some(w => norm(e.name).includes(w) || norm((CATS[e.category] || {}).name || '').includes(w))) : [];
  AS.flow = { step: 'pick', list: (hit.length ? hit : all).map(e => e.key), miss: ws.length && !hit.length ? words : '' };
  if (hit.length === 1) asPick(hit[0].key);
}
function asPick(key) {
  const ev = findEv(key); if (!ev) return;
  AS.flow = { step: 'via', key };
}
const asEv = () => AS.flow && AS.flow.key ? findEv(AS.flow.key) : null;
const asOpts = f => ({ via: f.via, acc: f.acc || null, pd: todayStr(), card: f.via === 'credito' ? f.card || null : null, inc: f.inc, inMark: f.inMark });
function asFlowHtml() {
  const f = AS.flow; if (!f) return '';
  const cancel = `<button class="btn ghost" data-as="cancel">Cancelar</button>`;
  if (f.step === 'pick') {
    const l = f.list.map(findEv).filter(Boolean);
    return card(`<h2 class="as-h" tabindex="-1">Qual conta você pagou?</h2>
      ${f.miss ? `<p class="note">Não achei conta em aberto com “${esc(f.miss)}”. Estas estão em aberto:</p>` : '<p class="note">Contas em aberto do mês anterior, do atual e do próximo.</p>'}
      <div class="as-opts">${l.map(e => `<button class="item" data-as="pick" data-key="${esc(e.key)}"><div class="ic">${ic(evIcon(e))}</div><div class="grow"><div class="t">${esc(e.name)}</div><div class="s">${evStatus(e)[0]} · vence ${fmtDay(e.date)}</div></div><div class="v">${money(e.amount)}</div></button>`).join('')}</div>
      <div class="btns">${cancel}</div>`, 'as-flow');
  }
  const ev = asEv();
  if (!ev) return card(`<p class="note">Essa conta não está mais na lista (foi apagada ou mudou).</p><div class="btns">${cancel}</div>`, 'as-flow');
  const head = `<p class="sheet-hint"><b>${esc(ev.name)}</b> · ${money(ev.amount)} · vence ${fmtDay(ev.date)}</p>`;
  const choice = (title, name, items) => card(`<h2 class="as-h" tabindex="-1">${title}</h2>${head}<div class="chips as-chips">${items.map(([v, l]) => `<button class="chip" data-as="${name}" data-v="${esc(v)}">${l}</button>`).join('')}</div><div class="btns"><button class="btn ghost" data-as="back">Voltar</button>${cancel}</div>`, 'as-flow');
  if (f.step === 'via') return choice('Como você pagou?', 'via', Object.entries(VIA).filter(([k]) => k !== 'credito' || (ev.type !== 'card' && state.cards.length)));
  if (f.step === 'acc') return choice(f.via === 'credito' ? 'De qual banco é o cartão?' : 'De qual banco saiu?', 'acc', state.accounts.map(a => [a.id, esc(a.name)]));
  if (f.step === 'card') return choice('Qual cartão?', 'card', cardsForAcc(f.acc).map(c => [c.id, esc(c.name)]));
  if (f.step === 'inc') return choice('Já estava no saldo informado hoje?', 'inc', [['1', 'Sim, já estava'], ['0', 'Não, foi depois']]);
  if (f.step === 'fat') return choice('Já estava no total da fatura conferido hoje?', 'fat', [['1', 'Sim, já estava'], ['0', 'Não, foi depois']]);
  if (f.step === 'sum') {
    const o = asOpts(f), where = o.via === 'credito' ? (state.cards.find(c => c.id === o.card) || {}).name : accName(o.acc);
    return card(`<h2 class="as-h" tabindex="-1">Confira antes de confirmar</h2>
      <div class="kv"><span class="grow">Conta</span><b>${esc(ev.name)}</b></div>
      <div class="kv"><span class="grow">Valor</span><b>${money(ev.amount)}</b></div>
      <div class="kv"><span class="grow">Forma</span><b>${VIA[o.via]}</b></div>
      ${where ? `<div class="kv"><span class="grow">${o.via === 'credito' ? 'Cartão' : 'Banco'}</span><b>${esc(where)}</b></div>` : ''}
      <div class="kv"><span class="grow">Data do pagamento</span><b>hoje, ${fmtDay(o.pd)}</b></div>
      <div class="label">Impacto</div>${payPreview(ev, o, false)}
      <div class="btns as-btns"><button class="btn primary" data-as="confirm">Confirmar</button><button class="btn outline" data-as="edit">Editar</button>${cancel}</div>`, 'as-flow');
  }
  return '';
}
function asStep(name, v) {
  const f = AS.flow; if (!f) return;
  if (name === 'via') { f.via = v; f.card = null; f.step = hasAccounts() ? 'acc' : v === 'credito' ? 'card' : 'sum'; }
  else if (name === 'acc') { f.acc = v; f.step = f.via === 'credito' ? 'card' : 'sum'; }
  else if (name === 'card') { f.card = v; f.step = 'sum'; }
  else if (name === 'inc') { f.inc = v === '1'; f.step = 'sum'; return; }
  else if (name === 'fat') { f.inMark = v === '1'; f.step = 'sum'; return; }
  const ev = asEv(); // mesmo dia do saldo informado: perguntar antes do resumo
  if (f.step === 'sum' && f.via !== 'credito' && ev && inAnchor(f.acc || ev.accountId, todayStr()) === 'ask') f.step = 'inc';
  if (f.step === 'sum' && f.via === 'credito' && fmToday(f.card, todayStr())) f.step = 'fat';
}
function asBack() {
  const f = AS.flow; if (!f) return;
  if (f.step === 'via') { AS.flow = null; asPayStart(''); }
  else if (f.step === 'acc') f.step = 'via';
  else if (f.step === 'card') f.step = hasAccounts() ? 'acc' : 'via';
  else if (f.step === 'inc' || f.step === 'fat') f.step = hasAccounts() ? 'acc' : 'via';
}
function asConfirm() {
  const f = AS.flow; if (!f || f.step !== 'sum') return; // toque repetido: o fluxo já foi consumido
  const ev = findEv(f.key), o = asOpts(f);
  AS.flow = null;
  if (!ev) return AS.msgs.push({ ans: { title: 'Nada foi registrado', period: '', rows: [], note: 'A conta não foi encontrada (foi apagada ou mudou).' } });
  if (ev.paid) return AS.msgs.push({ ans: { title: 'Nada foi registrado', period: '', rows: [], note: `${ev.name} já está marcada como paga. Para mudar a forma ou o banco, abra a conta em Pagamentos.`, go: ['pay', 'Abrir Pagamentos'] } });
  if (o.via === 'credito' && !state.cards.some(c => c.id === o.card)) return AS.msgs.push({ ans: { title: 'Nada foi registrado', period: '', rows: [], note: 'O cartão escolhido não existe mais.' } });
  applyPaid(ev, true, o); save();
  AS.undo = { key: ev.key, adj: JSON.stringify((state.paidAdj || {})[ev.key] || null) };
  const where = o.via === 'credito' ? (state.cards.find(c => c.id === o.card) || {}).name : accName(o.acc);
  AS.msgs.push({ ans: { title: 'Pagamento registrado', period: `hoje, ${fmtDay(o.pd)}`, rows: [asRow(ev.name, ev.amount, `${VIA[o.via]}${where ? ' · ' + where : ''}`)], note: o.via === 'credito' ? 'Entrou na fatura do cartão; sai do saldo quando a fatura for paga.' : '', undo: true, go: ['pay', 'Abrir Pagamentos'] } });
}
function asUndo() {
  const u = AS.undo; AS.undo = null; if (!u) return;
  const ev = findEv(u.key);
  if (!ev || !state.paid[u.key] || JSON.stringify((state.paidAdj || {})[u.key] || null) !== u.adj) return AS.msgs.push({ ans: { title: 'Não dá para desfazer daqui', period: '', rows: [], note: 'O pagamento mudou depois (em outra tela ou aparelho). Abra a conta em Pagamentos para ajustar.', go: ['pay', 'Abrir Pagamentos'] } });
  applyPaid(ev, false); save();
  AS.msgs.push({ ans: { title: 'Pagamento desfeito', period: '', rows: [asRow(ev.name, ev.amount, 'voltou para em aberto')], note: 'O saldo e a fatura voltaram ao que eram.' } });
}

// ---------- Tela ----------
const asVal = v => typeof v === 'number' ? money(v) : esc(v);
function asMsgHtml(m, i, last) {
  if (m.me) return `<div class="as-me"><span class="sr-only">Você: </span>${esc(m.text)}</div>`;
  const a = m.ans, go = a.go ? (a.go[0][0] === '@' ? `data-action="menu-${a.go[0].slice(1)}"` : `data-tab="${a.go[0]}"`) : '';
  return `<section class="card as-ans" aria-label="Resposta do assistente">
    <h2 class="as-h" ${last ? 'tabindex="-1" id="as-last"' : ''}>${esc(a.title)}</h2>
    ${a.period ? `<div class="small">Período: ${esc(a.period)}</div>` : ''}
    ${a.rows.map(([l, v, s]) => `<div class="kv"><span class="grow">${esc(l)}${s ? `<br><span class="small">${esc(s)}</span>` : ''}</span><b>${asVal(v)}</b></div>`).join('')}
    ${a.total != null ? `<div class="kv as-total"><span class="grow">${esc(a.totalLabel || 'Total')}</span><b>${money(a.total)}</b></div>` : ''}
    ${a.note ? `<p class="note">${esc(a.note)}</p>` : ''}
    ${a.undo && last && AS.undo ? `<button class="btn outline block mt-2" data-as="undo">Desfazer este pagamento</button>` : ''}
    ${go ? `<button class="link-row" ${go}>${ic('right')}<span class="grow">${esc(a.go[1])}</span></button>` : ''}
  </section>`;
}
function viewAssist() {
  const n = AS.msgs.length;
  return `${pageTitle('Assistente do Planner', 'menu')}<div class="wrap">
    ${card(`<div class="card-head">${ic('chat')}<span class="grow strong">Perguntas prontas e registro guiado</span></div>
      <p class="note">Respostas calculadas pelas mesmas contas do app, com os dados deste aparelho. Sem IA externa, sem conversa livre, sem conselho nem previsão. Nada muda sem você tocar em Confirmar. A conversa fica só nesta sessão e some ao bloquear ou sair.</p>`)}
    <div class="as-log" role="log" aria-live="polite" aria-label="Conversa">${AS.msgs.map((m, i) => asMsgHtml(m, i, i === n - 1 && !AS.flow)).join('')}</div>
    ${asFlowHtml()}
    ${AS.flow ? '' : AS_QUESTIONS.map(([g, l]) => `<div class="label">${g}</div><div class="chips as-chips">${l.map(([k, t]) => `<button class="chip" data-as="ask" data-q="${k}">${t}</button>`).join('')}</div>`).join('')}
    ${AS.flow ? '' : `<form data-form="asst" class="as-form" autocomplete="off"><label class="field grow"><span>Ou escreva</span><input name="q" maxlength="120" placeholder="Ex.: contas atrasadas, saldo, paguei energia" enterkeyhint="send"></label><button class="btn primary as-send">Enviar</button></form>`}
    ${n ? `<button class="btn ghost block mt-2" data-as="clear">Nova conversa (limpar)</button>` : ''}
  </div>`;
}
function asRender() {
  render();
  const el = $('#as-last') || $('.as-flow .as-h');
  if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-as]'); if (!b) return;
  const a = b.dataset.as;
  if (a === 'ask') asAsk(b.dataset.q);
  else if (a === 'pick') asPick(b.dataset.key);
  else if (a === 'via' || a === 'acc' || a === 'card' || a === 'inc' || a === 'fat') asStep(a, b.dataset.v);
  else if (a === 'back') asBack();
  else if (a === 'edit') { if (AS.flow) AS.flow.step = 'via'; }
  else if (a === 'cancel') { AS.flow = null; AS.msgs.push({ ans: { title: 'Cancelado', period: '', rows: [], note: 'Nada foi alterado.' } }); }
  else if (a === 'confirm') asConfirm();
  else if (a === 'undo') asUndo();
  else if (a === 'clear') { asClear(); render(); return window.scrollTo(0, 0); }
  asRender();
});
document.addEventListener('submit', e => {
  const f = e.target; if (!f.dataset || f.dataset.form !== 'asst') return;
  e.preventDefault(); e.stopImmediatePropagation();
  asTyped(new FormData(f).get('q')); asRender();
}, true);
