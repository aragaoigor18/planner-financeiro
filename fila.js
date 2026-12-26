'use strict';
/* Fila do WhatsApp (v59). Uma conta separada só PROPÕE (cria na fila, cifrado para a chave pública do dono);
   o Planner do dono importa ao abrir. Mesmo arquivo nas duas páginas: index.html (dono) e propor.html (emissor),
   por isso tudo aqui começa com fq e não depende do app fora das funções do dono. */

const FQ_FB = { apiKey: 'AIzaSyBrtyaYUwxQO3R68x7bwpu7ljJ91zPaDpI', projectId: 'planner-sync-f5219' }; // pública por natureza
const FQ_DATA = ['name', 'cents', 'date', 'via', 'hint', 'n', 'first', 'ride', 'who', 'cat', 'confirmed'];
const FQ_VIA = ['pix', 'debito', 'credito', 'boleto', 'transferencia'];
const FQ_CATS = ['moradia', 'contas', 'telefone', 'mercado', 'alimentacao', 'transporte', 'saude', 'educacao', 'lazer', 'assinaturas', 'outros'];
const FQ_AGE = 30 * 864e5, FQ_IMG = 350000, FQ_PART = 240000;

// ---------- Cripto (WebCrypto) ----------
const fqTe = new TextEncoder(), fqTd = new TextDecoder();
function fqB64(u) { let s = ''; u = new Uint8Array(u); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
const fqUn = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const fqSha = async x => [...new Uint8Array(await crypto.subtle.digest('SHA-256', typeof x === 'string' ? fqTe.encode(x) : x))].map(b => b.toString(16).padStart(2, '0')).join('');
const fqEC = { name: 'ECDH', namedCurve: 'P-256' };
const fqJoin = (...a) => { const u = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { u.set(x, i); i += x.length; } return u; };
async function fqAes(priv, pubRaw, kid, info, use) {
  const pub = await crypto.subtle.importKey('raw', pubRaw, fqEC, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
  const h = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: fqTe.encode(kid), info: fqTe.encode('planner-v59|' + info) }, h, { name: 'AES-GCM', length: 256 }, false, [use]);
}
const fqAad = (owner, kid, event) => fqTe.encode(`${owner}|${kid}|${event}`);
// Cifra payload (e imagem) para a chave pública do dono. Uma chave efêmera por envio.
async function fqSeal(payload, img, pubRaw) {
  const eph = await crypto.subtle.generateKey(fqEC, false, ['deriveBits']), epk = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const aad = fqAad(payload.owner, payload.kid, payload.event);
  const enc = async (bytes, info) => { const iv = crypto.getRandomValues(new Uint8Array(12)); return fqJoin(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, await fqAes(eph.privateKey, pubRaw, payload.kid, info, 'encrypt'), bytes))); };
  const body = fqB64(fqJoin(epk, await enc(fqTe.encode(JSON.stringify(payload)), 'body')));
  const all = img ? fqB64(await enc(img, 'img')) : '';
  return { body, a: all.slice(0, FQ_PART), b: all.slice(FQ_PART) };
}
async function fqPriv(jwk) { return crypto.subtle.importKey('jwk', jwk, fqEC, false, ['deriveBits']); }
async function fqOpen(env, jwk, owner, kid, event, part = 'body') {
  const priv = await fqPriv(jwk), aad = fqAad(owner, kid, event), head = fqUn(env.body), epk = head.slice(0, 65);
  const data = part === 'body' ? head.slice(65) : fqUn(env.a + env.b);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12), additionalData: aad }, await fqAes(priv, epk, kid, part, 'decrypt'), data.slice(12)));
}

// ---------- Identidade e formato ----------
const fqRoot = (owner, src) => fqSha(JSON.stringify(['wa59', owner, src.channel, src.ext, src.idx]));
const fqEvent = (root, kind, ver) => kind === 'create' ? Promise.resolve(root) : fqSha(JSON.stringify(['wa59ev', root, kind, ver]));
const fqFinger = p => fqSha(JSON.stringify([p.kind, p.ver, p.data && FQ_DATA.map(k => p.data[k]), p.image && p.image.hash]));
const fqText = (s, n) => typeof s === 'string' && s.trim().length > 0 && s.length <= n && !/[\x00-\x1f]/.test(s);
const fqDateOk = s => typeof s === 'string' && /^20\d\d-\d\d-\d\d$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const fqKeysAre = (x, keys) => !!x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(x, k));
// Devolve '' se o conteúdo é válido, ou o motivo. Vale nos dois lados (antes de cifrar e depois de decifrar).
function fqCheck(p) {
  if (!fqKeysAre(p, ['v', 'owner', 'kid', 'root', 'event', 'src', 'ver', 'kind', 'data', 'image']) || p.v !== 59) return 'formato';
  if (!fqKeysAre(p.src, ['channel', 'ext', 'idx']) || p.src.channel !== 'whatsapp' || !fqText(p.src.ext, 160) || !Number.isInteger(p.src.idx) || p.src.idx < 0 || p.src.idx > 99) return 'identificador';
  if (!['create', 'correct', 'cancel'].includes(p.kind) || !Number.isInteger(p.ver) || (p.kind === 'create' ? p.ver !== 1 : p.ver < 2 || p.ver > 999)) return 'versão';
  if (p.kind === 'cancel') return p.data === null && p.image === null ? '' : 'cancelamento com dados';
  const d = p.data;
  if (!fqKeysAre(d, FQ_DATA)) return 'campos';
  if (!fqText(d.name, 120)) return 'nome';
  if (!Number.isSafeInteger(d.cents) || d.cents <= 0 || d.cents > 999999999) return 'valor';
  if (!fqDateOk(d.date)) return 'data';
  if (!FQ_VIA.includes(d.via)) return 'forma';
  if (d.hint !== null && (!fqText(d.hint, 40) || /\d{5}/.test(d.hint.replace(/[\s.-]/g, '')))) return 'banco/cartão (só nome ou 4 últimos dígitos)';
  if (!Number.isInteger(d.n) || d.n < 1 || d.n > 120 || d.n > d.cents) return 'parcelas';
  if (d.first !== null && !(typeof d.first === 'string' && /^20\d\d-(0[1-9]|1[0-2])$/.test(d.first))) return 'primeira fatura';
  if (d.via !== 'credito' && (d.n !== 1 || d.first !== null)) return 'parcelas só no crédito';
  if (![null, 'uber', '99'].includes(d.ride) || (d.ride && d.n !== 1) || ![null, 'eu', 'esposa'].includes(d.who) || (d.who && !d.ride)) return 'corrida';
  if (d.cat !== null && !FQ_CATS.includes(d.cat)) return 'categoria';
  if (typeof d.confirmed !== 'boolean') return 'confirmação';
  if (p.image !== null && !(fqKeysAre(p.image, ['hash', 'bytes', 'mime']) && /^[a-f0-9]{64}$/.test(p.image.hash) && Number.isInteger(p.image.bytes) && p.image.bytes > 0 && p.image.bytes <= FQ_IMG && p.image.mime === 'image/jpeg')) return 'imagem';
  return '';
}
// Código de destino (não é segredo): p59.<uid do dono>.<chave pública>. O kid é o hash da chave.
async function fqDest(code) {
  const [tag, owner, pub] = String(code || '').trim().split('.');
  if (tag !== 'p59' || !/^[A-Za-z0-9_-]{4,128}$/.test(owner || '') || !/^[A-Za-z0-9_-]{87}$/.test(pub || '')) throw new Error('Código de destino inválido');
  const pubRaw = fqUn(pub);
  return { owner, pub, pubRaw, kid: await fqSha(pubRaw) };
}

// ---------- Firestore REST ----------
const fqRootUrl = projectId => `projects/${projectId}/databases/(default)/documents`;
async function fqHttp(token, url, opt = {}) {
  const r = await fetch('https://firestore.googleapis.com/v1/' + url, { ...opt, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error((j.error && (j.error.status || j.error.message)) || 'HTTP ' + r.status), { status: r.status, code: j.error && j.error.status });
  return j;
}
const fqCommit = (token, projectId, writes) => fqHttp(token, fqRootUrl(projectId) + ':commit', { method: 'POST', body: JSON.stringify({ writes }) });
const fqV = v => typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? { integerValue: String(v) } : { stringValue: v };
const fqPlain = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, 'integerValue' in v ? +v.integerValue : 'booleanValue' in v ? v.booleanValue : 'timestampValue' in v ? Date.parse(v.timestampValue) : v.stringValue]));
const fqWrite = (name, obj, extra = {}) => ({ update: { name, fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fqV(v)])) }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }], ...extra });

// ================= Emissor (página propor.html) =================
// Envia uma proposta já validada. Devolve 'sent' | 'queued' | 'unconfirmed'.
async function fqSend({ token, projectId, dest, payload, img }) {
  const user = `${fqRootUrl(projectId)}/users/${dest.owner}`;
  let cfg; try { cfg = fqPlain((await fqHttp(token, `${user}/v59cfg/main`)).fields); } catch (e) { if (e.status === 403 || e.status === 404) throw new Error('Fila desativada ou esta conta não é a autorizada'); throw e; }
  if (!cfg.enabled) throw new Error('Fila desativada pelo dono');
  if (cfg.kid !== dest.kid) throw new Error('Código de destino antigo: peça o atual ao dono');
  const env = await fqSeal(payload, img, dest.pubRaw), tried = new Set();
  while (tried.size < 3) {
    const slot = String(crypto.getRandomValues(new Uint8Array(1))[0] % 20).padStart(2, '0'); if (tried.has(slot)) continue; tried.add(slot);
    try {
      await fqCommit(token, projectId, [
        fqWrite(`${user}/v59queue/${payload.event}`, { v: 59, kid: dest.kid, slot, body: env.body, a: env.a, b: env.b }, { currentDocument: { exists: false } }),
        fqWrite(`${user}/v59slots/${slot}`, { event: payload.event }, { currentDocument: { exists: false } })]);
      return 'sent';
    } catch (e) {
      if (e.code === 'ALREADY_EXISTS') continue; // vaga (ou evento) ocupada
      if (e.status !== 403 && e.code !== 'FAILED_PRECONDITION' && e.code !== 'ABORTED') throw e;
    }
  }
  return 'unconfirmed';
}
const fqCents = s => { const t = String(s || '').replace(/[R$\s]/g, ''), n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
async function fqShrink(file) {
  const url = URL.createObjectURL(file), im = new Image();
  try {
    await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(new Error('Imagem não lida')); im.src = url; });
    for (const [max, q] of [[1400, 0.72], [1200, 0.65], [1000, 0.6], [900, 0.5], [800, 0.45], [600, 0.4]]) {
      const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', q));
      if (blob.size <= FQ_IMG) return new Uint8Array(await blob.arrayBuffer());
    }
    throw new Error('Imagem grande demais mesmo comprimida');
  } finally { URL.revokeObjectURL(url); }
}
async function fqPayload(dest, d, img) {
  const src = { channel: 'whatsapp', ext: d.ext.trim(), idx: +d.idx || 0 }, kind = d.kind, ver = kind === 'create' ? 1 : +d.ver || 2;
  const root = await fqRoot(dest.owner, src), credit = d.via === 'credito', ride = d.ride || null;
  const payload = {
    v: 59, owner: dest.owner, kid: dest.kid, root, event: await fqEvent(root, kind, ver), src, ver, kind,
    data: kind === 'cancel' ? null : { name: d.name.trim(), cents: fqCents(d.value), date: d.date, via: d.via, hint: d.hint.trim() || null, n: credit ? +d.n || 1 : 1, first: credit ? d.first || null : null, ride, who: ride ? d.who || null : null, cat: d.cat || null, confirmed: d.confirmed === 'on' },
    image: img && kind !== 'cancel' ? { hash: await fqSha(img), bytes: img.length, mime: 'image/jpeg' } : null,
  };
  const why = fqCheck(payload); if (why) throw new Error('Confira: ' + why);
  return payload;
}
function fqPageInit() {
  const root = document.getElementById('propor'), form = document.getElementById('propor-form'), out = document.getElementById('propor-out');
  if (localStorage.getItem('planner.sync') || localStorage.getItem('planner.v1')) { root.textContent = 'Este aparelho tem o Planner do dono. O envio de propostas só funciona em um navegador separado, sem o Planner.'; return; }
  form.dest.value = localStorage.getItem('propor.dest') || '';
  form.date.value = new Date().toLocaleDateString('sv');
  let auth = null; // só em memória
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form)), btn = form.querySelector('button');
    const say = (t, bad) => { out.textContent = t; out.className = 'note ' + (bad ? 'neg' : 'pos'); };
    btn.disabled = true; say('Enviando…');
    try {
      const dest = await fqDest(d.dest); localStorage.setItem('propor.dest', d.dest.trim());
      if (!auth || auth.email !== d.email || Date.now() > auth.exp) {
        const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FQ_FB.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: d.email, password: d.password, returnSecureToken: true }) });
        const j = await r.json(); if (!r.ok) throw new Error('Login do emissor recusado');
        auth = { email: d.email, token: j.idToken, exp: Date.now() + 50 * 60000 };
      }
      const file = form.image.files[0], img = file && d.kind !== 'cancel' ? await fqShrink(file) : null;
      const payload = await fqPayload(dest, d, img);
      const sent = JSON.parse(localStorage.getItem('propor.sent') || '[]'), mark = payload.event + ':' + await fqFinger(payload);
      if (sent.includes(mark)) return say('Já estava na fila (enviada antes daqui). Nada novo foi criado.');
      const res = await fqSend({ token: auth.token, projectId: FQ_FB.projectId, dest, payload, img });
      if (res === 'sent') { localStorage.setItem('propor.sent', JSON.stringify([...sent, mark].slice(-200))); say('Recebida na fila ✓'); form.ext.value = ''; form.image.value = ''; }
      else say('Não confirmada: ou já está na fila, ou não há vaga. Reenviar mais tarde com o mesmo ID é seguro.', true);
    } catch (err) { say('Erro: ' + err.message, true); }
    finally { btn.disabled = false; }
  });
}

// ================= Dono (index.html) =================
const fqSt = { busy: false, bad: [], dec: {}, err: '', timer: null };
const fqKeys = () => Object.entries(state.paidAdj || {}).filter(([k, x]) => k.startsWith('k59:') && x && x.k59).map(([k, x]) => ({ kid: k.slice(4), at: x.at, ...x.k59 })).sort((a, b) => b.at - a.at);
const fqRec = key => ((state.paidAdj || {})[key] || {}).q59;
const fqUser = c => `${fqRootUrl(c.projectId)}/users/${c.uid}`;
// A chave privada vai para o sync (cifrado), nunca para o arquivo de backup; ao restaurar, ficam as do aparelho.
// cópia sem material privado: nem a chave nem a lápide dela (vale para o arquivo gerado e para o arquivo recebido)
const fqBackupState = s => ({ ...s, paidAdj: Object.fromEntries(Object.entries(s.paidAdj || {}).filter(([k, x]) => !k.startsWith('k59:') && !(x && x.k59))),
  ...(s.tomb ? { tomb: Object.fromEntries(Object.entries(s.tomb).filter(([k]) => !k.startsWith('paidAdj|k59:'))) } : {}) });
const fqKeepKeys = next => { for (const [k, x] of Object.entries(state.paidAdj || {})) if (k.startsWith('k59:')) { (next.paidAdj ||= {})[k] = x; if (next.tomb) delete next.tomb['paidAdj|' + k]; } return next; };

async function fqNewKey(c) {
  const pair = await crypto.subtle.generateKey(fqEC, true, ['deriveBits']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)), kid = await fqSha(raw);
  (state.paidAdj ||= {})['k59:' + kid] = { amt: 0, acc: null, at: Date.now(), k59: { priv: await crypto.subtle.exportKey('jwk', pair.privateKey), pub: fqB64(raw) } };
  save();
  return kid;
}
async function fqGetCfg(c) {
  try { return fqPlain((await fqHttp(await fbToken(c), fqUser(c) + '/v59cfg/main')).fields); } catch (e) { if (e.status === 404) return null; throw e; }
}
async function fqSetCfg(c, senderUid, enabled) {
  const key = fqKeys()[0]; if (!key) throw new Error('Gere a chave primeiro');
  await fqCommit(await fbToken(c), c.projectId, [fqWrite(fqUser(c) + '/v59cfg/main', { senderUid, kid: key.kid, pub: key.pub, enabled })]);
}

// Sincroniza e diz se o que está aqui é o mesmo que está na nuvem
async function fqSynced() {
  for (let i = 0; i < 60 && sy.busy; i++) await new Promise(r => setTimeout(r, 250));
  await syncNow('fila');
  return !sy.busy && !sy.err && !isDirty(syncCfg());
}
async function fqDecGet(c, root) {
  try { const f = fqPlain((await fqHttp(await fbToken(c), `${fqUser(c)}/v59decision/${root}`)).fields); return await decryptState(fqTd.decode(fqUn(f.body)), c.encKey); }
  catch (e) { if (e.status === 404) return null; throw e; }
}
// Grava a decisão (só uma por proposta, nunca alterada). Quem chega depois recebe a que valeu.
async function fqDecPut(c, root, dec) {
  const body = fqB64(fqTe.encode(await encryptState(dec, c.encKey)));
  try { await fqCommit(await fbToken(c), c.projectId, [fqWrite(`${fqUser(c)}/v59decision/${root}`, { body }, { currentDocument: { exists: false } })]); return { won: true, dec }; }
  catch (e) { const was = await fqDecGet(c, root).catch(() => null); if (was) return { won: false, dec: was }; throw e; }
}

// ---------- Aplicar ----------
// Calcula o efeito completo da confirmação, sem gravar nada
function fqEffect(root, q, o) {
  const credit = q.via === 'credito', amount = q.cents / 100, id = 'ib-whatsapp-' + root;
  const pl = ibPlan(q, o), hit = o.link ? pl.sim.find(s => s.v === o.link) : null;
  if (o.link && !hit) return { err: 'O lançamento mudou: confira de novo' };
  if (!o.link && pl.sim.length && !o.distinct) return { err: 'Diga se é o mesmo lançamento ou outro' };
  if (hit && (hit.paid || !hit.v.startsWith('ev|'))) return { ef: { id, link: hit.v } };
  if (credit && !state.cards.some(c => c.id === o.card)) return { err: 'Escolha o cartão' };
  if (!credit && hasAccounts() && !state.accounts.some(a => a.id === o.acc)) return { err: 'Escolha a conta' };
  if (pl.anchor === 'ask' && typeof o.inc !== 'boolean') return { err: 'Diga se já está no saldo informado' };
  if (pl.mark === 'ask' && typeof o.det !== 'boolean') return { err: 'Diga se já está na fatura' };
  const inMark = credit && (pl.mark === 'before' || (pl.mark === 'ask' && o.det));
  const opt = { via: q.via, acc: credit ? null : o.acc || null, pd: q.date, inc: !!o.inc, card: o.card, inMark };
  if (hit) return { ef: { id, evKey: hit.v.slice(3), opt } };
  const name = q.ride ? (q.ride === '99' ? '99' : 'Uber') : q.name;
  const category = q.ride ? 'transporte' : o.cat || q.cat || guessCategory(q.name, -amount, q.name) || 'outros';
  const entry = { id, kind: 'expense', name, ...(!q.ride && !o.cat && !q.cat ? cmMark(q.name) : {}), amount, date: q.date, category, accountId: credit ? null : o.acc || null, installments: q.n || 1,
    ...(credit ? { cardId: o.card } : {}), ...(inMark ? { inMark: true } : {}), ...(q.ride ? { ride: { app: q.ride, who: q.who || '', at: new Date(q.at).toISOString() } } : {}) };
  if (credit && q.first) {
    const card = state.cards.find(c => c.id === o.card), cur = firstYm(entry, card), err = pcCheck(card, q.date, q.n, q.first, 0, cur);
    if (err) return { err };
    Object.assign(entry, { first: q.first, paidN: 0, invShift: monthsBetween(invoiceYmFor(card, q.date), q.first) });
  }
  return { ef: { id, entry, opt } };
}
// Aplica um efeito já decidido. Repetir não duplica: as identidades são fixas. Uma única gravação.
function fqApply(key, ef) {
  const q = fqRec(key); if (!q || q.status !== 'waiting') return 'Esta proposta já foi decidida';
  let target = null;
  if (ef.link) target = ef.link;
  else if (ef.evKey) {
    if (!state.paid[ef.evKey]) {
      const ev = findEv(ef.evKey); if (!ev) return 'O lançamento mudou: confira de novo';
      applyPaid(ev, true, ef.opt);
      const a = state.paidAdj[ef.evKey];
      if (a && a.ent) { const en = state.entries.find(x => x.id === a.ent); if (en) en.id = a.ent = ef.id; } // crédito: identidade fixa
    }
    target = 'ev|' + ef.evKey;
  } else if (ef.entry) {
    const en = ef.entry;
    if (!state.entries.some(x => x.id === en.id)) {
      state.entries.push({ ...en });
      if (!en.cardId) applyPaid({ key: 'e:' + en.id, kind: 'expense', amount: en.amount, accountId: en.accountId, date: en.date }, true, ef.opt);
    }
    target = 'entry|' + en.id;
  }
  ibPut(key, ef.discard ? { status: 'discarded' } : { status: 'done', target });
  save();
  if (target && q.img) fqLinkReceipt(q.img, target);
  return '';
}
async function fqLinkReceipt(rid, target) {
  const m = RC.meta.find(x => x.id === rid); if (!m || m.link) return;
  const [kind, id] = target.split('|');
  await rcPut({ ...m, link: kind === 'entry' ? (state.entries.find(e => e.id === id)?.cardId ? { kind: 'entry', id } : { kind: 'ev', id: 'e:' + id }) : kind === 'ctx' ? { kind: 'tx', id } : { kind, id } });
}
async function fqDecide(key, o, discard) {
  const c = syncCfg(), q = fqRec(key), root = key.slice(4);
  if (!q || q.status !== 'waiting') return 'Esta proposta já foi decidida';
  if (!c || !c.uid || !navigator.onLine) return 'Sem internet: decidir uma proposta da fila exige conexão';
  let built = { ef: { discard: true } };
  if (!discard) { built = fqEffect(root, q, o); if (built.err) return built.err; }
  let res; try { res = await fqDecPut(c, root, { ef: built.ef, ver: q.ver }); } catch (e) { return 'Não consegui registrar a decisão (' + e.message + '). Nada mudou.'; }
  if (!res.won) { fqSt.dec[root] = res.dec; return 'Já decidida antes: use "Concluir" se ainda não aparecer'; }
  return fqApply(key, res.dec.ef);
}
// Conta ou cartão indicado pela proposta: só vale quando sobra exatamente um
function fqMatch(hint, list) {
  if (!hint) return list.length === 1 ? list : [];
  const h = norm(hint);
  return list.filter(x => norm(`${x.name} ${x.last4 || ''} ${(BANKS[x.bank] || {}).name || ''}`).includes(h));
}
// Lança sozinho só o inequívoco; qualquer dúvida fica na caixa
function fqAuto(q, kid, cfg) {
  if (q.status !== 'waiting' || q.kind !== 'create' || !q.confirmed || q.conflict || q.kid !== kid) return null;
  if (!cfg || !cfg.enabled || cfg.kid !== kid || !(q.at >= cfg.at)) return null; // enviada antes de ativar/trocar o emissor: confirmar à mão
  if (Date.now() - q.at >= FQ_AGE || q.date > todayStr() || q.date < dayOfTs(Date.now() - FQ_AGE)) return null;
  const o = { acc: '', card: '' };
  if (q.via === 'credito') { const m = fqMatch(q.hint, state.cards); if (m.length !== 1) return null; o.card = m[0].id; if (q.n > 1 && (!q.first || q.first < invoiceYmFor(m[0], q.date))) return null; }
  else if (hasAccounts()) { const m = fqMatch(q.hint, state.accounts); if (m.length !== 1) return null; o.acc = m[0].id; }
  const pl = ibPlan(q, o);
  return !pl.sim.length && pl.anchor === false && pl.mark === null ? o : null;
}

// ---------- Importar ----------
async function fqList(c, col, size, fields) {
  const out = []; let page = '';
  do {
    const j = await fqHttp(await fbToken(c), `${fqUser(c)}/${col}?pageSize=${size}${fields.map(f => '&mask.fieldPaths=' + f).join('')}${page ? '&pageToken=' + encodeURIComponent(page) : ''}`);
    out.push(...(j.documents || [])); page = j.nextPageToken || '';
  } while (page);
  return out.map(d => ({ id: d.name.split('/').pop(), name: d.name, ...fqPlain(d.fields) }));
}
async function fqStoreImage(c, doc, key, p) {
  const full = fqPlain((await fqHttp(await fbToken(c), `${fqUser(c)}/v59queue/${doc.id}`)).fields);
  if (full.a.length + full.b.length > 2 * FQ_PART) throw new Error('imagem acima do limite');
  const img = await fqOpen(full, key.priv, c.uid, doc.kid, doc.id, 'img');
  if (img.length !== p.image.bytes || img[0] !== 0xff || img[1] !== 0xd8 || await fqSha(img) !== p.image.hash) throw new Error('imagem não confere');
  const id = 'wa' + doc.id.slice(0, 20);
  if (!RC.meta.some(m => m.id === id)) {
    const blob = new Blob([img], { type: 'image/jpeg' }), thumb = await blobToData(await shrink(await loadImg(blob), 160, 0.6));
    await rcPut({ id, at: Date.now(), hash: p.image.hash, ch: p.image.hash, thumb, text: '', amount: p.data.cents / 100, date: p.data.date, name: p.data.name, via: p.data.via, ext: '', bank: '', acc: '', link: null }, blob);
  }
  return id;
}
// Recebe um envelope: decifra, confere e anota no estado. Não aplica nada no financeiro.
async function fqReceive(c, doc, keys) {
  const key = keys.find(k => k.kid === doc.kid);
  if (!key) throw new Error('chave desconhecida');
  if (!doc.body || doc.body.length > 16384) throw new Error('mensagem acima do limite');
  const p = JSON.parse(fqTd.decode(await fqOpen(doc, key.priv, c.uid, doc.kid, doc.id)));
  const why = fqCheck(p); if (why) throw new Error('conteúdo inválido: ' + why);
  if (p.owner !== c.uid || p.kid !== doc.kid || p.event !== doc.id || p.root !== await fqRoot(c.uid, p.src) || p.event !== await fqEvent(p.root, p.kind, p.ver)) throw new Error('identidade não confere');
  const rkey = 'q59:' + p.root, fp = await fqFinger(p), old = fqRec(rkey);
  if (old && old.ev[p.event]) {
    const own = 'wa' + p.event.slice(0, 20); // reenvio: só sai da fila se o comprovante dele já estiver na nuvem
    if (old.ev[p.event] === fp) return { root: p.root, event: p.event, fp, img: old.img === own ? own : null };
    if (!old.conflict) { ibPut(rkey, { conflict: true, ...(old.status === 'waiting' ? {} : { status: 'review', seen: false }) }); save(); }
    throw new Error('mesmo identificador com conteúdo diferente');
  }
  const newer = !old || p.ver > old.ver;
  let rid = null, dec = null;
  if (newer && p.image && (!old || old.status === 'waiting')) rid = await fqStoreImage(c, doc, key, p);
  if (newer && old && old.status === 'waiting') {
    dec = await fqDecGet(c, p.root);
    if (!dec && p.kind === 'cancel') { const r = await fqDecPut(c, p.root, { ef: { discard: true }, ver: p.ver }); if (!r.won) dec = r.dec; }
  }
  const cur = fqRec(rkey), ev = { ...(cur ? cur.ev : {}), [p.event]: fp };
  const data = p.data ? { ...p.data, ver: p.ver, kind: p.kind, kid: p.kid, at: doc.at, ...(rid ? { img: rid } : {}) } : { ver: p.ver, kind: p.kind };
  if (!cur) (state.paidAdj ||= {})[rkey] = { amt: 0, acc: null, at: Date.now(), q59: { status: p.data ? 'waiting' : 'discarded', ...(p.data ? {} : { name: 'Proposta cancelada', cents: 0, date: todayStr(), via: 'pix' }), ...data, ev } };
  else if (!newer) ibPut(rkey, { ev, ...(p.ver === cur.ver && p.kind !== 'create' ? { conflict: true } : {}) }); // chegou fora de ordem
  else if (cur.status === 'waiting' && !dec) ibPut(rkey, p.kind === 'cancel' ? { ...data, ev, status: 'discarded' } : { ...data, ev });
  else ibPut(rkey, { ev, ver: p.ver, status: 'review', seen: false, why: p.kind === 'cancel' ? 'cancel' : 'correct', ...(p.data ? { next: { name: p.data.name, cents: p.data.cents, date: p.data.date } } : {}) });
  save();
  return { root: p.root, event: p.event, fp, img: rid };
}
// Só apaga da fila o que já está conferido na nuvem cifrada (e o comprovante enviado)
async function fqPurge(c, done) {
  if (!done.length || !await fqSynced()) return;
  if (done.some(d => d.img)) await rcSyncNow().catch(() => {});
  const up = new Set();
  for (const id of new Set(done.map(d => d.img).filter(Boolean))) if (await rcFsGet(c, 'rcpt/' + id).catch(() => null)) up.add(id);
  const cloud = await pullRemote(syncCfg(), -1), adj = cloud && cloud.data && cloud.data.paidAdj || {};
  const writes = done.filter(d => {
    const q = (adj['q59:' + d.root] || {}).q59;
    return q && q.ev[d.event] === d.fp && (!d.img || up.has(d.img));
  }).map(d => ({ delete: `${fqUser(c)}/v59queue/${d.event}` }));
  if (writes.length) await fqCommit(await fbToken(c), c.projectId, writes);
}
async function fqFreeSlots(c) {
  const slots = await fqList(c, 'v59slots', 20, ['event', 'at']), queue = new Set((await fqList(c, 'v59queue', 5, ['kid'])).map(d => d.id));
  for (const s of slots) if (Date.now() - s.at > 10 * 60000 + 30000 && !queue.has(s.event))
    await fqCommit(await fbToken(c), c.projectId, [{ delete: s.name }]).catch(() => {}); // o relógio do servidor decide
}
async function fqImport(manual) {
  const c = typeof syncCfg === 'function' && syncCfg(), keys = fqKeys();
  if (!c || !c.uid || c.expired || !keys.length || fqSt.busy || lk.locked || ui.gate || !navigator.onLine) return manual && toast('Fila indisponível agora (gere a chave, entre na conta e confira a internet)');
  fqSt.busy = true; fqSt.err = '';
  try {
    if (!await fqSynced()) throw new Error('sincronização pendente');
    const bad = [], done = [];
    for (const doc of await fqList(c, 'v59queue', 5, ['kid', 'slot', 'at', 'body'])) {
      try { done.push(await fqReceive(c, doc, fqKeys())); }
      catch (e) { bad.push({ event: doc.id, why: e.message || 'ilegível' }); } // uma ruim não trava as outras
    }
    fqSt.bad = bad;
    const cfg = await fqGetCfg(c);
    for (const key of Object.keys(state.paidAdj || {}).filter(k => k.startsWith('q59:'))) {
      const q = fqRec(key); if (!q || q.status !== 'waiting') continue;
      const root = key.slice(4), was = await fqDecGet(c, root).catch(() => null);
      if (was) { fqSt.dec[root] = was; continue; } // falta concluir: oferecido na caixa
      const o = fqAuto(fqRec(key), fqKeys()[0].kid, cfg);
      if (o) await fqDecide(key, o);
    }
    await fqPurge(c, done);
    await fqFreeSlots(c);
  } catch (e) { fqSt.err = e.message || 'erro'; console.warn('fila', fqSt.err); }
  finally { fqSt.busy = false; if ((ui.tab === 'home' || ui.tab === 'inbox') && !ui.gate && !lk.locked && !document.querySelector('#sheet-root .sheet')) render(); }
  if (manual) toast(fqSt.err ? 'Fila: ' + fqSt.err : 'Fila em dia');
}
function fqSoon(ms = 1500) { clearTimeout(fqSt.timer); fqSt.timer = setTimeout(() => fqImport().catch(e => console.warn('fila', e && e.message)), ms); }

// ---------- Telas ----------
function fqRows(add) {
  for (const [key, x] of Object.entries(state.paidAdj || {})) {
    if (!key.startsWith('q59:') || !x || !x.q59) continue;
    const q = x.q59, data = `data-key="${esc(key)}"`, v = q.cents ? q.cents / 100 : null;
    if (q.status === 'waiting') add('clip', ibText(q.name), fqSt.dec[key.slice(4)] ? 'Decidida · falta concluir' : q.conflict ? 'WhatsApp · conteúdo em conflito, conferir' : ibSimilar(q).length ? 'WhatsApp · possível duplicidade' : 'WhatsApp · aguardando confirmação', 'ib-prop', data, v);
    else if (q.status === 'review' && !q.seen) add('warn', ibText(q.name), 'WhatsApp · conferir sem relançar', 'ib-prop', data, v);
  }
  for (const b of fqSt.bad) add('warn', 'Mensagem não lida na fila', esc(b.why), 'fq-bad', `data-event="${esc(b.event)}"`);
}
// comprovante de proposta ainda aguardando não aparece como pendência à parte
const fqHolds = rid => Object.values(state.paidAdj || {}).some(x => x && x.q59 && x.q59.img === rid && x.q59.status === 'waiting');

async function sheetFila() {
  const c = syncCfg();
  if (!c || !c.uid) return openSheet(`${sheetHead('Fila WhatsApp')}<p class="sheet-hint">Entre na conta de sincronização para usar a fila.</p>`);
  const key = fqKeys()[0];
  openSheet(`${sheetHead('Fila WhatsApp')}<div id="fq-box">
    <p class="strong" id="fq-state" role="status">Conferindo o WhatsApp…</p>
    ${fqSt.bad.length ? '<p class="alert-strip warn">Há mensagens da configuração anterior que não conseguimos abrir. Elas não são apagadas sozinhas.</p>' : ''}
    ${!key ? `<p class="sheet-hint">Uma conta separada poderá só enviar propostas. Ela não lê seus dados. Primeiro gere a chave deste Planner.</p><button type="button" class="btn primary block" data-action="fq-key">Gerar chave</button>`
      : `<p class="sheet-hint">Código de destino (não é senha). Copie para a página de envio do Muse.</p>
    <label class="field"><span>Código de destino</span><input id="fq-code" readonly value="p59.${esc(c.uid)}.${esc(key.pub)}"></label>
    <button type="button" class="btn outline block" data-action="fq-copy">Copiar código</button>
    <p class="note" id="fq-status">Conferindo o servidor…</p>
    <label class="field"><span>UID da conta emissora</span><input id="fq-uid" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="copiado do Console do Firebase"></label>
    <button type="button" class="btn primary block" data-action="fq-on">Ativar / trocar emissor</button>
    <button type="button" class="btn outline block mt-2" data-action="fq-off">Desativar</button>
    <button type="button" class="btn outline block mt-2" data-action="fq-pull">Buscar propostas agora</button>
    <button type="button" class="btn ghost block mt-2" data-action="fq-key">Trocar a chave</button>`}
  </div>`);
  const say = t => { const el = $('#fq-state'); if (el) el.textContent = t; };
  let text, cfg;
  try {
    cfg = await fqGetCfg(c);
    say(!key ? (cfg ? 'Sincronize para recuperar o WhatsApp. Se já sincronizou, é preciso reativar.' : 'Reativação necessária')
      : !cfg || !cfg.enabled ? 'Reativação necessária' : fqKeys().some(k => k.kid === cfg.kid) ? 'WhatsApp pronto neste aparelho' : 'Sincronize para recuperar o WhatsApp');
  } catch (e) {
    say('WhatsApp indisponível agora. Confira a internet.');
    const el = $('#fq-state'); if (el && e.status !== 403) el.insertAdjacentHTML('afterend', '<button type="button" class="btn outline block" data-action="fq-open">Tentar novamente</button>');
  }
  if (!key) return;
  try {
    cfg = await fqGetCfg(c);
    text = !cfg ? 'Fila nunca ativada.' : cfg.enabled ? (cfg.kid === key.kid ? 'Fila ativa.' : 'Fila ativa com chave antiga: toque em "Ativar".') : 'Fila desativada.';
    const i = $('#fq-uid'); if (i && cfg && !i.value) i.value = cfg.senderUid || '';
  } catch (e) { text = e.status === 403 ? 'As regras novas do Firebase ainda não foram publicadas.' : 'Não consegui consultar o servidor.'; }
  const s = $('#fq-status'); if (s) s.textContent = text;
}
async function fqAction(a, ds) {
  const c = syncCfg();
  if (a === 'fq-open') return sheetFila();
  if (a === 'fq-copy') return navigator.clipboard.writeText($('#fq-code').value).then(() => toast('Código copiado'), () => $('#fq-code').select());
  if (a === 'fq-pull') return fqImport(true);
  if (a === 'fq-bad') {
    if (!confirm('Apagar esta mensagem da fila? Ela não foi lida e não será lançada.')) return;
    await fqCommit(await fbToken(c), c.projectId, [{ delete: `${fqUser(c)}/v59queue/${ds.event}` }]);
    fqSt.bad = fqSt.bad.filter(b => b.event !== ds.event); render(); return toast('Apagada da fila');
  }
  if (a === 'fq-key') {
    if (fqKeys().length && !confirm('Trocar a chave? O código de destino muda e a página de envio precisa do novo.')) return;
    if (!fqKeys().length && await fqGetCfg(c).catch(() => null) && !confirm('Já existe uma configuração anterior do WhatsApp. Sincronize antes para recuperá-la. Gerar uma nova chave não abre as mensagens antigas. Gerar mesmo assim?')) return;
    const before = fqKeys().length ? await fqGetCfg(c).catch(() => null) : null;
    await fqNewKey(c);
    if (before && before.enabled) await fqSetCfg(c, before.senderUid, false); // só volta com "Ativar"
    return sheetFila();
  }
  const uid = ($('#fq-uid') || {}).value.trim();
  if (!/^[A-Za-z0-9]{10,128}$/.test(uid) || uid === c.uid) return toast('Cole o UID da conta emissora (não é o seu)');
  if (!await fqSynced()) return toast('Sincronize antes (a chave precisa estar na nuvem cifrada)');
  await fqSetCfg(c, uid, a === 'fq-on'); toast(a === 'fq-on' ? 'Fila ativada' : 'Fila desativada'); sheetFila();
}
// Folha de uma proposta da fila (reusa a prévia da caixa de entrada)
function sheetFqProp(key) {
  const q = fqRec(key); if (!q) return;
  const card1 = fqMatch(q.hint, state.cards), acc1 = fqMatch(q.hint, state.accounts);
  const head = card(`<div class="sum-lbl">${esc(ibText(q.name))}</div><div class="sum-value">${money(q.cents / 100)}</div>
    <div class="kv"><span class="grow">Data</span><b>${shortDate(q.date)}</b></div><div class="kv"><span class="grow">Forma</span><b>${IB_VIA[q.via]}</b></div>
    ${q.n > 1 ? `<div class="kv"><span class="grow">Parcelas</span><b>${q.n}x${q.first ? ' · 1ª em ' + monthYear(q.first) : ''}</b></div>` : ''}
    ${q.hint ? `<div class="kv"><span class="grow">Indicado</span><b>${esc(q.hint)}</b></div>` : ''}
    ${q.ride ? `<div class="kv"><span class="grow">Corrida</span><b>${q.ride === '99' ? '99' : 'Uber'}${q.who ? ' · ' + esc(whoLabel(q.who)) : ''}</b></div>` : ''}
    ${q.img ? `<div class="kv"><span class="grow">Comprovante</span><b>anexado</b></div>` : ''}`);
  if (q.status !== 'waiting') return openSheet(`${sheetHead('Conferir proposta')}${head}
    <p class="sheet-hint">${q.why === 'cancel' ? 'Foi cancelada no WhatsApp depois de lançada.' : q.why === 'correct' ? `Foi corrigida depois de lançada${q.next ? `: ${esc(ibText(q.next.name))}, ${money(q.next.cents / 100)}, ${shortDate(q.next.date)}` : ''}.` : 'Chegou conteúdo diferente com o mesmo identificador.'} Nada é relançado nem apagado sozinho: ajuste o lançamento à mão se precisar.</p>
    <button type="button" class="btn outline block mt-2" data-action="ib-seen" data-key="${esc(key)}">Já conferi</button>`);
  if (fqSt.dec[key.slice(4)]) return openSheet(`${sheetHead('Concluir proposta')}${head}
    <p class="sheet-hint">A decisão já foi gravada, mas não aparece aqui. Concluir sincroniza e repete exatamente o mesmo efeito, sem duplicar.</p>
    <button type="button" class="btn primary block" data-action="fq-finish" data-key="${esc(key)}">Concluir</button>`);
  const pick = (name, label, list, sel) => field(label, `<select name="${name}"><option value="">Escolha</option>${list.map(a => `<option value="${a.id}" ${sel.length === 1 && sel[0].id === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`);
  openSheet(`${sheetHead('Conferir proposta')}${head}
    <form data-form="ib" id="ib-form"><input type="hidden" name="key" value="${esc(key)}">
      ${q.via === 'credito' ? pick('card', 'Cartão', state.cards, card1) : hasAccounts() ? pick('acc', 'Conta', state.accounts, acc1) : ''}
      ${q.ride ? '' : field('Categoria' + cmHint(q.name), `<select name="cat">${FQ_CATS.map(k => `<option value="${k}" ${k === (q.cat || guessCategory(q.name, -q.cents / 100, q.name) || 'outros') ? 'selected' : ''}>${CATS[k].name}</option>`).join('')}</select>`)}
      <div id="ib-prev" aria-live="polite"></div>
      <div class="btns"><button type="button" class="btn outline" data-action="close-sheet">Cancelar</button><button class="btn primary">Confirmar</button></div>
      <button type="button" class="btn ghost danger-text block" data-action="ib-drop" data-key="${esc(key)}">Descartar proposta</button>
    </form>`);
  paintIb();
}
async function fqFinish(key) {
  const dec = fqSt.dec[key.slice(4)]; if (!dec) return;
  if (!navigator.onLine || !await fqSynced()) return toast('Sem sincronizar não dá para concluir com segurança');
  const err = fqRec(key) && fqRec(key).status === 'waiting' ? fqApply(key, dec.ef) : '';
  if (err) return toast(err);
  delete fqSt.dec[key.slice(4)]; render(); closeSheet(); toast('Concluída ✓');
}

if (typeof document !== 'undefined' && document.getElementById('propor')) fqPageInit();
else if (typeof state !== 'undefined') {
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-action^="fq-"]'); if (!b) return;
    const { action, key } = b.dataset;
    (action === 'fq-finish' ? fqFinish(key) : fqAction(action, b.dataset)).catch?.(err => toast('Fila: ' + err.message));
  });
  const unlock0 = unlock;
  unlock = function () { unlock0(); fqSoon(); }; // depois do PIN/Face ID
  window.addEventListener('online', () => fqSoon());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) fqSoon(3000); });
  document.addEventListener('DOMContentLoaded', () => fqSoon(5000));
}
if (typeof location !== 'undefined' && location.hash === '#propor' && !document.getElementById('propor')) location.replace('propor.html');
