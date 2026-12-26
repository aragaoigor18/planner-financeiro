'use strict';
/* v65: linha do tempo do lançamento. Só lê o que já está salvo: não grava, não recalcula e não usa rede.
   Nenhum nome, banco ou valor entra aqui — só frases fixas e datas. */

let tlArgs = null; // o item da folha aberta (fora do HTML, para nenhum identificador ir para a tela)
const tlISO = s => /^\d{4}-\d\d-\d\d$/.test(s || '');
const tlDate = s => s.split('-').reverse().join('/');
// kind: entry (lançamento) · ctx (compra da fatura importada) · tx (extrato) · fixed (conta fixa) · invoice (fatura)
function tlData(kind, obj, ym) {
  const dated = [], now = new Set(), next = [], today = todayStr();
  let partial = false;
  const safe = fn => { try { fn(); } catch (e) { partial = true; console.warn('linha do tempo', e && e.message); } };
  const put = (text, day, at) => { if (!tlISO(day)) return; const list = day > today ? next : dated; if (!list.some(x => x.text === text && x.day === day)) list.push({ text, day, at }); };
  const stamp = (text, ts, time) => { if (Number.isSafeInteger(ts) && ts > 0 && ts <= Date.now()) put(text, dayOfTs(ts), time ? ts : 0); else now.add(text); };

  const proposals = (targets, found) => safe(() => {
    for (const [key, x] of Object.entries(state.paidAdj || {})) {
      const queue = key.startsWith('q59:'), p = x && (queue ? x.q59 : key.startsWith('ib58:') ? x.ib58 : null);
      if (!p || p.status !== 'done' || p.conflict || !targets.includes(p.target)) continue;
      const text = queue || p.source === 'whatsapp' ? 'Proposta do WhatsApp vinculada' : 'Proposta da Caixa vinculada';
      // shortcut: doneAt é regravado se a proposta for tocada depois; por isso só o dia, e nada se já foi revisada
      if (p.seen === undefined) stamp(text, p.doneAt); else now.add(text);
      if (found) found(p);
    }
  });
  const receipts = (links, only) => safe(() => {
    if (!links.length) return;
    if (typeof rcLive !== 'function' || !RC.ready) { partial = true; return; }
    if (rcLive().some(r => (!only || only.has(r.id)) && r.link && links.some(l => l.kind === r.link.kind && l.id === r.link.id))) now.add('Comprovante vinculado');
  });
  const category = (x, target, coll) => safe(() => {
    const events = typeof cmEvents === 'function' ? cmEvents() : [], undone = new Set(events.filter(e => e.kind === 'undo').map(e => e.ref));
    let confirmed = false, bulk = false;
    for (const e of events) {
      if (undone.has(e.id)) continue;
      // chave "p:" é de várias compras iguais: não dá para afirmar que foi esta
      if (e.kind === 'confirm' && e.t === target && !target.startsWith('p:')) { confirmed = true; stamp('Categoria confirmada', e.ts); }
      if (e.kind === 'bulk' && (e.changes || []).some(c => c.k === coll && c.id === x.id)) { bulk = true; stamp('Categoria atualizada em grupo', e.ts); }
    }
    const m = x.cat64 && x.cat64.m;
    if (m === 'auto') now.add('Categoria aplicada automaticamente');
    else if (m === 'own' && !confirmed) now.add('Categoria escolhida');
    else if (m === 'bulk' && !bulk) now.add('Categoria atualizada em grupo');
  });
  const pay = (key, what) => safe(() => {
    if (!state.paid[key]) return;
    const a = (state.paidAdj || {})[key] || {};
    if (a.pending) { now.add('Baixa agendada'); return; }
    now.add(what === 'invoice' ? 'Fatura marcada como paga' : what === 'income' ? 'Recebimento marcado' : 'Pagamento marcado');
    if (a.ent) now.add('Marcado como pago no crédito');
    if (tlISO(a.pd)) put(what === 'income' ? 'Data de recebimento informada' : 'Data de pagamento informada', a.pd);
    if (a.via && VIA[a.via]) now.add('Forma informada: ' + VIA[a.via]);
    if (state.tx.some(t => t.matched === key)) now.add('Vinculado a um movimento do extrato');
  });
  const invoiceState = (inv, line) => {
    pay(inv.key, 'invoice');
    if (inv.mk) safe(() => {
      if (line && !line.proj) now.add(fmIsNew(inv.mk, line) ? 'Somada além do total conferido' : 'Já considerada no total conferido');
      // conferência anterior à compra não é um fato sobre ela
      if (!line || dayOfTs(inv.mk.at) >= (line.imp ? line.e.man || line.e : line.e).date) stamp('Fatura conferida', inv.mk.at);
    });
    if (inv.closing > today) put('Fechamento previsto', inv.closing);
    if (inv.due > today) put('Vencimento previsto', inv.due);
    if (inv.closing <= today) now.add(`Calendário da fatura: fechamento ${tlDate(inv.closing)} · vencimento ${tlDate(inv.due)}`);
  };
  const parcel = (inv, line, n, of) => {
    now.add(of > 1 ? `Parcela ${n} de ${of} · fatura de ${monthYear(inv.ym)}` : `Fatura de ${monthYear(inv.ym)}`);
    now.add(line.proj ? 'Parcela prevista' : 'Consta na fatura do Planner');
    invoiceState(inv, line);
  };

  if (kind === 'entry') {
    const income = obj.kind === 'income', own = 'e:' + obj.id;
    put(income ? 'Recebimento informado' : obj.payOf ? 'Conta lançada no crédito' : obj.cardId ? 'Data da compra' : 'Data do lançamento', obj.date);
    if (obj.quick60) stamp('Lançamento rápido', obj.quick60.at, true);
    else if (obj.createdAt65) stamp('Registrado no Planner', obj.createdAt65, true);
    const targets = ['entry|' + obj.id], links = [{ kind: 'entry', id: obj.id }];
    if (!obj.cardId) { targets.push('ev|' + own); links.push({ kind: 'ev', id: own }); }
    proposals(targets); receipts(links); category(obj, own, 'entries');
    if (!obj.cardId) pay(own, income ? 'income' : '');
    if (obj.payOf) now.add('Conta marcada como paga no crédito');
    safe(() => {
      const card = obj.cardId && state.cards.find(c => c.id === obj.cardId); if (!card) return;
      const parts = installmentsOf(obj, card), cur = invoiceYmFor(card, today);
      const p = parts.find(x => x.ym === ym) || parts.find(x => x.ym === cur) || parts[0];
      const inv = invoice(card, p.ym), line = inv.items.find(x => x.e === obj || x.e.man === obj);
      if (!line) {
        if ((state.skipInv || {})[inv.key]) now.add('Fatura marcada como inexistente');
        else if (p.n <= (obj.paidN || 0)) now.add('Parcela informada como já paga fora do app');
        return;
      }
      parcel(inv, line, p.n, p.of);
      if (line.imp && !line.proj) now.add(line.e.link === obj.id ? 'Identificada na fatura importada' : 'Associada pelo Planner nesta fatura');
    });
  } else if (kind === 'ctx') {
    put('Compra na fatura importada', obj.date);
    now.add('Identificada na fatura importada');
    let img = new Set();
    proposals(['ctx|' + obj.id], p => { if (p.img) img.add(p.img); });
    receipts(img.size ? [{ kind: 'tx', id: obj.id }] : [], img); // só com a prova da própria proposta
    category(obj, cmTargetCard(obj), 'cardTx');
    safe(() => {
      const card = state.cards.find(c => c.id === obj.cardId); if (!card) return;
      const inv = invoice(card, obj.ym), line = inv.items.find(x => x.imp === obj.id && !x.proj);
      if (!line) { now.add('Não consta nos itens atuais desta fatura'); return; }
      parcel(inv, line, obj.n, obj.of);
      if (line.e.man) now.add(obj.link === line.e.man.id ? 'Vinculada a um lançamento do Planner' : 'Associada pelo Planner a um lançamento nesta fatura');
    });
  } else if (kind === 'tx') {
    put('Movimento no extrato', obj.date);
    now.add('Identificado no extrato importado');
    proposals(['tx|' + obj.id]);
    receipts(state.cardTx.some(c => c.id === obj.id) ? [] : [{ kind: 'tx', id: obj.id }]);
    category(obj, cmTargetTx(obj), 'tx');
    if (obj.matched) now.add(obj.matched.startsWith('c:') ? 'Vinculado ao pagamento de uma fatura' : 'Vinculado a uma conta do Planner');
  } else if (kind === 'fixed') {
    const income = obj.kind === 'income';
    put(income ? 'Recebimento previsto para' : 'Vencimento', obj.date);
    proposals(['ev|' + obj.key]); receipts([{ kind: 'ev', id: obj.key }]); pay(obj.key, income ? 'income' : '');
  } else if (kind === 'invoice') {
    safe(() => {
      const card = state.cards.find(c => c.id === obj.ref), inv = invoice(card, obj.ym), imp = state.invoices[`${card.id}:${obj.ym}`];
      now.add(`Fatura de ${monthYear(inv.ym)}`);
      if (imp && tlISO(imp.importedAt)) put('Última importação desta fatura', imp.importedAt);
      invoiceState(inv);
    });
    proposals(['ev|' + obj.key]); receipts([{ kind: 'ev', id: obj.key }]);
  }
  const order = (a, b) => a.day.localeCompare(b.day) || (a.at || 0) - (b.at || 0);
  return { dated: dated.sort(order), now: [...now], next: next.sort(order), partial };
}

function tlHtml(d) {
  const when = e => `<time datetime="${e.day}">${tlDate(e.day)}${e.at ? ' ' + new Date(e.at).toTimeString().slice(0, 5) : ''}</time>`;
  const ol = list => `<ol class="tl-list">${list.map(e => `<li>${when(e)}<span>${esc(e.text)}</span></li>`).join('')}</ol>`;
  return (d.dated.length ? ol(d.dated) : '')
    + (d.now.length ? `<p class="field-lbl">Situação atual</p><ul class="tl-list">${d.now.map(t => `<li><span>${esc(t)}</span></li>`).join('')}</ul>` : '')
    + (d.next.length ? `<p class="field-lbl">Próximas datas</p>${ol(d.next)}` : '')
    + (d.partial ? '<p class="note">Parte do histórico não pôde ser consultada.</p>' : d.dated.length + d.now.length + d.next.length ? '' : '<p class="note">Sem histórico registrado para este item.</p>');
}

// bloco fechado da folha de detalhe; o conteúdo só é montado quando a pessoa toca
function tl65(kind, obj, ym) {
  if (!obj) return '';
  tlArgs = [kind, obj, ym];
  return `<div class="card tl"><button type="button" class="btn ghost block" data-action="tl-toggle" aria-expanded="false" aria-controls="tl-body">Ver linha do tempo</button><div id="tl-body" hidden></div></div>`;
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-action="tl-toggle"]'); if (!b || !tlArgs) return;
  const body = $('#tl-body'), open = body.hidden;
  if (open) { try { body.innerHTML = tlHtml(tlData(...tlArgs)); } catch (err) { console.warn('linha do tempo', err && err.message); body.innerHTML = '<p class="note">Parte do histórico não pôde ser consultada.</p>'; } }
  else body.innerHTML = '';
  body.hidden = !open;
  b.setAttribute('aria-expanded', String(open));
  b.textContent = open ? 'Ocultar linha do tempo' : 'Ver linha do tempo';
});
