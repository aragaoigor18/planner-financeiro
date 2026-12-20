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
    <div class="btns"><button class="btn outline" data-action="new-acc">+ Adicionar conta</button><button class="btn primary" data-action="import">Importar extrato</button></div>`);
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
  const en = { id: r.id || uid(), kind: 'expense', name: r.app === '99' ? '99' : 'Uber', amount: r.amount, date: r.date, category: 'transporte', cardId: r.cardId || null, accountId: null, installments: 1, ride: { app: r.app, who: r.who, at: r.at || (state.entries.find(x => x.id === r.id) || { ride: {} }).ride?.at || new Date().toISOString() } };
  const old = state.entries.find(x => x.id === en.id);
  if (old) { // corrida já paga: refaz o ajuste de saldo com o valor novo
    const key = 'e:' + old.id, ev = x => ({ key, kind: 'expense', amount: x.amount, accountId: x.accountId, date: x.date }), was = !!state.paid[key];
    if (was) setPaid(ev(old), false);
    Object.assign(old, en);
    if (was && !old.cardId) setPaid(ev(old), true);
  } else {
    state.entries.push(en);
    if (!en.cardId && en.date <= todayStr()) setPaid({ key: 'e:' + en.id, kind: 'expense', amount: en.amount, accountId: null, date: en.date }, true);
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
  addRide({ id: d.id || null, amount, app: d.app, who: d.who, date: d.date, cardId: d.cardId });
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
