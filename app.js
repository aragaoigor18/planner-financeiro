'use strict';
const APP_VERSION = '1.1.68 · conferência segura';
/* Planner Financeiro — PWA sem dependências. Dados ficam no aparelho (localStorage). */

// ================= Utilidades =================
const $ = (s, el = document) => el.querySelector(s);
const STORE = 'planner.v1';
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const pad = n => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const ymOf = s => s.slice(0, 7);
const ymAdd = (ym, n) => { let [y, m] = ym.split('-').map(Number); m += n; y += Math.floor((m - 1) / 12); m = ((m - 1) % 12 + 12) % 12 + 1; return `${y}-${pad(m)}`; };
const dim = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); };
const mkDate = (ym, day) => `${ym}-${pad(Math.min(Math.max(1, day), dim(ym)))}`;
const dayOf = s => +s.slice(8, 10);
const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = v => state.hidden ? 'R$ ••••' : BRL.format(v || 0);
// com o olho fechado, um nome que traz valor (em número ou por extenso) vira um genérico
const tlSafe = (s, generic) => state.hidden && /\d|\b(reais|real|centavos?|mil|cem|cento|milh[aã]o|milh[oõ]es)\b/i.test(String(s)) ? generic : String(s);
const shortMoney = v => {
  if (state.hidden) return '•••';
  const a = Math.abs(v), s = v < 0 ? '-' : '';
  if (a >= 1e6) return s + (a / 1e6).toFixed(1).replace('.', ',') + 'mi';
  if (a >= 1e4) return s + Math.round(a / 1e3) + 'k';
  if (a >= 1e3) return s + (a / 1e3).toFixed(1).replace('.', ',') + 'k';
  return s + Math.round(a);
};
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const monthLabel = ym => toDate(ym + '-01').toLocaleDateString('pt-BR', { month: 'long' });
const monthYear = ym => cap(toDate(ym + '-01').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }));
const dayLabel = s => cap(toDate(s).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }));
const shortDate = s => toDate(s).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '');
const parseMoney = s => { s = String(s).trim().replace(/[R$\s]/g, ''); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); return Math.round(parseFloat(s) * 100) / 100 || 0; };
// Valor obrigatório e positivo: devolve o número, ou null (e avisa) se for vazio, zero ou negativo
const posMoney = (s, what = 'o valor') => { const v = parseMoney(s); if (!(v > 0)) { alert(`Informe ${what} maior que zero.`); return null; } return v; };
const fmtInput = v => (v ?? '') === '' ? '' : String(v).replace('.', ',');

// ================= Ícones (traço fino, estilo app Itaú) =================
const P = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
  calendar: '<rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/><path d="M7.5 13.5h2M11 13.5h2M14.5 13.5h2M7.5 17h2M11 17h2"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r=".6"/><circle cx="3.5" cy="12" r=".6"/><circle cx="3.5" cy="18" r=".6"/>',
  card: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 9.5h19M6 15h4"/>',
  menu: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  left: '<path d="M15 5l-7 7 7 7"/>', right: '<path d="M9 5l7 7-7 7"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="M4.5 12.5l5 5L20 7"/>',
  warn: '<path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4.5M12 17.5v.1"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  barcode: '<path d="M4 5v14M7.5 5v14M10 5v10M13 5v14M16 5v10M19.5 5v14"/>',
  repeat: '<path d="M17 2.5 20.5 6 17 9.5"/><path d="M3.5 11V9a3 3 0 0 1 3-3h14"/><path d="M7 21.5 3.5 18 7 14.5"/><path d="M20.5 13v2a3 3 0 0 1-3 3h-14"/>',
  wallet: '<path d="M19 7V5.5A1.5 1.5 0 0 0 17.5 4H5a2 2 0 0 0 0 4h14.5A1.5 1.5 0 0 1 21 9.5v9a1.5 1.5 0 0 1-1.5 1.5H5a2 2 0 0 1-2-2V6"/><circle cx="16.5" cy="14" r="1"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/>',
  house: '<path d="M3 11 12 4l9 7"/><path d="M5.5 9.5V20h13V9.5"/>',
  cart: '<path d="M3 4h2.5l2.2 11h10.6L20.5 7H6.4"/><circle cx="9.5" cy="19" r="1.3"/><circle cx="17" cy="19" r="1.3"/>',
  food: '<path d="M7 3v8a2 2 0 0 0 2-2V3M7 11v10M5 3v6a2 2 0 0 0 2 2"/><path d="M17 21V3c-2.2 0-4 2.5-4 6v4h4"/>',
  car: '<path d="M5 17h14v-4.5l-1.8-5A2 2 0 0 0 15.3 6H8.7a2 2 0 0 0-1.9 1.5L5 12.5Z"/><path d="M5 12.5h14M5 17v2M19 17v2"/><circle cx="8" cy="14.8" r=".6"/><circle cx="16" cy="14.8" r=".6"/>',
  heart: '<path d="M12 20s-8-4.6-8-10.5A4.5 4.5 0 0 1 12 6.6a4.5 4.5 0 0 1 8 2.9C20 15.4 12 20 12 20Z"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5Z"/><path d="M4 19a2 2 0 0 1 2-2h13"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M10 9.5v5l4.5-2.5L10 9.5Z"/>',
  money: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.5v5M18 9.5v5"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8L3 12Z"/><circle cx="7.5" cy="8.5" r="1.2"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>',
  upload: '<path d="M12 15V3M7 8l5-5 5 5M4 20h16"/>',
  trash: '<path d="M4 7h16M9 7V4.5h6V7M6 7l1 13h10l1-13"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="M13.5 6.5l4 4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.5-6 8-6s7 2 8 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.1"/>',
  sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  income: '<path d="M12 20V5M6 11l6-6 6 6"/>',
  expense: '<path d="M12 4v15M6 13l6 6 6-6"/>',
};
const ic = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24">${P[n] || P.tag}</svg>`;

const CATS = {
  moradia: { name: 'Moradia', icon: 'house' },
  contas: { name: 'Contas da casa', icon: 'bolt' },
  mercado: { name: 'Mercado', icon: 'cart' },
  alimentacao: { name: 'Alimentação', icon: 'food' },
  transporte: { name: 'Transporte', icon: 'car' },
  saude: { name: 'Saúde', icon: 'heart' },
  educacao: { name: 'Educação', icon: 'book' },
  lazer: { name: 'Lazer', icon: 'film' },
  assinaturas: { name: 'Assinaturas', icon: 'repeat' },
  telefone: { name: 'Celular e internet', icon: 'phone' },
  salario: { name: 'Salário', icon: 'money' },
  outros: { name: 'Outros', icon: 'tag' },
};
const EXP_CATS = ['moradia', 'contas', 'telefone', 'mercado', 'alimentacao', 'transporte', 'saude', 'educacao', 'lazer', 'assinaturas', 'outros'];
const INC_CATS = ['salario', 'outros'];
const CARD_COLORS = ['#EC7000', '#1E1B6E', '#2B2B2E', '#8A05BE', '#0B7A4B', '#B4123C'];

// ================= Estado =================
const blank = () => ({
  v: 3, profile: { name: '', fullName: '', base: 0, baseAt: 0 }, cards: [], recurring: [], entries: [], accounts: [], tx: [], catMemory: {}, cardTx: [], invoices: {}, skipInv: {}, paidAdj: {}, rideWho: {}, rideCfg: {}, tomb: {},
  paid: {}, overrides: {}, hidden: false,
});
let state = load();
function load() {
  try { return migrateState(Object.assign(blank(), JSON.parse(localStorage.getItem(STORE)) || {})); }
  catch { return blank(); }
}
// Schema 3 (v24): o saldo deixa de ser um número gravado (e sincronizado, o que fazia Mac e iPhone divergirem).
// Cada conta (e o perfil, para quem não cadastrou contas) guarda um saldo de ABERTURA: base + baseAt (hora em
// que foi informado). O saldo mostrado = base + pagamentos marcados depois dessa hora (paidAdj com "at").
// Migração automática: o saldo que estava gravado vira a abertura, com a hora da migração.
function migrateState(s, at = Date.now()) {
  if ((s.v || 0) >= 3) return s;
  // Dado antigo vindo da nuvem (at = 1): o saldo gravado já incluía todos os pagamentos registrados até ali,
  // então a abertura vale a partir do último ajuste dele (antes era 1 e esses ajustes eram somados de novo)
  if (at === 1) { const ts = Object.values(s.paidAdj || {}).map(x => x && x.at).filter(Number.isFinite); if (ts.length) at = Math.max(...ts); }
  const r2 = n => Math.round((+n || 0) * 100) / 100;
  for (const a of s.accounts || []) { if (a.base == null) { a.base = r2(a.balance); a.baseAt = at; } delete a.balance; }
  const p = s.profile ||= {};
  if (p.base == null) { p.base = r2(p.balance); p.baseAt = at; }
  delete p.balance;
  s.v = 3;
  return s;
}
// Relógio da sincronização (state.tomb): para cada item/chave, quando mudou e se foi apagado.
//   valor > 0 = apagado em (ms) · valor < 0 = criado/alterado em (ms). Itens de listas guardam também upd/dev.
// Na junção com o outro aparelho vence a versão MAIS RECENTE de cada item (não mais "este aparelho vence").
const TOMB_ARR = ['cards', 'recurring', 'entries', 'accounts', 'tx', 'cardTx'];
const TOMB_OBJ = ['paid', 'paidAdj', 'invoices', 'overrides', 'skipInv', 'rideWho', 'catMemory', 'rideCfg', 'profile'];
const TOMB_TOP = ['hidden'];
const DEVICE_ID = (() => { let d = localStorage.getItem('planner.device'); if (!d) { d = Math.random().toString(36).slice(2, 8); localStorage.setItem('planner.device', d); } return d; })();
function trackTombs(prev, cur) {
  if (!prev) return;
  const now = Date.now(), tomb = cur.tomb ||= {}, J = JSON.stringify;
  for (const k of TOMB_ARR) {
    const before = new Map((prev[k] || []).map(x => [x && x.id, x])), ids = new Set();
    for (const x of cur[k] || []) {
      if (!x || !x.id) continue;
      ids.add(x.id);
      const p = before.get(x.id);
      if (!p || J(p) !== J(x)) { x.upd = now; x.dev = DEVICE_ID; if (tomb[k + '|' + x.id] > 0) tomb[k + '|' + x.id] = -now; } // recriado: vence a lápide antiga
    }
    for (const id of before.keys()) if (id && !ids.has(id)) tomb[k + '|' + id] = now;
  }
  for (const k of TOMB_OBJ) {
    const P = prev[k] || {}, C = cur[k] || {};
    for (const key in P) if (!(key in C)) tomb[k + '|' + key] = now;
    for (const key in C) if (!(key in P) || J(P[key]) !== J(C[key])) tomb[k + '|' + key] = -now;
  }
  for (const k of TOMB_TOP) if (J(prev[k]) !== J(cur[k])) tomb['top|' + k] = -now;
  const old = now - 120 * 864e5;
  for (const k in tomb) if (Math.abs(tomb[k]) < old) delete tomb[k];
}
let replacingState = false;
let holdSave = false; // v61: prévia da importação roda numa cópia e não grava
function save() {
  if (holdSave) return;
  if (!replacingState) { try { trackTombs(JSON.parse(localStorage.getItem(STORE)), state); } catch (e) { console.warn(e); } }
  localStorage.setItem(STORE, JSON.stringify(state));
}
// Troca o estado inteiro (backup, exemplo, apagar tudo) sem gerar lápides de tudo o que existia
function replaceState(next) { state = next; replacingState = true; try { save(); } finally { replacingState = false; } }

const ui = { tab: 'home', calYm: ymOf(todayStr()), calSel: todayStr(), payYm: ymOf(todayStr()), cardIdx: 0, cardYm: null, extYm: ymOf(todayStr()), extMode: 'conta', extAcc: null };

// ================= Regras de cartão =================
const LIM_REF = '2026-12-26'; // data da v1.1.55: referência fixa do limite (ver limScan)
// Fatura "do mês M" = a que vence no mês M. Fecha no dia de fechamento do mês M
// (ou do mês anterior, se o fechamento vier depois do vencimento no calendário).
// Compra feita NO dia do fechamento ainda entra nesta fatura; a partir do dia seguinte, na próxima.
const cardClosing = (c, ym) => mkDate(c.closingDay < c.dueDay ? ym : ymAdd(ym, -1), c.closingDay);
const cardDue = (c, ym) => mkDate(ym, c.dueDay);
function invoiceYmFor(c, date) {
  let ym = ymAdd(ymOf(date), -1);
  for (let i = 0; i < 4; i++) { if (date <= cardClosing(c, ym)) return ym; ym = ymAdd(ym, 1); }
  return ym;
}
// Mês da parcela 1: o informado (e.first) ou o do fechamento, mais invShift (fatura movida de mês)
const firstYm = (e, c) => e.first || ymAdd(invoiceYmFor(c, e.date), e.invShift || 0);
function installmentsOf(e, c) {
  const n = Math.max(1, e.installments || 1), cents = Math.round(e.amount * 100);
  const base = Math.floor(cents / n), rest = cents - base * n, first = firstYm(e, c);
  return Array.from({ length: n }, (_, i) => ({ ym: ymAdd(first, i), amount: (base + (i === 0 ? rest : 0)) / 100, n: i + 1, of: n }));
}
// v67: chave de uma compra lançada numa competência (decisão "já está no total" em invoices[k].in67)
const ref67 = x => `${x.e.id}|${x.p.n}/${x.p.of}|${Math.round(x.p.amount * 100)}`;
// v67: vínculo escolhido só vale enquanto quantidade de parcelas e valor conferem
const linkOk = (x, e, c) => { const l = installmentsOf(e, c); return l.length === x.p.of && (l.some(p => Math.abs(p.amount - x.p.amount) < 0.05) || pcSame(x, e)); };
function invoice(c, ym) {
  const items = [];
  const impd = importedInvoiceItems(c, ym);
  const taken = new Set(), linked = new Set(); // linha importada/prevista já casada com uma compra
  const mine = state.entries.filter(e => e.cardId === c.id);
  for (const e of mine) { // o vínculo escolhido vem antes de qualquer outra regra
    const li = impd.find(x => !x.proj && !taken.has(x) && x.e.link === e.id && linkOk(x, e, c));
    if (li) { taken.add(li); linked.add(e.id); li.e.man = e; }
  }
  const parc = e => !!e.first || ((e.installments || 1) > 1 && installmentsOf(e, c).some(p => p.ym === ym));
  for (const e of mine) {
    if (linked.has(e.id)) continue;
    let cov = false; // a compra tomou o lugar de uma linha do banco: já está no total dele
    if (parc(e)) { // parcelada ou corrigida: casa sozinha só quando não há dúvida (uma linha para uma compra). link '' proíbe
      let x = impd.find(x => !taken.has(x) && x.e.link === e.id && linkOk(x, e, c));
      if (!x) {
        const hit = impd.filter(x => !taken.has(x) && x.e.link === undefined && pcSame(x, e));
        if (hit.length === 1 && mine.filter(o => !linked.has(o.id) && parc(o) && pcSame(hit[0], o)).length === 1) x = hit[0];
      }
      if (x) {
        if (!e.first) { taken.add(x); x.e.man = e; continue; }
        impd.splice(impd.indexOf(x), 1); cov = !x.proj; // parcelas corrigidas: a compra substitui a linha
      }
    }
    // parcela já paga fora do app: só aparece em fatura marcada como paga (não cobra nem ocupa limite de novo)
    for (const p of installmentsOf(e, c)) if (p.ym === ym && (p.n > (e.paidN || 0) || state.paid[`c:${c.id}:${ym}`])) items.push({ e, p, cov });
  }
  items.push(...impd);
  items.sort((a, b) => b.e.date.localeCompare(a.e.date));
  if ((state.skipInv || {})[`c:${c.id}:${ym}`]) items.length = 0; // fatura marcada como inexistente
  const skip = (state.skipInv || {})[`c:${c.id}:${ym}`];
  const imp = skip ? null : state.invoices[`${c.id}:${ym}`];
  const mk = skip ? null : fmActive(c.id, ym); // fatura conferida com o banco
  const sum = l => round2(l.reduce((s, x) => s + x.p.amount, 0));
  // v67: uma referência por mês. Marco conferido, senão total do banco do arquivo, senão a soma das linhas
  const base = mk ? mk.fm.total : imp && imp.basis67 !== 'sum' && imp.total != null ? imp.total : null;
  const kind = mk ? 'mark' : base == null ? 'lines' : imp.basis67 ? 'bank' : 'legacy';
  const added = mk ? items.filter(x => fmIsNew(mk, x))
    : base == null || (kind === 'legacy' && state.paid[`c:${c.id}:${ym}`]) ? [] // fatura paga antiga não muda
      : items.filter(x => !x.imp && !x.cov && (imp.in67 || {})[ref67(x)] !== true);
  const detail = sum(items);
  const total = base == null ? detail : round2(base + sum(added));
  const semDet = base == null ? 0 : round2(total - detail); // o que o banco mostra e ainda não tem compra
  const key = `c:${c.id}:${ym}`;
  const t = todayStr(), closing = cardClosing(c, ym), due = cardDue(c, ym);
  const status = state.paid[key] ? 'paga' : !mk && !imp && t <= due && items.length && items.every(x => x.proj) ? 'prevista' : total <= 0 && t > closing ? 'sem compras' : t > closing ? (t > due ? 'vencida' : 'fechada') : 'aberta';
  return { ym, items, total, key, due, closing, paid: !!state.paid[key], status, mk, detail, semDet, kind, added };
}
const openInvoiceYm = c => invoiceYmFor(c, todayStr());
// Melhor dia de compra: o dia seguinte ao fechamento (a compra já cai na fatura seguinte)
const bestBuyDay = c => (c.closingDay % 31) + 1;
// v55: vencida e não paga consome limite sem prazo. Antes do piso (o que a janela antiga já deixava de fora) o app
// não sabe se foi paga: fica "a conferir", fora do usado, até o usuário dizer. Piso = data fixa: virar o mês não libera.
const limFloor = c => ymAdd(invoiceYmFor(c, LIM_REF), -3);
function limScan(c) {
  const floor = limFloor(c); let lo = floor, hi = openInvoiceYm(c);
  const see = ym => { if (ym < lo) lo = ym; if (ym > hi) hi = ym; };
  for (const e of state.entries) if (e.cardId === c.id) { const f = firstYm(e, c); see(f); see(ymAdd(f, (e.installments || 1) - 1)); }
  for (const t of state.cardTx) if (t.cardId === c.id) { see(t.ym); see(ymAdd(t.ym, Math.max(0, t.of - t.n))); }
  for (const k in state.invoices) if (k.startsWith(c.id + ':')) see(k.split(':')[1]);
  for (const k in state.paidAdj || {}) { const x = state.paidAdj[k]; if (k.startsWith('fm:') && x && x.fm && x.fm.card === c.id) see(x.fm.ym); }
  let cents = 0; const review = [];
  for (let ym = lo; ym <= hi; ym = ymAdd(ym, 1)) {
    if (state.paid[`c:${c.id}:${ym}`] || (state.skipInv || {})[`c:${c.id}:${ym}`]) continue;
    const inv = invoice(c, ym), v = Math.max(0, Math.round(inv.total * 100)); // crédito de um mês não libera limite de outro
    if (ym < floor && !inv.mk && !(state.paidAdj || {})[`lim:${c.id}:${ym}`]) { if (v > 0) review.push({ ym, total: v / 100 }); continue; }
    cents += v;
  }
  return { used: cents / 100, review };
}
const cardUsed = c => limScan(c).used;

// ================= Eventos do mês =================
const sign = ev => ev.kind === 'income' ? 1 : -1;
function eventsOf(ym) {
  const ev = [];
  for (const r of state.recurring) {
    if (r.start && ym < r.start) continue;
    if (r.end && ym > r.end) continue;
    const key = `r:${r.id}:${ym}`;
    ev.push({ key, date: mkDate(ym, r.day), name: r.name, amount: state.overrides[key] ?? r.amount, kind: r.kind, type: 'recurring', category: r.category, ref: r.id, accountId: r.accountId, paid: !!state.paid[key] });
  }
  for (const c of state.cards) {
    const inv = invoice(c, ym);
    if (inv.total > 0 && !(state.skipInv || {})[inv.key]) ev.push({ key: inv.key, date: inv.due, name: `Fatura ${c.name}`, amount: inv.total, kind: 'expense', type: 'card', category: 'cartao', ref: c.id, ym, accountId: c.payAccountId, paid: inv.paid });
  }
  for (const e of state.entries) {
    if (e.cardId || ymOf(e.date) !== ym) continue;
    const key = `e:${e.id}`;
    ev.push({ key, date: e.date, name: e.name, amount: e.amount, kind: e.kind, type: 'entry', category: e.category, ref: e.id, accountId: e.accountId, paid: !!state.paid[key] });
  }
  return ev.sort((a, b) => a.date.localeCompare(b.date) || (b.kind === 'income') - (a.kind === 'income'));
}
// Saldo previsto: saldo atual + tudo que ainda não foi pago/recebido até cada dia.
function projectionMap(ym) {
  const t = todayStr(), tym = ymOf(t), res = {};
  if (ym < tym) return res;
  const evs = [];
  // meses anteriores: só despesas vencidas não pagas (ainda vão sair da conta)
  for (let m = ymAdd(tym, -2); m <= ym; m = ymAdd(m, 1)) evs.push(...eventsOf(m).filter(e => (!e.paid || pendingPaid(e.key)) && (m >= tym || e.kind === 'expense')));
  evs.sort((a, b) => a.date.localeCompare(b.date));
  let bal = totalBalance(), i = 0;
  const startDay = ym === tym ? dayOf(t) : 1;
  for (let d = startDay; d <= dim(ym); d++) {
    const ds = mkDate(ym, d);
    while (i < evs.length && evs[i].date <= ds) { bal += sign(evs[i]) * evs[i].amount; i++; }
    res[ds] = Math.round(bal * 100) / 100;
  }
  return res;
}
function evStatus(ev) {
  const t = todayStr();
  if (ev.paid) return ev.kind === 'income' ? ['Recebido', 'ok'] : ['Pago', 'ok'];
  if (ev.date < t) return ev.kind === 'income' ? ['Atrasado', 'late'] : ['Vencido', 'late'];
  if (ev.date === t) return ['Hoje', 'soon'];
  const diff = Math.round((toDate(ev.date) - toDate(t)) / 864e5);
  if (diff <= 3) return [`Em ${diff} dia${diff > 1 ? 's' : ''}`, 'soon'];
  return [shortDate(ev.date), ''];
}
function evIcon(ev) {
  if (ev.type === 'card') return 'card';
  return (CATS[ev.category] || CATS.outros).icon;
}
// Marcar como pago mexe no saldo e guarda o ajuste em paidAdj, para desfazer certinho depois.
// Item com data futura: fica pago, mas só sai do saldo no dia (pending) — até lá a previsão ainda conta com ele.
// opt (opcional, v47): { via: pix|boleto|debito|credito, acc, pd (data do pagamento), card }.
// Pix/boleto/débito: sai da conta escolhida. Crédito: não mexe no saldo — vira compra na fatura do cartão
// (entry com payOf) e só sai do saldo quando a fatura for paga. Sem opt: comportamento de sempre.
function setPaid(ev, val, opt) {
  if (!!state.paid[ev.key] === val) return;
  applyPaid(ev, val, opt); save();
}
function applyPaid(ev, val, opt) {
  state.paidAdj ||= {};
  if (val) {
    state.paid[ev.key] = true;
    const o = opt || {}, meta = o.via ? { via: o.via, ...(o.pd ? { pd: o.pd } : {}) } : {};
    if (o.via === 'credito') {
      const id = uid();
      state.entries.push({ id, kind: 'expense', name: ev.name, amount: ev.amount, date: o.pd || todayStr(), category: ev.category || 'outros', cardId: o.card, accountId: null, installments: 1, payOf: ev.key, ...(o.inMark ? { inMark: true } : {}) });
      state.paidAdj[ev.key] = { amt: 0, acc: null, at: Date.now(), ...meta, card: o.card, ent: id };
      return;
    }
    const amt = sign(ev) * ev.amount, acc = (o.via && o.acc) || ev.accountId || null, on = o.pd || ev.date;
    if (on && on > todayStr()) state.paidAdj[ev.key] = { amt, acc, on, pending: true, ...meta };
    else state.paidAdj[ev.key] = { amt, acc, at: atFor(acc, on, o.inc), ...meta }; // o saldo é calculado a partir daqui
  } else {
    delete state.paid[ev.key];
    undoPaidAdj(ev.key, ev);
  }
}
// Forma/banco/data já informados de um pagamento (para refazer igual ao editar o item)
function payOpts(key) {
  const a = (state.paidAdj || {})[key];
  return a && a.via && !a.lab && !a.lacc ? { via: a.via, acc: a.acc, pd: a.pd, card: a.card } : null;
}
// Devolve ao saldo o que a marcação de pago tirou. Sem registro: se veio do extrato (conciliado), o saldo
// já é o do banco e não muda; marcação antiga (antes do registro) desfaz pelo valor do item.
function undoPaidAdj(key, ev) {
  const adj = (state.paidAdj || {})[key];
  if (adj) {
    delete state.paidAdj[key];
    if (adj.ent) state.entries = state.entries.filter(x => x.id !== adj.ent); // crédito: a compra sai da fatura
    if (adj.lab !== 'noadj') return; // sem o registro, o saldo calculado volta sozinho
  }
  if (!ev || state.tx.some(t => t.matched === key)) return;
  const a = hasAccounts() && anchorOf(ev.accountId);
  if (a && mkCurrent(a) && inAnchor(a.id, ev.date) === true) return; // saldo já conferido depois desse item: não muda
  adjustBalance(-sign(ev) * ev.amount, ev.accountId);
}
// Pagamentos marcados com data futura saem do saldo quando o dia chega
function settlePaidAdj() {
  const t = todayStr(); let changed = false;
  for (const a of Object.values(state.paidAdj || {})) if (a && a.pending && a.on <= t) { a.at = toDate(a.on).getTime(); // hora do dia agendado (igual nos dois aparelhos)
     delete a.pending; delete a.on; changed = true; }
  if (changed) save();
}
const pendingPaid = key => !!((state.paidAdj || {})[key] || {}).pending;
// Mantém "pago" e ajustes de saldo coerentes com os itens (item 11): conta fixa/lançamento pago que teve o valor,
// a conta ou o "valor só neste mês" alterado passa a valer o novo valor; item, conta fixa ou cartão excluído
// leva junto as marcações órfãs (e o saldo calculado se ajusta sozinho). Faturas pagas não são repactuadas:
// o valor pago é o que foi pago.
function repricePaid() {
  const P = state.paid, A = state.paidAdj ||= {}, has = (arr, id) => arr.some(x => x.id === id);
  const alive = k => { const [t, id] = k.split(':'); return t === 'e' ? has(state.entries, id) : t === 'r' ? has(state.recurring, id) : t === 'c' ? has(state.cards, id) : true; };
  let ch = false;
  for (const k of new Set([...Object.keys(P), ...Object.keys(A)])) {
    if (k.startsWith('x:')) continue;
    if (!alive(k)) { delete P[k]; delete A[k]; ch = true; continue; }
    const a = A[k]; if (!a || !a.amt || a.recon || !/^[er]:/.test(k)) continue;
    let ev; try { ev = findEv(k); } catch { ev = null; }
    if (!ev) continue;
    const amt = sign(ev) * ev.amount, acc = a.via ? a.acc || null : ev.accountId || null; // banco escolhido no pagamento fica
    if (Math.abs(amt - a.amt) >= 0.005 || (a.acc || null) !== acc) { a.amt = amt; a.acc = acc; ch = true; }
  }
  return ch;
}

// ================= Componentes =================
function itemRow(ev, opts = {}) {
  const [st, cls] = evStatus(ev);
  const inc = ev.kind === 'income';
  const sub = opts.sub ?? (ev.type === 'card' ? 'Fatura do cartão' : ev.type === 'recurring' ? (inc ? 'Receita fixa' : 'Conta fixa') : (CATS[ev.category] || CATS.outros).name);
  return `<button class="item ${ev.paid ? 'paid' : ''}" data-ev="${esc(ev.key)}">
    <div class="ic ${ev.paid ? 'done' : inc ? 'inc' : ''}">${ev.paid ? ic('check') : ic(evIcon(ev))}</div>
    <div class="grow"><div class="t">${esc(ev.name)}</div><div class="s">${esc(sub)} · <span class="badge ${cls}">${st}</span></div></div>
    <div class="v ${inc && !ev.paid ? 'pos' : ''}">${inc ? '+ ' : ''}${money(ev.amount)}</div>
  </button>`;
}
const card = (inner, cls = '') => `<section class="card ${cls}">${inner}</section>`;
// Barra de limite: alerta a partir de 90% de uso, perigo acima do limite
const limLevel = (used, limit) => used > limit ? 'is-over' : used >= limit * 0.9 ? 'is-near' : '';
const linkRow = (icon, label, value, action, extra = '') => `<button class="link-row" data-action="${action}" ${extra}>${icon ? `<span class="lr-ic">${ic(icon)}</span>` : ''}<span class="grow">${label}</span>${value !== '' && value != null ? `<span class="lr-v">${value}</span>` : ''}${ic('right', 'chev')}</button>`;
// Remove um lançamento devolvendo ao saldo o que ele tinha tirado
function forgetEntry(id) {
  const e = state.entries.find(x => x.id === id), key = 'e:' + id;
  if (e && state.paid[key]) undoPaidAdj(key, { key, kind: e.kind, amount: e.amount, accountId: e.accountId });
  delete state.paid[key];
  if (e && e.payOf && ((state.paidAdj || {})[e.payOf] || {}).ent === id) { delete state.paid[e.payOf]; delete state.paidAdj[e.payOf]; } // compra criada ao pagar no crédito
  state.entries = state.entries.filter(x => x.id !== id);
}
const findEv = key => {
  const [type, id, ym] = key.split(':');
  if (type === 'e') { const e = state.entries.find(x => x.id === id); return e && eventsOf(ymOf(e.date)).find(x => x.key === key); }
  return eventsOf(ym).find(x => x.key === key);
};

// ================= Telas =================
// Barra de baixo: Início · Extrato · (+) · Cartões · Menu. O resto fica no Menu (grade) e no Perfil (foto, canto superior esquerdo).
const TABS = [
  ['home', 'Início', 'home'], ['ext', 'Extrato', 'list'], ['add', 'Adicionar', 'plus'],
  ['cards', 'Cartões', 'card'], ['menu', 'Menu', 'menu'],
];
const MENU_TABS = ['menu', 'bills', 'rides', 'pay', 'cal'];
function renderTabs() {
  const cur = MENU_TABS.includes(ui.tab) ? 'menu' : ui.tab;
  $('#tabbar').innerHTML = TABS.map(([k, l, i]) => k === 'add'
    ? `<button data-action="add" class="plus" aria-label="Adicionar"><span class="pill">${ic(i)}</span><span class="lbl">${l}</span></button>`
    : `<button data-tab="${k}" class="${cur === k ? 'on' : ''}"><span class="pill">${ic(i)}</span>${l}</button>`).join('');
}
function render() {
  renderTabs();
  // v65: cada tela só é procurada quando pedida — um arquivo que ainda não carregou não derruba as outras
  const opt = (name, fn) => () => (typeof window[name] === 'function' ? fn : viewHome)();
  const routes = { home: () => viewHome(), ext: () => viewExt(), cal: () => viewCal(), pay: () => viewPay(), cards: () => viewCards(), menu: () => viewMenu(), profile: () => viewProfile(), bills: () => viewBills(), rides: () => viewRides(), report: () => viewReport(), conf: () => viewConf(),
    rcpt: opt('viewRcpt', () => viewRcpt()), inbox: opt('viewInbox', () => viewInbox()), assist: opt('viewAssist', () => viewAssist()) };
  const v = Object.hasOwn(routes, ui.tab) ? routes[ui.tab] : routes.home;
  // Uma tela que falhar ao desenhar não deixa o app em branco: mostra o erro e caminhos de volta
  let html;
  try { html = v(); } catch (e) {
    console.error(e);
    html = `<div class="wrap view-err">${card(emptyState('warn', 'Esta tela não abriu', 'Seus dados continuam guardados neste aparelho. Toque em Tentar de novo; se continuar, volte ao Início e copie o Diagnóstico.', `<button class="btn primary" data-action="retry-render">Tentar de novo</button>${ui.tab !== 'home' ? '<button class="btn outline" data-tab="home">Ir para o Início</button>' : ''}`))}</div>`;
  }
  $('#view').innerHTML = `<div class="wrap net-wrap" id="net-strip" hidden></div>` + html;
  paintNet();
  if (ui.tab === 'cards' && !$('.view-err')) bindCardStrip();
}
// Faixa "sem internet": o app segue funcionando com os dados deste aparelho
function paintNet() {
  const el = $('#net-strip'); if (!el) return;
  el.hidden = navigator.onLine; $('#view').classList.toggle('is-offline', !navigator.onLine);
  el.innerHTML = navigator.onLine ? '' : `<div class="alert-strip warn" role="status">${ic('warn')}<span class="grow"><b>Sem internet.</b> Tudo continua funcionando neste aparelho; a sincronização volta sozinha.</span></div>`;
}
window.addEventListener('online', paintNet);
window.addEventListener('offline', paintNet);
const initialsOf = () => (state.profile.name || 'Eu').split(/\s+/).map(s => s[0]).slice(0, 2).join('').toUpperCase();
const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const avatarHtml = (cls = '') => state.profile.photo && PHOTO_RE.test(state.profile.photo)
  ? `<span class="avatar ${cls}" style="background-image:url(${state.profile.photo})"></span>`
  : `<span class="avatar ${cls}">${esc(initialsOf())}</span>`;
function pageTitle(t, back) {
  return `<div class="wrap page-title">${back ? `<button class="icon-btn" data-tab="${back}" aria-label="Voltar">${ic('left')}</button>` : `<button class="avatar-btn" data-tab="profile" aria-label="Perfil">${avatarHtml()}</button>`}<h1>${t}</h1><button class="icon-btn" data-action="toggle-hide" aria-label="Mostrar/ocultar valores">${ic(state.hidden ? 'eyeoff' : 'eye')}</button></div>`;
}

// ---------- Aviso de vencimento (faixa no Início) ----------
// Vencidas não pagas (mês anterior e atual, como no "A seguir") + contas que vencem hoje ou amanhã.
// Depois de tocada ou fechada, só volta no dia seguinte ou se entrar conta nova no aviso.
// O "já vi" fica só neste aparelho (localStorage), fora dos dados sincronizados.
const DUE_SEEN = 'planner.dueseen';
function dueItems(t) {
  const ym = ymOf(t), n = toDate(t); n.setDate(n.getDate() + 1);
  const tm = `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`;
  const late = [...eventsOf(ymAdd(ym, -1)), ...eventsOf(ym)].filter(e => !e.paid && e.kind === 'expense' && e.date < t);
  const soon = [...eventsOf(ym), ...(ymOf(tm) !== ym ? eventsOf(ymOf(tm)) : [])].filter(e => !e.paid && e.kind === 'expense' && (e.date === t || e.date === tm));
  return { late, today: soon.filter(e => e.date === t), tomorrow: soon.filter(e => e.date === tm) };
}
function dueSeen(t, keys) {
  try { const s = JSON.parse(localStorage.getItem(DUE_SEEN)); return s && s.day === t && keys.every(k => s.keys.includes(k)); } catch { return false; }
}
function markDueSeen() {
  const t = todayStr(), d = dueItems(t), keys = [...d.late, ...d.today, ...d.tomorrow].map(e => e.key);
  localStorage.setItem(DUE_SEEN, JSON.stringify({ day: t, keys }));
}
function dueStripHtml(t) {
  const d = dueItems(t), all = [...d.late, ...d.today, ...d.tomorrow];
  if (!all.length || dueSeen(t, all.map(e => e.key))) return '';
  const tot = l => round2(l.reduce((s, e) => s + e.amount, 0));
  const val = l => state.hidden ? '' : ` · ${money(tot(l))}`; // com o olho ligado, sem valores
  let msg;
  if (d.late.length) {
    msg = d.late.length === 1 ? `<b>1 conta vencida:</b> ${esc(d.late[0].name)}${val(d.late)}` : `<b>${d.late.length} contas vencidas</b>${val(d.late)}`;
    const nx = d.today.length + d.tomorrow.length;
    if (nx) msg += ` · mais ${nx} até amanhã`;
  } else {
    const [when, l] = d.today.length ? ['Hoje', d.today] : ['Amanhã', d.tomorrow];
    msg = l.length === 1 ? `<b>${when} vence</b> ${esc(l[0].name)}${val(l)}` : `<b>${when} vencem ${l.length} contas</b>${val(l)}`;
    if (d.today.length && d.tomorrow.length) msg += ` · mais ${d.tomorrow.length} amanhã`;
  }
  // Pagamentos no mês da conta mais antiga do aviso
  const goYm = ymOf(all.map(e => e.date).sort()[0]);
  return `<div class="due-strip alert-strip ${d.late.length ? '' : 'warn'}" role="status">
    <button class="due-go" data-action="due-go" data-ym="${goYm}">${ic(d.late.length ? 'warn' : 'bell')}<span class="grow">${msg}</span>${ic('right', 'chev')}</button>
    <button class="icon-btn due-x" data-action="due-x" aria-label="Fechar aviso até amanhã">${ic('close')}</button></div>`;
}
function viewHome() {
  const t = todayStr(), ym = ymOf(t), name = state.profile.name || 'você';
  const proj = projectionMap(ym), endBal = proj[mkDate(ym, dim(ym))] ?? totalBalance(), bal = totalBalance();
  const cs = contaSummary(contaTxOfMonth(ym)), credit = round2(creditOfMonth(ym).reduce((s, r) => s + r.inv.total, 0));
  const evs = eventsOf(ym);
  const late = [...eventsOf(ymAdd(ym, -1)), ...evs].filter(e => !e.paid && e.kind === 'expense' && e.date < t);
  const toPay = evs.filter(e => !e.paid && e.kind === 'expense' && e.date >= t);
  const toRecv = evs.filter(e => !e.paid && e.kind === 'income');
  const paid = evs.filter(e => e.paid && e.kind === 'expense');
  const sum = a => a.reduce((s, e) => s + e.amount, 0);
  const upcoming = [...late, ...toPay, ...eventsOf(ymAdd(ym, 1)).filter(e => !e.paid && e.kind === 'expense')].slice(0, 5);
  const empty = !state.cards.length && !state.recurring.length && !state.entries.length && !state.accounts.length;
  const accs = hasAccounts();

  const cardsHtml = state.cards.length ? `<div class="cc-strip">${state.cards.map((c, i) => {
    const inv = invoice(c, openInvoiceYm(c)), used = cardUsed(c), pct = c.limit ? Math.min(100, used / c.limit * 100) : 0;
    return `<button class="cc-mini" data-action="open-card" data-i="${i}">
      <div class="row small"><span class="mc"><i></i><i></i></span><span class="grow">${esc(c.name)}${c.last4 ? ' · ' + esc(c.last4) : ''}</span></div>
      <div class="label">Fatura aberta</div><div class="mid">${money(inv.total)}</div>
      <div class="small">Vence ${shortDate(inv.due)} · melhor compra dia ${bestBuyDay(c)}</div>
      ${c.limit ? `<div class="bar ${limLevel(used, c.limit)}"><i style="width:${pct}%"></i></div><div class="small">Disponível ${money(c.limit - used)}${limScan(c).review.length ? ' · a confirmar' : ''}</div>` : ''}
    </button>`;
  }).join('')}</div>` : card(`<div class="empty">Nenhum cartão ainda.<div class="btns"><button class="btn outline" data-action="new" data-kind="card">Adicionar cartão</button></div></div>`);

  // 1) Saldo: a peça principal da tela
  const balance = card(`
    <div class="bal-top"><span class="lbl">${accs ? 'Saldo disponível' : 'Meu saldo'}${accs ? ` · ${state.accounts.length} ${state.accounts.length > 1 ? 'contas' : 'conta'}` : ''}</span>
      ${accs ? '' : '<button class="text-btn" data-action="edit-balance">Atualizar</button>'}
      <button class="icon-btn" data-action="toggle-hide" aria-label="${state.hidden ? 'Mostrar valores' : 'Ocultar valores'}">${ic(state.hidden ? 'eyeoff' : 'eye')}</button></div>
    <div class="bal-value ${bal < 0 ? 'neg' : ''} ${money(bal).length > 14 ? 'is-long' : ''}">${money(bal)}</div>
    <div class="bal-proj">Previsto para ${shortDate(mkDate(ym, dim(ym)))}: <b class="${endBal < 0 ? 'neg' : ''}">${money(endBal)}</b></div>
    ${accs ? `<div class="bal-accs">${state.accounts.map(a => `<button class="bal-acc" data-action="edit-acc" data-id="${a.id}">${bankDot(a.bank)}<span class="grow">${esc(a.name)}</span><b class="${!a.noBase && accBal(a) < 0 ? 'neg' : ''}">${accBalTxt(a)}</b></button>`).join('')}</div>` : ''}
  `, 'bal-card');

  // 2) Ações rápidas logo abaixo do saldo
  const quick = `<div class="quick">
    <button data-action="new" data-kind="expense"><span class="sq">${ic('expense')}</span>Despesa</button>
    <button data-action="new" data-kind="income"><span class="sq">${ic('income')}</span>Receita</button>
    ${accs ? `<button data-action="import"><span class="sq">${ic('upload')}</span>Importar extrato</button>` : ''}
    <button data-action="new" data-kind="recurring"><span class="sq">${ic('repeat')}</span>Conta fixa</button>
    <button data-tab="cal"><span class="sq">${ic('calendar')}</span>Calendário</button>
    <button data-action="new" data-kind="card"><span class="sq">${ic('card')}</span>Cartão</button>
  </div>`;

  // 3) O que vence em seguida (vencidos primeiro, com faixa de alerta)
  const next = `${late.length ? `<button class="alert-strip" data-action="go-pay">${ic('warn')}<span class="grow"><b>${late.length} ${late.length > 1 ? 'contas vencidas' : 'conta vencida'}</b> · ${money(sum(late))}</span>${ic('right', 'chev')}</button>` : ''}
    ${card(upcoming.length ? upcoming.map(e => itemRow(e)).join('') : `<div class="empty">Nada pendente por enquanto. Quando cadastrar contas fixas e cartões, os vencimentos aparecem aqui.</div>`)}`;

  // 4) Resumo do mês
  const summary = card(`
    <div class="month-sum">
      <button data-action="go-pay"><div class="k">A receber</div><div class="v pos">${money(sum(toRecv))}</div></button>
      <button data-action="go-pay"><div class="k">A pagar</div><div class="v ${late.length ? 'neg' : ''}">${money(sum(toPay) + sum(late))}</div></button>
      <button data-action="go-pay"><div class="k">Pago</div><div class="v">${money(sum(paid))}</div></button>
    </div>
    <div class="sep"></div>
    <button class="mv-row" data-action="ext-go" data-v="conta"><span class="ico">${ic('pix')}</span><span class="grow"><span class="t">Conta corrente</span><span class="small">Pix, débito, transferências e boletos</span></span>${ic('right', 'chev')}</button>
    <div class="kv"><span class="grow">Entradas</span><b class="pos">${money(cs.in)}</b></div>
    <div class="kv"><span class="grow">Saídas</span><b>${money(cs.out)}</b></div>
    <div class="kv"><span class="grow">Pagamento de faturas</span><b>${money(cs.fatura)}</b></div>
    <div class="sep"></div>
    <button class="mv-row" data-action="ext-go" data-v="credito"><span class="ico">${ic('card')}</span><span class="grow"><span class="t">Cartão de crédito</span><span class="small">Faturas que vencem em ${monthLabel(ym)}</span></span><b>${money(credit)}</b>${ic('right', 'chev')}</button>
  `);

  return `
  <header class="header"><div class="wrap">
    <button class="avatar-btn" data-tab="profile" aria-label="Perfil">${avatarHtml()}</button>
    <button class="home-hello" data-tab="profile"><h1>Olá, ${esc(name)}</h1><span class="sub">${dayLabel(t)}</span></button>
    <div class="spacer"></div>
    <span id="sync-ind"></span>
  </div></header>
  <div class="hero"><div class="wrap">
    ${dueStripHtml(t)}
    <div class="cols">
      <div>
        ${balance}
        ${mpCardHtml()}
        ${ibHomeHtml()}
        ${quick}
        ${empty ? card(`<div class="card-head">${ic('sparkle')}<span class="grow strong">Comece por aqui</span></div>
          <p class="small">Cadastre seus cartões (com dia de fechamento e vencimento), suas contas fixas e seu salário. O calendário calcula sozinho quanto sobra em cada dia do mês.</p>
          <div class="btns"><button class="btn primary" data-action="onboard">Configurar agora</button><button class="btn outline" data-action="demo">Ver exemplo</button></div>`) : ''}
        <div class="section-title"><span class="grow">A seguir</span><button class="more" data-action="go-pay">Ver todos</button></div>
        ${next}
      </div>
      <div>
        <div class="section-title">Resumo de ${monthLabel(ym)}</div>
        ${summary}
        ${typeof homeBillsHtml === 'function' ? homeBillsHtml() : ''}
        <div class="section-title">Cartões</div>
        ${cardsHtml}
      </div>
    </div>
  </div></div>`;
}
function viewCal() {
  const ym = ui.calYm, t = todayStr();
  const evs = eventsOf(ym), proj = projectionMap(ym);
  const byDay = {};
  for (const e of evs) (byDay[e.date] ||= []).push(e);
  const first = toDate(ym + '-01').getDay();
  let cells = '';
  for (let i = 0; i < first; i++) cells += `<div class="d out"></div>`;
  for (let d = 1; d <= dim(ym); d++) {
    const ds = mkDate(ym, d), list = byDay[ds] || [], b = proj[ds];
    const dots = list.slice(0, 4).map(e => `<span class="dot ${e.paid ? 'done' : e.kind === 'income' ? 'inc' : ds < t ? 'late' : ''}"></span>`).join('');
    cells += `<button class="d ${ds === t ? 'today' : ''} ${ds === ui.calSel ? 'sel' : ''}" data-day="${ds}" aria-pressed="${ds === ui.calSel}"${ds === t ? ' aria-current="date"' : ''}>
      <span class="n">${d}</span><span class="dots">${dots}</span>
      ${b !== undefined ? `<span class="b ${b < 0 ? 'neg' : ''}">${shortMoney(b)}</span>` : ''}
    </button>`;
  }
  const inc = evs.filter(e => e.kind === 'income').reduce((s, e) => s + e.amount, 0);
  const exp = evs.filter(e => e.kind === 'expense').reduce((s, e) => s + e.amount, 0);
  const endBal = proj[mkDate(ym, dim(ym))];
  const sel = ymOf(ui.calSel) === ym ? ui.calSel : null;
  const selList = sel ? (byDay[sel] || []) : [];
  return `${pageTitle('Calendário')}
  <div class="wrap cal-page"><div class="cols">
    <div>
      ${card(`
        <div class="monthnav month-pill">
          <button class="icon-btn" data-action="cal-prev" aria-label="Mês anterior">${ic('left')}</button>
          <h2>${monthYear(ym)}</h2>
          <button class="icon-btn" data-action="cal-next" aria-label="Próximo mês">${ic('right')}</button>
        </div>
        <div class="cal">${['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map(w => `<div class="wd">${w}</div>`).join('')}${cells}</div>
        <div class="legend"><span><i class="pay"></i>A pagar</span><span><i class="inc"></i>A receber</span><span><i class="late"></i>Vencido</span><span><i class="done"></i>Pago</span><span>Número = saldo previsto</span></div>
      `)}
    </div>
    <div>
      ${card(`
        ${endBal !== undefined ? `<div class="sum-lbl">Saldo previsto no fim de ${monthLabel(ym)}</div>
        <div class="sum-value ${endBal < 0 ? 'neg' : ''}">${money(endBal)}</div><div class="sep"></div>` : ''}
        <div class="month-sum">
          <div><span class="k">${ic('income')} Entradas do mês</span><span class="v pos">${money(inc)}</span></div>
          <div><span class="k">${ic('expense')} Saídas do mês</span><span class="v">${money(exp)}</span></div>
        </div>
      `)}
      ${sel ? card(`
        <div class="card-head"><span class="grow strong">${dayLabel(sel)}</span></div>
        ${proj[sel] !== undefined ? `<div class="kv"><span class="grow">Saldo previsto ao fim do dia</span><b class="${proj[sel] < 0 ? 'neg' : ''}">${money(proj[sel])}</b></div>` : ''}
        <div class="mt-2">${selList.length ? selList.map(e => itemRow(e)).join('') : emptyState('calendar', 'Nada neste dia', 'Nenhum lançamento previsto para este dia.')}</div>
        <div class="btns"><button class="btn outline" data-action="new" data-kind="expense" data-date="${sel}">+ Despesa neste dia</button></div>
      `) : `<p class="note">Toque num dia do calendário para ver o que vence nele.</p>`}
    </div>
  </div></div>`;
}

function viewPay() {
  const ym = ui.payYm, t = todayStr();
  const evs = eventsOf(ym);
  const exp = evs.filter(e => e.kind === 'expense'), inc = evs.filter(e => e.kind === 'income');
  const late = exp.filter(e => !e.paid && e.date < t), open = exp.filter(e => !e.paid && e.date >= t), done = exp.filter(e => e.paid);
  const sum = a => round2(a.reduce((s, e) => s + e.amount, 0));
  const total = round2(sum(late) + sum(open)), all = round2(total + sum(done)), pct = all > 0 ? Math.min(100, Math.max(0, sum(done) / all * 100)) : 0;
  const tabs = [-1, 0, 1, 2].map(n => ymAdd(ymOf(t), n));
  // Mês com ano quando não é o ano corrente (ex.: "Janeiro 2027")
  const tabLbl = m => cap(monthLabel(m)) + (m.slice(0, 4) !== t.slice(0, 4) ? ' ' + m.slice(0, 4) : '');
  const block = (title, list, empty, cls = '') => `<div class="section-title ${cls}"><span class="grow">${title}</span>${list.length ? `<span class="count">${list.length}</span>` : ''}</div>${card(list.length ? list.map(e => itemRow(e)).join('') : empty)}`;
  const recs = state.recurring.length ? state.recurring.map(r => `<button class="item" data-action="edit-rec" data-id="${r.id}">
      <div class="ic ${r.kind === 'income' ? 'inc' : ''}">${ic((CATS[r.category] || CATS.outros).icon)}</div>
      <div class="grow"><div class="t">${esc(r.name)}</div><div class="s">Todo dia ${r.day}${r.end ? ' · até ' + monthYear(r.end) : ''}</div></div>
      <div class="v ${r.kind === 'income' ? 'pos' : ''}">${money(r.amount)}</div></button>`).join('') + `<div class="btns"><button class="btn outline" data-action="new" data-kind="recurring">+ Nova conta fixa</button></div>`
    : emptyState('repeat', 'Nenhuma conta fixa', 'Cadastre luz, internet, aluguel e salário uma vez só: eles aparecem sozinhos todo mês.', `<button class="btn primary" data-action="new" data-kind="recurring">+ Nova conta fixa</button>`);
  return `${pageTitle('Pagamentos')}
  <div class="wrap pay-page">
    <div class="chips chips-scroll month-chips" role="tablist">${tabs.map(m => `<button role="tab" aria-selected="${m === ym}" class="chip ${m === ym ? 'on' : ''}" data-action="pay-ym" data-ym="${m}">${tabLbl(m)}</button>`).join('')}</div>
    <div class="cols"><div>
      ${card(`<div class="sum-lbl">A pagar em ${monthLabel(ym)}</div>
        <div class="sum-value ${late.length ? 'neg' : ''}">${money(total)}</div>
        ${all ? `<span class="meter pay-meter"><i style="width:${pct}%"></i></span><div class="note">${money(sum(done))} pagos de ${money(all)} das contas do mês</div>` : ''}
        <div class="sep"></div>
        <div class="month-sum">
          <div><span class="k">${ic('warn')} Vencidos</span><span class="v ${late.length ? 'neg' : ''}">${money(sum(late))}</span></div>
          <div><span class="k">${ic('barcode')} A vencer</span><span class="v">${money(sum(open))}</span></div>
          <div><span class="k">${ic('check')} Pagos</span><span class="v">${money(sum(done))}</span></div>
        </div>`)}
      ${late.length ? block('Vencidos', late, '', 'is-late') : ''}
      ${block('A vencer', open, emptyState('check', 'Nada a vencer neste mês', late.length ? 'Só faltam os vencidos acima.' : 'Tudo em dia por aqui.'))}
      ${block('Receitas', inc, emptyState('income', 'Nenhuma receita prevista', 'Cadastre o salário como receita fixa para ver aqui o que entra no mês.', `<button class="btn outline" data-action="new" data-kind="recurring-income">+ Nova receita fixa</button>`))}
    </div><div>
      ${done.length ? block('Pagos', done, '') : ''}
      <div class="section-title">Contas e receitas fixas</div>
      ${card(recs)}
    </div></div>
  </div>`;
}
function viewCards() {
  if (!state.cards.length) return `${pageTitle('Cartões')}<div class="wrap">${card(emptyState('card', 'Nenhum cartão ainda', 'Adicione seu primeiro cartão de crédito, com dia de fechamento e vencimento, para acompanhar faturas, parcelas e o limite.', `<button class="btn primary" data-action="new" data-kind="card">Adicionar cartão</button>`))}</div>`;
  ui.cardIdx = Math.min(ui.cardIdx, state.cards.length - 1);
  const c = state.cards[ui.cardIdx];
  const ym = ui.cardYm || openInvoiceYm(c);
  const inv = invoice(c, ym), used = cardUsed(c);
  const statusLbl = { aberta: 'Fatura aberta', fechada: 'Fatura fechada', vencida: 'Fatura vencida', paga: 'Fatura paga', 'sem compras': 'Fatura sem compras', prevista: 'Fatura prevista (parcelas)' }[inv.status] || 'Fatura';
  const credit = !state.hidden && inv.total < 0 && !inv.paid;
  const badge = inv.status === 'paga' ? 'ok' : inv.status === 'vencida' ? 'late' : inv.status === 'fechada' ? 'soon' : '';
  const groups = {};
  for (const x of inv.items) (groups[x.e.date] ||= []).push(x);
  const strip = state.cards.map((k, i) => {
    const ki = invoice(k, openInvoiceYm(k));
    return `<button class="cc ${i === ui.cardIdx ? '' : 'dim'}" data-action="pick-card" data-i="${i}" aria-pressed="${i === ui.cardIdx}" style="background:linear-gradient(135deg, ${k.color}, ${k.color}dd)">
      <div class="top"><span><span class="mc"><i></i><i></i></span>Crédito</span><span>${esc(k.last4 || '')}</span></div>
      <div><div class="name">${esc(k.name)}</div><div class="cc-lbl">Fatura aberta</div><div class="val">${money(ki.total)}</div></div>
    </button>`;
  }).join('');
  const pct = c.limit ? Math.min(100, Math.max(0, used / c.limit * 100)) : 0;
  const hasImp = !!state.invoices[`${c.id}:${ym}`];
  // 1) Fatura do mês: a peça principal
  const dupOf = hasImp ? possibleDupOf(c.id, ym) : null;
  const dupHtml = dupOf ? `<div class="alert-strip warn dup-strip" role="status">${ic('warn')}<span class="grow"><b>Possível fatura repetida.</b> A maior parte das compras desta fatura também está na fatura de ${monthYear(dupOf)}.</span></div>
    <div class="btns btns-flush">${lock67(c.id, ym) ? '' : `<button class="btn outline danger-text" data-action="del-dup-inv" data-id="${c.id}" data-ym="${ym}" data-dup="${dupOf}">Excluir esta cópia</button>`}<button class="btn outline" data-action="keep67" data-id="${c.id}" data-ym="${ym}" data-dup="${dupOf}">São diferentes</button><button class="btn ghost" data-action="inv-go" data-ym="${dupOf}">Ver ${monthLabel(dupOf)}</button></div>` : '';
  const invCard = card(`
    <div class="monthnav inv-nav">
      <button class="icon-btn" data-action="inv-prev" aria-label="Fatura anterior">${ic('left')}</button>
      <h2>${monthYear(ym)}</h2>
      <button class="icon-btn" data-action="inv-next" aria-label="Próxima fatura">${ic('right')}</button>
    </div>
    <div class="row"><span class="grow sum-lbl">${credit ? 'Crédito na fatura' : statusLbl}</span><span class="badge ${badge}">${credit ? 'crédito' : inv.status}</span></div>
    <div class="sum-value">${money(inv.total)}</div>
    ${fmSummary(c, inv)}${typeof cmpBtn67 === 'function' ? cmpBtn67(c, ym) : ''}
    <div class="inv-dates"><span>Fecha ${shortDate(inv.closing)}</span><span>Vence ${shortDate(inv.due)}</span><span class="best">Melhor compra: dia ${bestBuyDay(c)}</span></div>
    <div class="btns">
      ${inv.total > 0 ? `<button class="btn primary" data-action="toggle-inv" data-key="${inv.key}">${inv.paid ? 'Desmarcar' : 'Marcar paga'}</button>` : ''}
      <button class="btn outline" data-action="edit-card" data-id="${c.id}">Editar cartão</button>
    </div>
    ${inv.paid ? '' : `<button class="btn outline block mt-2" data-action="fat" data-id="${c.id}" data-ym="${ym}">Conferir fatura</button>`}
    ${pcList(c.id).length ? `<button class="btn outline block mt-2" data-action="pc-hist" data-id="${c.id}">Correções de parcelas</button>` : ''}`);
  // 2) Limite com barra de uso
  const limitCard = card(`<div class="row"><span class="grow sum-lbl">Limite disponível${c.limit && limScan(c).review.length ? ' (a confirmar)' : ''}</span><b class="lim-v">${c.limit ? money(c.limit - used) : '—'}</b></div>
    ${c.limit ? `<span class="meter lim-meter ${limLevel(used, c.limit)}"><i style="width:${pct}%"></i></span><div class="note">Usado ${money(used)} de ${money(c.limit)}${used > c.limit ? ' · acima do limite' : used >= c.limit * 0.9 ? ' · perto do limite' : ''}</div>` : `<div class="note">Informe o limite em Editar cartão para acompanhar quanto ainda dá para usar.</div>`}${limNotice(c)}${lrBlock(c)}`);
  // 3) Ajustes da fatura (menos usados, ficam por último e discretos)
  const adjust = inv.total > 0 || hasImp ? card(`<div class="card-title">Ajustes desta fatura</div>
    ${inv.total > 0 ? `<p class="note">Vencimento no mês errado? Mude o mês desta fatura:</p>
      <div class="btns"><button class="btn outline" data-action="move-inv" data-id="${c.id}" data-ym="${ym}" data-to="${ymAdd(ym, -1)}">${ic('left')} ${monthLabel(ymAdd(ym, -1))}</button><button class="btn outline" data-action="move-inv" data-id="${c.id}" data-ym="${ym}" data-to="${ymAdd(ym, 1)}">${monthLabel(ymAdd(ym, 1))} ${ic('right')}</button></div>` : ''}
    ${hasImp ? `<button class="btn ghost danger-text" data-action="del-imp-inv" data-id="${c.id}" data-ym="${ym}">Excluir fatura importada</button>`
      : `<button class="btn ghost danger-text" data-action="skip-inv" data-key="${inv.key}" data-id="${c.id}" data-ym="${ym}">Esta fatura não existe: excluir</button>`}`) : '';
  const dayTot = l => round2(l.reduce((s, x) => s + x.p.amount, 0));
  return `${pageTitle('Cartões')}
  <div class="wrap cards-page">
    <div class="cc-strip" id="ccstrip">${strip}</div>
    ${state.cards.length > 1 ? `<div class="dots-nav">${state.cards.map((_, i) => `<i class="${i === ui.cardIdx ? 'on' : ''}"></i>`).join('')}</div>` : ''}
    <div class="cols"><div>
      ${dupHtml}${invCard}
      <div class="quick">
        <button data-action="new" data-kind="expense" data-card="${c.id}"><span class="sq">${ic('cart')}</span>Nova compra</button>
        <button data-action="import-card" data-id="${c.id}"><span class="sq">${ic('upload')}</span>Importar fatura</button>
        <button data-action="new" data-kind="card"><span class="sq">${ic('plus')}</span>Novo cartão</button>
      </div>
      ${limitCard}
      ${adjust}
    </div><div>
      <div class="section-title">Compras desta fatura</div>
      ${card(Object.keys(groups).length ? Object.entries(groups).map(([d, list]) => `<div class="day-head"><span class="grow">${dayLabel(d)}</span><span>${money(dayTot(list))}</span></div>${list.map(x => cardItemRow(x, false)).join('')}`).join('')
        : emptyState('cart', 'Nenhuma compra nesta fatura', 'Lance uma compra ou importe a fatura do banco (PDF ou planilha) para ver as compras aqui.', `<button class="btn outline" data-action="import-card" data-id="${c.id}">Importar fatura</button>`))}
    </div></div>
  </div>`;
}
function bindCardStrip() {
  const s = $('#ccstrip'); if (!s) return;
  const el = s.children[ui.cardIdx];
  if (el) s.scrollLeft = el.offsetLeft - (s.clientWidth - el.clientWidth) / 2;
}

function viewProfile() {
  const sc = typeof syncCfg === 'function' && syncCfg();
  return `<div class="profile-top"><div class="wrap">
    <div class="row"><button class="icon-btn on-brand" data-tab="home" aria-label="Voltar">${ic('left')}</button><span class="grow"></span></div>
    <div class="profile-id">
      <button class="avatar-btn big" data-action="photo" aria-label="Alterar foto">${avatarHtml('xl')}<span class="cam">${ic('camera')}</span></button>
      <div class="profile-name">${esc(state.profile.name || 'Seu nome')}</div>
      ${sc && sc.email ? `<div class="profile-mail">${esc(sc.email)}</div>` : ''}
      <div class="profile-acts"><button data-action="photo">${state.profile.photo ? 'Trocar foto' : 'Colocar foto'}</button><button data-action="edit-name">Mudar nome</button>${state.profile.photo ? '<button data-action="photo-del">Remover foto</button>' : ''}</div>
    </div>
  </div></div>
  <div class="wrap profile-page"><div class="cols"><div>
    <div class="section-title">Meus dados</div>
    ${card(`
      ${linkRow('user', 'Meu nome', esc(state.profile.name || '—'), 'edit-name')}
      ${linkRow('user', 'Nome completo', esc(state.profile.fullName || '—'), 'edit-fullname')}
      ${hasAccounts() ? '' : linkRow('wallet', 'Saldo em conta', money(profBal()), 'edit-balance')}
      ${linkRow('card', 'Meus cartões', state.cards.length, 'go-cards')}
      ${linkRow('repeat', 'Contas e receitas fixas', state.recurring.length, 'go-pay')}
    `)}
    <div class="section-title">Contas bancárias</div>
    ${card(`${state.accounts.map(accountTile).join('') || emptyState('bank', 'Nenhuma conta cadastrada', 'Cadastre suas contas para ver o saldo de cada banco e importar o extrato.')}
      <div class="btns"><button class="btn outline" data-action="new-acc">+ Adicionar conta</button><button class="btn primary" data-action="import">Importar extrato</button></div>`)}
    <div class="section-title">Segurança</div>
    <div id="sec-slot"></div>
  </div><div>
    <div class="section-title">Backup</div>
    ${card(`
      ${linkRow('download', 'Fazer backup criptografado (exportar)', '', 'export')}
      ${linkRow('upload', 'Restaurar backup (importar)', '', 'restore-backup')}
      <p class="note">Com a sua conta conectada, tudo é salvo sozinho e criptografado na nuvem. O backup em arquivo é uma cópia extra, criptografada: para abri-lo é preciso a senha do planner.</p>
    `)}
    <div class="section-title">Lembretes</div>
    ${card(`
      ${linkRow('calendar', 'Enviar vencimentos para o Calendário', '', 'ics')}
      <p class="note">Gera um arquivo com os próximos 12 meses de contas e faturas, com alerta 2 dias antes e no dia. Abra no iPhone ou no Mac para adicionar ao app Calendário: é assim que você recebe notificações, de graça.</p>
    `)}
    <div class="section-title">Instalar como app</div>
    ${card(`<p class="note note-flush"><b>iPhone:</b> abra no Safari → botão Compartilhar → <b>Adicionar à Tela de Início</b>.<br><b>Mac:</b> no Safari → menu Arquivo → <b>Adicionar ao Dock</b>.</p>`)}
    <div class="section-title is-late">Cuidado</div>
    ${card(`
      ${linkRow('sparkle', '<span class="neg">Carregar dados de exemplo</span>', '', 'demo')}
      ${linkRow('trash', '<span class="neg">Apagar tudo</span>', '', 'wipe')}
      ${sc && sc.uid ? linkRow('close', '<span class="neg">Sair da conta</span>', '', 'logout') : ''}
      <p class="note">Dados de exemplo e Apagar tudo substituem o que está neste aparelho. Faça um backup antes.</p>
    `, 'danger-zone')}
    <p class="app-version">Versão ${APP_VERSION}</p>
  </div></div></div>`;
}

// ================= Sheets (formulários) =================
function openSheet(html) {
  $('#sheet-root').innerHTML = `<div class="overlay" data-action="close-sheet"><div class="sheet"><div class="grab"></div>${html}</div></div>`;
  const f = $('#sheet-root input:not([type=hidden])'); if (f && matchMedia('(min-width:900px)').matches) f.focus();
  if (typeof paintMk === 'function') paintMk(); const fm = $('#sheet-root form[data-form="entry"]'); if (fm) paintPcNew(fm);
}
// Fechar a folha redesenha a tela se chegaram dados da nuvem enquanto ela estava aberta
const closeSheet = () => { $('#sheet-root').innerHTML = ''; if (ui.renderPending && !ui.gate && !(typeof lk !== 'undefined' && lk.locked)) render(); };
const sheetHead = t => `<h3 class="sheet-head"><span>${t}</span><button class="icon-btn" data-action="close-sheet" aria-label="Fechar">${ic('close')}</button></h3>`;
const field = (label, input, cls = '') => `<label class="field${cls ? ' ' + cls : ''}"><span>${label}</span>${input}</label>`;
const catChips = (cats, sel) => `<div class="chips">${cats.map(k => `<button type="button" class="chip ${k === sel ? 'on' : ''}" data-chip="category" data-v="${k}">${ic(CATS[k].icon)}${CATS[k].name}</button>`).join('')}</div><input type="hidden" name="category" value="${sel}">`;

function formEntry(kind, e = {}, preset = {}) {
  const inc = kind === 'income';
  const cardSel = e.cardId ?? preset.card ?? '';
  const sel = cardSel || (e.accountId ? 'a:' + e.accountId : '');
  const accOpts = state.accounts.map(a => `<option value="a:${a.id}" ${'a:' + a.id === sel ? 'selected' : ''}>${inc ? 'Conta' : 'Débito/Pix'} ${esc(a.name)}</option>`).join('');
  const opts = (accOpts || `<option value="">${inc ? 'Conta / dinheiro' : 'Débito, Pix ou dinheiro'}</option>`) + (inc ? '' : state.cards.map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>Crédito ${esc(c.name)}</option>`).join(''));
  openSheet(`${sheetHead(e.id ? 'Editar lançamento' : inc ? 'Nova receita' : 'Nova despesa')}
  ${e.id && typeof tl65 === 'function' ? tl65('entry', state.entries.find(x => x.id === e.id), preset.ym) : ''}
  <form data-form="entry">
    <input type="hidden" name="id" value="${e.id || ''}"><input type="hidden" name="kind" value="${kind}">
    ${field('Descrição', `<input name="name" required placeholder="${inc ? 'Ex.: Freela, reembolso' : 'Ex.: Mercado, farmácia'}" value="${esc(e.name || '')}">`)}
    <div class="fields2">
      ${field(inc ? 'Valor' : 'Valor total', `<input name="amount" ${state.hidden ? 'class="qr-mask" ' : ''}inputmode="decimal" required placeholder="0,00" pattern="[0-9.,]*[1-9][0-9.,]*" title="Valor maior que zero" value="${fmtInput(e.amount)}">`, 'money')}
      ${field('Data', `<input name="date" type="date" required value="${e.date || preset.date || todayStr()}">`)}
    </div>
    ${inc ? (accOpts ? field('Recebido em', `<select name="payWith">${opts}</select>`) : '') : `<div class="fields2">
      ${field('Pagar com', `<select name="payWith" data-toggle-inst>${opts}</select>`)}
      ${field('Parcelas', `<select name="installments" ${cardSel ? '' : 'disabled'}>${Array.from({ length: 24 }, (_, i) => `<option ${(e.installments || 1) === i + 1 ? 'selected' : ''} value="${i + 1}">${i + 1}x</option>`).join('')}</select>`)}
    </div>`}
    ${inc ? '' : e.id ? (e.cardId ? `<button type="button" class="btn outline block mt-2" data-action="pc" data-id="${e.id}">Corrigir parcelas</button>` : '') : pcFields()}
    <div class="field-lbl">Categoria</div>
    ${catChips(inc ? INC_CATS : EXP_CATS, e.category || (inc ? 'outros' : 'mercado'))}
    ${inc ? '' : `<p class="sheet-hint">No cartão, a compra entra na fatura certa conforme o dia de fechamento. Fora do cartão, desconta do saldo se a data já passou.</p>`}
    <div class="btns">${e.id ? `<button type="button" class="btn danger" data-action="del-entry" data-id="${e.id}">Excluir</button>` : ''}<button class="btn primary">Salvar</button></div>
  </form>`);
}
function formRecurring(r = {}) {
  const kind = r.kind || 'expense';
  openSheet(`${sheetHead(r.id ? 'Editar conta fixa' : 'Nova conta ou receita fixa')}
  <form data-form="recurring">
    <input type="hidden" name="id" value="${r.id || ''}">
    <div class="seg seg-gap"><button type="button" class="${kind === 'expense' ? 'on' : ''}" data-seg="kind" data-v="expense">Conta a pagar</button><button type="button" class="${kind === 'income' ? 'on' : ''}" data-seg="kind" data-v="income">Receita (salário)</button></div>
    <input type="hidden" name="kind" value="${kind}">
    ${field('Nome', `<input name="name" required placeholder="Ex.: Luz, Internet, Aluguel, Salário" value="${esc(r.name || '')}">`)}
    <div class="fields2">
      ${field('Valor mensal', `<input name="amount" inputmode="decimal" required placeholder="0,00" value="${fmtInput(r.amount)}">`, 'money')}
      ${field('Dia do mês', `<input name="day" type="number" min="1" max="31" required value="${r.day || ''}" placeholder="10">`)}
    </div>
    <div class="fields2">
      ${field('Começa em', `<input name="start" type="month" value="${r.start || ymOf(todayStr())}">`)}
      ${field('Termina em (opcional)', `<input name="end" type="month" value="${r.end || ''}">`)}
    </div>
    ${hasAccounts() ? field(kind === 'income' ? 'Cai em qual conta' : 'Sai de qual conta', `<select name="accountId">${state.accounts.map(a => `<option value="${a.id}" ${a.id === r.accountId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`) : ''}
    <div class="field-lbl">Categoria</div>
    ${catChips(kind === 'income' ? INC_CATS : EXP_CATS, r.category || (kind === 'income' ? 'salario' : 'contas'))}
    <div class="btns">${r.id ? `<button type="button" class="btn danger" data-action="del-rec" data-id="${r.id}">Excluir</button>` : ''}<button class="btn primary">Salvar</button></div>
  </form>`);
}
function formCard(c = {}) {
  const color = c.color || CARD_COLORS[state.cards.length % CARD_COLORS.length];
  openSheet(`${sheetHead(c.id ? 'Editar cartão' : 'Novo cartão de crédito')}
  <form data-form="card">
    <input type="hidden" name="id" value="${c.id || ''}"><input type="hidden" name="color" value="${color}">
    ${field('Nome do cartão', `<input name="name" required placeholder="Ex.: Platinum, Nubank" value="${esc(c.name || '')}">`)}
    <div class="fields2">
      ${field('Final (opcional)', `<input name="last4" inputmode="numeric" maxlength="4" placeholder="6156" value="${esc(c.last4 || '')}">`)}
      ${field('Limite', `<input name="limit" inputmode="decimal" placeholder="0,00" value="${fmtInput(c.limit)}">`, 'money')}
    </div>
    <div class="fields2">
      ${field('Dia de fechamento', `<input name="closingDay" type="number" min="1" max="31" required value="${c.closingDay || ''}" placeholder="30">`)}
      ${field('Dia de vencimento', `<input name="dueDay" type="number" min="1" max="31" required value="${c.dueDay || ''}" placeholder="7">`)}
    </div>
    <div class="field-lbl">Cor</div>
    <div class="colors">${CARD_COLORS.map(k => `<button type="button" data-color="${k}" class="${k === color ? 'on' : ''}" style="background:${k}"></button>`).join('')}</div>
    <div class="btns">${c.id ? `<button type="button" class="btn danger" data-action="del-card" data-id="${c.id}">Excluir</button>` : ''}<button class="btn primary">Salvar</button></div>
  </form>`);
}
function sheetEvent(ev) {
  const [st, cls] = evStatus(ev);
  const inc = ev.kind === 'income';
  const r = ev.type === 'recurring' && state.recurring.find(x => x.id === ev.ref);
  const tl = typeof tl65 !== 'function' ? '' : ev.type === 'card' ? tl65('invoice', ev) : ev.type === 'recurring' ? tl65('fixed', ev) : tl65('entry', state.entries.find(x => x.id === ev.ref));
  openSheet(`${sheetHead(esc(tlSafe(ev.name, 'Conta')))}
    ${card(`<div class="sum-lbl">${ev.type === 'card' ? 'Fatura do cartão' : ev.type === 'recurring' ? (inc ? 'Receita fixa' : 'Conta fixa') : (CATS[ev.category] || CATS.outros).name}</div>
      <div class="sum-value ${inc ? 'pos' : ''}">${money(ev.amount)}</div>
      <div class="row mt-2"><span class="grow small">${dayLabel(ev.date)}</span><span class="badge ${cls}">${st}</span></div>
      ${ev.paid && !inc ? `<div class="sep"></div>${linkRow('wallet', payInfo(ev.key), '', 'pay-edit', `data-key="${esc(ev.key)}"`)}${typeof rcptRowFor === 'function' ? rcptRowFor(ev.key) : ''}` : ''}`)}
    ${tl}
    ${r ? `<form data-form="override"><input type="hidden" name="key" value="${ev.key}">
      ${field(`Valor só em ${monthLabel(ymOf(ev.date))} (ex.: conta de luz variou)`, `<input name="amount" inputmode="decimal" value="${fmtInput(ev.amount)}">`, 'money')}
      <button class="btn outline block">Atualizar valor deste mês</button></form>` : ''}
    <div class="btns">
      ${ev.type === 'card' ? `<button class="btn outline" data-action="open-card-id" data-id="${ev.ref}" data-ym="${ev.ym}">Ver fatura / mudar mês</button>` : ''}
      ${r ? `<button class="btn outline" data-action="edit-rec" data-id="${r.id}">Editar conta fixa</button>` : ''}
      ${ev.type === 'entry' ? `<button class="btn outline" data-action="edit-entry" data-id="${ev.ref}">Editar</button>` : ''}
    </div>
    <div class="btns"><button class="btn primary" data-action="toggle-paid" data-key="${ev.key}">${ev.paid ? 'Desmarcar' : inc ? 'Marcar como recebido' : 'Marcar como pago'}</button></div>
    ${ev.type === 'card' ? `<button class="btn ghost danger-text" data-action="skip-inv" data-key="${ev.key}" data-id="${ev.ref}" data-ym="${ev.ym}">Esta fatura não existe: excluir</button>` : ''}
    <p class="note text-center">${ev.paid ? 'Desmarcar devolve o valor ao saldo.' : ev.date > todayStr() ? `Ao marcar, o valor sai do saldo em ${shortDate(ev.date)}, no dia do vencimento.` : `Ao marcar, o saldo em conta é ${inc ? 'somado' : 'descontado'} automaticamente.`}</p>`);
}
function sheetBalance() {
  openSheet(`${sheetHead('Saldo em conta hoje')}
  <form data-form="balance">
    ${field('Quanto você tem na conta agora?', `<input name="balance" inputmode="decimal" value="${fmtInput(profBal())}">`, 'money')}
    <p class="sheet-hint">Use o valor do app do seu banco. A previsão do calendário parte daqui.</p>
    <div class="btns"><button class="btn primary">Salvar</button></div>
  </form>`);
}
function sheetName() {
  openSheet(`${sheetHead('Como quer ser chamado?')}
  <form data-form="name">${field('Nome', `<input name="name" value="${esc(state.profile.name)}">`)}<div class="btns"><button class="btn primary">Salvar</button></div></form>`);
}
function sheetNew() {
  openSheet(`${sheetHead('Adicionar')}
  <div class="tiles">
    <button class="tile" data-action="new" data-kind="expense">${ic('expense')}<span>Despesa</span></button>
    <button class="tile" data-action="new" data-kind="income">${ic('income')}<span>Receita</span></button>
    <button class="tile" data-action="new" data-kind="recurring">${ic('repeat')}<span>Conta fixa</span></button>
    <button class="tile" data-action="new" data-kind="card">${ic('card')}<span>Cartão de crédito</span></button>
    <button class="tile" data-action="ride-new">${ic('car')}<span>Corrida Uber/99</span></button>
    <button class="tile" data-action="import">${ic('upload')}<span>Importar extrato</span></button>
  </div>`);
}

// ================= Ações =================
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2200); }
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function exportIcs() {
  const tym = ymOf(todayStr()), lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Planner Financeiro//PT-BR', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Contas a pagar'];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  for (let i = 0; i < 12; i++) for (const ev of eventsOf(ymAdd(tym, i))) {
    if (ev.paid || ev.date < todayStr()) continue;
    const d = ev.date.replace(/-/g, ''), next = (() => { const x = toDate(ev.date); x.setDate(x.getDate() + 1); return `${x.getFullYear()}${pad(x.getMonth() + 1)}${pad(x.getDate())}`; })();
    const title = `${ev.kind === 'income' ? 'Receber' : 'Pagar'}: ${ev.name} — ${BRL.format(ev.amount)}`.replace(/[,;]/g, m => '\\' + m);
    lines.push('BEGIN:VEVENT', `UID:${ev.key.replace(/:/g, '-')}@planner`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${next}`, `SUMMARY:${title}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${title}`, 'TRIGGER:-P1DT15H', 'END:VALARM', // evento de dia inteiro começa 00:00 → 2 dias antes às 9h
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${title}`, 'TRIGGER:PT9H', 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  download('vencimentos.ics', lines.join('\r\n'), 'text/calendar');
  toast('Arquivo do Calendário gerado');
}
function loadDemo() {
  if ((state.cards.length || state.recurring.length || state.entries.length || state.accounts.length) && !confirm('Isso substitui seus dados atuais por dados de exemplo. Continuar?')) return;
  const t = todayStr(), ym = ymOf(t), d = n => mkDate(ym, n);
  const c1 = uid(), c2 = uid();
  replaceState(Object.assign(blank(), {
    profile: { name: state.profile.name || '', base: 1850, baseAt: Date.now() },
    cards: [
      { id: c1, name: 'Platinum', last4: '6156', color: '#EC7000', closingDay: 30, dueDay: 7, limit: 4000 },
      { id: c2, name: 'Multiplo Gold', last4: '8118', color: '#1E1B6E', closingDay: 25, dueDay: 2, limit: 800 },
    ],
    recurring: [
      { id: uid(), kind: 'income', name: 'Salário', amount: 4200, day: 5, category: 'salario', start: ymAdd(ym, -3) },
      { id: uid(), kind: 'expense', name: 'Aluguel', amount: 1300, day: 10, category: 'moradia', start: ymAdd(ym, -3) },
      { id: uid(), kind: 'expense', name: 'Luz', amount: 180, day: 15, category: 'contas', start: ymAdd(ym, -3) },
      { id: uid(), kind: 'expense', name: 'Internet', amount: 99.9, day: 20, category: 'telefone', start: ymAdd(ym, -3) },
      { id: uid(), kind: 'expense', name: 'Academia', amount: 119.9, day: 12, category: 'saude', start: ymAdd(ym, -3) },
    ],
    entries: [
      { id: uid(), kind: 'expense', name: 'Notebook', amount: 3600, date: mkDate(ymAdd(ym, -2), 14), cardId: c1, installments: 10, category: 'outros' },
      { id: uid(), kind: 'expense', name: 'Mercado', amount: 412.35, date: d(3), cardId: c1, installments: 1, category: 'mercado' },
      { id: uid(), kind: 'expense', name: 'Farmácia', amount: 71.98, date: d(11), cardId: c1, installments: 2, category: 'saude' },
      { id: uid(), kind: 'expense', name: 'Netflix', amount: 44.9, date: d(8), cardId: c2, installments: 1, category: 'assinaturas' },
      { id: uid(), kind: 'expense', name: 'Uber', amount: 32.5, date: d(6), cardId: c2, installments: 1, category: 'transporte' },
      { id: uid(), kind: 'expense', name: 'Restaurante', amount: 128, date: d(9), cardId: c1, installments: 1, category: 'alimentacao' },
      { id: uid(), kind: 'income', name: 'Freela design', amount: 650, date: d(Math.min(dim(ym), 22)), category: 'outros' },
    ],
  }));
  // marca como pagos os itens fixos que já passaram (sem mexer no saldo)
  for (let m = ymAdd(ym, -3); m <= ym; m = ymAdd(m, 1)) for (const ev of eventsOf(m)) if (ev.date < t) state.paid[ev.key] = true;
  save(); ui.tab = 'home'; render(); closeSheet(); toast('Exemplo carregado');
}

document.addEventListener('click', e => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { ui.tab = tab.dataset.tab; closeSheet(); render(); window.scrollTo(0, 0); return; }
  if (e.target.closest('[data-action="add"]')) { sheetNew(); return; }
  const chip = e.target.closest('[data-chip]');
  if (chip) { const f = chip.closest('form'); f.querySelectorAll(`[data-chip="${chip.dataset.chip}"]`).forEach(b => b.classList.toggle('on', b === chip)); f.elements[chip.dataset.chip].value = chip.dataset.v; return; }
  const seg = e.target.closest('[data-seg]');
  if (seg) {
    const f = seg.closest('form'); const data = Object.fromEntries(new FormData(f));
    formRecurring({ ...data, kind: seg.dataset.v, category: undefined, amount: parseMoney(data.amount) || undefined, day: +data.day || undefined });
    return;
  }
  const col = e.target.closest('[data-color]');
  if (col) { const f = col.closest('form'); f.querySelectorAll('[data-color]').forEach(b => b.classList.toggle('on', b === col)); f.elements.color.value = col.dataset.color; return; }
  const day = e.target.closest('[data-day]');
  if (day) { ui.calSel = day.dataset.day; render(); return; }
  const ctxb = e.target.closest('[data-ctx]');
  if (ctxb) { sheetCardTx(ctxb.dataset.ctx); return; }
  const txb = e.target.closest('[data-tx]');
  if (txb) { sheetTx(txb.dataset.tx); return; }
  const evb = e.target.closest('[data-ev]');
  if (evb) { const ev = findEv(evb.dataset.ev); if (ev) sheetEvent(ev); return; }
  if (e.target.closest('#fab')) { sheetNew(); return; }
  const a = e.target.closest('[data-action]');
  if (!a) return;
  const ds = a.dataset;
  switch (ds.action) {
    case 'close-sheet': if (e.target === a || a.tagName === 'BUTTON') closeSheet(); break;
    case 'toggle-hide': state.hidden = !state.hidden; save(); render(); break;
    case 'new':
      if (ds.kind === 'card') formCard();
      else if (ds.kind === 'recurring') formRecurring();
      else if (ds.kind === 'expense' && !ds.card && !ds.date && typeof sheetQuick === 'function') sheetQuick();
      else if (ds.kind === 'recurring-income') formRecurring({ kind: 'income' });
      else formEntry(ds.kind, {}, { date: ds.date, card: ds.card });
      break;
    case 'onboard': sheetName(); ui.onboard = 1; break;
    case 'demo': loadDemo(); break;
    case 'retry-render': render(); break;
    case 'cf-open': if (typeof cfUi === 'object') cfUi.week = false; ui.tab = 'conf'; render(); scrollTo(0, 0); break;
    case 'edit-balance': hasAccounts() ? (ui.tab = 'profile', render()) : sheetBalance(); break;
    case 'edit-fullname': openSheet(`${sheetHead('Nome completo')}<form data-form="fullname">${field('Como aparece nos extratos', `<input name="fullName" value="${esc(state.profile.fullName || '')}">`)}<p class="sheet-hint">Usado para reconhecer Pix e transferências entre as suas próprias contas.</p><div class="btns"><button class="btn primary">Salvar</button></div></form>`); break;
    case 'new-acc': formAccount(); break;
    case 'edit-acc': formAccount(state.accounts.find(a => a.id === ds.id)); break;
    case 'del-acc': if (confirm('Excluir esta conta e os lançamentos importados dela?')) { state.accounts = state.accounts.filter(a => a.id !== ds.id); state.tx = state.tx.filter(t => t.accountId !== ds.id); for (const a of Object.values(state.paidAdj || {})) if (a && a.acc === ds.id) a.acc = 'gone:' + ds.id; /* saiu junto com a conta */ if (ui.extAcc === ds.id) ui.extAcc = null; save(); closeSheet(); render(); } break;
    case 'import': sheetImport(ds.id || ''); break;
    case 'import-card': sheetImport('', ds.id); break;
    case 'confirm-import': confirmImport(); break;
    case 'del-tx': if (confirm('Excluir este lançamento importado?')) { state.tx = state.tx.filter(t => t.id !== ds.id); delete (state.paidAdj ||= {})['i61:' + ds.id]; save(); closeSheet(); render(); } break;
    case 'ext-go': ui.tab = 'ext'; ui.extMode = ds.v; ui.extYm = ymOf(todayStr()); render(); window.scrollTo(0, 0); break;
    case 'ext-mode': ui.extMode = ds.v; render(); break;
    case 'ext-acc': ui.extAcc = ds.id || null; render(); break;
    case 'ext-prev': ui.extYm = ymAdd(ui.extYm, -1); render(); break;
    case 'ext-next': ui.extYm = ymAdd(ui.extYm, 1); render(); break;
    case 'edit-name': sheetName(); break;
    case 'due-go': markDueSeen(); ui.tab = 'pay'; ui.payYm = ds.ym; render(); window.scrollTo(0, 0); break;
    case 'due-x': markDueSeen(); render(); break;
    case 'go-pay': ui.tab = 'pay'; ui.payYm = ymOf(todayStr()); render(); break;
    case 'go-cards': ui.tab = 'cards'; render(); break;
    case 'cal-prev': ui.calYm = ymAdd(ui.calYm, -1); render(); break;
    case 'cal-next': ui.calYm = ymAdd(ui.calYm, 1); render(); break;
    case 'pay-ym': ui.payYm = ds.ym; render(); break;
    case 'open-card': ui.tab = 'cards'; ui.cardIdx = +ds.i; ui.cardYm = null; render(); break;
    case 'open-card-id': closeSheet(); ui.tab = 'cards'; ui.cardIdx = state.cards.findIndex(c => c.id === ds.id); ui.cardYm = ds.ym; render(); break;
    case 'pick-card': ui.cardIdx = +ds.i; ui.cardYm = null; render(); break;
    case 'inv-prev': ui.cardYm = ymAdd(ui.cardYm || openInvoiceYm(state.cards[ui.cardIdx]), -1); render(); break;
    case 'inv-next': ui.cardYm = ymAdd(ui.cardYm || openInvoiceYm(state.cards[ui.cardIdx]), 1); render(); break;
    case 'skip-inv': {
      if (!confirm('Excluir esta fatura do planner? Ela deixa de aparecer em Vencidos, no calendário e no saldo previsto.' + (state.paid[ds.key] ? ' O valor que tinha sido descontado do saldo volta para a conta.' : ''))) break;
      const pev = findEv(ds.key); if (pev && pev.paid) setPaid(pev, false); // devolve ao saldo
      if (state.invoices[`${ds.id}:${ds.ym}`]) removeImportedInvoice(ds.id, ds.ym);
      (state.skipInv ||= {})[ds.key] = true;
      save(); closeSheet(); render(); toast('Fatura excluída');
      break;
    }
    case 'move-inv': {
      if (!confirm(`Mudar esta fatura para ${monthYear(ds.to)}? Ela passa a vencer em ${shortDate(mkDate(ds.to, state.cards.find(c => c.id === ds.id).dueDay))}.`)) break;
      try { moveInvoice(ds.id, ds.ym, ds.to); } catch (err) { alert(err.message); break; }
      ui.cardYm = ds.to; save(); render(); toast('Fatura movida para ' + monthLabel(ds.to));
      break;
    }
    case 'del-dup-inv': {
      if (lock67(ds.id, ds.ym)) { toast('Esta fatura tem registros seus: não dá para excluir como cópia'); break; }
      if (!confirm(`Excluir a fatura importada de ${monthYear(ds.ym)}? As mesmas compras continuam na fatura de ${monthYear(ds.dup)}.`)) break;
      removeImportedInvoice(ds.id, ds.ym); logDedupe(`${cardName(ds.id)} ${ds.ym} = ${ds.dup} (você confirmou)`); save(); render(); toast('Cópia excluída');
      break;
    }
    case 'inv-go': ui.cardYm = ds.ym; render(); window.scrollTo(0, 0); break;
    case 'del-imp-inv': {
      if (!confirm(`Excluir a fatura importada de ${monthYear(ds.ym)}? As compras dela saem do planner (você pode importar de novo depois).`)) break;
      removeImportedInvoice(ds.id, ds.ym); save(); render(); toast('Fatura excluída');
      break;
    }
    case 'toggle-inv': case 'toggle-paid': {
      const ev = findEv(ds.key); if (!ev) break;
      if (!ev.paid && ev.kind === 'expense') { sheetPay(ev); break; } // pergunta forma, banco e data
      let opt; // recebimento com data até o dia do saldo informado: perguntar se já está nele
      if (!ev.paid && inAnchor(ev.accountId, ev.date)) {
        const a = anchorOf(ev.accountId), day = anchorDay(a);
        opt = confirm(`Este valor já estava no saldo informado em ${shortDate(day)}?\n\nOK = já estava (não conta de novo)\nCancelar = não estava (entra no saldo agora)`) ? { pd: day, inc: true } : { pd: todayStr() };
      }
      setPaid(ev, !ev.paid, opt); closeSheet(); render();
      toast(ev.paid ? 'Desmarcado' : ev.kind === 'income' ? 'Recebido ✓' : 'Pago ✓'); break;
    }
    case 'edit-rec': formRecurring(state.recurring.find(r => r.id === ds.id)); break;
    case 'edit-card': formCard(state.cards.find(c => c.id === ds.id)); break;
    case 'edit-entry': { const en = state.entries.find(x => x.id === ds.id); if (en) formEntry(en.kind, en, { ym: ds.ym }); break; }
    case 'del-entry': if (confirm('Excluir este lançamento?')) { forgetEntry(ds.id); save(); closeSheet(); render(); } break;
    case 'del-rec': if (confirm('Excluir esta conta fixa de todos os meses?')) { state.recurring = state.recurring.filter(x => x.id !== ds.id); repricePaid(); save(); closeSheet(); render(); } break;
    case 'del-card': if (confirm('Excluir o cartão e todas as compras dele?')) { state.cards = state.cards.filter(x => x.id !== ds.id); state.entries = state.entries.filter(x => x.cardId !== ds.id); state.cardTx = state.cardTx.filter(x => x.cardId !== ds.id); for (const k in state.invoices) if (k.startsWith(ds.id + ':')) delete state.invoices[k]; repricePaid(); ui.cardIdx = 0; save(); closeSheet(); render(); } break;
    case 'ics': exportIcs(); break;
    case 'export': exportBackup(); break;
    case 'restore-backup': importBackup(); break;
    case 'wipe': if (!confirm('Apagar todos os dados deste aparelho? Isso não pode ser desfeito.' + (localStorage.getItem('planner.sync') ? ' A sincronização será desligada neste aparelho; a cópia na nuvem continua.' : ''))) break;
      // segunda confirmação: digitar APAGAR
      if ((prompt('Última confirmação: digite APAGAR para apagar tudo deste aparelho.') || '').trim().toUpperCase() !== 'APAGAR') { toast('Nada foi apagado'); break; }
      { localStorage.removeItem('planner.sync'); replaceState(blank()); render(); toast('Dados apagados'); } break;
  }
});

document.addEventListener('change', e => {
  if (e.target.id === 'imp-file' && e.target.files[0]) { handleImportFile(e.target.files[0]); return; }
  if (e.target.matches('[data-toggle-inst]')) {
    const inst = e.target.form.elements.installments;
    const isCard = e.target.value && !e.target.value.startsWith('a:');
    inst.disabled = !isCard; if (!isCard) inst.value = '1';
  }
});

document.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target, d = Object.fromEntries(new FormData(f)), type = f.dataset.form;
  if (type === 'entry') {
    const amount = posMoney(d.amount); if (amount === null) return;
    const old = state.entries.find(x => x.id === d.id);
    const en = { id: d.id || uid(), kind: d.kind, name: d.name.trim(), amount, date: d.date, category: d.category, cardId: null, accountId: null, installments: 1 };
    const pw = d.payWith || '';
    if (pw.startsWith('a:')) en.accountId = pw.slice(2); else if (pw) { en.cardId = pw; en.installments = +d.installments || 1; }
    if (d.fat != null) en.inMark = d.fat === '1';
    const card = state.cards.find(x => x.id === en.cardId);
    if (card && !old && (d.first || +d.paidN !== 0)) { // primeira fatura / já pagas informadas na compra nova
      const first = d.first || firstYm(en, card), paidN = Number(d.paidN || 0), err = pcCheck(card, en.date, en.installments, first, paidN, firstYm(en, card));
      if (err) return toast(err);
      Object.assign(en, { first, paidN, invShift: monthsBetween(invoiceYmFor(card, en.date), first) });
    }
    if (old && old.paidN && old.paidN >= en.installments) return toast(`Esta compra tem ${old.paidN} parcelas já pagas: ajuste em "Corrigir parcelas" antes`);
    if (old && old.first && (old.date !== en.date || old.cardId !== en.cardId)) { delete old.first; delete old.paidN; delete old.invShift; toast('Data ou cartão mudou: confira as parcelas em "Corrigir parcelas"'); }
    const evOf = x => ({ key: 'e:' + x.id, kind: x.kind, amount: x.amount, accountId: x.accountId, date: x.date });
    let inc = incOf(d);
    if (old) {
      const key = 'e:' + old.id, wasPaid = !!state.paid[key], reconciled = state.tx.some(t => t.matched === key);
      if (old.date === en.date && wasIn(key)) inc = true;
      const po = wasPaid && !reconciled ? payOpts(key) : null; // forma/banco informados continuam
      if (wasPaid && !reconciled) setPaid(evOf(old), false); // desfaz o ajuste antigo…
      if (old.cat64 && old.category !== en.category) delete old.cat64;
      Object.assign(old, en);
      const chose = f.dataset.cat === '1' && old.kind === 'expense';
      if (old.quick60 && (chose || old.category !== 'outros')) old.quick60 = { ...old.quick60, pend: false }; // v60: classificar na edição
      if (chose) cmChoose('entries', old, old.category, 'entry');
      if (wasPaid && !reconciled && !old.cardId) setPaid(evOf(old), true, { ...po, inc }); // …e refaz com o valor/conta/data novos
    } else {
      en.createdAt65 = Date.now();
      state.entries.push(en);
      if (f.dataset.cat === '1' && en.kind === 'expense') cmChoose('entries', en, en.category, 'entry');
      if (!en.cardId && en.date <= todayStr()) setPaid(evOf(en), true, { inc }); // já aconteceu: entra como pago e ajusta o saldo
    }
    save(); closeSheet(); render(); toast(en.cardId ? 'Compra adicionada à fatura' : 'Lançamento salvo');
  } else if (type === 'recurring') {
    const amount = posMoney(d.amount); if (amount === null) return;
    const r = { id: d.id || uid(), kind: d.kind, name: d.name.trim(), amount, day: Math.min(31, Math.max(1, +d.day || 1)), category: d.category, start: d.start || ymOf(todayStr()), end: d.end || null, accountId: d.accountId || null };
    if (r.end && r.end < r.start) return alert('O mês de término não pode ser antes do mês de início.');
    const old = state.recurring.find(x => x.id === r.id);
    old ? Object.assign(old, r) : state.recurring.push(r);
    repricePaid(); save(); closeSheet(); render(); toast('Conta fixa salva');
  } else if (type === 'card') {
    const limit = (d.limit || '').trim() ? posMoney(d.limit, 'o limite') : 0; if (limit === null) return; // limite é opcional
    const c = { id: d.id || uid(), name: d.name.trim(), last4: d.last4.trim(), color: d.color, limit, closingDay: Math.min(31, Math.max(1, +d.closingDay)), dueDay: Math.min(31, Math.max(1, +d.dueDay)) };
    const old = state.cards.find(x => x.id === c.id);
    old ? Object.assign(old, c) : state.cards.push(c);
    if (!old) { ui.cardIdx = state.cards.length - 1; ui.cardYm = null; }
    save(); closeSheet(); render(); toast('Cartão salvo');
  } else if (type === 'override') {
    const v = posMoney(d.amount); if (v === null) return;
    state.overrides[d.key] = v; repricePaid(); save(); closeSheet(); render(); toast('Valor do mês atualizado');
  } else if (type === 'balance') {
    setAnchor(state.profile, parseMoney(d.balance), todayStr()); save(); closeSheet(); render(); toast('Saldo atualizado');
  } else if (type === 'account') {
    const a = { id: d.id || uid(), bank: d.bank, name: d.name.trim() || BANKS[d.bank].name };
    const old = state.accounts.find(x => x.id === a.id), bal = parseMoney(d.balance), date = d.balanceDate || todayStr();
    const blank = !String(d.balance || '').trim(); // saldo em branco = não informado (nada é inventado)
    if (old) Object.assign(old, a); // saldo de conta existente só muda pela conferência
    else { setAnchor(a, bal, date); if (blank) a.noBase = true; state.accounts.push(a); }
    save(); closeSheet(); render(); toast('Conta salva');
  } else if (type === 'ctx') { // v64: muda só esta compra; aplicar às antigas é pela tela de regras, com prévia
    const t = state.cardTx.find(x => x.id === d.id);
    if (t && (t.category !== d.category || f.dataset.cat === '1')) { t.category = d.category; cmChoose('cardTx', t, d.category, 'ctx'); }
    save(); closeSheet(); render(); toast('Categoria atualizada');
  } else if (type === 'tx') {
    const t = state.tx.find(x => x.id === d.id);
    if (t) {
      const chose = t.category !== d.category || f.dataset.cat === '1';
      t.type = d.type; t.category = d.category; t.own = !!d.own;
      if (chose) cmChoose('tx', t, d.category, 'tx');
    }
    save(); closeSheet(); render(); toast('Lançamento atualizado');
  } else if (type === 'fullname') {
    state.profile.fullName = d.fullName.trim();
    for (const t of state.tx) if (t.type === 'pix' || t.type === 'transferencia') t.own = isOwnTransfer(t.name);
    save(); closeSheet(); render(); toast('Nome salvo');
  } else if (type === 'name') {
    state.profile.name = d.name.trim(); save(); closeSheet(); render();
    if (ui.onboard) { ui.onboard = 0; sheetBalance(); }
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) settlePaidAdj(); });

document.addEventListener('DOMContentLoaded', () => {
  settlePaidAdj();
  if (repricePaid()) save();
  if (typeof cleanupState === 'function') cleanupState();
  if (typeof rideFromLink === 'function') rideFromLink(); // atalho do iPhone: registra a corrida antes de pedir PIN
  const go = () => typeof lockGate === 'function' ? lockGate(() => render()) : render();
  typeof authGate === 'function' ? authGate(go) : go(); // sem conta conectada: tela de login primeiro
});
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
