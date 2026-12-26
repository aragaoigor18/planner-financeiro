'use strict';
/* Versão 16: Menu em grade (estilo Itaú), Perfil com foto, Contas mensais e Corridas Uber/99. */

P.camera = '<path d="M4 8h3l1.5-2.5h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.5"/>';
P.receipt = '<path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21Z"/><path d="M9 8h6M9 11.5h6M9 15h4"/>';
P.search = '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>';
P.bell = '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>';
P.chart = '<path d="M4 20h16"/><path d="M7 16v-5M12 16V6M17 16v-8"/>';
P.arrowUp = '<path d="M12 19V5M6 11l6-6 6 6"/>';
P.arrowDown = '<path d="M12 5v14M6 13l6 6 6-6"/>';
P.people = '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c.7-3.4 3.2-5 6-5s5.3 1.6 6 5"/><circle cx="17" cy="9" r="2.6"/><path d="M16 14.6c2.4.1 4.3 1.6 5 4.4"/>';

// ================= Menu (grade) =================
const MENU_ITEMS = [
  ['bills', 'Contas mensais', 'receipt', 'luz água internet aluguel conta fixa'],
  ['pay', 'Pagamentos', 'barcode', 'vencidos a vencer pagos boleto'],
  ['cal', 'Calendário', 'calendar', 'agenda dia saldo previsto'],
  ['report', 'Relatório do mês', 'chart', 'resumo mensal categorias gastos comparativo pdf imprimir'],
  ['rides', 'Corridas Uber e 99', 'car', 'uber 99 corrida transporte'],
  ['cards', 'Cartões', 'card', 'fatura crédito limite'],
  ['@accounts', 'Contas bancárias', 'bank', 'itaú santander mercado pago saldo'],
  ['@import', 'Importar extrato ou fatura', 'upload', 'pdf planilha ofx'],
  ['@ics', 'Lembretes no Calendário', 'bell', 'notificação alerta ics'],
  ['profile', 'Perfil e ajustes', 'user', 'foto nome senha pin face id sincronização backup sair'],
];
function viewMenu() {
  return `<div class="wrap menu-page">
    <div class="row menu-head"><button class="avatar-btn" data-tab="profile" aria-label="Perfil">${avatarHtml()}</button>
    <label class="search grow">${ic('search')}<input id="menu-q" type="search" placeholder="O que você procura?" aria-label="Buscar no menu" autocomplete="off"></label></div>
    <div class="tiles menu-tiles">${MENU_ITEMS.map(([k, l, i, kw]) => `<button class="tile" ${k[0] === '@' ? `data-action="menu-${k.slice(1)}"` : `data-tab="${k}"`} data-kw="${esc((l + ' ' + kw).toLowerCase())}">${ic(i)}<span>${l}</span></button>`).join('')}</div>
    <div id="menu-none" hidden>${card(emptyState('search', 'Nada encontrado', 'Tente outra palavra, como fatura, backup ou corridas.'))}</div>
  </div>`;
}
document.addEventListener('input', e => {
  if (e.target.id !== 'menu-q') return;
  const q = norm(e.target.value);
  let n = 0;
  document.querySelectorAll('.menu-tiles .tile').forEach(t => { const ok = !q || norm(t.dataset.kw).includes(q); t.hidden = !ok; n += ok; });
  $('#menu-none').hidden = n > 0;
});
function sheetAccounts() {
  openSheet(`${sheetHead('Contas bancárias')}
    ${card(`${state.accounts.map(accountTile).join('') || emptyState('bank', 'Nenhuma conta cadastrada', 'Cadastre suas contas para ver o saldo de cada banco e importar o extrato.')}`)}
    ${hasAccounts() ? '<button class="btn primary block mt-2" data-action="mk-list">Conferir saldo</button>' : ''}
    <div class="btns"><button class="btn outline" data-action="new-acc">+ Adicionar conta</button><button class="btn outline" data-action="import">Importar extrato</button></div>`);
}

// ================= Foto de perfil =================
function pickPhoto() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try {
      const img = await new Promise((ok, err) => { const i = new Image(); i.onload = () => ok(i); i.onerror = err; i.src = URL.createObjectURL(f); });
      const S = 320, c = document.createElement('canvas'); c.width = c.height = S;
      const s = Math.min(img.naturalWidth, img.naturalHeight); // recorta no centro, quadrado
      c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, S, S);
      state.profile.photo = c.toDataURL('image/jpeg', 0.82);
      save(); render(); toast('Foto atualizada');
    } catch { alert('Não consegui abrir essa imagem. Tente outra foto.'); }
  };
  inp.click();
}

// ================= Contas mensais =================
const BILL_PRESETS = [
  ['Luz', 'contas'], ['Água', 'contas'], ['Gás', 'contas'], ['Internet', 'telefone'], ['Celular', 'telefone'],
  ['Aluguel', 'moradia'], ['Condomínio', 'moradia'], ['Streaming', 'assinaturas'],
];
// Contas do mês: contas da casa + faturas que vencem no mês. A próxima fatura dos cartões sem fatura
// no mês aparece à parte (next/nextTot) e NÃO entra no total do mês.
function billsOf(ym) {
  const evs = eventsOf(ym).filter(e => e.kind === 'expense');
  const bills = evs.filter(e => e.type === 'recurring'), cards = evs.filter(e => e.type === 'card');
  // cartão sem fatura neste mês: mostra a próxima fatura em aberto (fora do total do mês)
  const next = [];
  for (const c of state.cards) {
    if (cards.some(e => e.ref === c.id)) continue;
    for (let k = 1; k <= 3; k++) {
      const ev = eventsOf(ymAdd(ym, k)).find(e => e.type === 'card' && e.ref === c.id);
      if (ev) { next.push(ev); break; }
    }
  }
  const all = [...bills, ...cards], tot = round2(all.reduce((s, e) => s + e.amount, 0));
  const done = round2(all.filter(e => e.paid).reduce((s, e) => s + e.amount, 0));
  const nextTot = round2(next.reduce((s, e) => s + e.amount, 0));
  return { bills, cards, next, all, tot, done, nextTot };
}
// Mês que o Início mostra: o atual; se não houver conta da casa ou se já estiver tudo pago, o próximo
function homeBillsYm() {
  const ym = ymOf(todayStr()), b = billsOf(ym);
  return b.bills.length && b.tot > b.done ? ym : ymAdd(ym, 1);
}
// Total pago × falta pagar: o mesmo bloco no Início e em Contas mensais
const billsSummary = (tot, done) => `<span class="meter pay-meter"><i style="width:${tot > 0 ? Math.min(100, Math.max(0, done / tot * 100)) : 0}%"></i></span>
  <div class="month-sum mt-3">
    <div><span class="k">${ic('check')} Pago</span><span class="v pos">${money(done)}</span></div>
    <div><span class="k">${ic('barcode')} Falta pagar</span><span class="v">${money(round2(tot - done))}</span></div>
  </div>`;
function homeBillsHtml() {
  if (!state.recurring.some(r => r.kind === 'expense') && !state.cards.length) return '';
  const ym = homeBillsYm(), { bills, cards, next, tot, done, nextTot } = billsOf(ym);
  const items = [...bills, ...cards].sort((a, b) => (a.paid - b.paid) || a.date.localeCompare(b.date));
  return `<div class="section-title">Contas mensais de ${monthLabel(ym)}</div>
  ${card(`<button class="bills-head" data-action="bills-go" data-ym="${ym}"><span class="grow"><span class="sum-lbl">Total do mês</span><span class="sum-value">${money(tot)}</span></span>${ic('right', 'chev')}</button>
    ${billsSummary(tot, done)}
    ${items.length ? '<div class="sep"></div>' + items.map(e => itemRow(e, { sub: e.type === 'card' ? 'Fatura do cartão' : 'Conta da casa' })).join('') : ''}
    ${next.length ? `<div class="sep"></div><div class="kv"><span class="grow">Próximas faturas (fora do total)</span><b>${money(nextTot)}</b></div>${next.map(e => itemRow(e, { sub: 'Vence em ' + monthLabel(ymOf(e.date)) })).join('')}` : ''}
    <div class="btns"><button class="btn outline" data-action="bills-go" data-ym="${ym}">Ver contas mensais</button></div>`)}`;
}
function viewBills() {
  const ym = ui.billYm || (ui.billYm = ymOf(todayStr()));
  const { bills, cards, next, tot, done, nextTot } = billsOf(ym);
  const have = new Set(state.recurring.map(r => norm(r.name)));
  const presets = BILL_PRESETS.filter(([n]) => !have.has(norm(n)));
  return `${pageTitle('Contas mensais', 'menu')}
  <div class="wrap bills-page"><div class="cols"><div>
    ${card(`<div class="monthnav month-pill"><button class="icon-btn" data-action="bill-prev" aria-label="Mês anterior">${ic('left')}</button><h2>${monthYear(ym)}</h2><button class="icon-btn" data-action="bill-next" aria-label="Próximo mês">${ic('right')}</button></div>
      <div class="sum-lbl">Total de ${monthLabel(ym)}</div><div class="sum-value">${money(tot)}</div>
      ${billsSummary(tot, done)}`)}
    <div class="section-title"><span class="grow">Contas da casa</span>${bills.length ? `<span class="count">${bills.length}</span>` : ''}</div>
    ${card(bills.length ? bills.map(e => itemRow(e, { sub: 'Todo dia ' + dayOf(e.date) })).join('') : emptyState('house', 'Nenhuma conta da casa', 'Cadastre luz, água, internet e as outras contas do mês. Elas se repetem sozinhas todo mês.', `<button class="btn primary" data-action="bill-new">+ Adicionar conta mensal</button>`))}
    ${bills.length ? `<div class="btns btns-flush"><button class="btn primary" data-action="bill-new">+ Adicionar conta mensal</button></div>` : ''}
    ${presets.length ? `<div class="field-lbl mt-3">Atalhos</div><div class="chips">${presets.map(([n, c]) => `<button class="chip" data-action="bill-preset" data-name="${n}" data-cat="${c}">${ic(CATS[c].icon)}${n}</button>`).join('')}</div>` : ''}
    <p class="note">Conta que muda de valor (luz, água)? Toque nela e use <b>Valor só neste mês</b>.</p>
  </div><div>
    <div class="section-title"><span class="grow">Cartões de crédito</span><span class="badge">automático</span></div>
    ${card(cards.length || next.length ? cards.map(e => itemRow(e, { sub: 'Vence em ' + monthLabel(ym) })).join('')
      + (next.length ? `${cards.length ? '<div class="sep"></div>' : ''}<div class="kv"><span class="grow">Próximas faturas (fora do total do mês)</span><b>${money(nextTot)}</b></div>${next.map(e => itemRow(e, { sub: 'Vence em ' + monthLabel(ymOf(e.date)) })).join('')}` : '')
      : state.cards.length ? emptyState('card', 'Nenhuma fatura em aberto', 'Quando houver compras ou faturas importadas, elas aparecem aqui sozinhas.')
      : emptyState('card', 'Nenhum cartão cadastrado', 'Cadastre seus cartões para as faturas entrarem aqui sozinhas.', `<button class="btn outline" data-tab="cards">Ir para Cartões</button>`))}
    <p class="note">As faturas vêm da aba Cartões: compras lançadas e faturas importadas entram aqui sozinhas.</p>
  </div></div></div>`;
}

// ================= Corridas Uber / 99 =================
const RIDE_RE = /\buber\b|^uber|\b99\s*(app|pop|tecnologia|tec|taxi|corrida)|^99\s*\*|99app|\*99\b/;
const isRideName = n => { const t = norm(n); return RIDE_RE.test(t) && !/eats/.test(t); };
const rideApp = n => /99/.test(norm(n)) && !/uber/.test(norm(n)) ? '99' : 'uber';
const ridePartner = () => (state.rideCfg && state.rideCfg.partner) || 'Esposa';
const whoLabel = w => w === 'eu' ? (state.profile.name || 'Eu') : w === 'esposa' ? ridePartner() : 'Quem?';
function rideCard() {
  const id = state.rideCfg && state.rideCfg.cardId;
  return state.cards.find(c => c.id === id) || state.cards.find(c => /multi/i.test(c.name)) || null;
}
// Junta corridas lançadas à mão/atalho com as que vieram nas faturas importadas (sem contar duas vezes)
function ridesOf(ym) {
  const imp = state.cardTx.filter(t => isRideName(t.name) && t.amount > 0 && (!ym || ymOf(t.date) === ym))
    .map(t => ({ id: t.id, src: 'imp', date: t.date, amount: t.amount, app: rideApp(t.name), who: (state.rideWho || {})[t.id] || '', name: t.name, cardId: t.cardId }));
  const man = state.entries.filter(e => e.ride && (!ym || ymOf(e.date) === ym))
    .map(e => ({ id: e.id, src: 'man', date: e.date, amount: e.amount, app: e.ride.app, who: e.ride.who, name: e.name, cardId: e.cardId }));
  const out = [...imp];
  for (const m of man) {
    const hit = imp.find(t => !t.used && Math.abs(t.amount - m.amount) < 0.01 && Math.abs(toDate(t.date) - toDate(m.date)) <= 3 * 864e5);
    if (hit) { hit.used = true; if (!hit.who) hit.who = m.who; hit.man = m.id; continue; }
    out.push(m);
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}
// Números de Corridas do mês: os mesmos na aba Corridas e no Relatório
function rideStats(ym) {
  const list = ridesOf(ym), tot = round2(list.reduce((s, r) => s + r.amount, 0));
  const by = k => { const m = {}; for (const r of list) m[r[k] || ''] = round2((m[r[k] || ''] || 0) + r.amount); return m; };
  return { list, tot, who: by('who'), app: by('app') };
}
function viewRides() {
  const ym = ui.rideYm || (ui.rideYm = ymOf(todayStr()));
  const { list, tot, who, app } = rideStats(ym), rc = rideCard();
  const split = (label, v) => `<div class="type-row"><span class="grow"><span class="row"><span class="grow">${label}</span><b>${money(v || 0)}</b></span><span class="meter"><i style="width:${tot > 0 && v > 0 ? Math.max(3, Math.min(100, v / tot * 100)) : 0}%"></i></span></span></div>`;
  const groups = {}; for (const r of list) (groups[r.date] ||= []).push(r);
  // corridas sem dono de todos os meses (não só do mês aberto); a faixa abre uma fila, uma por vez
  const pendAll = pendingRides(), pending = pendAll.length, pendOther = pendAll.filter(r => ymOf(r.date) !== ym).length;
  return `${pageTitle('Corridas Uber e 99', 'menu')}
  <div class="wrap rides-page"><div class="cols"><div>
    ${pending ? `<button class="alert-strip warn" data-action="ride-queue">${ic('people')}<span class="grow"><b>${pending} corrida${pending > 1 ? 's' : ''} sem dono</b>${pendOther ? ` (${pendOther === pending ? 'em outros meses' : pendOther + ' em outros meses'})` : ''} · toque para dizer de quem foi, uma por vez</span>${ic('right', 'chev')}</button>` : ''}
    ${card(`<div class="monthnav month-pill"><button class="icon-btn" data-action="ride-prev" aria-label="Mês anterior">${ic('left')}</button><h2>${monthYear(ym)}</h2><button class="icon-btn" data-action="ride-next" aria-label="Próximo mês">${ic('right')}</button></div>
      <div class="sum-lbl">${list.length} corrida${list.length === 1 ? '' : 's'} no mês</div><div class="sum-value">${money(tot)}</div>
      ${split(esc(whoLabel('eu')), who.eu)}${split(esc(ridePartner()), who.esposa)}${who[''] ? split('Sem dono definido', who['']) : ''}
      <div class="sep"></div>
      <div class="kv"><span class="grow">Uber</span><b>${money(app.uber || 0)}</b></div>
      <div class="kv"><span class="grow">99</span><b>${money(app['99'] || 0)}</b></div>`)}
    <div class="btns btns-flush"><button class="btn primary" data-action="ride-new">+ Registrar corrida</button></div>
  </div><div>
    <div class="section-title">Corridas</div>
    ${card(list.length ? Object.entries(groups).map(([d, rs]) => `<div class="day-head"><span class="grow">${dayLabel(d)}</span><span>${money(round2(rs.reduce((s, r) => s + r.amount, 0)))}</span></div>${rs.map(r => `
      <button class="item" data-action="ride-open" data-id="${r.id}" data-src="${r.src}">
        <div class="ic">${ic('car')}</div>
        <div class="grow"><div class="t">${r.app === '99' ? '99' : 'Uber'} · ${esc(whoLabel(r.who))}</div><div class="s">${r.src === 'imp' ? 'Da fatura importada' : 'Lançada no app'}${r.who ? '' : ' · <span class="badge soon">toque para dizer quem</span>'}</div></div>
        <div class="v">${money(r.amount)}</div></button>`).join('')}`).join('')
      : emptyState('car', `Nenhuma corrida em ${monthLabel(ym)}`, `Registre aqui ou importe a fatura do cartão${rc ? ' ' + esc(rc.name) : ''}: as corridas Uber e 99 aparecem sozinhas.`))}
    <div class="section-title">Ajustes</div>
    ${card(`${linkRow('card', 'Cartão das corridas', rc ? esc(rc.name) : 'Escolher', 'ride-cfg')}
      ${linkRow('people', 'Nome da outra pessoa', esc(ridePartner()), 'ride-cfg')}
      ${linkRow('phone', 'Registrar sozinho pelo iPhone', '', 'ride-help')}`)}
  </div></div></div>`;
}
function formRide(r = {}) {
  const rc = rideCard(), app = r.app || 'uber', who = r.who || 'eu';
  const sel = r.id ? (r.cardId || '') : (rc ? rc.id : '');
  openSheet(`${sheetHead(r.id ? 'Editar corrida' : 'Registrar corrida')}
  <form data-form="ride"><input type="hidden" name="id" value="${r.id || ''}">
    <div class="seg seg-gap"><button type="button" class="${app === 'uber' ? 'on' : ''}" data-rseg="app" data-v="uber">Uber</button><button type="button" class="${app === '99' ? 'on' : ''}" data-rseg="app" data-v="99">99</button></div>
    <input type="hidden" name="app" value="${app}">
    <div class="seg seg-gap"><button type="button" class="${who === 'eu' ? 'on' : ''}" data-rseg="who" data-v="eu">${esc(whoLabel('eu'))}</button><button type="button" class="${who === 'esposa' ? 'on' : ''}" data-rseg="who" data-v="esposa">${esc(ridePartner())}</button></div>
    <input type="hidden" name="who" value="${who}">
    <div class="fields2">
      ${field('Valor', `<input name="amount" inputmode="decimal" required placeholder="0,00" value="${fmtInput(r.amount)}">`, 'money')}
      ${field('Data', `<input name="date" type="date" required value="${r.date || todayStr()}">`)}
    </div>
    ${field('Pago com', `<select name="cardId">${state.cards.map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>Crédito ${esc(c.name)}</option>`).join('')}<option value="" ${sel ? '' : 'selected'}>Débito, Pix ou dinheiro</option></select>`)}
    <div class="btns">${r.id ? `<button type="button" class="btn danger" data-action="ride-del" data-id="${r.id}">Excluir</button>` : ''}<button class="btn primary">Salvar</button></div>
  </form>`);
}
// Corridas sem dono de todos os meses, da mais recente para a mais antiga
const pendingRides = () => ridesOf(null).filter(r => !r.who);
// Abre a próxima corrida sem dono (fila): as da fatura pedem só "de quem foi"; as lançadas abrem o formulário
function openNextPendingRide() {
  const r = pendingRides()[0];
  if (!r) { closeSheet(); render(); toast('Todas as corridas têm dono'); return; }
  if (r.src === 'imp') sheetRideWho(r, true); else formRide(r);
}
function sheetRideWho(t, queue = false) {
  const left = queue ? pendingRides().length - 1 : 0, q = queue ? ' data-q="1"' : '';
  openSheet(`${sheetHead(`${t.app === '99' ? '99' : 'Uber'} · ${money(t.amount)}`)}
    <p class="sheet-hint">${dayLabel(t.date)} de ${toDate(t.date).getFullYear()} · veio na fatura importada (${esc(t.name)})</p>
    <div class="field-lbl">De quem foi esta corrida?</div>
    <div class="tiles"><button class="tile" data-action="ride-who" data-id="${t.id}" data-v="eu"${q}>${ic('user')}<span>${esc(whoLabel('eu'))}</span></button><button class="tile" data-action="ride-who" data-id="${t.id}" data-v="esposa"${q}>${ic('heart')}<span>${esc(ridePartner())}</span></button></div>
    ${queue ? `<p class="note">${left > 0 ? `Depois desta, ${left === 1 ? 'falta 1 corrida sem dono' : `faltam ${left} corridas sem dono`}: a próxima abre sozinha. Feche para parar.` : 'Esta é a última corrida sem dono.'}</p>` : ''}`);
}
function sheetRideCfg() {
  const rc = rideCard();
  openSheet(`${sheetHead('Ajustes das corridas')}
    <form data-form="ridecfg">
      ${field('Cartão usado no Uber e na 99', `<select name="cardId">${state.cards.map(c => `<option value="${c.id}" ${rc && c.id === rc.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('') || '<option value="">Cadastre um cartão primeiro</option>'}</select>`)}
      ${field('Nome da outra pessoa', `<input name="partner" value="${esc(ridePartner())}">`)}
      <div class="btns"><button class="btn primary">Salvar</button></div>
    </form>`);
}
// Token secreto deste aparelho: só links com ele registram corridas (fica fora do backup e da sincronização)
const RIDE_TOKEN_KEY = 'planner.rideToken';
function rideToken() {
  let t = localStorage.getItem(RIDE_TOKEN_KEY);
  if (!t) { t = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem(RIDE_TOKEN_KEY, t); }
  return t;
}
function sheetRideHelp() {
  const base = location.origin + location.pathname, tok = rideToken();
  openSheet(`${sheetHead('Registrar corridas sozinho')}
    <div class="card mt-0"><div class="strong">1. Pela fatura (já funciona)</div>
      <p class="note mt-2">Importe a fatura do cartão das corridas todo mês: o app encontra sozinho cada Uber e 99. Você só toca na corrida para dizer se foi sua ou da ${esc(ridePartner())}.</p></div>
    <div class="card"><div class="strong">2. Na hora da corrida, com o Atalhos do iPhone</div>
      <p class="note mt-2">Funciona quando o Uber/99 está configurado para pagar com <b>Apple Pay</b> usando o cartão das corridas.</p>
      <ol class="note mt-2 steps">
        <li>Abra o app <b>Atalhos</b> → <b>Automação</b> → <b>+</b> → <b>Transação</b>.</li>
        <li>Escolha o cartão das corridas e, em Comerciante, adicione <b>Uber</b> e <b>99</b>. Marque <b>Executar Imediatamente</b>.</li>
        <li>Ação: <b>Abrir URLs</b> com o endereço abaixo, trocando VALOR pela variável <b>Valor</b> e APP pela variável <b>Comerciante</b>:</li>
      </ol>
      <div class="codebox">${esc(base)}?corrida=VALOR&amp;app=APP&amp;quem=eu&amp;t=${tok}</div>
      <button class="btn outline block mt-3" data-action="ride-copy" data-url="${esc(base)}?corrida=VALOR&app=APP&quem=eu&t=${tok}">Copiar endereço</button>
      <p class="note mt-2">O final <b>t=…</b> é a chave secreta <b>deste aparelho</b>: sem ela o link não registra nada. Não compartilhe. Se a mesma corrida chegar duas vezes em 10 minutos, a repetida é ignorada.</p>
      <p class="note mt-2">No iPhone da ${esc(ridePartner())}, entre com a sua conta no Safari, abra esta mesma tela <b>lá</b> e copie o endereço de lá (cada aparelho tem a sua chave), trocando para <b>quem=esposa</b>.</p></div>
    <div class="card"><div class="strong">Por que não conectar direto na conta do Uber?</div>
      <p class="note mt-2">Uber e 99 não oferecem acesso ao histórico de corridas para apps pessoais. Por isso o caminho é o pagamento (fatura ou Apple Pay).</p></div>`);
}
// Link do atalho: ?corrida=23,50&app=Uber&quem=eu → registra a corrida (mesmo com o app bloqueado)
function rideFromLink() {
  const q = new URLSearchParams(location.search);
  if (!q.has('corrida')) return;
  const amount = Math.abs(parseMoney(q.get('corrida') || '')); // Atalhos pode mandar o valor com sinal
  history.replaceState(null, '', location.pathname);
  if (!amount) return;
  const later = m => { ui.rideToast = m; setTimeout(() => { if (ui.rideToast) { toast(ui.rideToast); ui.rideToast = null; } }, 600); };
  const tok = localStorage.getItem(RIDE_TOKEN_KEY);
  if (!tok || q.get('t') !== tok) return later('Link de corrida recusado: copie o endereço novo em Corridas → Registrar sozinho.');
  const rc = rideCard(), app = /99/.test(q.get('app') || '') ? '99' : 'uber', who = /esp|ela|2/.test(norm(q.get('quem') || '')) ? 'esposa' : 'eu';
  const now = Date.now(); // o Atalho pode disparar 2 vezes: mesma corrida em 10 min = repetida
  if (state.entries.some(e => e.ride && e.ride.app === app && Math.abs(e.amount - amount) < 0.01 && e.ride.at && now - Date.parse(e.ride.at) < 10 * 60e3)) return later('Corrida repetida ignorada');
  addRide({ amount, app, who, date: todayStr(), cardId: rc ? rc.id : '', at: new Date(now).toISOString() });
  ui.rideToast = `Corrida ${app === '99' ? '99' : 'Uber'} de ${money(amount)} registrada ✓`;
  setTimeout(() => { if (ui.rideToast) { toast(ui.rideToast); ui.rideToast = null; } }, 600);
}
function addRide(r) {
  const en = { id: r.id || uid(), kind: 'expense', name: r.app === '99' ? '99' : 'Uber', amount: r.amount, date: r.date, category: 'transporte', cardId: r.cardId || null, accountId: null, installments: 1, ...(r.fat != null ? { inMark: r.fat === '1' } : {}), ride: { app: r.app, who: r.who, at: r.at || (state.entries.find(x => x.id === r.id) || { ride: {} }).ride?.at || new Date().toISOString() } };
  const old = state.entries.find(x => x.id === en.id);
  if (old) { // corrida já paga: refaz o ajuste de saldo com o valor novo
    const key = 'e:' + old.id, ev = x => ({ key, kind: 'expense', amount: x.amount, accountId: x.accountId, date: x.date }), was = !!state.paid[key];
    const po = was ? payOpts(key) : null, inc = r.inc || (old.date === en.date && wasIn(key));
    if (was) setPaid(ev(old), false);
    Object.assign(old, en);
    if (was && !old.cardId) setPaid(ev(old), true, { ...po, inc });
  } else {
    en.createdAt65 = Date.now();
    state.entries.push(en);
    if (!en.cardId && en.date <= todayStr()) setPaid({ key: 'e:' + en.id, kind: 'expense', amount: en.amount, accountId: null, date: en.date }, true, { inc: r.inc });
  }
  save();
  return en;
}

// ================= Ações =================
document.addEventListener('click', e => {
  const rs = e.target.closest('[data-rseg]');
  if (rs) { const f = rs.closest('form'); f.querySelectorAll(`[data-rseg="${rs.dataset.rseg}"]`).forEach(b => b.classList.toggle('on', b === rs)); f.elements[rs.dataset.rseg].value = rs.dataset.v; return; }
  const a = e.target.closest('[data-action]'); if (!a) return;
  const ds = a.dataset, act = ds.action;
  const handlers = {
    'menu-accounts': sheetAccounts,
    'menu-import': () => sheetImport(''),
    'menu-ics': () => exportIcs(),
    'photo': pickPhoto,
    'photo-del': () => { if (confirm('Remover a foto do perfil?')) { delete state.profile.photo; save(); render(); } },
    'bill-prev': () => { ui.billYm = ymAdd(ui.billYm, -1); render(); },
    'bill-next': () => { ui.billYm = ymAdd(ui.billYm, 1); render(); },
    'bills-go': () => { ui.billYm = ds.ym; ui.tab = 'bills'; render(); window.scrollTo(0, 0); },
    'bill-new': () => formRecurring({ kind: 'expense', category: 'contas' }),
    'bill-preset': () => formRecurring({ kind: 'expense', name: ds.name, category: ds.cat }),
    'ride-prev': () => { ui.rideYm = ymAdd(ui.rideYm, -1); render(); },
    'ride-next': () => { ui.rideYm = ymAdd(ui.rideYm, 1); render(); },
    'ride-new': () => formRide(),
    'ride-cfg': sheetRideCfg,
    'ride-help': sheetRideHelp,
    'ride-copy': () => { navigator.clipboard && navigator.clipboard.writeText(ds.url).then(() => toast('Endereço copiado'), () => toast('Não deu para copiar')); },
    'ride-queue': openNextPendingRide,
    'ride-open': () => {
      const r = ridesOf(null).find(x => x.id === ds.id);
      if (!r) return;
      if (r.src === 'imp') sheetRideWho(r); else formRide(r);
    },
    'ride-who': () => {
      (state.rideWho ||= {})[ds.id] = ds.v;
      const r = ridesOf(null).find(x => x.id === ds.id); // corrida lançada à mão que casou com esta: acompanha
      if (r && r.man) { const en = state.entries.find(x => x.id === r.man); if (en && en.ride) en.ride.who = ds.v; }
      save();
      if (ds.q) { render(); openNextPendingRide(); return; }
      closeSheet(); render();
    },
    'ride-del': () => { if (confirm('Excluir esta corrida?')) { forgetEntry(ds.id); save(); closeSheet(); render(); } },
  };
  if (handlers[act]) { e.stopImmediatePropagation(); handlers[act](); }
}, true);
document.addEventListener('submit', e => {
  const f = e.target, type = f.dataset && f.dataset.form;
  if (type !== 'ride' && type !== 'ridecfg') return;
  e.preventDefault(); e.stopImmediatePropagation();
  const d = Object.fromEntries(new FormData(f));
  if (type === 'ridecfg') {
    state.rideCfg = { ...(state.rideCfg || {}), cardId: d.cardId || null, partner: (d.partner || '').trim() || 'Esposa' };
    save(); closeSheet(); render(); return toast('Ajustes salvos');
  }
  const amount = posMoney(d.amount, 'o valor da corrida'); if (amount === null) return;
  addRide({ id: d.id || null, amount, app: d.app, who: d.who, date: d.date, cardId: d.cardId, inc: incOf(d), fat: d.fat });
  closeSheet(); render(); toast('Corrida registrada');
}, true);

// ================= Relatório do mês =================
// Só junta números que as outras telas já calculam: Extrato (contaSummary/creditOfMonth), Contas mensais
// (billsOf) e Corridas (rideStats). Categorias = saídas da conta (as do Extrato) + compras das faturas do mês.
function reportData(ym) {
  const s = contaSummary(contaTxOfMonth(ym)), res = round2(s.in - s.out - s.fatura);
  const cats = {};
  for (const t of contaTxOfMonth(ym)) if (!t.own && !(t.type === 'fatura') && t.amount < 0) cats[t.category || 'outros'] = round2((cats[t.category || 'outros'] || 0) - t.amount);
  const credit = creditOfMonth(ym);
  for (const { inv } of credit) for (const x of inv.items) cats[x.e.category || 'outros'] = round2((cats[x.e.category || 'outros'] || 0) + x.p.amount);
  const catList = Object.entries(cats).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const b = billsOf(ym), r = rideStats(ym);
  const cardTot = round2(credit.reduce((t, x) => t + x.inv.total, 0));
  return { s, res, catList, catTot: round2(catList.reduce((t, [, v]) => t + v, 0)), credit, cardTot, bills: b, rides: r,
    empty: !s.in && !s.out && !s.fatura && !catList.length && !b.all.length && !cardTot && !r.list.length };
}
const pctTxt = (cur, prev) => !prev ? '' : state.hidden ? ' · ••%' : ` · ${cur >= prev ? '+' : '−'}${Math.abs((cur - prev) / Math.abs(prev) * 100).toFixed(0)}%`;
// Comparativo: seta pela direção do número; cor pelo que é bom (resultado subir é bom, saída subir é ruim)
function cmpRow(label, cur, prev, upIsGood) {
  const d = round2(cur - prev), good = d === 0 ? null : (d > 0) === upIsGood;
  return `<div class="cmp-row"><div class="row"><span class="grow">${label}</span>
    <b class="${good === null ? '' : good ? 'pos' : 'neg'}">${d === 0 ? 'igual' : `${ic(d > 0 ? 'arrowUp' : 'arrowDown', 'cmp-ic')}${d > 0 ? '+ ' : '- '}${money(Math.abs(d))}`}</b></div>
    <div class="small">${cap(monthLabel(ymAdd(ui.repYm, -1)))}: ${money(prev)}${d === 0 ? '' : pctTxt(cur, prev)}</div></div>`;
}
function viewReport() {
  const ym = ui.repYm || (ui.repYm = ymOf(todayStr()));
  const D = reportData(ym), P = reportData(ymAdd(ym, -1)), accs = hasAccounts();
  const nav = card(`<div class="monthnav month-pill"><button class="icon-btn" data-action="rep-prev" aria-label="Mês anterior">${ic('left')}</button><h2>${monthYear(ym)}</h2><button class="icon-btn" data-action="rep-next" aria-label="Próximo mês">${ic('right')}</button></div>`);
  if (D.empty) return `${pageTitle('Relatório do mês', 'menu')}<div class="wrap report-page">${nav}${card(emptyState('chart', `Nada em ${monthLabel(ym)}`, 'Sem movimentos, contas, faturas ou corridas neste mês. Importe o extrato ou a fatura para o relatório se montar sozinho.', `<button class="btn primary" data-action="import">Importar extrato ou fatura</button>`))}</div>`;
  const max = D.catList.length ? D.catList[0][1] : 0, top = D.catList.slice(0, 6), rest = round2(D.catList.slice(6).reduce((t, [, v]) => t + v, 0));
  const catRow = (icon, name, v) => `<div class="type-row"><span class="ico">${ic(icon)}</span><span class="grow"><span class="row"><span class="grow">${name}</span><b>${money(v)}</b></span>${meterHtml(max > 0 ? Math.max(3, Math.min(100, v / max * 100)) : 0)}</span></div>`;
  const R = D.rides, split = (label, v) => `<div class="kv"><span class="grow">${label}</span><b>${money(v || 0)}</b></div>`;
  return `${pageTitle('Relatório do mês', 'menu')}
  <div class="wrap report-page">${nav}
    <div class="cols"><div>
      ${card(accs && !(D.s.in || D.s.out || D.s.fatura) ? emptyState('list', `Sem movimento na conta em ${monthLabel(ym)}`, 'Importe o extrato do banco para ver entradas, saídas e o resultado do mês.', `<button class="btn outline" data-action="import">Importar extrato</button>`)
        : accs ? `<div class="sum-lbl">Resultado de ${monthLabel(ym)}</div>
        <div class="sum-value ${D.res < 0 ? 'neg' : D.res > 0 ? 'pos' : ''}">${D.res > 0 ? '+ ' : ''}${money(D.res)}</div>
        <div class="kv"><span class="grow">Entradas</span><b class="pos">${money(D.s.in)}</b></div>
        <div class="kv"><span class="grow">Saídas (Pix, débito, boletos…)</span><b>${money(D.s.out)}</b></div>
        <div class="kv"><span class="grow">Pagamento de faturas</span><b>${money(D.s.fatura)}</b></div>
        <div class="sep"></div><div class="card-title">Comparado com ${monthLabel(ymAdd(ym, -1))}</div>
        ${cmpRow('Resultado', D.res, P.res, true)}${cmpRow('Saídas', D.s.out, P.s.out, false)}
        <p class="note">Mesmos números do Extrato (conta corrente, todas as contas).</p>`
        : emptyState('wallet', 'Sem contas cadastradas', 'Cadastre suas contas e importe o extrato para ver entradas, saídas e o resultado do mês.', `<button class="btn outline" data-action="new-acc">Adicionar conta</button>`))}
      ${card(`<div class="card-title">Maiores categorias de saída</div>
        ${top.length ? top.map(([k, v]) => catRow((CATS[k] || CATS.outros).icon, (CATS[k] || CATS.outros).name, v)).join('') + (rest > 0 ? catRow('tag', 'Demais categorias', rest) : '')
          + `<div class="kv mt-2"><span class="grow">Total</span><b>${money(D.catTot)}</b></div><p class="note">Saídas da conta (sem pagamento de faturas) + compras das faturas que vencem no mês.</p>`
          : emptyState('tag', 'Nenhuma saída no mês', 'As saídas da conta e as compras no cartão aparecem aqui por categoria.')}`)}
    </div><div>
      ${card(`<div class="card-title">Contas do mês</div>
        <div class="sum-lbl">Total a pagar</div><div class="sum-value">${money(D.bills.tot)}</div>
        ${billsSummary(D.bills.tot, D.bills.done)}
        <div class="btns"><button class="btn outline" data-action="bills-go" data-ym="${ym}">Ver contas mensais</button></div>`)}
      ${state.cards.length ? card(`<div class="card-title">Cartões</div>
        ${D.credit.map(({ c, inv }) => `<div class="kv rep-kv"><span class="grow">${esc(c.name)}<span class="small">Vence ${shortDate(inv.due)}</span></span><b>${money(inv.total)}</b></div>`).join('')}
        <div class="sep"></div><div class="kv"><span class="grow strong">Faturas do mês</span><b>${money(D.cardTot)}</b></div>`) : ''}
      ${card(`<div class="card-title">Corridas Uber e 99</div>
        ${R.list.length ? `<div class="sum-lbl">${R.list.length} corrida${R.list.length === 1 ? '' : 's'}</div><div class="sum-value">${money(R.tot)}</div>
          ${split(esc(whoLabel('eu')), R.who.eu)}${split(esc(ridePartner()), R.who.esposa)}${R.who[''] ? split('Sem dono definido', R.who['']) : ''}
          <div class="sep"></div>${split('Uber', R.app.uber)}${split('99', R.app['99'])}`
          : emptyState('car', `Nenhuma corrida em ${monthLabel(ym)}`, 'As corridas lançadas e as das faturas importadas aparecem aqui.')}`)}
    </div></div>
    <div class="btns btns-flush report-acts"><button class="btn primary" data-action="rep-copy">${ic('receipt')} Copiar resumo</button><button class="btn outline" data-action="rep-print">Imprimir ou salvar PDF</button></div>
  </div>`;
}
// Texto-resumo (respeita o olho: com valores ocultos, sai com os valores ocultos)
function reportText(ym) {
  const D = reportData(ym), P = reportData(ymAdd(ym, -1)), L = [`Relatório de ${monthYear(ym)} · Planner`];
  if (hasAccounts()) L.push('', `Resultado: ${money(D.res)} (${monthLabel(ymAdd(ym, -1))}: ${money(P.res)})`, `Entradas: ${money(D.s.in)}`, `Saídas: ${money(D.s.out)} (${monthLabel(ymAdd(ym, -1))}: ${money(P.s.out)})`, `Pagamento de faturas: ${money(D.s.fatura)}`);
  if (D.catList.length) L.push('', 'Maiores categorias de saída:', ...D.catList.slice(0, 6).map(([k, v]) => `• ${(CATS[k] || CATS.outros).name}: ${money(v)}`));
  L.push('', `Contas do mês: ${money(D.bills.tot)} · pago ${money(D.bills.done)} · falta ${money(round2(D.bills.tot - D.bills.done))}`);
  if (state.cards.length) L.push('', 'Faturas do mês:', ...D.credit.map(({ c, inv }) => `• ${c.name}: ${money(inv.total)}`), `Total: ${money(D.cardTot)}`);
  if (D.rides.list.length) L.push('', `Corridas: ${D.rides.list.length} · ${money(D.rides.tot)} (${whoLabel('eu')} ${money(D.rides.who.eu || 0)} · ${ridePartner()} ${money(D.rides.who.esposa || 0)} · Uber ${money(D.rides.app.uber || 0)} · 99 ${money(D.rides.app['99'] || 0)})`);
  return L.join('\n');
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-action^="rep-"]'); if (!a) return;
  e.stopImmediatePropagation();
  const act = a.dataset.action;
  if (act === 'rep-prev' || act === 'rep-next') { ui.repYm = ymAdd(ui.repYm, act === 'rep-prev' ? -1 : 1); render(); }
  else if (act === 'rep-copy') { const t = reportText(ui.repYm); navigator.clipboard ? navigator.clipboard.writeText(t).then(() => toast(state.hidden ? 'Resumo copiado (com os valores ocultos)' : 'Resumo copiado'), () => toast('Não deu para copiar')) : toast('Não deu para copiar'); }
  else if (act === 'rep-print') window.print();
}, true);

// ================= Pagamento com forma, banco e data (v47) =================
// Campos novos são opcionais dentro do registro de pagamento (paidAdj): via, pd, card, ent; registros antigos
// continuam válidos e aparecem como "forma e banco não informados".
const VIA = { pix: 'Pix', boleto: 'Boleto', debito: 'Débito', credito: 'Crédito' };
const cardBankGuess = c => { const n = norm(c.name || ''); return /ita[uú]/.test(n) ? 'itau' : /santander|\bsant\b/.test(n) ? 'santander' : /mercado|\bmp\b/.test(n) ? 'mercadopago' : ''; };
function cardsForAcc(accId) {
  const a = state.accounts.find(x => x.id === accId), mine = a ? state.cards.filter(c => cardBankGuess(c) === a.bank) : [];
  return mine.length ? mine : state.cards; // sem como saber o banco pelo nome: mostra todos
}
function payInfo(key) {
  const a = (state.paidAdj || {})[key];
  if (!a || !a.via) return 'Forma e banco não informados · informar';
  const where = a.via === 'credito' ? ((state.cards.find(c => c.id === (a.card || a.lcard)) || {}).name || 'cartão') : accName(a.lacc || a.acc) || 'banco não informado';
  return `${VIA[a.via] || 'Transferência'} · ${esc(tlSafe(where, a.via === 'credito' ? 'cartão' : 'conta'))}${a.pd ? ' · ' + shortDate(a.pd) : ''}`;
}
// O efeito do pagamento já está dentro de um saldo informado/extrato? Então editar só registra a informação.
function payAbsorbed(key) {
  const a = (state.paidAdj || {})[key];
  if (!a || a.lab || a.recon) return true;
  if (a.pending || a.ent) return false;
  if (!a.amt) return true;
  if (!hasAccounts()) return !adjActive(a, state.profile.baseAt);
  const acc = state.accounts.find(c => c.id === a.acc) || state.accounts[0];
  return !adjActive(a, acc.baseAt);
}
function changePay(ev, o) {
  const A = state.paidAdj ||= {}, a = A[ev.key];
  if (payAbsorbed(ev.key)) { // só registra forma/banco/data, sem mexer em saldo nem fatura
    const lab = { via: o.via, lacc: o.via === 'credito' ? null : o.acc || null, lcard: o.via === 'credito' ? o.card : null, pd: o.pd };
    if (a) Object.assign(a, lab); else A[ev.key] = { amt: 0, acc: null, at: Date.now(), lab: 'noadj', ...lab };
    return;
  }
  const old = a && a.ent && state.entries.find(e => e.id === a.ent), card = old && state.cards.find(c => c.id === old.cardId);
  if (card && old.date === o.pd) { const m = fmActive(card.id, invoiceYmFor(card, old.date)); o = { ...o, inMark: m ? !fmIsNew(m, { e: old }) : old.inMark }; } // trocar o banco não muda a fatura conferida
  applyPaid(ev, false); applyPaid(ev, true, o); // desfaz uma vez e refaz com a forma nova
}
// Prévia: roda a mudança numa cópia e compara saldos e faturas (nada é gravado)
function payPreview(ev, o, edit) {
  const accs = hasAccounts() ? state.accounts : null;
  const snap = () => ({ b: accs ? accs.map(a => accBal(a)) : [profBal()], f: state.cards.map(c => { const ym = invoiceYmFor(c, o.pd || todayStr()); return [c, ym, invoice(c, ym).total]; }) });
  const before = snap(), orig = { p: state.paid, a: state.paidAdj, e: state.entries };
  state.paid = { ...orig.p }; state.paidAdj = JSON.parse(JSON.stringify(orig.a || {})); state.entries = orig.e.map(x => ({ ...x }));
  let after;
  try { if (edit) changePay(ev, o); else applyPaid(ev, true, o); after = snap(); } finally { state.paid = orig.p; state.paidAdj = orig.a; state.entries = orig.e; }
  const lines = [];
  before.b.forEach((v, i) => { if (Math.abs(v - after.b[i]) >= 0.005) lines.push(`${accs ? esc(accs[i].name) : 'Saldo'}: ${money(v)} → <b>${money(after.b[i])}</b>`); });
  before.f.forEach(([c, ym, v], i) => { if (Math.abs(v - after.f[i][2]) >= 0.005) lines.push(`Fatura ${esc(c.name)} (${monthLabel(ym)}): ${money(v)} → <b>${money(after.f[i][2])}</b>`); });
  const note = edit && payAbsorbed(ev.key) ? 'Este pagamento já está no saldo informado ou no extrato: a mudança só registra a forma e o banco, sem mexer em saldos ou faturas.'
    : o.via === 'credito' ? 'No crédito o saldo não muda agora: o valor entra na fatura e sai do saldo uma vez, quando a fatura for paga.'
    : (o.pd || ev.date) > todayStr() ? `O valor sai do saldo em ${shortDate(o.pd || ev.date)}.` : '';
  return `${lines.length ? `<div class="pay-prev">${lines.map(l => `<div class="small">${l}</div>`).join('')}</div>` : '<p class="small">Nenhum saldo nem fatura muda.</p>'}${note ? `<p class="note">${note}</p>` : ''}`;
}
function sheetPay(ev, edit = false) {
  const cur = edit ? ((state.paidAdj || {})[ev.key] || {}) : {};
  const t = todayStr(), pd = cur.pd || (ev.date && ev.date > t ? ev.date : t);
  const acc = cur.lacc || cur.acc || ev.accountId || '', via = cur.via || '';
  const vias = Object.entries(VIA).filter(([k]) => k !== 'credito' || (ev.type !== 'card' && state.cards.length));
  openSheet(`${sheetHead(edit ? 'Forma de pagamento' : 'Marcar como pago')}
  <form data-form="pay" id="pay-form"><input type="hidden" name="key" value="${esc(ev.key)}"><input type="hidden" name="edit" value="${edit ? 1 : ''}">
    <p class="sheet-hint"><b>${esc(ev.name)}</b> · ${money(ev.amount)}</p>
    ${field('Forma de pagamento', `<select name="via" required><option value="">Escolha</option>${vias.map(([k, v]) => `<option value="${k}" ${k === via ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
    ${hasAccounts() ? field('Banco', `<select name="acc" required>${acc ? '' : '<option value="">Escolha</option>'}${state.accounts.map(a => `<option value="${a.id}" ${a.id === acc ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`) : ''}
    <div id="pay-card" ${via === 'credito' ? '' : 'hidden'}>${field('Cartão', `<select name="card"></select>`)}</div>
    ${field('Data do pagamento', `<input type="date" name="pd" value="${pd}" required>`)}
    <div id="pay-prev" class="mt-2"></div>
    <div class="btns"><button class="btn primary block">${edit ? 'Salvar' : 'Confirmar pagamento'}</button></div>
  </form>`);
  fillPayCards(cur.card || cur.lcard); paintPayPrev();
}
function payFormOpts(f) {
  const d = Object.fromEntries(new FormData(f));
  return { d, o: { via: d.via, acc: d.acc || null, pd: d.pd || todayStr(), card: d.via === 'credito' ? d.card || null : null, inc: incOf(d), inMark: d.fat === '1' } };
}
function fillPayCards(sel) {
  const f = $('#pay-form'); if (!f) return;
  const s = f.querySelector('[name=card]'), keep = sel || s.value, list = cardsForAcc(f.querySelector('[name=acc]')?.value);
  s.innerHTML = list.map(c => `<option value="${c.id}" ${c.id === keep ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}
function paintPayPrev() {
  const f = $('#pay-form'), box = $('#pay-prev'); if (!f || !box) return;
  const { d, o } = payFormOpts(f), ev = findEv(d.key);
  $('#pay-card').hidden = o.via !== 'credito';
  box.innerHTML = ev && o.via ? payPreview(ev, o, !!d.edit) : '';
}
document.addEventListener('change', e => {
  if (e.target.closest('#pay-form')) { if (e.target.name === 'acc') fillPayCards(); paintPayPrev(); }
  if (e.target.closest('#wd-form')) paintWdPrev();
});
document.addEventListener('input', e => { if (e.target.closest('#wd-form')) paintWdPrev(); });

// ================= Mercado Pago: conta de trabalho e retiradas de salário (v47) =================
// Retirada = transferência real MP → Itaú/Santander que o Igor fez no app do banco; o planner só registra.
// Um registro por retirada no paidAdj: "w:<id>" (sai do MP, com o valor retirado e a divisão) e
// "w:<id>:<conta>" (entra em cada destino). Soma zero no total: não é receita nem despesa.
const mpAccs = () => state.accounts.filter(a => a.bank === 'mercadopago');
function withdrawals() {
  const A = state.paidAdj || {};
  return Object.entries(A).filter(([k, x]) => /^w:[^:]+$/.test(k) && x && x.wd).map(([k, x]) => ({ id: k.slice(2), from: x.acc, date: x.wd.date, total: x.wd.total, to: x.wd.to, amount: -x.amt }))
    .sort((a, b) => b.date.localeCompare(a.date));
}
function delWithdrawal(id) { const A = state.paidAdj || {}; for (const k of Object.keys(A)) if (k === 'w:' + id || k.startsWith('w:' + id + ':')) delete A[k]; }
function putWithdrawal(id, from, date, total, to, inc = {}) {
  const A = state.paidAdj ||= {}, keep = {}; // editar sem mudar a data: o que já estava no saldo continua
  if (A['w:' + id] && A['w:' + id].wd.date === date) for (const k in A) if ((k === 'w:' + id || k.startsWith('w:' + id + ':')) && wasIn(k)) keep[A[k].acc] = true;
  delWithdrawal(id); // editar = desfaz a retirada inteira e grava de novo
  const when = acc => date > todayStr() ? { on: date, pending: true } : { at: atFor(acc, date, keep[acc] || inc['inc_' + acc] === '1') };
  const sum = round2(Object.values(to).reduce((s, v) => s + v, 0));
  A['w:' + id] = { amt: -sum, acc: from, ...when(from), wd: { date, total, to } };
  for (const [acc, v] of Object.entries(to)) A[`w:${id}:${acc}`] = { amt: v, acc, ...when(acc), of: id };
}
// Rendimento (v56): o indicador vem só dos marcos confirmados; a linha do extrato é evidência e não é trabalho.
const isYieldTx = t => t.type === 'rendimento' || t.category === 'rendimento';
const yieldMarks = () => { const ids = new Set(mpAccs().map(a => a.id)); return mkList().filter(m => ids.has(m.acc) && m.mk.yield56); };
const yieldLive = m => !m.mk.undoAt && !m.mk.yield56.revokedAt;
const yieldMonth = ym => yieldMarks().filter(m => yieldLive(m) && ymOf(m.mk.yield56.date) === ym).reduce((s, m) => s + m.mk.yield56.cents, 0) / 100;
// ----- v68: "Retirado" concilia retirada e extrato um para um. Só lê: saldo, renda e tx.matched não mudam -----
const c68 = v => Math.round(v * 100);
const mw68Stamp = (t, w) => hashStr(JSON.stringify([t.accountId, t.date, c68(t.amount), w && [w.from, w.date, c68(w.amount), Object.entries(w.to || {}).map(([a, v]) => [a, c68(v)]).sort()]]));
function mpOut() {
  const ids = new Set(mpAccs().map(a => a.id)), A = state.paidAdj || {}, out = {}, legs = [], broken = [], pairs = [], solo = [], pending = [];
  const add = (date, cents) => { out[ymOf(date)] = (out[ymOf(date)] || 0) + cents; };
  const ws = withdrawals().filter(w => ids.has(w.from));
  for (const w of ws) {
    add(w.date, c68(w.amount));
    const parts = Object.entries(w.to || {}).filter(([, v]) => c68(v) > 0);
    if (!parts.length || parts.reduce((s, [, v]) => s + c68(v), 0) !== c68(w.amount)) broken.push(w); // divisão incompleta: não inventa parcela
    else if (parts.length > 1) for (const [dest, v] of parts) legs.push({ w, dest, c: c68(v) });
    legs.push({ w, dest: null, c: c68(w.amount) }); // a linha do total ocupa a retirada inteira
  }
  const cand = t => legs.filter(x => x.w.from === t.accountId && x.c === -c68(t.amount) && Math.abs(toDate(x.w.date) - toDate(t.date)) <= 3 * 864e5);
  const lines = state.tx.filter(t => ids.has(t.accountId) && t.own && t.amount < 0).sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
  const picked = [], open = [];
  for (const t of lines) {
    const d = (A['mw68:' + t.id] || {}).mw68;
    if (d && d.action === 'other' && d.stamp === mw68Stamp(t)) { add(t.date, -c68(t.amount)); solo.push({ t, decided: true }); continue; }
    const leg = d && d.action !== 'other' && cand(t).find(x => x.w.id === d.wdId && x.dest === d.dest && d.stamp === mw68Stamp(t, x.w));
    if (leg) picked.push({ t, leg }); else open.push(t);
  }
  // duas decisões incompatíveis (dois aparelhos) não valem em dobro: as duas voltam para revisão
  const clash = (a, b) => a.leg === b.leg || (a.leg.w.id === b.leg.w.id && (a.leg.dest === null || b.leg.dest === null));
  const taken = new Set(), full = new Set(), partial = new Set();
  for (const p of picked) {
    if (picked.some(o => o !== p && clash(o, p))) { open.push(p.t); continue; }
    taken.add(p.leg); (p.leg.dest === null ? full : partial).add(p.leg.w.id);
    pairs.push({ t: p.t, w: p.leg.w, dest: p.leg.dest, explicit: true });
  }
  const free = x => !taken.has(x) && !full.has(x.w.id) && (x.dest !== null || !partial.has(x.w.id));
  let groups = [];
  for (const t of open) {
    const cs = cand(t).filter(free);
    if (!cs.length) { add(t.date, -c68(t.amount)); solo.push({ t }); continue; }
    const g = { ts: [t], cs: new Set(cs), ids: new Set(cs.map(x => x.w.id)) };
    for (const o of groups.filter(o => [...g.ids].some(id => o.ids.has(id)))) {
      o.ts.forEach(x => g.ts.push(x)); o.cs.forEach(x => g.cs.add(x)); o.ids.forEach(x => g.ids.add(x)); groups = groups.filter(y => y !== o);
    }
    groups.push(g);
  }
  for (const g of groups) {
    const cs = [...g.cs], w = cs[0].w, need = {};
    for (const t of g.ts) need[-c68(t.amount)] = (need[-c68(t.amount)] || 0) + 1;
    const split = cs.some(x => x.dest !== null), whole = split && need[c68(w.amount)], some = Object.keys(need).some(v => +v !== c68(w.amount));
    if (g.ids.size === 1 && !(whole && some) && Object.entries(need).every(([v, n]) => cs.filter(x => x.c === +v).length >= n)) {
      for (const t of g.ts) { const same = cs.filter(x => x.c === -c68(t.amount)); pairs.push({ t, w, dest: same.length === 1 ? same[0].dest : undefined }); }
    } else pending.push({ key: [...g.ids].sort().join('+'), txs: g.ts, legs: cs, months: [...new Set([...g.ts.map(t => ymOf(t.date)), ...cs.map(x => ymOf(x.w.date))])] });
  }
  return { out, pairs, solo, pending, broken, covered: new Set(pairs.map(p => p.t.id)) };
}
// decisão do indicador: registro próprio, valor 0 (não mexe em saldo). Sem ação = apaga a decisão.
function mw68Set(txId, action, wdId = null, dest = null) {
  const A = state.paidAdj ||= {}, t = state.tx.find(x => x.id === txId), w = wdId ? withdrawals().find(x => x.id === wdId) : null;
  if (!t || (wdId && !w)) return false;
  if (!action) delete A['mw68:' + txId];
  else A['mw68:' + txId] = { amt: 0, acc: null, at: 0, mw68: { v: 1, txId, action, wdId, dest, stamp: mw68Stamp(t, w), ts: Date.now() } };
  return true;
}
function mpMonth(ym) {
  const ids = new Set(mpAccs().map(a => a.id));
  let work = 0;
  for (const t of state.tx) if (ids.has(t.accountId) && ymOf(t.date) === ym && t.amount > 0 && !t.own && !isYieldTx(t)) work += t.amount; // extrato: entradas, sem transferências entre suas contas
  for (const e of eventsOf(ym)) if (e.kind === 'income' && e.paid && ids.has(e.accountId) && !state.tx.some(t => t.matched === e.key) && !workDupTx(e)) work += e.amount; // receitas recebidas nessa conta (não conciliadas; com provável par no extrato, conta só o extrato)
  const p = mpOut(), wds = withdrawals().filter(w => ids.has(w.from) && ymOf(w.date) === ym);
  const check = p.pending.some(g => g.months.includes(ym)) || p.broken.some(w => ymOf(w.date) === ym);
  return { work: round2(work), out: (p.out[ym] || 0) / 100, check, yld: yieldMonth(ym), wds };
}
const mw68Label = (m, when) => m.check ? 'Retirado provisório · há transferências para conferir' : `Retirado ${when}`;
function mpCardHtml() {
  const mps = mpAccs(); if (!mps.length) return '';
  const ym = ymOf(todayStr()), m = mpMonth(ym);
  return card(`<div class="card-head">${bankDot('mercadopago')}<span class="grow strong">Mercado Pago · trabalho</span></div>
    ${mps.map(a => `<div class="kv"><span class="grow">Saldo${mps.length > 1 ? ' · ' + esc(a.name) : ''}</span><b>${a.noBase ? `<button class="more" data-action="edit-acc" data-id="${a.id}">Saldo não informado · informar</button>` : money(accBal(a))}</b></div>`).join('')}
    ${workDups().length ? `<button class="alert-strip warn mt-2" data-action="wk-dups">${ic('warn')}<span class="grow"><b>${workDups().length} entrada${workDups().length > 1 ? 's' : ''}</b> pode${workDups().length > 1 ? 'm' : ''} estar também no extrato · revisar</span>${ic('right', 'chev')}</button>` : ''}
    ${linkRow('', `Entradas de trabalho em ${monthLabel(ym)}`, money(m.work), 'wk-list')}
    ${linkRow('', mw68Label(m, `em ${monthLabel(ym)}`), money(m.out), 'wd-list')}
    ${linkRow('', `Rendimentos em ${monthLabel(ym)}`, money(m.yld), 'yl-list')}
    <div class="btns"><button class="btn primary" data-action="wk-new">+ Entrada</button><button class="btn outline" data-action="wd-new">Registrar retirada</button></div>
    ${typeof f66Row === 'function' ? f66Row() : ''}`);
}
function sheetYields(ym) {
  ym = ym || ymOf(todayStr());
  const rows = yieldMarks().filter(m => ymOf(m.mk.yield56.date) === ym);
  openSheet(`${sheetHead('Rendimentos')}
    <p class="sheet-hint">Diferenças que você classificou como rendimento na conferência de saldo. Não contam como trabalho.</p>
    ${card(`<div class="monthnav month-pill"><button class="icon-btn" data-action="yl-ym" data-ym="${ymAdd(ym, -1)}" aria-label="Mês anterior">${ic('left')}</button><h2>${monthYear(ym)}</h2><button class="icon-btn" data-action="yl-ym" data-ym="${ymAdd(ym, 1)}" aria-label="Próximo mês">${ic('right')}</button></div>`)}
    <div class="kv"><span class="grow">Total do mês</span><b class="pos">${money(yieldMonth(ym))}</b></div>
    ${rows.length ? rows.map(m => { const a = state.accounts.find(x => x.id === m.acc); return card(`<div class="kv"><span class="grow">${shortDate(m.mk.yield56.date)} · ${esc(a.name)}</span><b class="pos">+ ${money(m.mk.yield56.cents / 100)}</b></div>
      <p class="note mt-0">Saldo ${money(m.mk.calc)} → ${money(m.mk.bal)}${m.mk.undoAt ? ' · <span class="badge">desfeito</span>' : m.mk.yield56.revokedAt ? ' · <span class="badge">não é mais rendimento</span>' : ''}</p>
      ${yieldLive(m) ? `<button type="button" class="btn outline block mt-2" data-action="yl-revoke" data-id="${m.id}">Não é rendimento</button>` : ''}
      ${(mkCurrent(a) || {}).id === m.id ? `<button type="button" class="btn outline block mt-2" data-action="mk-undo" data-id="${m.id}">Desfazer esta conferência</button>` : ''}`); }).join('')
      : emptyState('wallet', `Nenhum rendimento em ${monthLabel(ym)}`, 'Ao conferir o saldo do Mercado Pago, escolha "Rendimento do Mercado Pago".', '<button class="btn primary" data-action="mk-list">Conferir saldo</button>')}`);
}
function yieldRevoke(id) { // tira só a classificação: saldo e conferência ficam
  const m = yieldMarks().find(x => x.id === id); if (!m || !yieldLive(m)) return false;
  state.paidAdj['m:' + id] = { amt: 0, acc: m.acc, at: m.at, mk: { ...m.mk, yield56: { ...m.mk.yield56, revokedAt: Date.now() } } };
  return true;
}
function sheetWdList(ym) {
  ym = ym || ui.wdYm || ymOf(todayStr()); ui.wdYm = ym;
  const p = mpOut(), m = mpMonth(ym), br = d => shortDate(d);
  const who = id => state.hidden ? `Conta ${state.accounts.findIndex(a => a.id === id) + 1}` : esc(accName(id) || 'conta');
  const dest = w => Object.entries(w.to || {}).map(([a, v]) => `${who(a)} ${money(v)}`).join(' · ');
  const line = t => `${br(t.date)} · ${money(Math.abs(t.amount))}${state.hidden ? '' : ` · ${esc(ibText(t.name || t.label || 'Transferência'))}`}`;
  const btn = (label, t, action, w = '', d = '') => `<button type="button" class="btn outline block mt-2" data-action="mw68" data-tx="${esc(t.id)}" data-do="${action}" data-wd="${esc(w)}" data-dest="${esc(d || '')}">${label}</button>`;
  const inM = d => ymOf(d) === ym;
  const pend = p.pending.filter(g => g.months.includes(ym)).map(g => card(`<p class="strong mt-0">Para conferir</p>
    <p class="note mt-0">${[...new Set(g.legs.map(x => x.w))].map(w => `Retirada de ${br(w.date)} · ${money(w.amount)} (${dest(w)})`).join('<br>')}</p>
    ${g.txs.map(t => `<p class="strong">Extrato: ${line(t)}</p>${g.legs.filter(x => x.c === -c68(t.amount) && x.w.from === t.accountId).map(x => x.dest === null
      ? btn(`É a retirada de ${br(x.w.date)} inteira`, t, 'full', x.w.id) : btn(`Faz parte da retirada de ${br(x.w.date)} (${who(x.dest)})`, t, 'part', x.w.id, x.dest)).join('')}${btn('É outra transferência', t, 'other')}`).join('')}
    <p class="note">Sem resposta, estas linhas ficam fora do total até você decidir.</p>`)).join('');
  const linked = p.pairs.filter(x => inM(x.t.date) || inM(x.w.date));
  const only = p.solo.filter(x => inM(x.t.date));
  openSheet(`${sheetHead('Retiradas de salário')}
    <p class="sheet-hint">Transferências do Mercado Pago para suas contas pessoais. Não contam como receita nem despesa: o total das suas contas não muda.</p>
    ${card(`<div class="monthnav month-pill"><button type="button" class="icon-btn" data-action="wd-ym" data-ym="${ymAdd(ym, -1)}" aria-label="Mês anterior">${ic('left')}</button><h2>${monthYear(ym)}</h2><button type="button" class="icon-btn" data-action="wd-ym" data-ym="${ymAdd(ym, 1)}" aria-label="Próximo mês">${ic('right')}</button></div>`)}
    <div class="kv" role="status"><span class="grow">${mw68Label(m, 'no mês')}</span><b>${money(m.out)}</b></div>
    ${p.broken.filter(w => inM(w.date)).map(w => `<p class="alert-strip warn">Confira a divisão desta retirada (${br(w.date)}).</p>`).join('')}
    ${pend}
    ${m.wds.length ? m.wds.map(w => `<button type="button" class="item" data-action="wd-edit" data-id="${w.id}"><div class="ic">${ic('repeat')}</div>
      <div class="grow"><div class="t">${br(w.date)} · ${money(w.amount)}</div><div class="s">${dest(w)}${w.total > w.amount + 0.005 ? ` · ${money(round2(w.total - w.amount))} ficou no Mercado Pago` : ''}</div></div>${ic('right', 'chev')}</button>`).join('')
      : emptyState('repeat', `Nenhuma retirada registrada em ${monthLabel(ym)}`, 'Quando transferir do Mercado Pago para o Itaú ou o Santander, registre aqui.', '<button class="btn primary" data-action="wd-new">Registrar retirada</button>')}
    ${linked.length ? `<p class="strong">Já na retirada (não somam de novo)</p>${linked.map(x => card(`<p class="mt-0">Extrato: ${line(x.t)}<br><span class="note">Retirada de ${br(x.w.date)}${x.dest ? ` · parte de ${who(x.dest)}` : ''} · ${x.explicit ? 'você ligou' : 'correspondência provável'}</span></p>${x.explicit ? btn('Desfazer esta ligação', x.t, '') : btn('É outra transferência', x.t, 'other')}`)).join('')}` : ''}
    ${only.length ? `<p class="strong">Só no extrato (somam no total)</p>${only.map(x => card(`<p class="mt-0">${line(x.t)}</p>${x.decided ? btn('Rever esta decisão', x.t, '') : ''}`)).join('')}` : ''}`);
}
// mostra o efeito por mês antes de gravar
function mw68Choose(d) {
  const orig = state.paidAdj, before = mpOut().out;
  state.paidAdj = JSON.parse(JSON.stringify(orig || {}));
  let after = null; try { if (mw68Set(d.tx, d.do, d.wd || null, d.dest || null)) after = mpOut().out; } finally { state.paidAdj = orig; }
  if (!after) return toast('Os dados mudaram: confira de novo');
  const diff = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => (before[k] || 0) !== (after[k] || 0)).sort();
  if (!confirm(state.hidden ? 'Confirmar esta escolha? O saldo não muda.' : `${diff.map(k => `Retirado em ${monthLabel(k)}: ${money((before[k] || 0) / 100)} → ${money((after[k] || 0) / 100)}`).join('\n') || 'O total não muda.'}\n\nO saldo não muda. Confirmar?`)) return;
  mw68Set(d.tx, d.do, d.wd || null, d.dest || null); save(); render(); sheetWdList(); toast('Anotado. O saldo não mudou.');
}
function sheetWd(id) {
  if (!id && typeof seen68 === 'function') ui.wdSeen = seen68();
  const w = id && withdrawals().find(x => x.id === id), mps = mpAccs(), dests = state.accounts.filter(a => a.bank !== 'mercadopago');
  if (!mps.length) return toast('Cadastre a conta Mercado Pago primeiro');
  if (!dests.length) return toast('Cadastre a conta Itaú ou Santander primeiro');
  openSheet(`${sheetHead(w ? 'Editar retirada' : 'Retirada de salário')}
  <form data-form="wd" id="wd-form"><input type="hidden" name="id" value="${w ? w.id : ''}">
    <p class="sheet-hint">Registre a transferência que você fez no app do banco. Pode dividir entre as contas; o que não for distribuído fica no Mercado Pago.</p>
    ${!w && typeof f66Row === 'function' ? f66Row() : ''}
    ${!w && typeof sync68 === 'function' && !sync68() ? '<p class="note">Sem sincronização: o Planner não confere se a retirada foi registrada em outro aparelho.</p>' : ''}
    ${mps.length > 1 ? field('Sai de', `<select name="from">${mps.map(a => `<option value="${a.id}" ${w && w.from === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`) : `<input type="hidden" name="from" value="${mps[0].id}">`}
    <div class="fields2">
      ${field('Valor da retirada', `<input name="total" inputmode="decimal" placeholder="0,00" value="${w ? fmtInput(w.total) : ''}" required>`, 'money')}
      ${field('Data', `<input name="date" type="date" value="${w ? w.date : todayStr()}" required>`)}
    </div>
    ${dests.map(a => field(`Para ${esc(a.name)}`, `<input name="to_${a.id}" inputmode="decimal" placeholder="0,00" value="${w && w.to[a.id] ? fmtInput(w.to[a.id]) : ''}">`, 'money')).join('')}
    <div id="wd-prev" class="mt-2"></div>
    <div class="btns">${w ? `<button type="button" class="btn danger" data-action="wd-del" data-id="${w.id}">Desfazer retirada</button>` : ''}<button class="btn primary">${w ? 'Salvar' : 'Registrar'}</button></div>
  </form>`);
  paintWdPrev();
}
function wdRead(f) {
  const d = Object.fromEntries(new FormData(f)), to = {};
  for (const [k, v] of Object.entries(d)) if (k.startsWith('to_') && parseMoney(v) > 0) to[k.slice(3)] = parseMoney(v);
  const total = parseMoney(d.total), sum = round2(Object.values(to).reduce((s, v) => s + v, 0));
  const err = !(total > 0) ? 'Informe o valor da retirada.' : !sum ? 'Informe quanto foi para cada conta.' : sum > total + 0.005 ? `A divisão (${money(sum)}) passa do valor retirado (${money(total)}).` : '';
  return { d, to, total, sum, err };
}
function paintWdPrev() {
  const f = $('#wd-form'), box = $('#wd-prev'); if (!f || !box) return;
  const r = wdRead(f);
  if (r.err) { box.innerHTML = r.sum || r.total ? `<p class="small neg">${r.err}</p>` : ''; return; }
  const orig = state.paidAdj, accs = state.accounts, before = accs.map(a => accBal(a));
  state.paidAdj = JSON.parse(JSON.stringify(orig || {}));
  let after; try { putWithdrawal(r.d.id || '_prev', r.d.from, r.d.date > todayStr() ? todayStr() : r.d.date, r.total, r.to, r.d); after = accs.map(a => accBal(a)); } finally { state.paidAdj = orig; }
  const lines = accs.map((a, i) => Math.abs(before[i] - after[i]) >= 0.005 ? `<div class="small">${esc(a.name)}: ${a.noBase ? 'não informado' : `${money(before[i])} → <b>${money(after[i])}</b>`}</div>` : '').join('');
  box.innerHTML = `<div class="pay-prev">${lines}<div class="small">Total das suas contas: ${money(round2(before.reduce((s, v) => s + v, 0)))} (não muda)</div></div>
    ${r.total - r.sum >= 0.005 ? `<p class="note">${money(round2(r.total - r.sum))} não distribuído fica no Mercado Pago.</p>` : ''}`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const a = b.dataset.action;
  if (a === 'pay-edit') { const ev = findEv(b.dataset.key); if (ev) sheetPay(ev, true); }
  else if (a === 'wd-new') sheetWd();
  else if (a === 'wd-list') sheetWdList(b.dataset.ym || ymOf(todayStr()));
  else if (a === 'wd-ym') sheetWdList(b.dataset.ym);
  else if (a === 'mw68') mw68Choose(b.dataset);
  else if (a === 'wd-edit') sheetWd(b.dataset.id);
  else if (a === 'wd-del') { if (confirm('Desfazer esta retirada? Os saldos voltam ao que eram antes dela.')) { const seen = mpOut().pairs.some(x => x.w.id === b.dataset.id); delWithdrawal(b.dataset.id); save(); closeSheet(); render(); toast(seen ? 'A retirada foi desfeita no Planner. A transferência continua no extrato.' : 'Retirada desfeita'); } }
});
document.addEventListener('submit', e => {
  const f = e.target, type = f.dataset && f.dataset.form;
  if (type !== 'pay' && type !== 'wd') return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (type === 'pay') {
    const { d, o } = payFormOpts(f), ev = findEv(d.key); if (!ev) return;
    if (!o.via) return toast('Escolha a forma de pagamento');
    if (o.via === 'credito' && !state.cards.some(c => c.id === o.card)) return toast('Escolha o cartão');
    if (d.edit) changePay(ev, o); else if (!ev.paid) applyPaid(ev, true, o);
    save(); closeSheet(); render(); return toast(d.edit ? 'Pagamento atualizado' : o.via === 'credito' ? 'Pago no crédito ✓ (entra na fatura)' : 'Pago ✓');
  }
  if (f.elements.f66) return f66Submit(f); // v66: veio do fechamento, que confere e grava uma vez só
  const r = wdRead(f); if (r.err) return toast(r.err);
  const id = r.d.id || (typeof id68 === 'function' ? id68() : uid());
  const put = () => putWithdrawal(id, r.d.from, r.d.date || todayStr(), r.total, r.to, r.d);
  const done = () => { closeSheet(); render(); toast(r.d.id ? 'Retirada atualizada' : 'Retirada registrada'); };
  if (r.d.id || typeof confirm68 !== 'function') { put(); save(); return done(); } // editar: como sempre
  confirm68({ id, seen: ui.wdSeen, build: put, local: () => { put(); save(); return true; }, done, review: () => { ui.wdSeen = seen68(); } });
});

// ================= Mercado Pago: entradas de trabalho (v48) =================
// Entrada = receita (entry kind income) na conta Mercado Pago, já recebida, com work: { via, note, ext }.
// Reaproveita o pagamento de sempre (paidAdj): soma no saldo MP e no total uma vez; desfazer devolve uma vez.
// Vincular a um lançamento do extrato = conciliação (tx.matched + paidAdj recon, valor 0): o extrato já tem o dinheiro.
const WK_VIA = { pix: 'Pix', transferencia: 'Transferência', cartao: 'Cartão', outros: 'Outros' };
const near = (a, b, d) => Math.abs(toDate(a) - toDate(b)) <= d * 864e5;
const mpIds = () => new Set(mpAccs().map(a => a.id));
// Provável par no extrato (mesmo valor, até 3 dias), ainda não vinculado nem marcado como diferente
function workDupTx(e) {
  const en = e.type === 'entry' ? state.entries.find(x => x.id === e.ref) : e.kind ? e : null;
  if (!en || !en.work || ((state.paidAdj || {})['e:' + en.id] || {}).recon) return null;
  const ids = mpIds(), no = en.work.notDup || [];
  return state.tx.find(t => ids.has(t.accountId) && !t.matched && t.amount > 0 && !t.own && !isYieldTx(t) && Math.abs(t.amount - en.amount) < 0.01 && near(t.date, en.date, 3) && !no.includes(t.id)) || null;
}
const workDups = () => state.entries.filter(e => e.work && state.paid['e:' + e.id] && workDupTx(e)).map(e => [e, workDupTx(e)]);
function linkTx(en, t) { // o extrato já contém esse dinheiro: a entrada deixa de mexer no saldo
  const key = 'e:' + en.id;
  delete (state.paidAdj || {})[key];
  t.matched = key; state.paid[key] = true; (state.paidAdj ||= {})[key] = { amt: 0, acc: t.accountId, recon: true };
}
// Importação futura: id da operação igual = mesma entrada (confirmado) → vincula sozinho
function linkWorkTx(txs) {
  let n = 0;
  for (const t of txs) {
    if (!t.ext || t.matched || t.amount <= 0) continue;
    const en = state.entries.find(e => e.work && e.work.ext && e.work.ext === t.ext);
    if (en) { linkTx(en, t); n++; }
  }
  return n;
}
function workCandidates(d, selfId) { // coincidências prováveis para avisar antes de salvar
  const ids = mpIds(), out = [];
  for (const t of state.tx) if (ids.has(t.accountId) && !t.matched && t.amount > 0 && !t.own && Math.abs(t.amount - d.amount) < 0.01 && near(t.date, d.date, 3)) out.push({ kind: 'tx', id: t.id, txt: `Extrato · ${shortDate(t.date)} · ${esc(t.name)}`, amount: t.amount });
  for (const m of new Set([ymOf(d.date), ymOf(addDaysStr(d.date, -3)), ymOf(addDaysStr(d.date, 3))]))
    for (const e of eventsOf(m)) if (e.kind === 'income' && ids.has(e.accountId) && e.ref !== selfId && Math.abs(e.amount - d.amount) < 0.01 && near(e.date, d.date, 3) && !state.tx.some(t => t.matched === e.key))
      out.push({ kind: 'ev', id: e.key, txt: `Receita · ${shortDate(e.date)} · ${esc(e.name)}${e.paid ? ' (recebida)' : ''}`, amount: e.amount });
  return out;
}
function addDaysStr(s, n) { const d = toDate(s); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function extTaken(ext, selfId) {
  if (!ext) return '';
  if (state.entries.some(e => e.id !== selfId && e.work && e.work.ext === ext)) return 'uma entrada já registrada';
  if (state.tx.some(t => t.ext === ext && t.matched !== 'e:' + selfId)) return 'um lançamento do extrato importado';
  return '';
}
function sheetWork(id) {
  const en = id && state.entries.find(e => e.id === id), w = (en && en.work) || {}, mps = mpAccs();
  if (!mps.length) return toast('Cadastre a conta Mercado Pago primeiro');
  ui.wkPending = null;
  openSheet(`${sheetHead(en ? 'Editar entrada' : 'Entrada de trabalho')}
  <form data-form="wk" id="wk-form"><input type="hidden" name="id" value="${en ? en.id : ''}"><input type="hidden" name="other" value="">
    ${mps.length > 1 ? field('Conta', `<select name="acc">${mps.map(a => `<option value="${a.id}" ${en && en.accountId === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`) : `<input type="hidden" name="acc" value="${mps[0].id}">`}
    <div class="fields2">
      ${field('Valor', `<input name="amount" inputmode="decimal" placeholder="0,00" value="${en ? fmtInput(en.amount) : ''}" required>`, 'money')}
      ${field('Data', `<input name="date" type="date" value="${en ? en.date : todayStr()}" required>`)}
    </div>
    ${field('Cliente ou origem', `<input name="client" placeholder="Ex.: Loja Centro" value="${esc(en ? en.name : '')}" required>`)}
    ${field('Forma de recebimento', `<select name="via">${Object.entries(WK_VIA).map(([k, v]) => `<option value="${k}" ${k === (w.via || 'pix') ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
    ${field('Identificador (opcional)', `<input name="ext" placeholder="ID da operação no Mercado Pago" value="${esc(w.ext || '')}">`)}
    ${field('Observação (opcional)', `<input name="note" value="${esc(w.note || '')}">`)}
    <div id="wk-dup"></div>
    <div class="btns">${en ? `<button type="button" class="btn danger" data-action="wk-del" data-id="${en.id}">Desfazer entrada</button>` : ''}<button class="btn primary">${en ? 'Salvar' : 'Registrar entrada'}</button></div>
  </form>`);
}
function wkRead(f) {
  const d = Object.fromEntries(new FormData(f));
  return { id: d.id, acc: d.acc, amount: parseMoney(d.amount), date: d.date || todayStr(), name: (d.client || '').trim(), via: d.via, ext: (d.ext || '').trim(), note: (d.note || '').trim(), other: d.other, inc: incOf(d) };
}
function saveWork(d, link) {
  const old = d.id && state.entries.find(e => e.id === d.id);
  const work = { via: d.via, ...(d.note ? { note: d.note } : {}), ...(d.ext ? { ext: d.ext } : {}), ...(old && old.work && old.work.notDup ? { notDup: old.work.notDup } : {}) };
  if (link && link.kind === 'ev') { // é a mesma receita já registrada: completa ela, sem criar outra
    const ev = findEv(link.id); if (!ev) return;
    if (ev.type === 'entry') state.entries.find(e => e.id === ev.ref).work = work;
    if (!ev.paid) setPaid(ev, true, { pd: d.date, inc: d.inc });
    if (old) forgetWork(old.id);
    return;
  }
  let en = old;
  if (old) { // editar: desfaz o efeito uma vez e refaz com os dados novos
    const key = 'e:' + old.id, adj = (state.paidAdj || {})[key], recon = adj && adj.recon;
    const inc = d.inc || (old.date === d.date && wasIn(key));
    if (!recon) setPaid({ key, kind: 'income', amount: old.amount, accountId: old.accountId, date: old.date }, false);
    Object.assign(old, { name: d.name, amount: d.amount, date: d.date, accountId: d.acc, work });
    if (!recon) setPaid({ key, kind: 'income', amount: old.amount, accountId: old.accountId, date: old.date }, true, { inc });
  } else {
    en = { id: uid(), kind: 'income', name: d.name, amount: d.amount, date: d.date, category: 'salario', accountId: d.acc, work, createdAt65: Date.now() };
    state.entries.push(en);
    if (link && link.kind === 'tx') { const t = state.tx.find(x => x.id === link.id); if (t) linkTx(en, t); }
    else setPaid({ key: 'e:' + en.id, kind: 'income', amount: en.amount, accountId: en.accountId, date: en.date }, true, { inc: d.inc });
  }
  if (d.other && en.work) { // confirmado como outro pagamento: não perguntar de novo sobre esses
    const c = workCandidates(d, en.id).filter(x => x.kind === 'tx').map(x => x.id);
    if (c.length) en.work.notDup = [...new Set([...(en.work.notDup || []), ...c])];
  }
}
function forgetWork(id) {
  const key = 'e:' + id;
  for (const t of state.tx) if (t.matched === key) delete t.matched; // o lançamento do extrato volta a contar sozinho
  forgetEntry(id);
}
function sheetWorkList(ym) {
  ym = ym || ui.wkYm || ymOf(todayStr()); ui.wkYm = ym;
  const ids = mpIds();
  const rows = [
    ...state.entries.filter(e => e.work && ids.has(e.accountId) && ymOf(e.date) === ym).map(e => ({ date: e.date, html: `<button class="item" data-action="wk-edit" data-id="${e.id}"><div class="ic inc">${ic('arrowDown')}</div><div class="grow"><div class="t">${esc(e.name)}</div><div class="s">${shortDate(e.date)} · ${WK_VIA[e.work.via] || 'Outros'}${((state.paidAdj || {})['e:' + e.id] || {}).recon ? ' · vinculada ao extrato' : workDupTx(e) ? ' · <span class="badge soon">pode estar no extrato</span>' : ''}</div></div><div class="v pos">+ ${money(e.amount)}</div></button>` })),
    ...eventsOf(ym).filter(e => e.kind === 'income' && e.paid && ids.has(e.accountId) && !(state.entries.find(x => x.id === e.ref) || {}).work && !state.tx.some(t => t.matched === e.key)).map(e => ({ date: e.date, html: `<div class="item"><div class="ic inc">${ic('arrowDown')}</div><div class="grow"><div class="t">${esc(e.name)}</div><div class="s">${shortDate(e.date)} · Receita recebida</div></div><div class="v pos">+ ${money(e.amount)}</div></div>` })),
    ...state.tx.filter(t => ids.has(t.accountId) && ymOf(t.date) === ym && t.amount > 0 && !t.own && !isYieldTx(t) && !String(t.matched || '').startsWith('e:')).map(t => ({ date: t.date, html: `<div class="item"><div class="ic inc">${ic('arrowDown')}</div><div class="grow"><div class="t">${esc(t.name)}</div><div class="s">${shortDate(t.date)} · Extrato importado</div></div><div class="v pos">+ ${money(t.amount)}</div></div>` })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  openSheet(`${sheetHead('Entradas de trabalho')}
    ${card(`<div class="monthnav month-pill"><button class="icon-btn" data-action="wk-ym" data-ym="${ymAdd(ym, -1)}" aria-label="Mês anterior">${ic('left')}</button><h2>${monthYear(ym)}</h2><button class="icon-btn" data-action="wk-ym" data-ym="${ymAdd(ym, 1)}" aria-label="Próximo mês">${ic('right')}</button></div>`)}
    <div class="kv"><span class="grow">Total do mês</span><b class="pos">${money(mpMonth(ym).work)}</b></div>
    ${rows.length ? rows.map(r => r.html).join('') : emptyState('wallet', `Nenhuma entrada em ${monthLabel(ym)}`, 'Registre os pagamentos que você recebeu de trabalhos.', '<button class="btn primary" data-action="wk-new">+ Entrada</button>')}`);
}
function sheetWorkDups() {
  const list = workDups();
  if (!list.length) { closeSheet(); return render(); }
  openSheet(`${sheetHead('Entradas que podem estar repetidas')}
    <p class="sheet-hint">Estas entradas têm o mesmo valor de um lançamento do extrato importado, em datas próximas. Enquanto você não decidir, o valor conta uma vez só (pelo extrato).</p>
    ${list.map(([e, t]) => card(`<div class="kv"><span class="grow">${esc(e.name)} · ${shortDate(e.date)}</span><b>${money(e.amount)}</b></div>
      <div class="kv"><span class="grow small">Extrato · ${shortDate(t.date)} · ${esc(t.name)}</span><b>${money(t.amount)}</b></div>
      <div class="btns"><button class="btn primary" data-action="wk-dup-link" data-id="${e.id}" data-tx="${t.id}">É o mesmo: vincular</button><button class="btn outline" data-action="wk-dup-other" data-id="${e.id}" data-tx="${t.id}">São diferentes</button></div>`)).join('')}`);
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const a = b.dataset.action, ds = b.dataset;
  if (a === 'wk-new') sheetWork();
  else if (a === 'wk-edit') sheetWork(ds.id);
  else if (a === 'wk-list') sheetWorkList(ymOf(todayStr()));
  else if (a === 'wk-ym') sheetWorkList(ds.ym);
  else if (a === 'wk-dups') sheetWorkDups();
  else if (a === 'yl-list') sheetYields();
  else if (a === 'yl-ym') sheetYields(ds.ym);
  else if (a === 'yl-revoke') { if (confirm('Tirar a classificação de rendimento? O saldo e a conferência continuam.') && yieldRevoke(ds.id)) { save(); render(); sheetYields(); toast('Classificação removida'); } }
  else if (a === 'wk-del') { if (confirm('Desfazer esta entrada? O valor sai do saldo do Mercado Pago.')) { forgetWork(ds.id); save(); closeSheet(); render(); toast('Entrada desfeita'); } }
  else if (a === 'wk-link') { const d = ui.wkPending; if (!d) return; saveWork(d, { kind: ds.kind, id: ds.id }); ui.wkPending = null; save(); closeSheet(); render(); toast('Vinculada ao lançamento existente (conta uma vez)'); }
  else if (a === 'wk-other') { const f = $('#wk-form'); if (!f) return; f.other.value = '1'; f.requestSubmit(); }
  else if (a === 'wk-dup-link') { const en = state.entries.find(x => x.id === ds.id), t = state.tx.find(x => x.id === ds.tx); if (en && t) linkTx(en, t); save(); render(); sheetWorkDups(); toast('Vinculada ao extrato'); }
  else if (a === 'wk-dup-other') { const en = state.entries.find(x => x.id === ds.id); if (en) en.work.notDup = [...(en.work.notDup || []), ds.tx]; save(); render(); sheetWorkDups(); }
});
document.addEventListener('submit', e => {
  const f = e.target; if (!f.dataset || f.dataset.form !== 'wk') return;
  e.preventDefault(); e.stopImmediatePropagation();
  const d = wkRead(f), box = $('#wk-dup');
  if (!(d.amount > 0)) return toast('Informe o valor recebido');
  if (!d.name) return toast('Informe o cliente ou a origem');
  const taken = extTaken(d.ext, d.id);
  if (taken) { box.innerHTML = `<p class="small neg">Este identificador já está em ${taken}. Não dá para registrar o mesmo recebimento duas vezes.</p>`; return; }
  const cands = d.other ? [] : workCandidates(d, d.id);
  if (cands.length && !d.id) { // aviso de provável duplicidade: vincular ou confirmar outro pagamento
    ui.wkPending = d;
    box.innerHTML = `<div class="alert-strip warn">${ic('warn')}<span class="grow">Já existe um recebimento parecido. É o mesmo?</span></div>
      ${cands.map(c => `<button type="button" class="item" data-action="wk-link" data-kind="${c.kind}" data-id="${esc(c.id)}"><div class="grow"><div class="t">Vincular a este</div><div class="s">${c.txt}</div></div><div class="v">${money(c.amount)}</div></button>`).join('')}
      <button type="button" class="btn outline block" data-action="wk-other">Não, é outro pagamento</button>`;
    return;
  }
  saveWork(d); save(); closeSheet(); render(); toast(d.id ? 'Entrada atualizada' : 'Entrada registrada');
});

// ================= Caixa de entrada (v58) =================
// A lista é calculada na hora e não grava nada. Só as propostas são dados: paidAdj['ib58:<origem>:<id na origem>'] =
// { amt: 0, at, ib58: { source, ext, status: waiting|done|discarded, name, cents, date, via, target, seen } }.
// amt 0: proposta aguardando não mexe em saldo, fatura nem limite. Quem vai criar propostas é a v1.1.59.
const IB_VIA = { pix: 'Pix', debito: 'Débito', credito: 'Crédito', boleto: 'Boleto', transferencia: 'Transferência' };
const ibKey = (source, ext) => `ib58:${source}:${encodeURIComponent(ext)}`;
const ibEntryId = p => `ib-${p.source}-${encodeURIComponent(p.ext)}`; // identidade fixa: aplica uma vez, mesmo em dois aparelhos
const ibRec = key => (state.paidAdj || {})[key];
const ibProp = key => { const x = ibRec(key); return x && (x.ib58 || x.q59); }; // proposta local (v58) ou da fila (v59)
const ibText = s => state.hidden ? String(s).replace(/(R\$\s*-?\s*)?\d+([.,]\d+)*/g, '••••') : String(s); // olho fechado: qualquer número dentro do nome
function ibPropose({ source, ext, name, cents, date, via } = {}) {
  name = String(name || '').trim(); ext = String(ext || '').trim();
  if (!['local', 'whatsapp'].includes(source) || !ext || !name || !['pix', 'debito', 'credito'].includes(via) || !Number.isSafeInteger(cents) || cents <= 0) return false;
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || dayOfTs(toDate(date).getTime()) !== date) return false;
  const key = ibKey(source, ext); if (ibRec(key)) return false; // mesmo id da origem: já conhecida
  (state.paidAdj ||= {})[key] = { amt: 0, acc: null, at: Date.now(), ib58: { source, ext, status: 'waiting', name, cents, date, via } };
  save(); return true;
}
const ibPut = (key, patch) => { const x = ibRec(key), f = x.q59 ? 'q59' : 'ib58'; state.paidAdj[key] = { ...x, [f]: { ...x[f], ...patch, doneAt: Date.now() } }; };
function ibTargetOk(target) {
  const [kind, id] = String(target || '').split('|');
  return kind === 'entry' ? state.entries.some(e => e.id === id) : kind === 'ev' ? !!state.paid[id] : kind === 'tx' ? state.tx.some(t => t.id === id) : kind === 'ctx' && state.cardTx.some(t => t.id === id);
}
// Lançamentos parecidos (mesmo valor, até 3 dias) que ainda não foram usados por outra proposta
function ibSimilar(p) {
  const amt = p.cents / 100, same = v => Math.abs(v - amt) < 0.005, close = d => !!d && near(d, p.date, 3), credit = p.via === 'credito';
  const used = new Set(Object.values(state.paidAdj || {}).map(x => x && (x.ib58 || x.q59)).filter(q => q && q.status === 'done' && q.target).map(q => q.target));
  const out = [], add = (v, name, date, paid = true) => { if (!used.has(v)) out.push({ v, name, date, paid }); };
  const ym = ymOf(p.date);
  for (const m of [ymAdd(ym, -1), ym, ymAdd(ym, 1)]) for (const ev of eventsOf(m))
    if (ev.kind === 'expense' && !(credit && ev.type === 'card') && same(ev.amount) && close(ev.date)) add('ev|' + ev.key, ev.name, ev.date, ev.paid);
  if (credit) {
    for (const e of state.entries) if (e.cardId && e.kind === 'expense' && same(e.amount) && close(e.date)) add('entry|' + e.id, e.name, e.date);
    for (const t of state.cardTx) if ((same(t.amount) || (p.n > 1 && t.of === p.n && Math.abs(t.amount - amt / p.n) < 0.02)) && close(t.date)) add('ctx|' + t.id, t.name, t.date);
  } else for (const t of state.tx) if (t.amount < 0 && same(-t.amount) && close(t.date) && !(t.matched && out.some(o => o.v === 'ev|' + t.matched))) add('tx|' + t.id, t.name, t.date);
  return out;
}
// Efeito que a confirmação teria, pelas regras do app: marco de saldo (inAnchor) e conferência de fatura (fmActive)
function ibPlan(p, o) {
  let anchor = false, mark = null;
  if (p.via === 'credito') {
    const c = state.cards.find(x => x.id === o.card), m = c && fmActive(c.id, invoiceYmFor(c, p.date));
    if (m) { const day = dayOfTs(m.at); mark = p.date < day ? 'before' : p.date === day ? 'ask' : null; }
  } else anchor = inAnchor(o.acc || null, p.date);
  const a = state.accounts.find(x => x.id === o.acc);
  return { anchor, mark, sim: ibSimilar(p), base: a ? [a.base, a.baseAt] : null };
}
// Devolve '' quando confirmou, ou o motivo de não ter confirmado (nada muda nesse caso)
function ibConfirm(key, o = {}) {
  const x = ibRec(key), p = x && x.ib58; if (!p || p.status !== 'waiting') return 'Esta proposta já foi decidida';
  const id = ibEntryId(p), credit = p.via === 'credito', amount = p.cents / 100;
  if (state.entries.some(e => e.id === id)) { ibPut(key, { status: 'done', target: 'entry|' + id }); return ''; } // já aplicada pelo outro aparelho
  const pl = ibPlan(p, o), hit = o.link ? pl.sim.find(s => s.v === o.link) : null;
  if (o.link && !hit) return 'O lançamento mudou: confira de novo';
  if (!o.link && pl.sim.length && !o.distinct) return 'Diga se é o mesmo lançamento ou outro';
  if (hit && (hit.paid || !hit.v.startsWith('ev|'))) { ibPut(key, { status: 'done', target: hit.v }); return ''; } // só vincula
  if (credit && !state.cards.some(c => c.id === o.card)) return 'Escolha o cartão';
  if (!credit && hasAccounts() && !state.accounts.some(a => a.id === o.acc)) return 'Escolha a conta';
  if (pl.anchor === 'ask' && typeof o.inc !== 'boolean') return 'Diga se já está no saldo informado';
  if (pl.mark === 'ask' && typeof o.det !== 'boolean') return 'Diga se já está na fatura';
  const inMark = credit && (pl.mark === 'before' || (pl.mark === 'ask' && o.det));
  const pay = { via: p.via, acc: credit ? null : o.acc || null, pd: p.date, inc: !!o.inc, card: o.card, inMark };
  if (hit) {
    const ev = findEv(hit.v.slice(3)); if (!ev) return 'O lançamento mudou: confira de novo';
    applyPaid(ev, true, pay); ibPut(key, { status: 'done', target: hit.v }); return '';
  }
  const en = { id, kind: 'expense', name: p.name, amount, date: p.date, category: o.cat || guessCategory(p.name, -amount, p.name) || 'outros', ...(o.cat ? { cat64: { m: 'own' } } : cmMark(p.name)), accountId: credit ? null : o.acc || null, installments: 1, ...(credit ? { cardId: o.card } : {}), ...(inMark ? { inMark: true } : {}) };
  en.createdAt65 = Date.now();
  state.entries.push(en);
  if (!credit) applyPaid({ key: 'e:' + id, kind: 'expense', amount, accountId: en.accountId, date: p.date }, true, pay);
  if (o.cat) cmConfirm({ name: p.name, cat: o.cat, t: 'e:' + id, origin: 'inbox' });
  ibPut(key, { status: 'done', target: 'entry|' + id }); return '';
}
// Sem categoria: "Outros" que ninguém escolheu (importados e confirmados pela caixa), últimos 60 dias
function ibUncat() {
  const since = dayOfTs(Date.now() - 60 * 864e5), mem = state.catMemory || {};
  // pendente = "Outros" que ninguém escolheu (a memória antiga com "Outros" continua valendo)
  const open = x => (x.category || 'outros') === 'outros' && mem[norm(x.name)] !== 'outros' && !(x.cat64 && x.cat64.m === 'own') && x.date >= since;
  return [...state.tx.filter(t => t.amount < 0 && !t.own && !t.matched && t.type !== 'fatura' && open(t)).map(t => ({ k: 'tx', x: t, v: -t.amount, attr: `data-tx="${esc(t.id)}"` })),
    ...state.cardTx.filter(t => t.amount > 0 && open(t)).map(t => ({ k: 'cardTx', x: t, v: t.amount, attr: `data-ctx="${esc(t.id)}"` })),
    ...state.entries.filter(e => e.quick60 ? e.quick60.pend && (e.category || 'outros') === 'outros' : String(e.id).startsWith('ib-') && open(e)).map(e => ({ k: 'entries', x: e, v: e.amount, attr: `data-action="edit-entry" data-id="${esc(e.id)}"` }))];
}
function ibItems() {
  const rows = [], add = (icon, title, sub, action, data = '', value = null) => rows.push({ icon, title, sub, action, data, value });
  for (const [key, x] of Object.entries(state.paidAdj || {})) {
    if (!key.startsWith('ib58:') || !x || !x.ib58) continue;
    const p = x.ib58, data = `data-key="${esc(key)}"`;
    if (p.status === 'waiting') add('clip', ibText(p.name), ibSimilar(p).length ? 'Possível duplicidade · comparar antes de decidir' : 'Aguardando confirmação · sem efeito financeiro', 'ib-prop', data, p.cents / 100);
    else if (!p.seen && (p.status === 'done' ? !ibTargetOk(p.target) : state.entries.some(e => e.id === ibEntryId(p))))
      add('warn', ibText(p.name), 'Conferir sem relançar', 'ib-prop', data, p.cents / 100);
  }
  if (typeof fqRows === 'function') fqRows(add);
  if (typeof rcLive === 'function') for (const r of rcLive()) if (!r.link && !(typeof fqHolds === 'function' && fqHolds(r.id))) add('receipt', ibText(r.name || 'Comprovante'), 'Comprovante sem vínculo · não mexe no saldo', 'rc-open', `data-id="${esc(r.id)}"`, r.amount || null);
  const un = ibUncat().length;
  if (un) add('tag', `${un} lançamento${un > 1 ? 's' : ''} sem categoria`, 'Já registrado · falta classificar', 'ib-uncat');
  const wd = workDups().length;
  if (wd) add('warn', `${wd} entrada${wd > 1 ? 's' : ''} de trabalho repetida${wd > 1 ? 's' : ''}?`, 'Possível duplicidade · aguardando decisão', 'wk-dups');
  state.cards.forEach((c, i) => {
    const go = ym => `data-i="${i}" data-ym="${ym}"`, from = rows.length;
    for (const k of Object.keys(state.invoices || {})) if (k.startsWith(c.id + ':')) {
      const ym = k.slice(c.id.length + 1);
      if (possibleDupOf(c.id, ym)) add('warn', `${esc(ibText(c.name))} · fatura de ${monthYear(ym)}`, 'Possível fatura repetida', 'ib-card', go(ym));
    }
    const r = lrRef(c.id), s = r && lrNow(c);
    if (r && s.calc != null && s.calc !== r.lr57.bankC) add('card', `${esc(ibText(c.name))} · limite diferente do banco`, lrStale(r, s) ? 'Referência antiga · conferir no banco' : 'Entender a diferença', 'lr-why', `data-id="${c.id}"`, state.hidden ? 0 : Math.abs(s.calc - r.lr57.bankC) / 100);
    const rev = limScan(c).review;
    if (rev.length) add('card', `${esc(ibText(c.name))} · ${rev.length} fatura${rev.length > 1 ? 's' : ''} antiga${rev.length > 1 ? 's' : ''} a conferir`, 'Paga ou ainda em aberto?', 'lim', `data-id="${c.id}"`);
    const months = [...Object.entries(state.paidAdj || {}).filter(([k, x]) => k.startsWith('fm:') && x && x.fm && x.fm.card === c.id).map(([, x]) => x.fm.ym),
      ...Object.keys(state.invoices || {}).filter(k => k.startsWith(c.id + ':')).map(k => k.slice(c.id.length + 1))];
    for (const ym of new Set(months)) { // v67: uma linha por cartão e mês, com diferença e compras a comparar
      const inv = invoice(c, ym), twin = state.invoices[`${c.id}:${ym}`] && twinCard67(c.id, ym);
      if (twin) add('warn', `${esc(ibText(c.name))} · fatura de ${monthYear(ym)}`, 'Mesma fatura em outro cartão cadastrado', 'ib-card', go(ym));
      if (inv.paid) continue;
      const gap = Math.abs(inv.semDet) >= 0.01, n = typeof cmp67 === 'function' ? cmp67(c, ym).n : 0;
      if (gap || n) add('card', `${esc(ibText(c.name))} · fatura de ${monthYear(ym)}`, [gap ? semDetLabel(inv.semDet) : '', n ? `${n} compra(s) para comparar` : 'conferir compras'].filter(Boolean).join(' · '), 'ib-card', go(ym), gap ? Math.abs(inv.semDet) : null);
    }
    for (const r of rows.slice(from)) r.card = c.id; // v63: a Conferência liga a linha ao cartão
  });
  for (const ym of new Set(mpOut().pending.map(g => [...g.months].sort()[0]))) // v68: uma linha por mês
    add('repeat', `Mercado Pago · ${monthLabel(ym)}`, 'Transferências para conferir no “Retirado”', 'wd-list', `data-ym="${ym}"`);
  return rows;
}
function ibHomeHtml() {
  let n = null; try { n = ibItems().length; } catch (e) { console.warn('caixa', e && e.message); } // nunca derruba o Início
  return card(linkRow('receipt', 'Caixa de entrada', n == null ? 'Temporariamente indisponível' : n ? `${n} pendência${n > 1 ? 's' : ''}` : 'Sem pendências', 'ib-inbox')
    + linkRow('check', 'Conferência do dia', '', 'cf-open'), 'ib-home');
}
const ibRow = (attrs, icon, title, sub, value) => `<button class="item" ${attrs}><div class="ic">${ic(icon)}</div><div class="grow"><div class="t">${title}</div><div class="s">${sub}</div></div>${value == null ? '' : `<div class="v">${money(value)}</div>`}</button>`;
function viewInbox() {
  const rows = ibItems();
  return `${pageTitle('Caixa de entrada', 'home')}<div class="wrap">${card((typeof f66Row === 'function' ? f66Row() : '') + linkRow('check', 'Conferência por instituição', '', 'cf-open') + linkRow('tag', 'Categorias aprendidas', '', 'cm-open'))}${card(rows.length ? rows.map(r => ibRow(`data-action="${r.action}" ${r.data}`, r.icon, r.action === 'ib-prop' || r.action === 'rc-open' ? esc(r.title) : r.title, r.sub, r.value)).join('') : '<div class="empty">Tudo em dia. Nada esperando decisão.</div>', 'ib-list')}${card(linkRow('clip', 'Fila WhatsApp', fqKeys().length ? '' : 'Configurar', 'fq-open'))}</div>`;
}
function sheetUncat() {
  const rules = cmFold();
  const list = ibUncat().sort((a, b) => b.x.date.localeCompare(a.x.date));
  openSheet(`${sheetHead('Sem categoria')}<p class="sheet-hint">Toque para escolher a categoria. Valores e saldos não mudam.</p>
    ${card(list.slice(0, 50).map(({ k, x, v, attr }) => ibRow(attr, 'tag', esc(ibText(x.name)), shortDate(x.date), v) + cmSuggestHtml(k, x, rules)).join('') || '<div class="empty">Nada a classificar.</div>')}
    ${list.length > 50 ? `<p class="note">Mostrando 50 de ${list.length}.</p>` : ''}`);
}
function sheetProp(key) {
  const x = ibRec(key), p = x && x.ib58; if (!p) return;
  const head = card(`<div class="sum-lbl">${esc(ibText(p.name))}</div><div class="sum-value">${money(p.cents / 100)}</div>
    <div class="kv"><span class="grow">Data</span><b>${shortDate(p.date)}</b></div><div class="kv"><span class="grow">Forma</span><b>${IB_VIA[p.via]}</b></div>`);
  if (p.status !== 'waiting') return openSheet(`${sheetHead('Conferir proposta')}${head}
    <p class="sheet-hint">${p.status === 'done' ? 'Foi confirmada, mas o lançamento vinculado não está mais no Planner. Nada é relançado sozinho.' : 'Foi descartada em um aparelho e lançada em outro. Confira o lançamento antes de apagar qualquer coisa.'}</p>
    <button type="button" class="btn outline block mt-2" data-action="ib-seen" data-key="${esc(key)}">Já conferi</button>`);
  const pick = (name, label, list) => field(label, `<select name="${name}"><option value="">Escolha</option>${list.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select>`);
  openSheet(`${sheetHead('Conferir proposta')}${head}
    <form data-form="ib" id="ib-form"><input type="hidden" name="key" value="${esc(key)}">
      ${p.via === 'credito' ? pick('card', 'Cartão', state.cards) : hasAccounts() ? pick('acc', 'Conta', state.accounts) : ''}
      ${field('Categoria' + cmHint(p.name), `<select name="cat"><option value="">Automática</option>${EXP_CATS.map(k => `<option value="${k}">${CATS[k].name}</option>`).join('')}</select>`)}
      <div id="ib-prev" aria-live="polite"></div>
      <div class="btns"><button type="button" class="btn outline" data-action="close-sheet">Cancelar</button><button class="btn primary">Confirmar</button></div>
      <button type="button" class="btn ghost danger-text block" data-action="ib-drop" data-key="${esc(key)}">Descartar proposta</button>
    </form>`);
  paintIb();
}
function ibRead(f) {
  const d = Object.fromEntries(new FormData(f)), bool = v => v == null ? undefined : v === '1';
  return { key: d.key, o: { cat: d.cat || '', acc: d.acc || '', card: d.card || '', link: d.same && d.same !== 'new' ? d.same : null, distinct: d.same === 'new', inc: bool(d.inc), det: bool(d.det) } };
}
const ibSeen = (key, o) => JSON.stringify([ibRec(key), ibPlan(ibProp(key), o)]);
function paintIb() {
  const f = $('#ib-form'); if (!f) return;
  const { key, o } = ibRead(f), p = ibProp(key); if (!p || p.status !== 'waiting') return;
  const pl = ibPlan(p, o), hit = pl.sim.find(s => s.v === o.link);
  const radio = (name, v, on, label) => `<label class="field check"><input type="radio" name="${name}" value="${esc(v)}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
  const links = hit && (hit.paid || !hit.v.startsWith('ev|'));
  const acc = state.accounts.find(a => a.id === o.acc), needs = p.via === 'credito' ? !o.card : hasAccounts() && !o.acc;
  const effect = links ? 'Só vincula: nada é somado nem descontado.'
    : needs ? (p.via === 'credito' ? 'Escolha o cartão para ver o efeito.' : 'Escolha a conta para ver o efeito.')
      : p.via === 'credito' ? (pl.mark === 'before' || o.det ? 'Já está na fatura conferida: só detalha, não soma.' : pl.mark === 'ask' && o.det == null ? 'Responda acima para ver o efeito.' : 'Entra na fatura do cartão uma vez.')
        : pl.anchor === true || (pl.anchor === 'ask' && o.inc) ? 'Já está no saldo informado: fica só no histórico.' : pl.anchor === 'ask' && o.inc == null ? 'Responda acima para ver o efeito.'
          : `Sai ${acc ? 'de ' + esc(acc.name) : 'do saldo'} uma vez${p.date > todayStr() ? ', no dia' : ''}.`;
  f.dataset.seen = ibSeen(key, o);
  $('#ib-prev').innerHTML = (pl.sim.length ? `<p class="sheet-hint"><b>Possível duplicidade.</b> É o mesmo que um destes?</p>${pl.sim.map(s => radio('same', s.v, o.link === s.v, `É o mesmo: ${esc(ibText(s.name))} · ${shortDate(s.date)}${s.paid ? '' : ' · em aberto, marca como paga'}`)).join('')}${radio('same', 'new', o.distinct, 'É outra compra')}` : '')
    + (!links && pl.anchor === 'ask' ? `<p class="sheet-hint">Este valor já está no saldo que você informou hoje?</p>${radio('inc', '1', o.inc === true, 'Sim, já está no saldo')}${radio('inc', '0', o.inc === false, 'Não, descontar')}` : '')
    + (!links && pl.mark === 'ask' ? `<p class="sheet-hint">Esta compra já estava na fatura que você conferiu?</p>${radio('det', '1', o.det === true, 'Sim, só detalhar')}${radio('det', '0', o.det === false, 'Não, somar')}` : '')
    + `<p class="note">${effect}</p>`;
}
document.addEventListener('change', e => { if (e.target.closest('#ib-form')) paintIb(); });
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const { action, key, i, ym } = b.dataset;
  if (action === 'ib-inbox') { ui.tab = 'inbox'; render(); scrollTo(0, 0); }
  else if (action === 'ib-prop') key.startsWith('q59:') ? sheetFqProp(key) : sheetProp(key);
  else if (action === 'ib-uncat') sheetUncat();
  else if (action === 'ib-card') { ui.tab = 'cards'; ui.cardIdx = +i; ui.cardYm = ym; render(); scrollTo(0, 0); }
  else if (action === 'ib-drop' && confirm('Descartar esta proposta? Nada será lançado.')) {
    const end = err => { render(); closeSheet(); toast(err || 'Proposta descartada'); };
    if (key.startsWith('q59:')) fqDecide(key, {}, true).then(end);
    else { if (ibRec(key).ib58.status === 'waiting') ibPut(key, { status: 'discarded' }); save(); end(); }
  }
  else if (action === 'ib-seen') { ibPut(key, { seen: true }); save(); render(); closeSheet(); }
});
document.addEventListener('submit', async e => {
  const f = e.target; if (!f.dataset || f.dataset.form !== 'ib') return;
  e.preventDefault();
  const { key, o } = ibRead(f);
  if (!ibProp(key) || ibProp(key).status !== 'waiting') { closeSheet(); return toast('Esta proposta já foi decidida'); }
  if (f.dataset.seen !== ibSeen(key, o)) { paintIb(); return toast('Os dados mudaram: confira de novo antes de confirmar'); }
  const btn = f.querySelector('.btn.primary'); btn.disabled = true; // toque duplo
  const chose = f.dataset.cat === '1' && o.cat, prop = ibProp(key);
  const err = key.startsWith('q59:') ? await fqDecide(key, o) : ibConfirm(key, o);
  if (err) { btn.disabled = false; return toast(err); }
  if (chose && key.startsWith('q59:')) { // WhatsApp: só ensina se a categoria foi tocada aqui
    const target = String((fqRec(key) || {}).target || ''), x = target.startsWith('entry|') && cmItem('entries', target.slice(6));
    if (x) { x.cat64 = { m: 'own' }; cmConfirm({ name: prop.name, cat: x.category, t: 'e:' + x.id, origin: 'queue' }); }
  }
  save(); render(); closeSheet(); toast('Confirmado ✓');
});
