'use strict';
/* Contas bancárias, importação de extratos (PDF/OFX) e tela Extrato.
   Tudo é processado no aparelho: o arquivo nunca sai do navegador. */

const BANKS = {
  itau: { name: 'Itaú', color: '#EC7000', code: '341' },
  santander: { name: 'Santander', color: '#CC0000', code: '033' },
  mercadopago: { name: 'Mercado Pago', color: '#009EE3', code: '323' },
  nubank: { name: 'Nubank', color: '#820AD1', code: '260' },
  inter: { name: 'Inter', color: '#FF7A00', code: '077' },
  bb: { name: 'Banco do Brasil', color: '#F8D117', code: '001' },
  caixa: { name: 'Caixa', color: '#005CA9', code: '104' },
  bradesco: { name: 'Bradesco', color: '#CC092F', code: '237' },
  outro: { name: 'Outro banco', color: '#55565C', code: '' },
};
const TX_TYPES = {
  pix: { name: 'Pix', icon: 'pix' },
  debito: { name: 'Compras no débito/saldo', icon: 'cart' },
  boleto: { name: 'Boletos e contas', icon: 'barcode' },
  fatura: { name: 'Pagamento de fatura', icon: 'card' },
  tarifa: { name: 'Tarifas e seguros', icon: 'tag' },
  rendimento: { name: 'Rendimentos', icon: 'income' },
  transferencia: { name: 'Transferências', icon: 'repeat' },
  outros: { name: 'Outros', icon: 'tag' },
};
P.pix = '<path d="M12 2.8 21.2 12 12 21.2 2.8 12Z"/><path d="M8 12l4-4 4 4-4 4Z"/>';
P.bank = '<path d="M3 9.5 12 4l9 5.5"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>';
P.gear = '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>';

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const round2 = v => Math.round(v * 100) / 100;
const hashStr = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
const titleCase = s => /[a-z]/.test(s) ? s : s.toLowerCase().replace(/(^|[\s/(.*-])([a-zà-ú])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Dos|Das|E)\b/g, w => w.toLowerCase());
function parseBR(s) {
  s = String(s).replace(/[^\d,.-]/g, '');
  if (!/\d/.test(s)) return NaN;
  const neg = s.includes('-'); s = s.replace(/-/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  return (neg ? -1 : 1) * parseFloat(s);
}

// ---------- Classificação ----------
function classify(text) {
  const d = norm(text);
  if (/fatura|cartao credito|cartao de credito/.test(d)) return 'fatura';
  if (/rendimento|remuneracao/.test(d)) return 'rendimento';
  if (/tarifa|tar pacote|anuidade|\biof\b|juros|seguro/.test(d)) return 'tarifa';
  if (/boleto|titulo|convenio|debito automatico/.test(d)) return 'boleto';
  if (/compra debito|compra no debito|compra com cartao de debito|debito visa|debito master|elo debito/.test(d)) return 'debito';
  if (/\bpix\b/.test(d)) return 'pix';
  if (/^pagamento( em loja fisica)?\b|^compra\b/.test(d)) return 'debito';
  if (/\bted\b|\bdoc\b|transf/.test(d)) return 'transferencia';
  return 'outros';
}
const CAT_RULES = [
  ['salario', /salario|folha de pag|pagto salario|vencimentos/],
  ['assinaturas', /netflix|spotify|youtube|apple\.com|amazon ?prime|disney|hbo|max\.com|chatgpt|openai|adobe|deezer|globoplay|melimais|google one|icloud/],
  ['telefone', /telefonica|\bvivo\b|\bclaro\b|\btim\b|\boi\b|internet|net servicos/],
  ['contas', /agua|saneamento|energisa|enel|neoenergia|coelba|cemig|light |copel|celpe|cosern|gas natural|comgas/],
  ['saude', /farmac|drogaria|droga|unimed|hapvida|amil|bradesco saude|clinica|laborat|hospital|odonto|medic/],
  ['transporte', /uber|\b99\b|99app|cabify|posto|combust|shell|ipiranga|petrobras|estaciona|sem parar|veloe|detran/],
  ['alimentacao', /ifood|ifd\*|restaurante|lanche|burger|pizza|arcos dourados|mcdonald|bk |padaria|cafe|bar |churras|sushi|delivery/],
  ['mercado', /supermerc|hipermerc|\bmercado\b(?! ?pago| ?livre)|atacad|assai|carrefour|pao de acucar|hortifruti|acougue|carne/],
  ['educacao', /escola|faculdade|colegio|curso|udemy|kiwify|hotmart|alura/],
  ['moradia', /aluguel|condominio|imobili|iptu/],
  ['lazer', /cinema|ingresso|sympla|steam|playstation|xbox|show|viagem|hotel|airbnb|booking/],
];
function guessCategory(text, amount, name) {
  if (amount > 0) { // entrada: como antes
    const learned = state.catMemory && state.catMemory[norm(name || text)];
    if (learned) return learned;
    const d = norm(text), hit = CAT_RULES.find(([, re]) => re.test(d));
    return hit ? hit[0] : 'outros';
  }
  const r = cmResolve(name || text, text); // despesa: só aplica regra sem dúvida; sugestão fica na Caixa (v64)
  return r.mode === 'auto' || r.mode === 'rule' || r.mode === 'own' ? r.cat : 'outros';
}
const LABELS = ['pix recebido', 'pix enviado', 'pagamento de pix qr code', 'pagamento de pix', 'pix qr code', 'pagamento de fatura', 'pagamento cartao credito bce', 'pagamento cartao credito',
  'compra debito', 'compra no debito', 'pagamento de tarifa', 'pagamento de seguro', 'pagamento de boleto outros bancos', 'pagamento de boleto', 'pagamento de titulo',
  'pagamento em loja fisica', 'remuneracao aplicacao automatica', 'rendimentos', 'transferencia recebida', 'transferencia enviada', 'ted recebida', 'ted enviada', 'saida', 'entrada', 'pagamento'];
function splitLabel(text) {
  const t = text.replace(/\s+/g, ' ').trim(), n = norm(t);
  for (const l of LABELS) {
    if (n.startsWith(l + ' ') || n === l) return [t.slice(0, l.length), t.slice(l.length).trim()];
    if (n.endsWith(' ' + l)) return [t.slice(t.length - l.length), t.slice(0, t.length - l.length).trim()];
  }
  return ['', t];
}

// ---------- Leitura de PDF (pdf.js carregado sob demanda, cópia local em vendor/: sem CDN) ----------
const PDFJS = new URL('vendor/', document.baseURI).href;
let _pdfjs;
async function loadPdfjs() {
  if (!_pdfjs) {
    _pdfjs = await import(PDFJS + 'pdf.min.mjs');
    _pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
  }
  return _pdfjs;
}
async function pdfPages(buf) {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: buf, isEvalSupported: false }).promise; // sem eval: compatível com a CSP
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    const rows = [];
    for (const it of tc.items) {
      if (!it.str.trim()) continue;
      const y = it.transform[5], x = it.transform[4];
      let r = rows.find(r => Math.abs(r.y - y) <= 2.5);
      if (!r) { r = { y, items: [] }; rows.push(r); }
      r.items.push({ x, w: it.width || 0, s: it.str });
    }
    rows.sort((a, b) => b.y - a.y);
    rows.forEach(r => r.items.sort((a, b) => a.x - b.x));
    pages.push(rows);
  }
  return pages;
}
// junta pedaços de texto; letras quebradas pelo PDF ("ARAG","Ã","O") voltam a ser uma palavra
function joinItems(items) {
  let out = '', prev = null;
  for (const i of items) {
    if (prev) out += (i.x - (prev.x + prev.w) > 1.2) ? ' ' : '';
    out += i.s; prev = i;
  }
  return out.replace(/\s+/g, ' ').trim();
}
const rowText = r => joinItems(r.items);

function detectKind(allText) {
  const t = norm(allText);
  if (/total a pagar|pagamento minimo|resumo da fatura/.test(t) && /fatura/.test(t)) return { kind: 'card' };
  if (/id da operacao/.test(t)) return { kind: 'account', bank: 'mercadopago' };
  if (/extrato conta corrente|lancamentos futuros/.test(t) || /\bitau\b/.test(t)) return { kind: 'account', bank: 'itau' };
  if (/santander|detalhe dos movimentos/.test(t)) return { kind: 'account', bank: 'santander' };
  return { kind: 'account', bank: null };
}

function parseStatementRows(pages) {
  // 1) localizar o cabeçalho da tabela (Data ... Valor ... Saldo)
  let head = null;
  for (const rows of pages) for (const r of rows) {
    const s = r.items.map(i => norm(i.s));
    const vi = s.findIndex(x => x.startsWith('valor')), si = s.findIndex(x => x.startsWith('saldo'));
    if (s.includes('data') && vi >= 0 && si > vi) {
      const di = s.findIndex(x => x.startsWith('descri'));
      const li = s.findIndex(x => x.startsWith('lanca'));
      head = { valorX: r.items[vi].x, saldoX: r.items[si].x, descX: di >= 0 ? r.items[di].x : null, typeX: li >= 0 ? r.items[li].x : null };
      break;
    }
    if (head) break;
  }
  if (!head) throw new Error('Não encontrei a tabela de lançamentos neste PDF.');
  const split = (head.valorX + head.saldoX) / 2, descMin = 70, descMax = head.valorX - 40;
  const twoCols = head.typeX != null && head.descX != null && head.typeX < head.descX - 50;
  const DATE = /^(\d{2})[/-](\d{2})[/-](\d{4})$/;
  const txs = [], balances = [];
  for (const rows of pages) {
    const anchors = [], orphans = [];
    for (const r of rows) {
      const first = r.items[0], m = first.x < 80 && DATE.exec(first.s.trim());
      const desc = r.items.filter(i => i.x >= descMin && i.x < descMax);
      if (m) {
        const date = `${m[3]}-${m[2]}-${m[1]}`;
        const amtI = r.items.filter(i => i.x >= descMax && i.x < split), balI = r.items.filter(i => i.x >= split);
        const amount = amtI.length ? parseBR(amtI.map(i => i.s).join('')) : NaN;
        const bal = balI.length ? parseBR(balI.map(i => i.s).join('')) : NaN;
        if (!isNaN(bal)) balances.push({ date, bal });
        if (!isNaN(amount)) anchors.push({ y: r.y, date, amount, parts: [{ y: r.y, items: desc }] });
      } else if (desc.length) {
        const t = norm(rowText(r));
        if (!/^(data|detalhe|extrato|saldo|lancamentos|saidas futuras|entradas futuras)\b/.test(t)) orphans.push({ y: r.y, items: desc });
      }
    }
    for (const o of orphans) {
      let best = null, bd = 21;
      for (const a of anchors) { const d = Math.abs(a.y - o.y); if (d < bd) { bd = d; best = a; } }
      if (best) best.parts.push(o);
    }
    for (const a of anchors) {
      a.parts.sort((p, q) => q.y - p.y);
      let label, name, extId = null;
      const all = a.parts.flatMap(p => p.items);
      const idItem = all.find(i => /^\d{9,}$/.test(i.s.trim()));
      if (idItem) extId = idItem.s.trim();
      const keep = items => items.filter(i => i !== idItem);
      if (twoCols) {
        label = a.parts.map(p => joinItems(keep(p.items).filter(i => i.x < head.descX - 5))).filter(Boolean).join(' ');
        name = a.parts.map(p => joinItems(keep(p.items).filter(i => i.x >= head.descX - 5))).filter(Boolean).join(' ');
      } else {
        [label, name] = splitLabel(a.parts.map(p => joinItems(keep(p.items))).filter(Boolean).join(' '));
      }
      txs.push({ date: a.date, amount: round2(a.amount), label: titleCase(label || ''), name: titleCase(name || label || 'Lançamento'), extId });
    }
  }
  // saldo de fechamento de cada dia (respeitando a ordem do documento)
  let balance = null, balanceDate = null;
  if (balances.length) {
    const desc = balances[0].date > balances[balances.length - 1].date;
    const byDay = {};
    for (const b of (desc ? [...balances].reverse() : balances)) byDay[b.date] = b.bal; // fica o último do dia
    const days = Object.keys(byDay).sort().map(d => ({ date: d, bal: byDay[d] }));
    // alguns bancos (Itaú) mostram saldo negativo só em vermelho, sem o "-": corrige pela sequência
    const sumBetween = (a, b) => round2(txs.filter(t => t.date > a && t.date <= b).reduce((s, t) => s + t.amount, 0));
    for (let i = 1; i < days.length; i++) {
      const s = sumBetween(days[i - 1].date, days[i].date);
      if (i === 1 && Math.abs(days[0].bal + s - days[1].bal) > 0.009 && Math.abs(-days[0].bal + s - days[1].bal) < 0.01) days[0].bal = -days[0].bal;
      const exp = round2(days[i - 1].bal + s);
      if (Math.abs(exp - days[i].bal) > 0.009 && Math.abs(exp + days[i].bal) < 0.01) days[i].bal = -days[i].bal;
    }
    const last = days[days.length - 1];
    balance = last.bal; balanceDate = last.date;
  }
  return { txs, balance, balanceDate };
}
function findHolder(rows) {
  for (const r of rows.slice(0, 8)) {
    const t = rowText(r);
    if (/^[A-Za-zÀ-ú ]+$/.test(t) && t.trim().split(/\s+/).length >= 3 && !/extrato|conta|saldo|ag[eê]ncia|detalhe/i.test(t)) return titleCase(t.trim());
  }
  return null;
}

// ---------- OFX ----------
function parseOfx(text) {
  const get = (blk, tag) => { const m = new RegExp('<' + tag + '>([^<\\r\\n]*)', 'i').exec(blk); return m ? m[1].trim() : ''; };
  const ofxDate = d => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  const txs = [];
  for (const m of text.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi)) {
    const b = m[1], d = get(b, 'DTPOSTED');
    if (!d) continue;
    const raw = [get(b, 'NAME'), get(b, 'MEMO')].filter(Boolean).join(' ');
    const [label, name] = splitLabel(raw);
    txs.push({ date: ofxDate(d), amount: round2(parseFloat(get(b, 'TRNAMT').replace(',', '.'))), label: titleCase(label), name: titleCase(name || raw), extId: get(b, 'FITID') || null });
  }
  const lb = /<LEDGERBAL>([\s\S]*?)<\/LEDGERBAL>/i.exec(text);
  const balance = lb ? parseFloat(get(lb[1], 'BALAMT').replace(',', '.')) : null;
  const balanceDate = lb && get(lb[1], 'DTASOF') ? ofxDate(get(lb[1], 'DTASOF')) : null;
  const code = get(text, 'BANKID').replace(/^0+(?=\d{3})/, '').padStart(3, '0');
  const bank = Object.keys(BANKS).find(k => BANKS[k].code && BANKS[k].code === code) || null;
  return { kind: 'account', bank, txs, balance, balanceDate, holder: null };
}

async function readStatement(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.ofx') || name.endsWith('.qfx')) return parseOfx(await file.text());
  if (/\.(xlsx|xls|csv)$/.test(name)) { const ccard = state.cards.find(x => x.id === ui.importCard); return readSheetInvoice(file, ccard && ccard.bank); }
  if (!name.endsWith('.pdf')) throw new Error('Use um arquivo PDF, OFX ou planilha (xlsx, xls, csv).');
  const pages = await pdfPages(await file.arrayBuffer());
  const all = pages.map(rows => rows.map(rowText).join('\n')).join('\n');
  const det = detectKind(all);
  if (det.kind === 'card') return parseCardInvoice(pages, /mercado ?pago/.test(norm(all)) ? 'mercadopago' : /santander/.test(norm(all)) ? 'santander' : /itau/.test(norm(all)) ? 'itau' : 'outro');
  const res = parseStatementRows(pages);
  return { kind: 'account', bank: det.bank, holder: pages[0] ? findHolder(pages[0]) : null, ...res };
}

// ---------- Aplicar importação ----------
function isOwnTransfer(text) {
  const full = norm(state.profile.fullName);
  if (!full) return false;
  const key = full.split(' ').slice(0, 2).join(' ');
  return key.includes(' ') && norm(text).includes(key);
}
function applyImport(acc, res, dec) { // dec (v61): escolhas da prévia
  const today = todayStr();
  const seen = new Set(state.tx.filter(t => t.accountId === acc.id).map(t => t.id));
  for (const t of state.tx) if (t.accountId === acc.id) {
    if (dec && dec.alias[t.id]) t.alias = [...(t.alias || []), ...dec.alias[t.id]]; // mesma movimentação vinda de outro arquivo
    for (const a of t.alias || []) seen.add(a);
  }
  const occ = {}, added = [];
  let skipped = 0;
  for (const t of res.txs) {
    if (t.date > today) continue; // lançamentos futuros/agendados ficam de fora
    const base = t.extId ? 'x' + t.extId : `${t.date}|${t.amount}|${norm(t.label + t.name).replace(/\s/g, '')}`;
    occ[base] = (occ[base] || 0) + 1;
    const id = acc.id + '-' + hashStr(base + '#' + occ[base]);
    if (seen.has(id) || (dec && dec.skip.has(id))) { skipped++; continue; }
    const text = `${t.label} ${t.name}`;
    const type = classify(text);
    const tx = { id, accountId: acc.id, date: t.date, label: t.label, name: t.name, amount: t.amount, type,
      category: guessCategory(text, t.amount, t.name), own: (type === 'pix' || type === 'transferencia') && isOwnTransfer(t.name), ...(t.amount < 0 ? cmMark(t.name) : {}), ...(t.extId ? { ext: t.extId } : {}) }; // ext: id da operação (opcional)
    state.tx.push(tx); added.push(tx); seen.add(id);
    if (dec && dec.link[id]) linkStmt(acc, tx, dec.link[id]);
  }
  // v61: arquivo repetido (nada novo, mesmo dia) ou mesmo saldo no mesmo dia não refaz o marco
  const same = acc.balanceDate && (res.balanceDate || today) === acc.balanceDate && (Math.abs(res.balance - acc.base) < 0.005 || (!added.length && !mkCurrent(acc)));
  if (res.balance != null && !isNaN(res.balance) && !same && (!acc.balanceDate || (res.balanceDate || today) >= acc.balanceDate)) {
    const on = res.balanceDate || today, mk = mkCurrent(acc) && on === acc.balanceDate; // saldo conferido no mesmo dia do extrato
    if (!mk || (Math.abs(res.balance - acc.base) >= 0.005 && (dec ? !dec.keepMk : confirm(`Você conferiu o saldo de ${acc.name} neste mesmo dia: ${money(acc.base)}. O extrato traz ${money(res.balance)}.\n\nOK = usar o do extrato\nCancelar = manter o conferido`))))
      setAnchor(acc, res.balance, on); // saldo final do extrato vira a nova abertura
  }
  const matched = reconcile(added);
  linkWorkTx(added); // entradas de trabalho já registradas com o mesmo id da operação: vincula, sem contar de novo
  dupAfterAnchor(acc, dec ? added.filter(t => !dec.decided.has(t.id)) : added);
  save();
  return { added: added.length, skipped, matched };
}
// v61: a linha do extrato é um lançamento já feito no Planner: concilia, sem contar de novo
function linkStmt(acc, tx, key) {
  const A = state.paidAdj ||= {}, x = A[key];
  if (!key.startsWith('w:')) tx.matched = key;
  if (!state.paid[key] && !x) { state.paid[key] = true; A[key] = { amt: 0, acc: acc.id, recon: true }; }
  else if (x && inAnchor(acc.id, tx.date) === true && adjActive(x, acc.baseAt)) x.at = Math.min(acc.baseAt, noonOf(tx.date)); // já estava no saldo informado
}
// Marca como pagas as contas/faturas do planner que aparecem no extrato. Exige: mesmo valor, até 7 dias,
// mesma conta (quando a conta do item é conhecida) E o nome bater (palavra em comum, apelido conhecido
// como Luz → Enel, ou pagamento de fatura para itens de cartão). O saldo já vem do banco: o ajuste
// registrado é zero, para que desmarcar não mexa no saldo.
const RECON_ALIAS = {
  luz: 'enel light cemig copel celpe coelba cpfl energisa equatorial neoenergia elektro energia eletricidade',
  agua: 'sabesp cedae copasa sanepar embasa compesa caesb saneamento',
  gas: 'comgas naturgy ultragaz liquigas',
  internet: 'vivo claro tim oi net algar sky',
  celular: 'vivo claro tim oi',
  aluguel: 'imobiliaria locacao',
  condominio: 'cond',
  salario: 'salario folha pagto remuneracao',
};
const RECON_STOP = new Set('pagamento pagto pag pix boleto conta contas de da do das dos para com ted doc transf transferencia debito automatico deb aut fatura cartao enviado recebido'.split(' '));
const reconWords = s => norm(s).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(w => w.length >= 3 && !RECON_STOP.has(w));
function reconNameOk(ev, t) {
  const txt = ' ' + norm(`${t.label || ''} ${t.name || ''}`).replace(/[^a-z0-9 ]/g, ' ') + ' ';
  if (ev.type === 'card') {
    if (t.type !== 'fatura' && !/fatura|cartao/.test(txt)) return false;
    const c = state.cards.find(x => x.id === ev.ref);
    const words = c ? [...reconWords(c.name), ...reconWords((BANKS[c.bank] || {}).name || '')] : [];
    return !words.length || words.some(w => txt.includes(' ' + w)) || /fatura/.test(txt);
  }
  const words = reconWords(ev.name);
  for (const w of [...words]) for (const [k, v] of Object.entries(RECON_ALIAS)) if (w === k || w.startsWith(k)) words.push(...v.split(' '));
  return words.some(w => txt.includes(' ' + w));
}
function reconcile(txs) {
  if (!txs.length) return 0;
  const months = new Set(txs.map(t => ymOf(t.date)));
  let n = 0;
  for (const ym of months) for (const ev of eventsOf(ym)) {
    if (ev.paid) continue;
    const want = ev.kind === 'income' ? ev.amount : -ev.amount;
    const t = txs.find(t => !t.matched && Math.abs(t.amount - want) < 0.01 && Math.abs(toDate(t.date) - toDate(ev.date)) <= 7 * 864e5
      && (!ev.accountId || !t.accountId || ev.accountId === t.accountId) && reconNameOk(ev, t));
    if (t) { t.matched = ev.key; state.paid[ev.key] = true; (state.paidAdj ||= {})[ev.key] = { amt: 0, acc: t.accountId || null, recon: true }; n++; }
  }
  return n;
}

// ---------- Saldos ----------
const hasAccounts = () => state.accounts.length > 0;
// Saldo DERIVADO (schema 3): abertura (base, informada em baseAt) + pagamentos marcados depois dela.
// Nada de "saldo" gravado: Mac e iPhone chegam sempre ao mesmo número a partir dos mesmos dados.
const adjActive = (x, since) => x && !x.pending && x.amt && x.at > (since || 0) && !String(x.acc || '').startsWith('gone:'); // gone: conta excluída
function accBal(a) {
  const first = state.accounts[0], ids = new Set(state.accounts.map(c => c.id));
  let s = a.base || 0;
  for (const x of Object.values(state.paidAdj || {})) if (adjActive(x, a.baseAt) && ((ids.has(x.acc) ? x.acc : first && first.id) === a.id)) s += x.amt;
  return round2(s);
}
function profBal() {
  const p = state.profile; let s = p.base || 0;
  for (const x of Object.values(state.paidAdj || {})) if (adjActive(x, p.baseAt)) s += x.amt;
  return round2(s);
}
const totalBalance = () => hasAccounts() ? round2(state.accounts.reduce((s, a) => s + accBal(a), 0)) : profBal();
// Ajuste avulso (ex.: desmarcar um pago antigo, de antes do registro): vira um lançamento no registro de ajustes
function adjustBalance(delta, accountId) { (state.paidAdj ||= {})['x:' + uid()] = { amt: round2(delta), acc: accountId || null, at: Date.now() }; }
// Novo saldo informado (à mão ou pelo extrato): vira a abertura, e os ajustes anteriores deixam de contar
function setAnchor(target, amount, date) { delete target.noBase; target.base = round2(amount); target.baseAt = Date.now(); if (date) target.balanceDate = date; }
// ---------- Saldo informado × movimentos (v52) ----------
// O saldo informado (abertura) já inclui o que aconteceu antes dele. Um movimento com data anterior, registrado
// depois, ganha uma hora "de antes" (at) e não conta de novo; no mesmo dia, o formulário pergunta.
// shortcut: compara a data digitada, não a hora do banco; o extrato importado cobre o erro de data (dupAfterAnchor).
const dayOfTs = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const hm = ts => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const anchorOf = id => hasAccounts() ? state.accounts.find(a => a.id === id) || state.accounts[0] : state.profile;
const anchorDay = a => a.balanceDate || dayOfTs(a.baseAt);
const noonOf = date => toDate(date).getTime() + 43200000;
// false = conta normalmente · true = já está no saldo (data anterior) · 'ask' = mesmo dia
function inAnchor(acc, date) {
  const a = anchorOf(acc);
  if (!a || a.noBase || !a.baseAt || !date) return false;
  const day = anchorDay(a);
  return date < day ? true : date === day ? 'ask' : false;
}
function atFor(acc, date, inc) {
  const s = inAnchor(acc, date);
  if (s === true) return Math.min(anchorOf(acc).baseAt, noonOf(date));
  return s === 'ask' && inc ? anchorOf(acc).baseAt : Date.now();
}
// Pagamento que hoje está dentro do saldo informado (editar sem mudar a data não pode descontar de novo)
function wasIn(key) {
  const x = (state.paidAdj || {})[key];
  return !!(x && x.amt && !x.pending && !adjActive(x, anchorOf(x.acc).baseAt));
}
const incOf = d => Object.keys(d).some(k => k.startsWith('inc_') && d[k] === '1');
// Quais contas e datas o formulário aberto vai mexer
function mkAsk(f) {
  const d = Object.fromEntries(new FormData(f)), t = f.dataset.form;
  const same = () => { const old = d.id && state.entries.find(x => x.id === d.id); return old && old.date === d.date && wasIn('e:' + d.id); };
  if (t === 'pay') return !d.via || d.via === 'credito' || (d.edit && payAbsorbed(d.key)) ? [] : [[d.acc || (findEv(d.key) || {}).accountId, d.pd]];
  if (t === 'entry') { const p = d.payWith || ''; return (!p || p.startsWith('a:')) && !same() ? [[p.slice(2), d.date]] : []; }
  if (t === 'ride') return d.cardId || same() ? [] : [['', d.date]];
  if (t === 'wk') return same() ? [] : [[d.acc, d.date]];
  if (t === 'wd') {
    const old = d.id && (state.paidAdj || {})['w:' + d.id];
    return [d.from, ...Object.keys(d).filter(k => k.startsWith('to_') && parseMoney(d[k]) > 0).map(k => k.slice(3))]
      .filter(a => !(old && old.wd.date === d.date && wasIn(a === d.from ? 'w:' + d.id : `w:${d.id}:${a}`))).map(a => [a, d.date]);
  }
  if (t === 'rc') { const tg = d.target || 'pending'; return tg === 'pending' || tg.startsWith('tx:') || d.via === 'credito' || (tg.startsWith('ev:') && state.paid[tg.slice(3)]) ? [] : [[d.acc, d.date]]; }
  return [];
}
function fatQ(q) {
  if (!q || !fmToday(q[0], q[1])) return '';
  return field(`${esc(state.cards.find(c => c.id === q[0]).name)}: esta compra já estava no total conferido hoje?`,
    '<select name="fat" required><option value="">Escolha</option><option value="1">Sim, já estava (não soma de novo)</option><option value="0">Não, foi depois (soma na fatura)</option></select>');
}
function paintMk() {
  const f = $('#sheet-root form[data-form]'); if (!f) return;
  const html = mkAsk(f).map(([acc, date]) => {
    const s = inAnchor(acc, date); if (!s) return '';
    const a = anchorOf(acc), day = anchorDay(a), nm = a.name ? esc(a.name) + ': ' : '';
    if (s === true) return `<p class="note">${nm}data anterior ao saldo informado de ${shortDate(day)}. Este valor já está nele e não conta de novo.</p>`;
    return field(`${nm}já estava no saldo informado ${dayOfTs(a.baseAt) === day ? `em ${shortDate(day)} às ${hm(a.baseAt)}` : `de ${shortDate(day)}`}?`,
      `<select name="inc_${a.id || ''}" required><option value="">Escolha</option><option value="1">Sim, já estava (não conta de novo)</option><option value="0">Não, foi depois (conta agora)</option></select>`);
  }).join('') + fatQ(fatAsk(f));
  let box = f.querySelector('.mk-q');
  if (!box) { if (!html) return; box = document.createElement('div'); box.className = 'mk-q'; f.insertBefore(box, f.querySelector('.btns')); }
  if (box.dataset.sig !== html) { box.dataset.sig = html; box.innerHTML = html; } // só redesenha se a pergunta mudou (não perde a resposta)
}
for (const ev of ['change', 'input']) document.addEventListener(ev, e => { if (e.target.closest('#sheet-root')) paintMk(); });

// ---------- Marco: conferência de saldo (v52) ----------
// Registro em paidAdj['m:<id>'] = { amt: 0, acc, at, mk: { bal, calc, diff, prev, undoAt? } }: vale zero no saldo,
// não é receita nem despesa, sincroniza e entra no backup como os outros registros.
const mkList = accId => Object.entries(state.paidAdj || {}).filter(([k, x]) => k.startsWith('m:') && x && x.mk && (!accId || x.acc === accId))
  .map(([k, x]) => ({ id: k.slice(2), ...x })).sort((a, b) => b.at - a.at);
const mkCurrent = a => { const m = mkList(a.id)[0]; return m && !m.mk.undoAt && m.at === a.baseAt ? m : null; }; // só o último, e sem saldo mais novo
const mkWhen = a => mkCurrent(a) ? `Conferido em ${shortDate(dayOfTs(a.baseAt))} às ${hm(a.baseAt)}` : '';
function mkConfirm(a, bal, kind) {
  settlePaidAdj();
  const calc = a.noBase ? null : accBal(a), prev = { base: a.base || 0, baseAt: a.baseAt || 0, balanceDate: a.balanceDate || null, noBase: !!a.noBase };
  setAnchor(a, bal, todayStr());
  const diff = calc == null ? null : round2(bal - calc);
  // rendimento (v56): só classifica a diferença; o saldo já entrou pelo marco, não há segunda movimentação
  const y = kind === 'yield' && a.bank === 'mercadopago' && diff > 0 ? { yield56: { cents: Math.round(diff * 100), date: todayStr() } } : {};
  (state.paidAdj ||= {})['m:' + uid()] = { amt: 0, acc: a.id, at: a.baseAt, mk: { bal, calc, diff, prev, ...y } };
}
function mkUndo(id) {
  const m = mkList().find(x => x.id === id), a = m && state.accounts.find(x => x.id === m.acc);
  if (!a || (mkCurrent(a) || {}).id !== id) return false;
  const p = m.mk.prev;
  a.base = p.base; a.baseAt = p.baseAt; a.balanceDate = p.balanceDate; a.undoAt = Date.now(); // undoAt: a sincronização não traz o marco de volta
  if (p.noBase) a.noBase = true; else delete a.noBase;
  state.paidAdj['m:' + id] = { amt: 0, acc: m.acc, at: m.at, mk: { ...m.mk, undoAt: a.undoAt } };
  return true;
}
// ---------- Faturas antigas a conferir (v55) ----------
// "Ainda devo" = paidAdj['lim:<cartão>:<mês>']; "Já paguei" = paga sem mexer no saldo, como na conciliação.
const limHeld = id => Object.keys(state.paidAdj || {}).filter(k => k.startsWith(`lim:${id}:`)).map(k => k.split(':')[2]).sort();
function limNotice(c) {
  const rev = limScan(c).review, held = limHeld(c.id);
  if (!rev.length && !held.length) return '';
  return (rev.length ? `<p class="note">${rev.length} fatura(s) antiga(s) a conferir, somando ${money(round2(rev.reduce((s, x) => s + x.total, 0)))}. Não entram no usado até você confirmar.</p>` : '')
    + `<button class="btn outline block mt-2" data-action="lim" data-id="${c.id}">${rev.length ? 'Confirmar situação' : 'Faturas antigas confirmadas'}</button>`;
}
function sheetLim(cardId) {
  const c = state.cards.find(x => x.id === cardId); if (!c) return;
  const rev = limScan(c).review, line = (ym, v) => `<div class="kv"><span class="grow"><b>${monthYear(ym)}</b></span><b>${money(v)}</b></div>`;
  const data = ym => `data-id="${c.id}" data-ym="${ym}"`;
  openSheet(`${sheetHead('Faturas antigas')}<p class="sheet-hint"><b>${esc(ibText(c.name))}</b>. O app não sabe se estas faturas foram pagas. Nada aqui mexe no saldo das contas.</p>
    ${rev.map(x => card(`${line(x.ym, x.total)}<div class="btns"><button type="button" class="btn outline" data-action="lim-due" ${data(x.ym)}>Ainda devo</button><button type="button" class="btn primary" data-action="lim-paid" ${data(x.ym)}>Já paguei</button></div>`)).join('')}
    ${limHeld(c.id).filter(ym => !state.paid[`c:${c.id}:${ym}`]).map(ym => card(`${line(ym, invoice(c, ym).detail)}<p class="note mt-0">Confirmada como em aberto: conta no limite.</p><button type="button" class="btn outline block mt-2" data-action="lim-undo" ${data(ym)}>Desfazer</button>`)).join('')}
    ${!rev.length && !limHeld(c.id).length ? '<p class="note">Nada a conferir.</p>' : ''}`);
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const { action, id, ym } = b.dataset, key = `c:${id}:${ym}`;
  if (action === 'lim') return sheetLim(id);
  if (action === 'lim-paid') {
    if (!confirm(`Marcar a fatura de ${monthYear(ym)} como já paga? O saldo das contas não muda. Para desfazer, abra o mês em Cartões e toque em Desmarcar.`)) return;
    state.paid[key] = true; (state.paidAdj ||= {})[key] = { amt: 0, acc: null, at: Date.now(), recon: true };
  } else if (action === 'lim-due') (state.paidAdj ||= {})[`lim:${id}:${ym}`] = { amt: 0, acc: null, at: Date.now() };
  else if (action === 'lim-undo') delete state.paidAdj[`lim:${id}:${ym}`];
  else return;
  save(); render(); sheetLim(id);
});

// ---------- Limite informado pelo banco (v57) ----------
// paidAdj['lr57:<id>'] = { amt: 0, at, lr57: { card, bankC, plannerC, limitC, undoAt? } }: referência manual em
// centavos, só para comparar. Não mexe em saldo, fatura, limite nem usado.
const toCents = v => Math.round(v * 100);
const lrList = card => Object.entries(state.paidAdj || {}).filter(([k, x]) => k.startsWith('lr57:') && x && x.lr57 && x.lr57.card === card)
  .map(([key, x]) => ({ key, ...x })).sort((a, b) => b.at - a.at);
const lrRef = card => lrList(card).find(m => !m.lr57.undoAt) || null;
const lrNow = c => c.limit > 0 ? { total: toCents(c.limit), calc: toCents(c.limit - cardUsed(c)) } : { total: null, calc: null };
// Desatualizada: 24 h, cálculo ou limite diferente do gravado, ou hora no futuro (5 min de folga entre os relógios)
const lrStale = (r, s, now = Date.now()) => r.at - now > 3e5 || now - r.at >= 864e5 || r.lr57.plannerC !== s.calc || r.lr57.limitC !== s.total;
// Leitura estrita: parseMoney transformaria texto inválido em zero
function lrRead(v) {
  let s = String(v ?? '').trim().replace(/^R\$\s*/, '');
  if (/^(\d+|\d{1,3}(\.\d{3})+)(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (!/^\d+\.\d{1,2}$/.test(s)) return null;
  const n = toCents(Number(s));
  return Number.isSafeInteger(n) ? n : null;
}
const lrMoney = n => money(n / 100);
const lrSigned = n => state.hidden ? money(0) : signed(n / 100); // com o olho fechado, nem o sinal aparece
const lrPhrase = d => state.hidden || !d ? '' : d > 0 ? `O Planner mostra ${lrMoney(d)} a mais.` : `O banco mostra ${lrMoney(-d)} a mais que o Planner.`;
const lrStamp = at => `${toDate(dayOfTs(at)).toLocaleDateString('pt-BR')} às ${hm(at)}`;
const lrLine = (label, value) => `<div class="kv"><span class="grow">${label}</span><b>${value}</b></div>`;
function lrBlock(c) {
  const s = lrNow(c), r = lrRef(c.id), data = `data-id="${c.id}"`;
  const hist = lrList(c.id).length ? linkRow('', 'Histórico de referências', '', 'lr-hist', data) : '';
  if (s.calc == null) return hist;
  if (!r) return `<button class="btn outline block mt-2" data-action="lr-new" ${data}>Informar limite do banco</button>${hist}`;
  const d = s.calc - r.lr57.bankC, stale = lrStale(r, s);
  return `<div class="sep"></div>${lrLine(stale ? 'Última referência do banco' : 'Informado pelo banco', lrMoney(r.lr57.bankC))}
    ${d ? lrLine(stale ? 'Diferença para o cálculo de hoje' : 'Diferença', lrSigned(d)) : ''}
    ${stale ? '<p class="note"><span class="badge warn">Referência desatualizada</span></p>' : `<p class="note">${d ? lrPhrase(d) : '✓ Valores coincidem'}</p>`}
    <p class="note mt-0">Conferido em ${lrStamp(r.at)}</p>
    ${d ? linkRow('', 'Entender diferença', '', 'lr-why', data) : ''}${linkRow('', 'Atualizar referência', '', 'lr-new', data)}${hist}`;
}
const LR_WHY = [['Compra pendente', 'Uma compra recente pode ter comprometido o limite antes de aparecer na fatura.'],
  ['Autorização temporária', 'Alguns estabelecimentos reservam parte do limite durante uma autorização.'],
  ['Corrida de Uber ou 99', 'Confira se há uma corrida recente ou uma autorização ainda não identificada.'],
  ['Data de lançamento ou fechamento', 'O banco e o Planner podem estar considerando datas diferentes para uma compra.'],
  ['Fatura sem detalhamento completo', 'Confira os valores da fatura que ainda não têm compras identificadas.'],
  ['Referência desatualizada', 'O limite pode ter mudado desde a última conferência.']];
function sheetLrWhy(cardId) {
  const c = state.cards.find(x => x.id === cardId), r = c && lrRef(c.id); if (!r) return;
  const s = lrNow(c), d = s.calc == null ? null : s.calc - r.lr57.bankC;
  const sem = [...new Set(Object.entries(state.paidAdj || {}).filter(([k, x]) => k.startsWith('fm:') && x && x.fm && x.fm.card === c.id).map(([, x]) => x.fm.ym))]
    .sort().map(ym => invoice(c, ym)).filter(i => !i.paid && i.semDet > 0);
  openSheet(`${sheetHead('Entender diferença')}<p class="sheet-hint"><b>${esc(ibText(c.name))}</b></p>
    ${card(`${lrLine('Planner', s.calc == null ? '—' : lrMoney(s.calc))}${lrLine('Banco', lrMoney(r.lr57.bankC))}${lrLine('Diferença', d == null ? '—' : lrSigned(d))}<p class="note">${d == null ? '' : lrPhrase(d)}</p>`)}
    <p class="sheet-hint">O que pode explicar essa diferença?</p>
    ${card(LR_WHY.map(([t, x]) => `<p class="note"><b>${t}.</b> ${x}</p>`).join('')
      + sem.map(i => `<p class="note">A fatura de ${monthYear(i.ym)} tem ${money(i.semDet)} sem detalhamento. Isso não prova que seja a causa.</p>`).join(''))}
    <p class="note">São possíveis explicações. A referência do banco não altera compras, faturas ou saldos.</p>
    ${s.calc == null ? '' : `<button type="button" class="btn primary block mt-2" data-action="lr-new" data-id="${c.id}">Atualizar referência</button>`}`);
}
const lrToken = c => { const m = lrList(c.id)[0]; return JSON.stringify([lrNow(c), m && m.key, m && m.lr57.undoAt]); };
function sheetLr(cardId) {
  const c = state.cards.find(x => x.id === cardId); if (!c || lrNow(c).calc == null) return;
  if (state.hidden) return toast('Mostre os valores para informar o limite.');
  openSheet(`${sheetHead('Conferir limite')}
    <form data-form="lr57" id="lr-form"><input type="hidden" name="id" value="${c.id}">
      <p class="sheet-hint"><b>${esc(c.name)}</b> · digite o limite disponível que aparece agora no aplicativo do banco.</p>
      ${field('Disponível no banco', '<input name="bank" inputmode="decimal" autocomplete="off">', 'money')}
      <div id="lr-prev" aria-live="polite"></div>
      <div class="btns"><button type="button" class="btn outline" data-action="close-sheet">Cancelar</button><button class="btn primary">Confirmar</button></div>
    </form>`);
  paintLr();
}
function paintLr() {
  const f = $('#lr-form'); if (!f) return;
  if (state.hidden) { closeSheet(); return toast('Mostre os valores para informar o limite.'); } // olho fechado em outro aparelho
  const c = state.cards.find(x => x.id === f.elements.id.value); if (!c) return;
  const s = lrNow(c), n = lrRead(f.elements.bank.value);
  f.dataset.seen = lrToken(c);
  $('#lr-prev').innerHTML = s.calc == null ? '' : card(`${lrLine('Planner', lrMoney(s.calc))}${lrLine('Banco', n == null ? '—' : lrMoney(n))}${lrLine('Diferença', n == null ? '—' : lrSigned(s.calc - n))}
    ${n == null ? '' : `<p class="note">${lrPhrase(s.calc - n) || 'Os valores coincidem.'}</p>`}
    ${n > s.total ? `<p class="note">Acima do limite total do cartão (${lrMoney(s.total)}). Confira se digitou certo.</p>` : ''}
    <p class="note">Só esta referência é salva. Compras, faturas e saldos não mudam.</p>`);
}
function lrSave(f) {
  const c = state.cards.find(x => x.id === f.elements.id.value); if (!c) return;
  if (state.hidden) return paintLr();
  const s = lrNow(c), bankC = lrRead(f.elements.bank.value);
  if (bankC == null || s.calc == null) return toast('Digite o limite que aparece no banco');
  if (f.dataset.seen !== lrToken(c)) { paintLr(); return toast('O limite mudou enquanto você conferia. Revise os valores.'); }
  if (bankC > s.total && !confirm(`O valor do banco (${lrMoney(bankC)}) passa do limite total do cartão (${lrMoney(s.total)}). Salvar assim mesmo? O limite cadastrado não muda.`)) return;
  (state.paidAdj ||= {})['lr57:' + uid()] = { amt: 0, acc: null, at: Date.now(), lr57: { card: c.id, bankC, plannerC: s.calc, limitC: s.total } };
  save(); render(); closeSheet(); toast('Referência salva ✓');
}
function lrUndo(key) { // só a última, uma vez: volta a valer a anterior
  const m = (state.paidAdj || {})[key]; if (!m || !m.lr57 || m.lr57.undoAt || lrList(m.lr57.card)[0].key !== key) return false;
  state.paidAdj[key] = { ...m, lr57: { ...m.lr57, undoAt: Date.now() } };
  return true;
}
function sheetLrHist(cardId) {
  const c = state.cards.find(x => x.id === cardId); if (!c) return;
  openSheet(`${sheetHead('Histórico de referências')}<p class="sheet-hint">${esc(ibText(c.name))}</p>
    ${lrList(c.id).map(({ key, at, lr57: r }, i) => card(`<div class="kv"><span class="grow">${lrStamp(at)}</span>${r.undoAt ? '<span class="badge">desfeita</span>' : ''}</div>
      ${lrLine('Banco', lrMoney(r.bankC))}${lrLine('Planner', lrMoney(r.plannerC))}${r.plannerC === r.bankC ? '<p class="note">✓ Valores coincidiam</p>' : lrLine('Diferença', lrSigned(r.plannerC - r.bankC))}
      ${i === 0 && !r.undoAt ? `<button type="button" class="btn outline block mt-2" data-action="lr-undo" data-id="${key}" data-card="${c.id}">Desfazer última referência</button>` : ''}`)).join('') || '<p class="note">Nenhuma referência.</p>'}`);
}
document.addEventListener('input', e => { if (e.target.closest('#lr-form')) paintLr(); });
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const { action, id } = b.dataset;
  if (action === 'lr-new') sheetLr(id);
  else if (action === 'lr-why') sheetLrWhy(id);
  else if (action === 'lr-hist') sheetLrHist(id);
  else if (action === 'lr-undo' && confirm('Desfazer a última referência? A anterior volta a valer. Compras, faturas e saldos não mudam.')) {
    if (lrUndo(id)) { save(); render(); toast('Referência desfeita'); } else toast('O histórico mudou: confira de novo');
    sheetLrHist(b.dataset.card);
  }
});
document.addEventListener('submit', e => {
  const f = e.target; if (!f.dataset || f.dataset.form !== 'lr57') return;
  e.preventDefault(); lrSave(f);
});

// ---------- Parcelas já pagas / primeira fatura (v54) ----------
// Na compra (entries): first = mês da parcela 1, paidN = já pagas fora do app. Histórico em paidAdj['pc:<id>']
// = { amt: 0, at, pc: { card, entry, name, created, before, after, undoAt? } }: não mexe em saldo.
// Linha importada/prevista que é a mesma compra: mesma quantidade, mesmo total e data (±3 dias)
const pcSame = (x, e) => { const n = e.installments || 1; return x.p.of === n && Math.abs(x.e.amount - e.amount) < 0.01 * n && Math.abs(toDate(x.e.date) - toDate(e.date)) <= 3 * 864e5; };
const pcRange = (date, cur) => { const a = ymOf(date), b = ymAdd(a, 3); return [cur < a ? cur : a, cur > b ? cur : b]; };
function pcCheck(c, date, n, first, paidN, cur) {
  if (!Number.isInteger(paidN) || paidN < 0) return 'Parcelas já pagas: digite um número inteiro';
  if (paidN >= n) return `Já pagas precisa ser menor que o total de parcelas (${n})`;
  const [lo, hi] = pcRange(date, cur);
  if (first < lo || first > hi) return `A primeira fatura precisa ficar entre ${monthYear(lo)} e ${monthYear(hi)}`;
  for (let k = 0; k < paidN; k++) {
    const ym = ymAdd(first, k);
    if (ym >= openInvoiceYm(c) && !state.paid[`c:${c.id}:${ym}`]) return `A parcela ${k + 1} cairia em ${monthYear(ym)}, que ainda está em aberto: não conta como já paga`;
  }
  return null;
}
function pcWarn(c, n, first, paidN) {
  const open = [], paid = [];
  for (let k = paidN; k < n; k++) {
    const ym = ymAdd(first, k);
    if (state.paid[`c:${c.id}:${ym}`]) paid.push(k + 1); else if (ym < openInvoiceYm(c)) open.push(k + 1);
  }
  return (open.length ? `<p class="note">Atenção: parcela ${open.join(', ')} cai em fatura passada que não está paga.</p>` : '')
    + (paid.length ? `<p class="note">Parcela ${paid.join(', ')} cai em fatura já paga: não é cobrada de novo e o saldo não muda.</p>` : '');
}
// Antes × depois: calcula com a compra no lugar e devolve o estado como estava (nada é salvo)
function pcPreview(c, base, after) {
  const n = base.installments || 1, a = firstYm(base, c), b = firstYm(after, c), months = [];
  for (let ym = ymAdd(a < b ? a : b, -1), end = ymAdd(a > b ? a : b, n + 1); ym <= end; ym = ymAdd(ym, 1)) months.push(ym);
  const mine = x => x.e.id === base.id || (!!x.imp && pcSame(x, base));
  const shot = entry => {
    const saved = state.entries;
    if (entry) state.entries = saved.some(x => x.id === entry.id) ? saved.map(x => x.id === entry.id ? entry : x) : [...saved, entry];
    try {
      return { used: cardUsed(c), m: months.map(ym => { const i = invoice(c, ym); return { total: i.total, semDet: i.kind === 'lines' ? null : i.semDet, p: i.items.filter(mine).map(x => `${x.p.n}/${x.p.of} de ${money(x.p.amount)}`).join(', ') }; }) };
    } finally { state.entries = saved; }
  };
  const A = shot(null), B = shot(after), arrow = (x, y) => x === y ? x : `${x} → <b>${y}</b>`;
  const rows = months.map((ym, i) => {
    const x = A.m[i], y = B.m[i];
    if (!x.p && !y.p) return '';
    return `<div class="kv"><span class="grow"><b>${monthYear(ym)}</b></span></div>
      <p class="note mt-0">Parcela: ${arrow(x.p || 'nenhuma', y.p || 'nenhuma')}<br>Fatura: ${arrow(money(x.total), money(y.total))}${y.semDet != null ? `<br>${semDetLabel(y.semDet)}: ${arrow(signed(x.semDet), signed(y.semDet))}` : ''}</p>`;
  }).join('');
  return card(`<div class="card-title">Prévia</div>${rows}${c.limit ? `<div class="sep"></div><div class="kv"><span class="grow">Limite disponível</span></div><p class="note mt-0">${arrow(money(c.limit - A.used), money(c.limit - B.used))}</p>` : ''}`);
}
// Compra nova: os dois campos no próprio formulário
const pcFields = () => `<div id="inst-box" hidden>
  ${field('Primeira fatura', '<select name="first"></select>')}
  ${field('Parcelas já pagas', '<input name="paidN" inputmode="numeric" pattern="[0-9]*" value="0">')}
<div id="inst-prev"></div></div>`;
function paintPcNew(f) {
  const box = f.querySelector('#inst-box'); if (!box) return;
  const d = Object.fromEntries(new FormData(f)), c = state.cards.find(x => x.id === d.payWith);
  box.hidden = !c || !d.date; if (box.hidden) return;
  const auto = invoiceYmFor(c, d.date), [lo, hi] = pcRange(d.date, auto), sel = f.elements.first, v = sel.value;
  let o = `<option value="">Automática: ${monthYear(auto)}</option>`;
  for (let ym = lo; ym <= hi; ym = ymAdd(ym, 1)) o += `<option value="${ym}">${monthYear(ym)}</option>`;
  sel.innerHTML = o; sel.value = v; if (sel.selectedIndex < 0) sel.value = '';
  const prev = f.querySelector('#inst-prev'), amount = parseMoney(d.amount), paidN = Number(d.paidN || 0);
  if ((!sel.value && !paidN) || !(amount > 0)) { prev.innerHTML = ''; return; }
  const n = +d.installments || 1, first = sel.value || auto, err = pcCheck(c, d.date, n, first, paidN, auto);
  const base = { id: 'novo', kind: 'expense', name: d.name, amount, date: d.date, category: d.category, cardId: c.id, accountId: null, installments: n };
  prev.innerHTML = err ? `<p class="note">${err}</p>` : pcWarn(c, n, first, paidN) + pcPreview(c, base, { ...base, first, paidN });
}
// Folha "Corrigir parcelas": compra lançada ou linha importada (que vira compra, sem alterar a linha)
let pcCtx = null;
const pcList = (cardId, entry) => Object.entries(state.paidAdj || {}).filter(([k, x]) => k.startsWith('pc:') && x && x.pc && x.pc.card === cardId && (!entry || x.pc.entry === entry))
  .map(([key, x]) => ({ key, ...x })).sort((a, b) => b.at - a.at);
function pcHistory(list) {
  const latest = new Set(), lab = v => `${v.first ? monthYear(v.first) : 'automática'}, ${v.paidN || 0} já pagas`;
  return list.length ? card(`<div class="card-title">Histórico de correções</div>${list.map(m => {
    const can = !latest.has(m.pc.entry) && !m.pc.undoAt; latest.add(m.pc.entry);
    return `<div class="kv"><span class="grow">${esc(m.pc.name)}</span>${m.pc.undoAt ? '<span class="badge">desfeito</span>' : ''}</div>
      <p class="note mt-0">${shortDate(dayOfTs(m.at))} às ${hm(m.at)}<br>Antes: ${m.pc.created ? 'como veio do banco' : lab(m.pc.before)}<br>Depois: primeira em ${lab(m.pc.after)}</p>
      ${can ? `<button type="button" class="btn outline block mt-2" data-action="pc-undo" data-id="${m.key}">Desfazer esta correção</button>` : ''}`;
  }).join('')}`) : '';
}
function sheetPc(src, id) {
  let base, created = false, first, paidN, c;
  if (src === 'line') {
    const t = state.cardTx.find(x => x.id === id); c = t && state.cards.find(x => x.id === t.cardId); if (!c) return;
    base = { id: uid(), kind: 'expense', name: t.name, amount: round2(t.amount * t.of), date: t.date, category: t.category || 'outros', cardId: c.id, accountId: null, installments: t.of, inMark: true };
    created = true; first = ymAdd(t.ym, 1 - t.n); paidN = Math.max(0, t.n - 1); base.first = first; base.paidN = paidN;
  } else {
    base = state.entries.find(x => x.id === id); c = base && state.cards.find(x => x.id === base.cardId); if (!c) return;
    first = firstYm(base, c); paidN = base.paidN || 0;
  }
  pcCtx = { src, id, base: { ...base }, created, cur: first };
  const [lo, hi] = pcRange(base.date, first);
  let o = '';
  for (let ym = lo; ym <= hi; ym = ymAdd(ym, 1)) o += `<option value="${ym}" ${ym === first ? 'selected' : ''}>${monthYear(ym)}</option>`;
  openSheet(`${sheetHead('Corrigir parcelas')}
    <form data-form="pc" id="pc-form">
      <p class="sheet-hint"><b>${esc(ibText(base.name))}</b> · ${esc(ibText(c.name))} · ${base.installments || 1}x · total ${money(base.amount)} · compra em ${shortDate(base.date)} (a data não muda).</p>
      ${field('Primeira fatura', `<select name="first">${o}</select>`)}
      ${field('Parcelas já pagas', `<input name="paidN" inputmode="numeric" pattern="[0-9]*" value="${paidN}">`)}
      <div id="pc-prev"></div>
      <div class="btns"><button type="button" class="btn outline" data-action="close-sheet">Cancelar</button><button class="btn primary">Confirmar</button></div>
    </form>${created ? '' : pcHistory(pcList(c.id, base.id))}`);
  paintPc();
}
function pcRead(f) {
  const d = Object.fromEntries(new FormData(f)), { base, cur } = pcCtx, c = state.cards.find(x => x.id === base.cardId);
  const n = base.installments || 1, first = d.first, paidN = Number(String(d.paidN).trim() || 0);
  return { c, n, first, paidN, err: pcCheck(c, base.date, n, first, paidN, cur) };
}
function paintPc() {
  const f = $('#pc-form'); if (!f || !pcCtx) return;
  const r = pcRead(f), { base } = pcCtx;
  $('#pc-prev').innerHTML = r.err ? `<p class="note">${r.err}</p>`
    : pcWarn(r.c, r.n, r.first, r.paidN) + pcPreview(r.c, base, { ...base, first: r.first, paidN: r.paidN });
}
function pcApply(f) {
  const r = pcRead(f), { base, created } = pcCtx;
  if (r.err) return toast(r.err);
  if (created ? !state.cardTx.some(t => t.id === pcCtx.id) : !state.entries.some(x => x.id === pcCtx.id)) return toast('Esta compra mudou: abra de novo');
  const shift = monthsBetween(invoiceYmFor(r.c, base.date), r.first);
  const e = created ? { ...base } : state.entries.find(x => x.id === pcCtx.id);
  if (r.first === pcCtx.cur && r.paidN === (base.paidN || 0)) return toast('Nada mudou');
  const before = { first: e.first, paidN: e.paidN, invShift: e.invShift };
  Object.assign(e, { first: r.first, paidN: r.paidN, invShift: shift });
  if (created) state.entries.push(e);
  (state.paidAdj ||= {})['pc:' + uid()] = { amt: 0, acc: null, at: Date.now(), pc: { card: r.c.id, entry: e.id, name: e.name, created, before, after: { first: r.first, paidN: r.paidN } } };
  pcCtx = null; save(); render(); closeSheet(); toast('Parcelas corrigidas ✓');
}
function pcUndo(key) {
  const m = (state.paidAdj || {})[key]; if (!m || !m.pc || m.pc.undoAt || pcList(m.pc.card, m.pc.entry)[0].key !== key) return false;
  if (m.pc.created) state.entries = state.entries.filter(x => x.id !== m.pc.entry);
  else {
    const e = state.entries.find(x => x.id === m.pc.entry); if (!e) return false;
    for (const k of ['first', 'paidN', 'invShift']) if (m.pc.before[k] == null) delete e[k]; else e[k] = m.pc.before[k];
  }
  state.paidAdj[key] = { ...m, pc: { ...m.pc, undoAt: Date.now() } };
  return true;
}
function sheetPcHist(cardId) {
  const c = state.cards.find(x => x.id === cardId); if (!c) return;
  openSheet(`${sheetHead('Correções de parcelas')}<p class="sheet-hint">${esc(ibText(c.name))}</p>${pcHistory(pcList(cardId))}`);
}
for (const ev of ['input', 'change']) document.addEventListener(ev, e => {
  const f = e.target.closest && e.target.closest('form'); if (!f) return;
  if (f.id === 'pc-form') paintPc(); else if (f.dataset.form === 'entry') paintPcNew(f);
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const { action, id } = b.dataset;
  if (action === 'pc') sheetPc('entry', id);
  else if (action === 'pc-line') sheetPc('line', id);
  else if (action === 'pc-hist') sheetPcHist(id);
  else if (action === 'pc-undo' && confirm('Desfazer esta correção? Parcelas e limite voltam como estavam.')) {
    const card = state.paidAdj[id] && state.paidAdj[id].pc.card;
    if (pcUndo(id)) { save(); render(); toast('Correção desfeita'); sheetPcHist(card); } else toast('Não dá para desfazer: a compra não existe mais');
  }
});
document.addEventListener('submit', e => {
  const f = e.target; if (!f.dataset || f.dataset.form !== 'pc' || !pcCtx) return;
  e.preventDefault(); pcApply(f);
});

// ---------- Marco de fatura (v53) ----------
// paidAdj['fm:<id>'] = { amt: 0, at, fm: { card, ym, total, detail, ids, undoAt? } }: não mexe em saldo. Total da
// fatura = total conferido + compras novas; compra anterior à conferência só detalha o que estava sem detalhamento.
const fmList = (card, ym) => Object.entries(state.paidAdj || {}).filter(([k, x]) => k.startsWith('fm:') && x && x.fm && x.fm.card === card && x.fm.ym === ym)
  .map(([key, x]) => ({ key, ...x })).sort((a, b) => b.at - a.at);
const fmActive = (card, ym) => fmList(card, ym).find(m => !m.fm.undoAt) || null;
// Nova = depois da conferência. Mesmo dia: compra lançada depois (e não marcada "já estava") é nova; linha do banco não.
function fmIsNew(m, x) {
  const e = x.imp ? x.e.man : x.e, date = (e || x.e).date, day = dayOfTs(m.at);
  return date !== day ? date > day : !!e && !e.inMark && !m.fm.ids.includes(e.id);
}
const fmToday = (cardId, date) => { // compra com a data do dia da conferência: perguntar
  const c = state.cards.find(x => x.id === cardId), m = c && date && fmActive(cardId, invoiceYmFor(c, date));
  return !!m && dayOfTs(m.at) === date;
};
function fmConfirm(c, ym, total) {
  const ids = state.entries.filter(e => e.cardId === c.id && e.date === todayStr()).map(e => e.id);
  (state.paidAdj ||= {})['fm:' + uid()] = { amt: 0, acc: null, at: Date.now(), fm: { card: c.id, ym, total, detail: invoice(c, ym).detail, ids } };
}
function fmUndo(card, ym) { // só a última, uma vez: volta a valer a conferência anterior (ou o cálculo normal)
  const m = fmList(card, ym)[0]; if (!m || m.fm.undoAt) return false;
  state.paidAdj[m.key] = { amt: 0, acc: null, at: m.at, fm: { ...m.fm, undoAt: Date.now() } };
  return true;
}
const semDetLabel = v => state.hidden ? 'Diferença' : v < 0 ? 'Ajuste de conciliação' : 'Sem detalhamento';
function fmSummary(c, inv) {
  if (!inv.mk) { // v67: total do arquivo, sem conferência
    if (inv.kind === 'lines') return '';
    const gap = Math.abs(inv.semDet) >= 0.01, n = inv.added.length;
    return (gap ? `<div class="kv"><span class="grow">Compras identificadas</span><b>${money(inv.detail)}</b></div><div class="kv"><span class="grow">${semDetLabel(inv.semDet)}</span><b>${signed(inv.semDet)}</b></div>` : '')
      + (n ? `<p class="note">${n} compra(s) lançada(s) à mão somam além do total do arquivo: ${money(round2(inv.added.reduce((s, x) => s + x.p.amount, 0)))}.</p>` : '')
      + (inv.kind === 'legacy' && !inv.paid ? '<p class="note">Total de uma importação anterior. Confira se ele já inclui as compras lançadas à mão.</p>' : '');
  }
  const imp = state.invoices[`${c.id}:${inv.ym}`];
  return `<div class="kv"><span class="grow">Compras identificadas</span><b>${money(inv.detail)}</b></div>
    <div class="kv"><span class="grow">${semDetLabel(inv.semDet)}</span><b>${signed(inv.semDet)}</b></div>
    <p class="note">Conferida com o banco em ${shortDate(dayOfTs(inv.mk.at))} às ${hm(inv.mk.at)}.${imp && Math.abs(imp.total - inv.total) >= 0.01 ? ` O arquivo importado diz ${money(imp.total)}: se o banco mostra outro total, confira de novo.` : ''}</p>`;
}
function sheetFat(cardId, ym) {
  const c = state.cards.find(x => x.id === cardId); if (!c) return;
  const inv = invoice(c, ym); if (inv.paid) return toast('Desmarque o pagamento antes de conferir');
  const hist = fmList(cardId, ym);
  openSheet(`${sheetHead('Conferir fatura')}
    <form data-form="fat" id="fat-form"><input type="hidden" name="card" value="${c.id}"><input type="hidden" name="ym" value="${ym}"><input type="hidden" name="seen" value="${inv.total}">
      <p class="sheet-hint"><b>${esc(ibText(c.name))}</b> · ${monthYear(ym)}. Digite o total desta fatura que o app do banco mostra agora.</p>
      ${field('Total no banco', '<input name="total" inputmode="decimal" placeholder="0,00" required>', 'money')}
      <div id="fat-prev"></div>
      <div class="btns"><button type="button" class="btn outline" data-action="close-sheet">Cancelar</button><button class="btn primary">Confirmar</button></div>
    </form>
    ${hist.length ? card(`<div class="card-title">Histórico desta fatura</div>${hist.map((m, i) => `<div class="kv"><span class="grow">${shortDate(dayOfTs(m.at))} às ${hm(m.at)}</span></div>
      <p class="note mt-0">Banco ${money(m.fm.total)} · ${semDetLabel(m.fm.total - m.fm.detail).toLowerCase()} ${signed(round2(m.fm.total - m.fm.detail))}${m.fm.undoAt ? ' · <span class="badge">desfeito</span>' : ''}</p>
      ${!i && !m.fm.undoAt ? `<button class="btn outline block mt-2" data-action="fat-undo" data-id="${c.id}" data-ym="${ym}">Desfazer esta conferência</button>` : ''}`).join('')}`) : ''}`);
  paintFatPrev();
}
function fatRead(f) {
  const d = Object.fromEntries(new FormData(f)), raw = String(d.total || '').trim();
  return { d, total: parseMoney(raw), ok: /\d/.test(raw) && /^[\sR$.,\d]+$/.test(raw) };
}
function paintFatPrev() {
  const f = $('#fat-form'), box = $('#fat-prev'); if (!f || !box) return;
  const r = fatRead(f), c = state.cards.find(x => x.id === r.d.card); if (!c) return;
  const inv = invoice(c, r.d.ym), used = cardUsed(c), diff = round2(r.total - inv.detail);
  const line = (l, v) => `<div class="kv"><span class="grow">${l}</span><b>${v}</b></div>`;
  box.innerHTML = card(line('Compras identificadas', money(inv.detail)) + line('Total no banco', r.ok ? money(r.total) : '—')
    + line(r.ok ? semDetLabel(diff) : 'Diferença', r.ok ? signed(diff) : '—') + line('Referência', `${toDate(todayStr()).toLocaleDateString('pt-BR')} às ${hm(Date.now())}`)
    + (r.ok ? `<div class="sep"></div>${line('Fatura no Planner', `${money(inv.total)} → ${money(r.total)}`)}
      ${c.limit ? line('Limite disponível', `${money(c.limit - used)} → ${money(c.limit - used + Math.max(0, inv.total) - Math.max(0, r.total))}`) : ''}
      <p class="note">Não cria compra nem parcela e não mexe no saldo da conta. Compra antiga que você lançar depois só detalha; compra nova soma.</p>` : ''));
}
for (const ev of ['input', 'change']) document.addEventListener(ev, e => { if (e.target.closest('#fat-form')) paintFatPrev(); });
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const { action, id, ym } = b.dataset;
  if (action === 'fat') sheetFat(id, ym);
  else if (action === 'fat-undo' && confirm('Desfazer esta conferência? A fatura volta ao cálculo anterior.')) {
    if (fmUndo(id, ym)) { save(); render(); toast('Conferência desfeita'); }
    sheetFat(id, ym);
  }
});
document.addEventListener('submit', e => {
  const f = e.target; if (!f.dataset || f.dataset.form !== 'fat') return;
  e.preventDefault();
  const r = fatRead(f), c = state.cards.find(x => x.id === r.d.card); if (!c) return;
  const inv = invoice(c, r.d.ym);
  if (inv.paid) return toast('Desmarque o pagamento antes de conferir');
  if (!r.ok) return toast('Digite o total que aparece no banco');
  if (String(inv.total) !== r.d.seen) { f.elements.seen.value = inv.total; paintFatPrev(); return toast('A fatura mudou: confira de novo antes de confirmar'); }
  fmConfirm(c, r.d.ym, r.total); save(); render(); sheetFat(c.id, r.d.ym); toast('Fatura conferida ✓');
});
// Compra no cartão que o formulário aberto vai lançar: [cartão, data]
function fatAsk(f) {
  const d = Object.fromEntries(new FormData(f)), t = f.dataset.form, old = d.id && state.entries.find(x => x.id === d.id);
  if (t === 'entry') return d.payWith && !d.payWith.startsWith('a:') && !(old && old.date === d.date) ? [d.payWith, d.date] : null;
  if (t === 'ride') return d.cardId && !(old && old.date === d.date) ? [d.cardId, d.date] : null;
  if (t === 'pay') return d.via === 'credito' && !d.edit ? [d.card, d.pd] : null;
  if (t === 'rc') { const tg = d.target || 'pending'; return d.via === 'credito' && (tg === 'avulso' || (tg.startsWith('ev:') && !state.paid[tg.slice(3)])) ? [(cardsForAcc(d.acc)[0] || {}).id, d.date] : null; }
  return null;
}
const signed = v => (state.hidden ? '' : v > 0 ? '+ ' : v < 0 ? '- ' : '') + money(Math.abs(v));
function sheetMkList() {
  const group = (title, accs) => {
    if (!accs.length) return '';
    const ids = new Set(accs.map(a => a.id)), hist = mkList().filter(m => ids.has(m.acc));
    return `<div class="field-lbl">${title}</div>
      ${card(accs.map(a => `<button class="item" data-action="mk" data-id="${a.id}"><div class="ic">${bankDot(a.bank, 12)}</div><div class="grow"><div class="t">${esc(a.name)}</div><div class="s">${mkWhen(a) || 'Toque para conferir'}</div></div><div class="v">${accBalTxt(a)}</div></button>`).join(''))}
      ${hist.length ? card(`<div class="card-title">Histórico de conferências</div>${hist.map(m => { const a = accs.find(x => x.id === m.acc);
        return `<div class="kv"><span class="grow">${esc(a.name)} · ${shortDate(dayOfTs(m.at))} às ${hm(m.at)}</span></div>
          <p class="note mt-0">Banco ${money(m.mk.bal)} · ${m.mk.diff == null ? 'primeiro saldo' : 'diferença ' + signed(m.mk.diff)}${m.mk.yield56 && !m.mk.yield56.revokedAt ? ' · rendimento' : ''}${m.mk.undoAt ? ' · <span class="badge">desfeito</span>' : ''}</p>
          ${(mkCurrent(a) || {}).id === m.id ? `<button class="btn outline block mt-2" data-action="mk-undo" data-id="${m.id}">Desfazer esta conferência</button>` : ''}`; }).join('')}`) : ''}`;
  };
  openSheet(`${sheetHead('Conferir saldo')}
    <p class="sheet-hint">Compare um banco por vez com o app do banco. O ajuste é só uma conciliação: não cria receita nem despesa e nada do histórico é apagado.</p>
    ${group('Contas pessoais', state.accounts.filter(a => a.bank !== 'mercadopago'))}
    ${group('Mercado Pago · trabalho (separado)', mpAccs())}
    ${hasAccounts() ? '' : emptyState('bank', 'Nenhuma conta cadastrada', 'Cadastre suas contas para conferir o saldo de cada banco.', '<button class="btn primary" data-action="new-acc">Adicionar conta</button>')}`);
}
function sheetMk(id) {
  settlePaidAdj();
  const a = state.accounts.find(x => x.id === id); if (!a) return;
  openSheet(`${sheetHead('Conferir ' + esc(ibText(a.name)))}
    <form data-form="mk" id="mk-form"><input type="hidden" name="id" value="${a.id}"><input type="hidden" name="seen" value="${accBal(a)}">
      <p class="sheet-hint">Abra o app do banco e digite o <b>saldo disponível agora</b>.${a.bank === 'mercadopago' ? ' Conta de trabalho: fica separada das contas pessoais.' : ''}</p>
      ${field('Saldo no banco', '<input name="balance" inputmode="decimal" placeholder="0,00" required>', 'money')}
      <label class="field check"><input type="checkbox" name="neg"><span>Estou no negativo (cheque especial)</span></label>
      <div id="mk-kind" hidden>
        <p class="sheet-hint"><b>Como deseja registrar a diferença?</b> O rendimento aumenta seu saldo e fica separado das entradas de trabalho.</p>
        <label class="field check"><input type="radio" name="kind" value="yield"><span>Rendimento do Mercado Pago</span></label>
        <label class="field check"><input type="radio" name="kind" value="adj"><span>Ajuste de conciliação</span></label>
      </div>
      <div id="mk-prev"></div>
      <div class="btns"><button type="button" class="btn outline" data-action="mk-list">Cancelar</button><button class="btn primary" id="mk-ok">Confirmar</button></div>
    </form>`);
  paintMkPrev();
}
function mkRead(f) {
  const d = Object.fromEntries(new FormData(f)), raw = String(d.balance || '').trim(), v = Math.abs(parseMoney(raw));
  const ok = /\d/.test(raw) && /^[\sR$\-.,\d]+$/.test(raw);
  return { d, ok, bal: d.neg || raw.startsWith('-') ? -v || 0 : v };
}
// Só diferença positiva no Mercado Pago, com saldo anterior conhecido, pode ser rendimento
const mkEligible = (a, r) => a.bank === 'mercadopago' && !a.noBase && r.ok && round2(r.bal - accBal(a)) > 0;
function paintMkPrev() {
  const f = $('#mk-form'), box = $('#mk-prev'); if (!f || !box) return;
  const r = mkRead(f), a = state.accounts.find(x => x.id === r.d.id); if (!a) return;
  const calc = accBal(a), diff = round2(r.bal - calc), mp = a.bank === 'mercadopago';
  const mine = round2(state.accounts.filter(x => x.bank !== 'mercadopago').reduce((s, x) => s + accBal(x), 0));
  const line = (l, v) => `<div class="kv"><span class="grow">${l}</span><b>${v}</b></div>`;
  const eligible = mkEligible(a, r), yl = eligible && r.d.kind === 'yield';
  $('#mk-kind').hidden = !eligible; $('#mk-ok').textContent = yl ? 'Confirmar rendimento' : 'Confirmar';
  box.innerHTML = card(line('Saldo no Planner', a.noBase ? 'não informado' : money(calc)) + line('Saldo no banco', r.ok ? money(r.bal) : '—')
    + line('Diferença', r.ok && !a.noBase ? signed(diff) : '—') + line('Referência', `${toDate(todayStr()).toLocaleDateString('pt-BR')} às ${hm(Date.now())}`)
    + (r.ok ? `<div class="sep"></div>${line(esc(a.name), `${a.noBase ? 'não informado' : money(calc)} → ${money(r.bal)}`)}
      ${mp ? '' : line('Contas pessoais (sem Mercado Pago)', `${money(mine)} → ${money(round2(mine + diff))}`)}
      ${line('Total no Início', `${money(totalBalance())} → ${money(round2(totalBalance() + diff))}`)}
      ${yl ? `<div class="sep"></div>${line('Rendimento', money(diff))}${line('Saldo anterior', money(calc))}${line('Novo saldo', money(r.bal))}${line('Entradas de trabalho', 'sem alteração')}${line('Salário retirado', 'sem alteração')}` : ''}
      <p class="note">${yl ? 'Rendimento: não conta como trabalho.' : diff || a.noBase ? 'Ajuste de conciliação: não é receita nem despesa.' : 'Sem diferença: fica registrada só a data da conferência.'}</p>` : ''));
}
document.addEventListener('input', e => { if (e.target.closest('#mk-form')) paintMkPrev(); });
document.addEventListener('change', e => { if (e.target.closest('#mk-form')) paintMkPrev(); });
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const act = b.dataset.action;
  if (act === 'mk-list') sheetMkList();
  else if (act === 'mk') sheetMk(b.dataset.id);
  else if (act === 'mk-undo' && confirm('Desfazer esta conferência? O saldo volta ao que o Planner calculava antes dela.')) {
    if (mkUndo(b.dataset.id)) { save(); render(); toast('Conferência desfeita'); }
    sheetMkList();
  }
});
document.addEventListener('submit', e => {
  const f = e.target; if (!f.dataset || f.dataset.form !== 'mk') return;
  e.preventDefault();
  const r = mkRead(f), a = state.accounts.find(x => x.id === r.d.id); if (!a) return;
  if (!r.ok) return toast('Digite o saldo que aparece no banco');
  if (String(accBal(a)) !== r.d.seen) { f.elements.seen.value = accBal(a); paintMkPrev(); return toast('O saldo mudou: confira de novo antes de confirmar'); }
  const kind = mkEligible(a, r) ? r.d.kind : null;
  if (mkEligible(a, r) && !kind) return toast('Escolha como registrar a diferença de saldo.');
  mkConfirm(a, r.bal, kind); save(); render(); sheetMkList();
  toast(kind !== 'yield' ? 'Saldo conferido ✓' : state.hidden ? 'Rendimento registrado com sucesso.' : 'Rendimento registrado e saldo conferido.');
});

// Extrato com lançamento de antes do saldo informado igual a um pagamento que descontou depois: é o mesmo?
function dupAfterAnchor(acc, added) {
  const A = state.paidAdj || {}, day = anchorDay(acc);
  const movDate = (k, x) => x.pd || (x.wd || (x.of && (A['w:' + x.of] || {}).wd) || {}).date || (findEv(k) || {}).date || dayOfTs(x.at);
  const used = new Set();
  for (const t of added) {
    if (t.matched || t.date > day) continue;
    const hit = Object.entries(A).find(([k, x]) => !used.has(k) && adjActive(x, acc.baseAt) && anchorOf(x.acc).id === acc.id && Math.abs(x.amt - t.amount) < 0.01
      && near(t.date, movDate(k, x), 3) && !state.tx.some(o => o.matched === k));
    if (hit && confirm(`O extrato traz "${t.name}" de ${shortDate(t.date)} (${money(Math.abs(t.amount))}), de antes do saldo informado. É o mesmo lançamento que você registrou no Planner e que mexeu no saldo depois?\n\nOK = é o mesmo (o saldo é devolvido, sem contar duas vezes)\nCancelar = são diferentes`)) {
      used.add(hit[0]); hit[1].at = Math.min(acc.baseAt, noonOf(t.date));
      if (!hit[0].startsWith('w:')) t.matched = hit[0];
    }
  }
}
const accName = id => { const a = state.accounts.find(x => x.id === id); return a ? a.name : ''; };
// cor do banco é dado (fica no style); tamanho e formato vêm da classe
const bankDot = (bank, size = 10) => `<i class="bank-dot${size > 10 ? ' lg' : size < 10 ? ' sm' : ''}" style="background:${(BANKS[bank] || BANKS.outro).color}"></i>`;
function accountTile(a) {
  return `<button class="item" data-action="edit-acc" data-id="${a.id}">
    <div class="ic" style="background:${(BANKS[a.bank] || BANKS.outro).color}1A;color:${(BANKS[a.bank] || BANKS.outro).color}">${ic('bank')}</div>
    <div class="grow"><div class="t">${esc(a.name)}</div><div class="s">${mkWhen(a) || (a.balanceDate ? 'Saldo em ' + shortDate(a.balanceDate) : 'Saldo informado')}</div></div>
    <div class="v ${!a.noBase && accBal(a) < 0 ? 'neg' : ''}">${accBalTxt(a)}</div></button>`;
}
// Conta sem saldo inicial: mostra "não informado" (sem inventar valor)
function accBalTxt(a) { return a.noBase ? 'Saldo não informado' : money(accBal(a));
}

// ---------- Movimentação do mês ----------
function contaTxOfMonth(ym, accId) {
  const list = state.tx.filter(t => ymOf(t.date) === ym && (!accId || t.accountId === accId));
  // lançamentos manuais fora do cartão também aparecem na conta
  for (const e of state.entries) {
    if (e.cardId || ymOf(e.date) !== ym || !state.paid['e:' + e.id]) continue;
    if (accId && e.accountId !== accId) continue;
    list.push({ id: 'm-' + e.id, manual: e.id, accountId: e.accountId, date: e.date, label: 'Lançamento manual', name: e.name, amount: e.kind === 'income' ? e.amount : -e.amount, type: 'outros', category: e.category });
  }
  return list.sort((a, b) => b.date.localeCompare(a.date));
}
function contaSummary(list) {
  const s = { in: 0, out: 0, fatura: 0, own: 0, byType: {} };
  for (const t of list) {
    if (t.own) { s.own += Math.abs(t.amount); continue; }
    if (t.type === 'fatura' && t.amount < 0) { s.fatura += -t.amount; continue; }
    if (t.amount >= 0) s.in += t.amount;
    else { s.out += -t.amount; s.byType[t.type] = (s.byType[t.type] || 0) - t.amount; }
  }
  for (const k in s) if (typeof s[k] === 'number') s[k] = round2(s[k]);
  return s;
}
function creditOfMonth(ym) {
  return state.cards.map(c => ({ c, inv: invoice(c, ym) }));
}

function txRow(t) {
  const tt = TX_TYPES[t.type] || TX_TYPES.outros, inc = t.amount > 0;
  const cat = t.own ? 'Entre suas contas' : (t.category && t.category !== 'outros' ? (CATS[t.category] || CATS.outros).name : '');
  const sub = [t.label || tt.name, !ui.extAcc && t.accountId ? accName(t.accountId) : '', cat].filter(Boolean).join(' · ');
  return `<button class="item" data-tx="${esc(t.id)}">
    <div class="ic ${inc ? 'inc' : ''} ${t.own ? 'done' : ''}">${ic(t.own ? 'repeat' : tt.icon)}</div>
    <div class="grow"><div class="t">${esc(t.name)}</div><div class="s">${esc(sub)}</div></div>
    <div class="v ${inc ? 'pos' : ''}">${inc ? '+ ' : '- '}${money(Math.abs(t.amount))}</div></button>`;
}
// Cabeçalho de dia com o movimento líquido do dia (entradas menos saídas, sem transferências entre contas).
// Não é o saldo da conta no fim do dia: por isso o rótulo "Movimento".
const dayHeader = (d, list = []) => {
  const net = round2(list.filter(t => !t.own).reduce((s, t) => s + t.amount, 0));
  return `<div class="day-head"><span class="grow">${dayLabel(d)}</span>${list.length ? `<span class="day-net-lbl">Movimento</span><span class="${net > 0 ? 'pos' : ''}">${net > 0 ? '+ ' : net < 0 ? '- ' : ''}${money(Math.abs(net))}</span>` : ''}</div>`;
};
// Barra proporcional (a largura é dado): uma só para Extrato e Relatório
const meterHtml = pct => `<span class="meter"><i style="width:${pct}%"></i></span>`;
// Estado vazio padrão: ícone, título, texto e próxima ação
const emptyState = (icon, title, text, actions = '') => `<div class="empty-state"><span class="es-ic">${ic(icon)}</span><div class="es-t">${title}</div><p class="es-p">${text}</p>${actions ? `<div class="btns">${actions}</div>` : ''}</div>`;

function viewExt() {
  const ym = ui.extYm, mode = ui.extMode;
  const months = `<div class="monthnav">
      <button class="icon-btn" data-action="ext-prev" aria-label="Mês anterior">${ic('left')}</button>
      <h2>${monthYear(ym)}</h2>
      <button class="icon-btn" data-action="ext-next" aria-label="Próximo mês">${ic('right')}</button></div>`;
  const seg = `<div class="seg" role="tablist"><button role="tab" aria-selected="${mode === 'conta'}" class="${mode === 'conta' ? 'on' : ''}" data-action="ext-mode" data-v="conta">Conta corrente</button><button role="tab" aria-selected="${mode === 'credito'}" class="${mode === 'credito' ? 'on' : ''}" data-action="ext-mode" data-v="credito">Cartão de crédito</button></div>`;
  let body;
  if (mode === 'conta') {
    if (!hasAccounts()) {
      body = card(emptyState('wallet', 'Nenhuma conta cadastrada', 'Cadastre suas contas e importe o extrato (PDF ou OFX) para ver Pix, débito, transferências e boletos separados do cartão.',
        `<button class="btn primary" data-action="import">Importar extrato</button><button class="btn outline" data-action="new-acc">Adicionar conta</button>`));
    } else {
      const list = contaTxOfMonth(ym, ui.extAcc), s = contaSummary(list), res = round2(s.in - s.out - s.fatura);
      const chips = `<div class="chips chips-scroll"><button class="chip ${!ui.extAcc ? 'on' : ''}" data-action="ext-acc" data-id="">Todas</button>${state.accounts.map(a => `<button class="chip ${ui.extAcc === a.id ? 'on' : ''}" data-action="ext-acc" data-id="${a.id}">${bankDot(a.bank, 9)}${esc(a.name)}</button>`).join('')}</div>`;
      const types = Object.entries(s.byType).sort((a, b) => b[1] - a[1]), max = types.length ? types[0][1] : 0;
      const groups = {};
      for (const t of list) (groups[t.date] ||= []).push(t);
      body = `${chips}
      <div class="cols"><div>
        ${card(`<div class="sum-lbl">Resultado do mês</div>
          <div class="sum-value ${res < 0 ? 'neg' : res > 0 ? 'pos' : ''}">${res > 0 ? '+ ' : ''}${money(res)}</div>
          <div class="kv"><span class="grow">Entradas</span><b class="pos">${money(s.in)}</b></div>
          <div class="kv"><span class="grow">Saídas (Pix, débito, boletos…)</span><b>${money(s.out)}</b></div>
          <div class="kv"><span class="grow">Pagamento de faturas</span><b>${money(s.fatura)}</b></div>
          ${s.own ? `<p class="note">Transferências entre suas contas ficam fora da soma: ${money(s.own)}</p>` : ''}`)}
        ${types.length ? card(`<div class="card-title">Saídas por tipo</div>${types.map(([k, v]) => `<div class="type-row"><span class="ico">${ic((TX_TYPES[k] || TX_TYPES.outros).icon)}</span><span class="grow"><span class="row"><span class="grow">${(TX_TYPES[k] || TX_TYPES.outros).name}</span><b>${money(v)}</b></span>${meterHtml(max ? Math.max(3, v / max * 100) : 0)}</span></div>`).join('')}`) : ''}
        <div class="btns btns-flush"><button class="btn outline" data-action="import">${ic('upload')} Importar extrato</button><button class="btn outline" data-action="mk-list">Conferir saldo</button></div>
      </div><div>
        <div class="section-title">Lançamentos</div>
        ${card(list.length ? Object.entries(groups).map(([d, l]) => dayHeader(d, l) + l.map(txRow).join('')).join('')
          : emptyState('list', 'Nenhum lançamento neste mês', 'Importe o extrato do banco para ver aqui Pix, débito, transferências e boletos.', `<button class="btn outline" data-action="import">Importar extrato</button>`))}
      </div></div>`;
    }
  } else {
    const rows = creditOfMonth(ym), total = round2(rows.reduce((s, r) => s + r.inv.total, 0));
    body = !state.cards.length ? card(emptyState('card', 'Nenhum cartão cadastrado', 'Cadastre seus cartões com dia de fechamento e vencimento para ver aqui as faturas e as compras no crédito.', `<button class="btn primary" data-action="new" data-kind="card">Adicionar cartão</button>`)) : `
      <div class="cols"><div>
        ${card(`<div class="sum-lbl">Faturas que vencem em ${monthLabel(ym)}</div><div class="sum-value">${money(total)}</div>
          <div class="inv-list">${rows.map(({ c, inv }) => `<button class="link-row" data-action="open-card-id" data-id="${c.id}" data-ym="${ym}"><span class="mc"><i></i><i></i></span><span class="grow"><span class="t">${esc(c.name)}</span><span class="small">Vence ${shortDate(inv.due)}</span>${inv.total > 0 ? `<span class="inv-st"><span class="badge ${inv.status === 'paga' ? 'ok' : inv.status === 'vencida' ? 'late' : ''}">${inv.status}</span></span>` : ''}</span><b>${money(inv.total)}</b>${ic('right', 'chev')}</button>`).join('')}</div>
          <p class="note">Fatura no mês errado? Toque nela e use <b>Mudar mês desta fatura</b>.</p>`)}
      </div><div>
        <div class="section-title">Compras no crédito</div>
        ${rows.map(({ c, inv }) => inv.items.length ? card(`<div class="card-head"><span class="mc"><i></i><i></i></span><span class="grow strong">${esc(c.name)}</span><b>${money(inv.total)}</b></div>
          ${inv.items.map(x => cardItemRow(x, true)).join('')}`) : '').join('') || card(emptyState('cart', 'Nenhuma compra neste mês', 'As compras das faturas que vencem neste mês aparecem aqui, com parcela e categoria.', `<button class="btn outline" data-action="new" data-kind="expense">+ Nova compra</button>`))}
      </div></div>`;
  }
  return `${pageTitle('Extrato')}<div class="wrap ext">${seg}${months}${body}</div>`;
}

// ---------- Sheets ----------
function sheetTx(id) {
  const t = state.tx.find(x => x.id === id);
  if (!t) { const m = id.startsWith('m-') && state.entries.find(e => e.id === id.slice(2)); if (m) formEntry(m.kind, m); return; }
  const inc = t.amount > 0;
  openSheet(`${sheetHead(esc(tlSafe(t.name, 'Movimento')))}
    ${card(`<div class="sum-lbl">${esc([t.label || (TX_TYPES[t.type] || TX_TYPES.outros).name, tlSafe(accName(t.accountId) || '', 'Conta')].filter(Boolean).join(' · '))}</div>
      <div class="sum-value ${inc ? 'pos' : ''}">${inc ? '+ ' : '- '}${money(Math.abs(t.amount))}</div>
      <div class="small mt-2">${dayLabel(t.date)}</div>`)}
    ${typeof tl65 === 'function' ? tl65('tx', t) : ''}
    <form data-form="tx"><input type="hidden" name="id" value="${esc(t.id)}">
      ${field('Tipo de movimentação', `<select name="type">${Object.entries(TX_TYPES).map(([k, v]) => `<option value="${k}" ${k === t.type ? 'selected' : ''}>${v.name}</option>`).join('')}</select>`)}
      <div class="field-lbl">Categoria</div>
      ${catChips(inc ? ['salario', ...EXP_CATS] : EXP_CATS, t.category || 'outros')}
      <label class="field check"><input type="checkbox" name="own" ${t.own ? 'checked' : ''}><span>Transferência entre minhas contas (não conta como gasto nem receita)</span></label>
      <div class="btns"><button type="button" class="btn danger" data-action="del-tx" data-id="${esc(t.id)}">Excluir</button><button class="btn primary">Salvar</button></div>
    </form>`);
}
function formAccount(a = {}) {
  const bank = a.bank || 'itau';
  openSheet(`${sheetHead(a.id ? 'Editar conta' : 'Nova conta bancária')}
  <form data-form="account"><input type="hidden" name="id" value="${a.id || ''}">
    ${field('Banco', `<select name="bank">${Object.entries(BANKS).map(([k, v]) => `<option value="${k}" ${k === bank ? 'selected' : ''}>${v.name}</option>`).join('')}</select>`)}
    ${field('Apelido da conta', `<input name="name" placeholder="Ex.: Itaú, Santander" value="${esc(a.name || '')}">`)}
    ${a.id ? card(`<div class="kv"><span class="grow">Saldo no Planner</span><b>${accBalTxt(a)}</b></div>${mkWhen(a) ? `<p class="note">${mkWhen(a)}</p>` : ''}<button type="button" class="btn outline block mt-2" data-action="mk" data-id="${a.id}">Conferir saldo</button>`) : `<div class="fields2">
      ${field('Saldo atual', '<input name="balance" inputmode="decimal" placeholder="0,00">', 'money')}
      ${field('Saldo em', `<input name="balanceDate" type="date" value="${todayStr()}">`)}
    </div>
    <p class="sheet-hint">Deixe o saldo em branco se ainda não souber: a conta fica com saldo não informado até você preencher. Ao importar um extrato, o saldo é atualizado automaticamente com o saldo final do arquivo.</p>`}
    <div class="btns">${a.id ? `<button type="button" class="btn danger" data-action="del-acc" data-id="${a.id}">Excluir</button><button type="button" class="btn outline" data-action="import" data-id="${a.id}">Importar</button>` : ''}<button class="btn primary">Salvar</button></div>
  </form>`);
}
function sheetImport(accId = '', cardId = '') {
  ui.pendingImport = null; ui.importCard = cardId;
  setTimeout(() => { const s = $('#imp-status'); if (s && lt.undo && !s.innerHTML) s.innerHTML = '<button type="button" class="btn ghost block" data-action="lt-undo">Desfazer a última importação</button>'; });
  const ccard = cardId && state.cards.find(x => x.id === cardId);
  if (ccard) return openSheet(`${sheetHead('Importar fatura')}
    <p class="sheet-hint">Envie a fatura do cartão <b>${esc(ccard.name)}</b> em <b>PDF</b> ou <b>planilha Excel</b> (xlsx, xls ou csv). PDF: por enquanto só Mercado Pago. Planilha: qualquer banco, desde que tenha colunas de data, descrição e valor. O arquivo é lido só neste aparelho e não é enviado para lugar nenhum.</p>
    <label class="btn primary block">${ic('upload')} Escolher PDF ou planilha<input id="imp-file" type="file" accept=".pdf,.xlsx,.xls,.csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" hidden></label>
    <div id="imp-status" class="mt-3"></div>`);
  openSheet(`${sheetHead('Importar extrato ou fatura')}
    <p class="sheet-hint">Envie o <b>PDF</b> (ou OFX) do <b>extrato da conta</b> ou da <b>fatura do cartão</b> (PDF ou planilha Excel). Extratos: Itaú, Santander e Mercado Pago. Faturas em PDF: Mercado Pago; em planilha: qualquer banco. O arquivo é lido só neste aparelho e não é enviado para lugar nenhum.</p>
    ${field('Conta', `<select id="imp-acc"><option value="">Detectar pelo arquivo</option>${state.accounts.map(a => `<option value="${a.id}" ${a.id === accId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`)}
    <label class="btn primary block">${ic('upload')} Escolher arquivo<input id="imp-file" type="file" accept=".pdf,.ofx,.qfx,.xlsx,.xls,.csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" hidden></label>
    <div id="imp-status" class="mt-3"></div>`);
}
async function handleImportFile(file) {
  const st = $('#imp-status');
  st.innerHTML = `<div class="empty">Lendo ${esc(file.name)}…</div>`;
  try {
    const res = await readStatement(file);
    if (res.kind === 'card') {
      const finals = new Set(res.lines.map(l => l.last4).filter(Boolean));
      const bname = norm(BANKS[res.bank].name).replace(/\s/g, '');
      const c = state.cards.find(x => x.id === ui.importCard) || state.cards.find(x => x.bank === res.bank)
        || state.cards.find(x => x.last4 && finals.has(String(x.last4)))
        || state.cards.find(x => norm(x.name).replace(/\s/g, '').includes(bname) || ({ mercadopago: /\bmp\b|mercado/, itau: /itau/, santander: /santander|\bsant\b/ }[res.bank] || /^$/).test(norm(x.name)))
        || null;
      const purchases = round2(res.lines.filter(l => l.amount > 0).reduce((s, l) => s + l.amount, 0));
      const ok = res.consumos != null && Math.abs(purchases - res.consumos) < 0.01;
      const parc = res.lines.filter(l => l.of > 1).length;
      ui.pendingImport = { type: 'card', res, cardId: c ? c.id : null };
      const lastBuy = res.lines.map(l => l.date).sort().pop();
      const ym = res.due ? ymOf(res.due) : c && c.closingDay && c.dueDay ? invoiceYmFor(c, lastBuy) : ymAdd(ymOf(lastBuy), 1), again = res.due && c && state.invoices[`${c.id}:${ym}`];
      const ymSel = res.due ? '' : `<div class="mt-1">${field('Fatura que vence em', `<select id="imp-ym">${[-3, -2, -1, 0, 1, 2].map(k => ymAdd(ym, k)).map(y => `<option value="${y}" ${y === ym ? 'selected' : ''}>${cap(monthYear(y))}</option>`).join('')}</select>`)}</div>`;
      st.innerHTML = card(`<div class="row"><span class="mc"><i></i><i></i></span><span class="grow strong">${res.bank !== 'outro' ? 'Fatura ' + esc(BANKS[res.bank].name) : res.source === 'sheet' ? 'Fatura em planilha' : 'Fatura do cartão'}</span></div>
        <div class="mt-3">${field('Colocar no cartão', `<select id="imp-card">${state.cards.map(x => `<option value="${x.id}" ${c && x.id === c.id ? 'selected' : ''}>${esc(x.name)}${x.last4 ? ' · final ' + esc(x.last4) : ''}</option>`).join('')}<option value="" ${c ? '' : 'selected'}>+ Criar novo cartão</option></select>`)}</div>
        ${res.due ? `<div class="small mt-2">${monthYear(ym)} · vence em ${shortDate(res.due)}</div>` : `<div class="note">A planilha não informa o vencimento. Confira o mês da fatura:</div>${ymSel}`}
        <div class="kv mt-2"><span class="grow">${res.basis === 'sum' ? 'Soma das compras do arquivo' : 'Total da fatura'}</span><b>${money(res.total ?? round2(res.lines.reduce((s, l) => s + l.amount, 0)))}</b></div>
        <div class="kv"><span class="grow">${res.lines.length} lançamentos (${parc} parcelados)</span><b>${money(purchases)}</b></div>
        ${res.consumos != null ? `<div class="note ${ok ? 'pos' : 'neg'}">${ok ? '✓ Soma das compras confere com o resumo da fatura' : 'Atenção: a soma das compras não bate com o resumo (' + money(res.consumos) + ')'}</div>` : ''}
        ${again ? '<div class="note">Esta fatura já foi importada.</div>' : ''}<div id="lt-box"></div>`);
      ltStart(ui.pendingImport);
      return;
    }
    if (ui.importCard) throw new Error('Este arquivo parece ser um extrato de conta, não uma fatura de cartão. Para extratos, use Menu → Importar extrato.');
    if (!res.txs.length) throw new Error('Não encontrei lançamentos neste arquivo.');
    const chosen = $('#imp-acc').value;
    let acc = state.accounts.find(a => a.id === chosen) || (res.bank && state.accounts.find(a => a.bank === res.bank));
    const bank = acc ? acc.bank : (res.bank || 'outro');
    const valid = res.txs.filter(t => t.date <= todayStr()), future = res.txs.length - valid.length;
    if (!valid.length) throw new Error(`Todos os ${res.txs.length} lançamentos deste arquivo têm data futura (agendados). Importe de novo depois que eles acontecerem.`);
    const dates = valid.map(t => t.date).sort();
    ui.pendingImport = { res, accId: acc ? acc.id : null, bank };
    const ins = valid.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0), outs = valid.filter(t => t.amount < 0).reduce((s, t) => s - t.amount, 0);
    st.innerHTML = card(`<div class="row">${bankDot(bank, 12)}<span class="grow strong">${esc(acc ? acc.name : BANKS[bank].name)}${acc ? '' : ' <span class="badge soon">nova conta</span>'}</span></div>
      <div class="small mt-2">${valid.length} lançamentos de ${shortDate(dates[0])} a ${shortDate(dates[dates.length - 1])}</div>
      <div class="kv mt-2"><span class="grow">Entradas</span><b class="pos">${money(ins)}</b></div>
      <div class="kv"><span class="grow">Saídas</span><b>${money(outs)}</b></div>
      ${res.balance != null ? `<div class="kv"><span class="grow">Saldo final ${res.balanceDate ? 'em ' + shortDate(res.balanceDate) : ''}</span><b>${money(res.balance)}</b></div>` : ''}
      ${future ? `<div class="note neg">${future} lançamento${future > 1 ? 's' : ''} com data futura (agendado${future > 1 ? 's' : ''}) ${future > 1 ? 'ficarão' : 'ficará'} de fora: ${res.txs.filter(t => t.date > todayStr()).slice(0, 3).map(t => `${esc(t.name || t.label)} ${money(Math.abs(t.amount))} em ${shortDate(t.date)}`).join('; ')}${future > 3 ? '…' : ''}. Importe de novo depois da data para incluí-los.</div>` : ''}
      <div id="lt-box"></div>`);
    ltStart(ui.pendingImport);
  } catch (err) {
    console.error(err);
    st.innerHTML = card(`<div class="strong neg">Não consegui ler este arquivo.</div><p class="small">${esc(err.message || err)}</p>`);
  }
}
function confirmImport() { ltConfirm(); }

// ================= Faturas de cartão de crédito =================
const monthsBetween = (a, b) => { const [ya, ma] = a.split('-').map(Number), [yb, mb] = b.split('-').map(Number); return (yb - ya) * 12 + (mb - ma); };
const MONEY = /R\$\s*-?[\d.]+,\d{2}|-?R\$\s*[\d.]+,\d{2}/;
function valueBelow(pages, label, re) {
  for (const rows of pages) for (let i = 0; i < rows.length; i++) {
    const it = rows[i].items.find(x => norm(x.s).startsWith(label));
    if (!it) continue;
    for (let j = i + 1; j < Math.min(rows.length, i + 4); j++) {
      const v = rows[j].items.find(x => Math.abs(x.x - it.x) < 10 && re.test(x.s));
      if (v) return v.s;
    }
  }
  return null;
}
function parseCardInvoice(pages, bank) {
  const all = pages.map(rows => rows.map(rowText).join('\n')).join('\n');
  let m = /vencimento:?\s*(\d{2})\/(\d{2})\/(\d{4})/i.exec(all);
  let dueS = m ? m[0].slice(-10) : valueBelow(pages, 'vence em', /\d{2}\/\d{2}\/\d{4}/);
  if (!dueS) throw new Error('Não encontrei a data de vencimento da fatura.');
  const [dd, mm, yy] = dueS.match(/(\d{2})\/(\d{2})\/(\d{4})/).slice(1);
  const due = `${yy}-${mm}-${dd}`;
  let total = null;
  for (const rows of pages) for (const r of rows) if (r.items[0].s.trim() === 'Total' && r.items[0].x > 250 && MONEY.test(rowText(r))) total = parseBR(rowText(r).match(MONEY)[0]);
  if (total == null) { const v = valueBelow(pages, 'total a pagar', MONEY); if (v) total = parseBR(v); }
  const lim = valueBelow(pages, 'limite total', MONEY);
  const cons = /consumos de (\d{2})\/(\d{2}) a (\d{2})\/(\d{2})\s*R\$\s*([\d.,]+)/i.exec(norm(all).replace(/r\$/g, 'R$'));
  const closingDay = cons ? (+cons[3] % dim(`${yy}-${cons[4]}`)) + 1 : null;
  const pm = /pagamentos e creditos devolvidos\s*R\$\s*([\d.,]+)/i.exec(norm(all).replace(/r\$/g, 'R$'));
  const lines = [];
  let sec = null, last4 = '';
  for (const rows of pages) for (const r of rows) {
    const t = rowText(r), n = norm(t);
    if (/movimentacoes na fatura/.test(n)) { sec = 'mov'; continue; }
    const cm = /cartao.*\[\**(\d{4})\]/.exec(n);
    if (cm) { sec = 'card'; last4 = cm[1]; continue; }
    const f = r.items[0], dm = f.x < 70 && /^(\d{2})\/(\d{2})$/.exec(f.s.trim());
    if (!dm || !sec) continue;
    const money = t.match(new RegExp(MONEY.source, 'g'));
    if (!money) continue;
    let amount = parseBR(money[money.length - 1]);
    const inst = /parcela (\d+) de (\d+)/.exec(n);
    const name = joinItems(r.items.filter(i => i.x >= 80 && !MONEY.test(i.s) && !/^parcela/i.test(i.s.trim())));
    if (/^total\b/i.test(name)) continue;
    if (sec === 'mov') { if (/pagamento/i.test(name)) continue; amount = -Math.abs(amount); }
    const mon = +dm[2], year = mon > +mm ? +yy - 1 : +yy;
    lines.push({ date: `${year}-${dm[2]}-${dm[1]}`, name: titleCase(name), amount: round2(amount), n: inst ? +inst[1] : 1, of: inst ? +inst[2] : 1, last4: sec === 'card' ? last4 : '' });
  }
  if (!lines.length) throw new Error('Não encontrei compras nesta fatura.');
  return { kind: 'card', bank, due, total, basis: total == null ? 'sum' : 'bank', limit: lim ? parseBR(lim) : null, closingDay, dueDay: +dd, consumos: cons ? parseBR(cons[5]) : null, paidPrev: pm ? parseBR(pm[1]) : null, lines };
}
const ctxEntry = t => ({ id: t.id, name: t.name, date: t.date, category: t.category, amount: round2(t.amount * t.of), link: t.link });
function importedInvoiceItems(c, ym) {
  const items = [];
  const imported = Object.keys(state.invoices).filter(k => k.startsWith(c.id + ':')).map(k => k.split(':')[1]);
  if (imported.includes(ym)) {
    for (const t of state.cardTx) if (t.cardId === c.id && t.ym === ym) items.push({ e: ctxEntry(t), p: { amount: t.amount, n: t.n, of: t.of }, imp: t.id });
  } else {
    // parcelas que ainda vão cair: projeta a partir da última fatura importada antes deste mês
    // (só para faturas que ainda vão vencer: fatura passada que não foi importada não é inventada)
    const prev = cardDue(c, ym) >= LIM_REF ? imported.filter(y => y < ym).sort().pop() : null;
    if (prev) for (const t of state.cardTx) {
      if (t.cardId !== c.id || t.ym !== prev || t.of <= t.n) continue;
      const k = monthsBetween(prev, ym);
      if (t.n + k <= t.of) items.push({ e: ctxEntry(t), p: { amount: t.amount, n: t.n + k, of: t.of }, imp: t.id, proj: true });
    }
  }
  return items;
}
// Mesma fatura importada em outro mês (ou uma versão parcial dela)? Compara as compras.
const txSig = t => `${t.date}|${round2(t.amount)}|${norm(t.name)}|${t.n}/${t.of}`;
function sameInvoice(oldLines, newLines) {
  if (!oldLines.length || !newLines.length) return false;
  const pool = {}; for (const l of newLines) { const k = txSig(l); pool[k] = (pool[k] || 0) + 1; }
  let hit = 0; for (const l of oldLines) { const k = txSig(l); if (pool[k]) { pool[k]--; hit++; } }
  return hit >= Math.max(2, Math.ceil(oldLines.length * 0.6)) || (oldLines.length === 1 && hit === 1 && newLines.length === 1);
}
function refundPaid(key) { // fatura marcada como paga à mão e depois excluída: devolve o valor ao saldo
  const adj = (state.paidAdj || {})[key];
  if (adj) delete state.paidAdj[key]; // o saldo é recalculado sem ele
  delete state.paid[key];
}
function dropImport67(cardId, ym) { // só as linhas e o registro da importação: não toca em pagamento
  state.cardTx = state.cardTx.filter(t => !(t.cardId === cardId && t.ym === ym));
  delete state.invoices[`${cardId}:${ym}`];
}
function removeImportedInvoice(cardId, ym) { // exclusão pedida pela pessoa
  refundPaid(`c:${cardId}:${ym}`);
  dropImport67(cardId, ym);
  delete state.paid[`c:${cardId}:${ym}`];
}
// v67: nada é apagado sozinho. O app só avisa; quem decide é a pessoa.
const lines67 = (cid, ym) => state.cardTx.filter(t => t.cardId === cid && t.ym === ym);
const alike67 = (a, b) => sameInvoice(a, b) || sameInvoice(b, a);
// "Manter as duas": hash do par (conteúdo das duas); mudou alguma, a pergunta volta
function pair67(cid, a, b) {
  const sig = ym => `${ym}|${round2((state.invoices[`${cid}:${ym}`] || {}).total || 0)}|${lines67(cid, ym).map(txSig).sort().join(';')}`;
  return hashStr(cid + '#' + [sig(a), sig(b)].sort().join('#'));
}
const kept67 = (cid, a, b) => { const h = pair67(cid, a, b); return [a, b].some(y => ((state.invoices[`${cid}:${y}`] || {}).keep67 || []).includes(h)); };
function keep67(cid, a, b) { // grava no mês a
  const inv = state.invoices[`${cid}:${a}`]; if (inv) inv.keep67 = [...new Set([...(inv.keep67 || []), pair67(cid, a, b)])];
}
// Por que a fatura importada deste mês não pode ser substituída nem tratada como cópia
function lock67(cid, ym) {
  const k = `c:${cid}:${ym}`, A = state.paidAdj || {};
  if (state.paid[k]) return 'está paga';
  if (A[k]) return 'tem pagamento registrado';
  if (fmList(cid, ym).some(m => !m.fm.undoAt)) return 'foi conferida com o banco';
  if (A[`lim:${cid}:${ym}`]) return 'foi confirmada como ainda em aberto';
  if ((state.skipInv || {})[k]) return 'está marcada como inexistente';
  if (lines67(cid, ym).some(t => t.link !== undefined || (t.cat64 && t.cat64.m !== 'auto'))) return 'tem vínculos ou categorias escolhidos por você';
  if (Object.keys((state.invoices[`${cid}:${ym}`] || {}).in67 || {}).length) return 'tem decisões suas sobre compras';
  if (typeof rcLive === 'function' && rcLive().some(r => r.link && r.link.id === k)) return 'tem comprovante';
  return '';
}
// Mesmo cartão físico cadastrado duas vezes (mesmo final, ou mesmo nome) com fatura idêntica: só avisa
function sameCardTwice(cidA, cidB) {
  const A = state.cards.find(c => c.id === cidA), B = state.cards.find(c => c.id === cidB);
  if (!A || !B) return false;
  return (A.last4 && B.last4) ? A.last4 === B.last4 : norm(A.name) === norm(B.name);
}
function twinCard67(cid, ym) {
  const sig = k => `${round2(state.invoices[k].total || 0)}|${lines67(...k.split(':')).map(txSig).sort().join(';')}`;
  const me = `${cid}:${ym}`;
  return Object.keys(state.invoices).map(k => k.split(':')).find(([c, y]) => c > cid && lines67(cid, ym).length && sameCardTwice(cid, c) && sig(`${c}:${y}`) === sig(me)) || null;
}
const cardName = id => (state.cards.find(c => c.id === id) || {}).name || 'cartão';
// Registro local (só deste aparelho) das faturas repetidas removidas, para o Diagnóstico
const DEDUPE_LOG = 'planner.dedupelog';
function logDedupe(msg) {
  let l = []; try { l = JSON.parse(localStorage.getItem(DEDUPE_LOG)) || []; } catch {}
  l.push(new Date().toISOString() + ' · ' + msg); while (l.length > 10) l.shift();
  localStorage.setItem(DEDUPE_LOG, JSON.stringify(l));
}
// Fatura importada não paga cujas compras (60% ou mais) também estão numa fatura mais recente do mesmo cartão
function possibleDupOf(cid, ym) {
  if (!state.invoices[`${cid}:${ym}`] || state.paid[`c:${cid}:${ym}`]) return null;
  return Object.keys(state.invoices).map(k => k.split(':')).filter(([c, y]) => c === cid && y > ym).map(([, y]) => y).sort()
    .find(y => alike67(lines67(cid, ym), lines67(cid, y)) && !kept67(cid, ym, y)) || null;
}
// opt: link = vínculo por linha ('' = é outra), keep = linhas anteriores a manter
function applyInvoiceImport(card, res, opt = {}) {
  const ym = ymOf(res.due), today = todayStr(), k = `${card.id}:${ym}`, was0 = state.invoices[k];
  const kept = new Map(state.cardTx.filter(t => t.cardId === card.id && t.ym === ym && (t.cat64 || (t.category || 'outros') !== 'outros')).map(t => [t.id, t]));
  state.cardTx = state.cardTx.filter(t => !(t.cardId === card.id && t.ym === ym)); // reimportar substitui a fatura
  const occ = {};
  for (const l of res.lines) {
    const base = `${l.date}|${l.amount}|${norm(l.name)}|${l.n}/${l.of}`;
    occ[base] = (occ[base] || 0) + 1;
    state.cardTx.push({ id: card.id + '-' + ym + '-' + hashStr(base + '#' + occ[base]), cardId: card.id, ym, date: l.date, name: l.name, amount: l.amount, n: l.n, of: l.of, last4: l.last4, category: guessCategory(l.name, -l.amount, l.name), ...(l.amount > 0 ? cmMark(l.name) : {}) });
    const row = state.cardTx[state.cardTx.length - 1], was = kept.get(row.id); // a mesma linha mantém a categoria que tinha
    if (was) { row.category = was.category; if (was.cat64) row.cat64 = was.cat64; else delete row.cat64; }
    if (opt.link && opt.link[row.id] !== undefined) row.link = opt.link[row.id];
  }
  const keep = opt.keep || [];
  state.cardTx.push(...keep);
  // v67: basis67 diz se o total é o do banco ('bank') ou a soma das linhas ('sum'). Sem o campo = importação antiga
  let basis = res.basis || (res.total == null ? 'sum' : 'bank'), total = res.total;
  if (basis === 'sum') {
    if (keep.length && was0 && was0.basis67 !== 'sum') { total = was0.total; basis = was0.basis67; } // arquivo parcial: fica o total integral anterior
    else total = round2(lines67(card.id, ym).reduce((s, t) => s + t.amount, 0));
  }
  state.invoices[k] = { total, due: res.due, paidPrev: res.paidPrev, importedAt: today,
    ...(basis ? { basis67: basis } : {}), ...(was0 && was0.keep67 ? { keep67: was0.keep67 } : {}), ...(was0 && was0.in67 ? { in67: was0.in67 } : {}) };
  const newest = Object.keys(state.invoices).filter(k => k.startsWith(card.id + ':')).map(k => k.split(':')[1]).sort().pop();
  if (ym === newest) { // dados do cartão vêm sempre da fatura mais recente
    if (res.dueDay) card.dueDay = res.dueDay;
    if (res.closingDay) card.closingDay = res.closingDay;
    if (res.limit) card.limit = res.limit;
  }
  // já foi paga? procura o pagamento nos extratos importados. Só com total do banco (soma parcial não quita)
  const key = `c:${card.id}:${ym}`, tot = invoice(card, ym).total, final = basis !== 'sum' && tot > 0;
  const pay = final && state.tx.find(t => t.type === 'fatura' && (!t.matched || t.matched === key) && Math.abs(t.amount + tot) < 0.01 && Math.abs(toDate(t.date) - toDate(res.due)) <= 12 * 864e5);
  let paid = false;
  if (pay && !state.paid[key]) { state.paid[key] = true; pay.matched = key; (state.paidAdj ||= {})[key] = { amt: 0, acc: pay.accountId || null, recon: true }; paid = true; }
  // a própria fatura informa quanto foi pago da anterior
  const prevYm = ymAdd(ym, -1), prevKey = `${card.id}:${prevYm}`, prev = state.invoices[prevKey];
  const prevTot = prev && prev.basis67 !== 'sum' ? invoice(card, prevYm).total : 0;
  if (prevTot > 0 && res.paidPrev != null && res.paidPrev >= prevTot - 0.01 && !state.paid['c:' + prevKey]) { state.paid['c:' + prevKey] = true; (state.paidAdj ||= {})['c:' + prevKey] = { amt: 0, acc: null, recon: true }; }
  // e, se a próxima já foi importada antes, ela diz se esta foi paga
  const next = state.invoices[`${card.id}:${ymAdd(ym, 1)}`];
  if (final && next && next.paidPrev != null && next.paidPrev >= tot - 0.01 && !state.paid[key]) { state.paid[key] = true; (state.paidAdj ||= {})[key] = { amt: 0, acc: null, recon: true }; paid = true; }
  save();
  return { n: res.lines.length, paid };
}
// Fatura importada no mês errado: muda o mês de vencimento (compras, pagamento e valor vão junto)
function moveImportedInvoice(cardId, from, to) {
  const c = state.cards.find(x => x.id === cardId), inv = state.invoices[`${cardId}:${from}`];
  if (!c || !inv || from === to) return false;
  if (state.invoices[`${cardId}:${to}`]) throw new Error(`Já existe uma fatura importada em ${monthYear(to)}. Exclua aquela antes.`);
  for (const t of state.cardTx) if (t.cardId === cardId && t.ym === from) t.ym = to;
  state.invoices[`${cardId}:${to}`] = { ...inv, due: mkDate(to, c.dueDay), movedFrom: from };
  delete state.invoices[`${cardId}:${from}`];
  const kf = `c:${cardId}:${from}`, kt = `c:${cardId}:${to}`;
  if (state.paid[kf]) { state.paid[kt] = state.paid[kf]; delete state.paid[kf]; }
  if ((state.paidAdj || {})[kf]) { state.paidAdj[kt] = state.paidAdj[kf]; delete state.paidAdj[kf]; }
  if (state.skipInv) delete state.skipInv[kt];
  return true;
}
// Qualquer fatura (importada ou montada com compras lançadas): move para outro mês
function moveInvoice(cardId, from, to) {
  const c = state.cards.find(x => x.id === cardId); if (!c || from === to) return false;
  if (state.invoices[`${cardId}:${from}`]) moveImportedInvoice(cardId, from, to);
  const d = monthsBetween(from, to);
  for (const e of state.entries) {
    if (e.cardId !== cardId) continue;
    if (!installmentsOf(e, c).some(p => p.ym === from && (p.n > (e.paidN || 0) || state.paid[`c:${cardId}:${from}`]))) continue;
    e.invShift = (e.invShift || 0) + d; if (e.first) e.first = ymAdd(e.first, d);
  }
  const kf = `c:${cardId}:${from}`, kt = `c:${cardId}:${to}`;
  for (const m of fmList(cardId, from)) state.paidAdj[m.key] = { amt: 0, acc: null, at: m.at, fm: { ...m.fm, ym: to } }; // a conferência vai junto
  if (state.paid[kf] && !state.paid[kt]) { state.paid[kt] = state.paid[kf]; delete state.paid[kf]; }
  if ((state.paidAdj || {})[kf] && !state.paidAdj[kt]) { state.paidAdj[kt] = state.paidAdj[kf]; delete state.paidAdj[kf]; }
  if (state.skipInv) delete state.skipInv[kt];
  return true;
}
// Ajustes avulsos (x:) que já não contam: anteriores à abertura da conta a que pertencem (sem contas
// cadastradas, à abertura do perfil). Trava: se qualquer saldo mostrado mudar, não apaga nada.
// Com contas, o saldo do perfil não aparece em lugar nenhum, por isso não entra no critério.
function cleanupStaleAdj() {
  const A = state.paidAdj || {}, first = state.accounts[0], ids = new Set(state.accounts.map(c => c.id));
  const stale = Object.keys(A).filter(k => {
    if (!k.startsWith('x:')) return false;
    const x = A[k]; if (!x || typeof x !== 'object' || x.pending) return false;
    if (!first) return !adjActive(x, state.profile.baseAt);
    const acc = state.accounts.find(c => c.id === (ids.has(x.acc) ? x.acc : first.id));
    return !adjActive(x, acc.baseAt);
  });
  if (!stale.length) return 0;
  const bals = () => JSON.stringify(first ? state.accounts.map(a => accBal(a)) : [profBal()]);
  const before = bals(), saved = stale.map(k => [k, A[k]]);
  for (const k of stale) delete A[k];
  if (bals() !== before) { for (const [k, v] of saved) A[k] = v; console.warn('limpeza de ajustes cancelada: saldo mudaria'); return 0; }
  return stale.length;
}
function cleanupState() {
  try { if (cleanupStaleAdj()) save(); } catch (e) { console.warn(e); }
}
function sheetCardTx(id) {
  const t = state.cardTx.find(x => x.id === id); if (!t) return;
  const c = state.cards.find(x => x.id === t.cardId);
  openSheet(`${sheetHead(esc(tlSafe(t.name, 'Compra')))}
    ${card(`<div class="sum-lbl">${esc(c ? tlSafe(c.name, 'Cartão') : 'Cartão')}${t.last4 ? ' · final ' + esc(t.last4) : ''}${t.of > 1 ? ` · parcela ${t.n}/${t.of}` : ''}</div>
      <div class="sum-value">${money(t.amount)}</div>
      ${t.of > 1 ? `<div class="small">Total da compra: ${money(t.amount * t.of)}</div>` : ''}
      <div class="small mt-2">Compra em ${dayLabel(t.date)} · fatura de ${monthYear(t.ym)}</div>`)}
    ${typeof tl65 === 'function' ? tl65('ctx', t) : ''}
    ${c ? `<button type="button" class="btn outline block mt-2" data-action="pc-line" data-id="${esc(t.id)}">Corrigir parcelas</button>` : ''}
    <form data-form="ctx"><input type="hidden" name="id" value="${esc(t.id)}">
      <div class="field-lbl">Categoria</div>
      ${catChips(EXP_CATS, t.category || 'outros')}
      <div class="btns"><button class="btn primary">Salvar</button></div>
    </form>`);
}

function cardItemRow({ e, p, imp, proj }, showDate) {
  const attrs = imp ? `data-ctx="${esc(imp)}"` : `data-action="edit-entry" data-id="${e.id}"${p.ym ? ` data-ym="${p.ym}"` : ''}`;
  const cat = (CATS[e.category] || CATS.outros);
  return `<button class="item" ${attrs}><div class="ic">${ic(cat.icon)}</div>
    <div class="grow"><div class="t">${esc(e.name)}</div><div class="s">${showDate ? shortDate(e.date) + ' · ' : ''}${cat.name}${p.of > 1 ? ` · parcela ${p.n}/${p.of}` : ''}${proj ? ' · <span class="badge soon">prevista</span>' : ''}</div></div>
    <div class="v">${money(p.amount)}${p.of > 1 ? `<span class="small">total ${money(e.amount)}</span>` : ''}</div></button>`;
}

// ================= Fatura em planilha (xlsx / xls / csv) =================
function loadSheetJs() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = 'vendor/xlsx.full.min.js'; s.integrity = 'sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT'; // cópia local conferida (SRI)
    s.onload = () => ok(window.XLSX);
    s.onerror = () => fail(new Error('Não consegui carregar o leitor de planilhas. Verifique a internet e tente de novo.'));
    document.head.appendChild(s);
  });
}
const pad2 = n => String(n).padStart(2, '0');
function cellDate(v, X, fallbackYear) {
  if (typeof v === 'number' && v > 20000 && v < 80000) { const d = X.SSF.parse_date_code(v); return `${d.y}-${pad2(d.m)}-${pad2(d.d)}`; }
  const s = String(v).trim();
  let m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/.exec(s);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${pad2(m[2])}-${pad2(m[1])}`;
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return m[0];
  m = /^(\d{1,2})[\/.-](\d{1,2})$/.exec(s);
  if (m) return `${fallbackYear(+m[2])}-${pad2(m[2])}-${pad2(m[1])}`;
  const MES = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
  m = /^(\d{1,2})\s*(?:de\s*)?([a-z]{3})/.exec(norm(s));
  if (m && MES[m[2]]) return `${fallbackYear(MES[m[2]])}-${pad2(MES[m[2]])}-${pad2(m[1])}`;
  return null;
}
const cellNum = v => typeof v === 'number' ? v : parseBR(v);
async function readSheetInvoice(file, bankHint) {
  const X = await loadSheetJs();
  let wb;
  if (/\.csv$/i.test(file.name)) {
    // CSV de banco brasileiro: texto puro (sem converter datas/números no padrão americano), UTF-8 ou Latin-1
    const buf = await file.arrayBuffer();
    let txt; try { txt = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { txt = new TextDecoder('windows-1252').decode(buf); }
    const sep = (txt.split('\n')[0].match(/;/g) || []).length >= (txt.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
    const rows = txt.replace(/^\uFEFF/, '').split(/\r?\n/).map(l => { const out = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur.trim()); cur = ''; } else cur += ch; } out.push(cur.trim()); return out; });
    wb = { SheetNames: ['csv'], Sheets: { csv: X.utils.aoa_to_sheet(rows) } };
  } else wb = X.read(await file.arrayBuffer(), { type: 'array', cellDates: false, raw: false });
  const sheets = wb.SheetNames.map(n => X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' }));
  const allTxt = norm(wb.SheetNames.join(' ') + ' ' + sheets.flat(2).join(' '));
  const bank = bankHint || (/mercado ?pago/.test(allTxt) ? 'mercadopago' : /santander/.test(allTxt) ? 'santander' : /itau/.test(allTxt) ? 'itau' : /nubank/.test(allTxt) ? 'nubank' : 'outro');
  // vencimento e total, se a planilha trouxer
  let due = null, total = null;
  const today = todayStr(), ty = +today.slice(0, 4), tm = +today.slice(5, 7);
  const guessYear = mon => (mon > tm + 1 ? ty - 1 : ty);
  for (const rows of sheets) for (const r of rows) for (let i = 0; i < r.length; i++) {
    const c = norm(r[i]);
    if (!due && /vencimento/.test(c)) {
      const inl = /(\d{1,2}\/\d{1,2}\/\d{2,4})/.exec(String(r[i]));
      due = inl ? cellDate(inl[1], X, guessYear) : null;
      for (let j = i + 1; !due && j < r.length; j++) if (r[j] !== '') due = cellDate(r[j], X, guessYear);
    }
    if (total == null && /total/.test(c) && /(fatura|pagar)/.test(c)) {
      for (let j = i + 1; j < r.length; j++) { const n = cellNum(r[j]); if (r[j] !== '' && !isNaN(n)) { total = Math.abs(n); break; } }
    }
  }
  const dueY = due ? +due.slice(0, 4) : null, dueM = due ? +due.slice(5, 7) : null;
  const yearFor = mon => due ? (mon > dueM ? dueY - 1 : dueY) : guessYear(mon);
  // lançamentos: acha a linha de cabeçalho (Data ... Valor) e lê o que vem abaixo
  const lines = [];
  for (const rows of sheets) {
    let col = null, last4 = '';
    for (const r of rows) {
      const cells = r.map(norm);
      const fm = cells.join(' ').match(/final\s*(\d{4})|\*{2,}\s*(\d{4})|x{3,}\s*(\d{4})/);
      const iDate = cells.findIndex(c => /^data\b/.test(c));
      const valIdx = cells.map((c, i) => [c, i]).filter(([c]) => /valor|r\$|montante/.test(c) && !/(us|usd|dolar|u\$)/.test(c.replace(/r\$/, '')));
      if (iDate >= 0 && valIdx.length) {
        const pref = valIdx.find(([c]) => /r\$|real|reais/.test(c)) || valIdx[0];
        let iDesc = cells.findIndex(c => /lancamento|descri|estabelecimento|historico|compra|detalhe|movimenta/.test(c));
        if (iDesc < 0) iDesc = cells.findIndex((c, i) => c && i !== iDate && i !== pref[1]);
        col = { date: iDate, val: pref[1], desc: iDesc, parc: cells.findIndex(c => /parcela/.test(c)), card: cells.findIndex(c => /cartao|final/.test(c)) };
        if (fm) last4 = fm[1] || fm[2] || fm[3];
        continue;
      }
      if (fm && !col) { last4 = fm[1] || fm[2] || fm[3]; continue; }
      if (!col) continue;
      if (fm && r.filter(x => x !== '').length <= 2) { last4 = fm[1] || fm[2] || fm[3]; continue; }
      const date = r[col.date] !== '' ? cellDate(r[col.date], X, yearFor) : null;
      const amt = cellNum(r[col.val]);
      if (!date || r[col.val] === '' || isNaN(amt)) continue;
      let desc = String(r[col.desc] ?? '').trim();
      if (!desc || /^(pagamento|pagto|pag\b|saldo anterior|total|credito de pagamento)/.test(norm(desc))) continue;
      let n = 1, of = 1;
      const pc = col.parc >= 0 ? String(r[col.parc]) : '';
      let pm = /(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})/.exec(pc) || /parc(?:ela)?\.?\s*(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})/i.exec(desc) || /\s(\d{1,2})\/(\d{1,2})\s*$/.exec(desc);
      if (pm && +pm[2] > 1 && +pm[1] >= 1 && +pm[1] <= +pm[2]) { n = +pm[1]; of = +pm[2]; desc = desc.replace(pm[0], '').replace(/\s*-?\s*parc(ela)?\.?\s*$/i, '').trim(); }
      const cardCell = col.card >= 0 ? String(r[col.card]).match(/(\d{4})\D*$/) : null;
      lines.push({ date, name: titleCase(desc), amount: round2(amt), n, of, last4: cardCell ? cardCell[1] : last4 });
    }
  }
  if (!lines.length) throw new Error('Não encontrei compras nesta planilha. Ela precisa ter colunas de Data, Descrição e Valor.');
  // algumas planilhas trazem compras como valores negativos: deixa compras positivas
  const pos = lines.filter(l => l.amount > 0).reduce((s, l) => s + l.amount, 0), neg = -lines.filter(l => l.amount < 0).reduce((s, l) => s + l.amount, 0);
  if (neg > pos) lines.forEach(l => l.amount = -l.amount);
  return { kind: 'card', source: 'sheet', bank, due, total: total ?? round2(lines.reduce((s, l) => s + l.amount, 0)), basis: total == null ? 'sum' : 'bank', limit: null, closingDay: null, dueDay: due ? +due.slice(8, 10) : null, consumos: null, paidPrev: null, lines };
}
