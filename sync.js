'use strict';
/* Sincronização automática Mac ↔ iPhone pelo Firebase (plano grátis), com criptografia de ponta a ponta.
   - Os dados são compactados e criptografados (AES-GCM 256) NO APARELHO antes de sair.
   - A chave vem da senha de sincronização (PBKDF2). O Firebase só recebe uma senha de login DERIVADA,
     da qual não dá para chegar à chave: nem o Google consegue ler os dados.
   - Usa as APIs REST (o SDK do Firebase só entra no login com Google, em cópia local em vendor/).
   - A configuração do projeto (DEFAULT_FB, abaixo) fica no código de propósito: ela só identifica o projeto e é
     pública por natureza. A proteção vem das regras do Firestore (firestore.rules, neste repositório: cada conta só
     acessa a própria pasta) e da criptografia com a senha do planner, que nunca sai do aparelho. */

const SYNC_KEY = 'planner.sync';
const CHUNK = 600000; // caracteres por documento (limite do Firestore é 1 MiB)
P.cloud = '<path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4 4 0 0 1-.5 9.5Z"/><path d="M9.5 13.5l2 2 3.5-4"/>';

const syncCfg = () => { try { return JSON.parse(localStorage.getItem(SYNC_KEY)); } catch { return null; } };
const saveSyncCfg = c => c ? localStorage.setItem(SYNC_KEY, JSON.stringify(c)) : localStorage.removeItem(SYNC_KEY);
const sy = { timer: null, busy: false, status: '', err: '', applying: false };

// ---------- Cripto ----------
const te = new TextEncoder(), td = new TextDecoder();
async function pbkdf2Bits(pass, salt, bits = 256) {
  const k = await crypto.subtle.importKey('raw', te.encode(pass), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode(salt), iterations: 210000 }, k, bits));
}
const toHex = u => [...u].map(b => b.toString(16).padStart(2, '0')).join('');
async function deriveSecrets(email, pass) {
  const e = email.trim().toLowerCase();
  const [enc, auth] = await Promise.all([pbkdf2Bits(pass, 'planner-enc|' + e), pbkdf2Bits(pass, 'planner-auth|' + e)]);
  return { encKey: b64(enc), authPass: 'p' + toHex(auth) }; // a senha que vai ao Firebase é diferente da chave
}
async function gz(bytes, mode) {
  if (!window.CompressionStream) return bytes;
  const s = new Blob([bytes]).stream().pipeThrough(mode === 'c' ? new CompressionStream('gzip') : new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function encryptState(obj, keyB64) {
  const key = await crypto.subtle.importKey('raw', unb64(keyB64), 'AES-GCM', false, ['encrypt']);
  const iv = randBytes(12), z = !!window.CompressionStream;
  const data = await gz(te.encode(JSON.stringify(obj)), 'c');
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
  let s = ''; for (let i = 0; i < ct.length; i += 0x8000) s += String.fromCharCode(...ct.subarray(i, i + 0x8000));
  return (z ? 'z1.' : 'r1.') + b64(iv) + '.' + btoa(s);
}
async function decryptState(str, keyB64) {
  const [ver, ivb, ctb] = str.split('.');
  const key = await crypto.subtle.importKey('raw', unb64(keyB64), 'AES-GCM', false, ['decrypt']);
  let data;
  try { data = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(ivb) }, key, unb64(ctb))); }
  catch { throw new Error('Senha de sincronização diferente da usada no outro aparelho.'); }
  if (ver === 'z1') data = await gz(data, 'd');
  return JSON.parse(td.decode(data));
}

// ---------- Firebase REST ----------
async function fbAuth(cfg, mode, email, password) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${mode}?key=${encodeURIComponent(cfg.apiKey)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error && j.error.message || 'Erro de login'), { code: j.error && j.error.message });
  return { uid: j.localId, idToken: j.idToken, refresh: j.refreshToken, exp: Date.now() + (+j.expiresIn - 60) * 1000 };
}
async function fbToken(c) {
  if (c.idToken && Date.now() < c.exp) return c.idToken;
  const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(c.apiKey)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(c.refresh) });
  const j = await r.json();
  if (!r.ok) { c.expired = true; saveSyncCfg(c); throw new Error('Sua sessão expirou: entre de novo na conta (Perfil → Entrar de novo).'); }
  c.idToken = j.id_token; c.refresh = j.refresh_token; c.exp = Date.now() + (+j.expires_in - 60) * 1000; saveSyncCfg(c);
  return c.idToken;
}
const docUrl = (c, path) => `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(c.projectId)}/databases/(default)/documents/users/${c.uid}/${path}`;
async function fsGet(c, path) {
  const r = await fetch(docUrl(c, path), { headers: { Authorization: 'Bearer ' + await fbToken(c) } });
  if (r.status === 404) return null;
  const j = await r.json();
  if (!r.ok) throw new Error(fsErr(j));
  return j.fields || {};
}
async function fsSet(c, path, fields) {
  const r = await fetch(docUrl(c, path), { method: 'PATCH', headers: { Authorization: 'Bearer ' + await fbToken(c), 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) });
  if (!r.ok) throw new Error(fsErr(await r.json()));
}
const fsErr = j => { const m = j.error && (j.error.status || j.error.message) || 'erro'; return m === 'PERMISSION_DENIED' ? 'Sem permissão no Firestore: confira as regras de segurança.' : m === 'NOT_FOUND' ? 'Banco Firestore não encontrado: crie o banco no projeto.' : 'Firebase: ' + m; };
const sv = s => ({ stringValue: s }), iv = n => ({ integerValue: String(n) });

async function pullRemote(c, onlyIfNewerThan = -1, tries = 4) {
  for (let i = 1; ; i++) {
    try { return await pullOnce(c, onlyIfNewerThan); }
    catch (e) { if (!/em andamento/.test(e.message) || i >= tries) throw e; await new Promise(r => setTimeout(r, 1500 * i)); }
  }
}
async function pullOnce(c, onlyIfNewerThan) {
  const meta = await fsGet(c, 'sync/meta');
  if (!meta) return null;
  const rev = +meta.rev.integerValue, n = +meta.chunks.integerValue;
  if (rev <= onlyIfNewerThan) return { rev, data: null }; // nada novo: não baixa tudo de novo
  const parts = [];
  for (let i = 0; i < n; i++) { const d = await fsGet(c, 'sync/part' + i); if (!d || +d.rev.integerValue !== rev) throw new Error('Sincronização em andamento no outro aparelho; tentando de novo.'); parts.push(d.data.stringValue); }
  return { rev, at: meta.at ? meta.at.stringValue : '', data: await decryptState(parts.join(''), c.encKey) };
}
async function pushRemote(c, rev) {
  const blob = await encryptState(state, c.encKey);
  const n = Math.max(1, Math.ceil(blob.length / CHUNK));
  for (let i = 0; i < n; i++) await fsSet(c, 'sync/part' + i, { rev: iv(rev), data: sv(blob.slice(i * CHUNK, (i + 1) * CHUNK)) });
  await fsSet(c, 'sync/meta', { rev: iv(rev), chunks: iv(n), at: sv(new Date().toISOString()), device: sv(c.device || '') });
}

// ---------- Junção (quando os dois aparelhos mudaram) ----------
// União por id/chave; depois as lápides (state.tomb) dos dois lados tiram o que foi apagado em qualquer um deles.
function mergeStates(local, remote) {
  const out = Object.assign(blank(), remote);
  for (const k of Object.keys(out)) {
    if (k === 'tomb') continue;
    const L = local[k], R = remote[k];
    if (Array.isArray(R) && Array.isArray(L)) {
      const byId = new Map(R.map(x => [x && x.id, x]));
      for (const x of L) byId.set(x && x.id, x); // mesma coisa nos dois: vale a versão deste aparelho
      out[k] = [...byId.values()];
    } else if (R && L && typeof R === 'object' && typeof L === 'object' && !Array.isArray(R) && k !== 'profile') {
      out[k] = Object.assign({}, R, L);
    } else if (L !== undefined) out[k] = L;
  }
  const tomb = Object.assign({}, remote.tomb || {});
  for (const [k, v] of Object.entries(local.tomb || {})) if (!(k in tomb) || Math.abs(v) > Math.abs(tomb[k])) tomb[k] = v;
  out.tomb = tomb;
  const dead = {};
  for (const [k, v] of Object.entries(tomb)) { if (!(v > 0)) continue; const i = k.indexOf('|'); (dead[k.slice(0, i)] ||= new Set()).add(k.slice(i + 1)); }
  for (const [coll, ids] of Object.entries(dead)) {
    if (Array.isArray(out[coll])) out[coll] = out[coll].filter(x => !(x && ids.has(x.id)));
    else if (out[coll] && typeof out[coll] === 'object') { out[coll] = { ...out[coll] }; for (const id of ids) delete out[coll][id]; }
  }
  return out;
}

// ---------- Ciclo de sincronização ----------
async function syncNow(reason = '') {
  const c = syncCfg(); if (!c || !c.uid || sy.busy) return;
  if (!navigator.onLine) { sy.status = 'Sem internet: sincroniza quando voltar'; paintSync(); return; }
  sy.busy = true; sy.err = ''; sy.status = 'Sincronizando…'; paintSync();
  try {
    const base = c.rev || 0;
    const remote = await pullRemote(c, base);
    if (remote && remote.rev > base) {
      // o outro aparelho mudou algo
      const next = c.dirty ? mergeStates(state, remote.data) : Object.assign(blank(), remote.data);
      sy.applying = true; state = next; localStorage.setItem(STORE, JSON.stringify(state)); sy.applying = false; if (typeof dedupeImportedInvoices === 'function' && dedupeImportedInvoices()) { localStorage.setItem(STORE, JSON.stringify(state)); c.dirty = true; }
      c.rev = remote.rev;
      if (c.dirty) { await pushRemote(c, c.rev + 1); c.rev += 1; }
      c.dirty = false; saveSyncCfg(c);
      if (!lk.locked && !document.querySelector('#sheet-root .sheet')) render();
    } else if (c.dirty || !remote) {
      await pushRemote(c, base + 1); c.rev = base + 1; c.dirty = false; saveSyncCfg(c);
    }
    c.lastOk = new Date().toISOString(); saveSyncCfg(c);
    sy.status = '';
  } catch (e) {
    console.error(e); sy.err = e.message || String(e);
    if (/em andamento/.test(sy.err)) setTimeout(() => syncNow('retry'), 5000);
  } finally { sy.busy = false; paintSync(); }
}
function scheduleSync(ms = 2500) { clearTimeout(sy.timer); sy.timer = setTimeout(syncNow, ms); }

// toda gravação local marca "alterado" e agenda o envio
const _save = save;
save = function () {
  _save();
  if (sy.applying) return;
  const c = syncCfg(); if (!c || !c.uid) return;
  c.dirty = true; saveSyncCfg(c); scheduleSync();
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSync(300); });
window.addEventListener('online', () => scheduleSync(300));
window.addEventListener('pagehide', () => { const c = syncCfg(); if (c && c.dirty) syncNow(); });
setInterval(() => { if (!document.hidden) syncNow('poll'); }, 60000);
document.addEventListener('DOMContentLoaded', () => scheduleSync(800));

// ---------- Menu ----------
function ago(iso) {
  if (!iso) return 'nunca';
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  return s < 60 ? 'agora há pouco' : s < 3600 ? `há ${Math.round(s / 60)} min` : s < 86400 ? `há ${Math.round(s / 3600)} h` : `em ${shortDate(iso.slice(0, 10))}`;
}
function syncSection() {
  const c = syncCfg();
  if (!c || !c.uid) return card(`${linkRow('cloud', 'Entrar na conta', '', 'sync-setup')}
    <p class="small" style="line-height:1.5;margin:8px 0 0">Com e-mail ou conta Google. Seus dados ficam salvos e criptografados na nuvem e aparecem no Mac e no iPhone.</p>`);
  if (c.expired) return card(`${linkRow('cloud', '<span class="neg">Sessão expirada</span>', 'Entrar de novo', 'sync-relogin')}<p class="small" style="margin:8px 0 0">Seus dados continuam aqui. Entre de novo para voltar a sincronizar.</p>`);
  const line = sy.err ? `<span class="neg">${esc(sy.err)}</span>` : sy.status ? esc(sy.status) : (c.dirty ? 'Alterações aguardando envio' : 'Sincronizado ' + ago(c.lastOk));
  return card(`<div class="row"><span style="color:var(--orange)">${ic('cloud')}</span><span class="grow"><div class="strong">Sincronização ativada</div><div class="small" id="sync-line">${line}</div></span></div>
    <div class="small" style="margin-top:6px">${esc(c.email)}</div>
    <div class="btns"><button class="btn primary" data-action="sync-now">Sincronizar agora</button></div>`);
}
function paintSync() { const slot = $('#sync-slot'); if (slot) slot.innerHTML = syncSection(); }
// Projeto Firebase do app. Esta configuração é pública por natureza (identifica o projeto);
// a proteção vem das regras (cada conta só acessa a própria pasta) e da criptografia com a sua senha.
const DEFAULT_FB = { apiKey: 'AIzaSyBrtyaYUwxQO3R68x7bwpu7ljJ91zPaDpI', projectId: 'planner-sync-f5219' };
document.addEventListener('click', e => {
  const a = e.target.closest('[data-action^="sync-"]'); if (!a) return;
  e.stopImmediatePropagation();
  const act = a.dataset.action;
  if (act === 'sync-setup' || act === 'sync-relogin') { if (act === 'sync-relogin') { const c = syncCfg(); if (c) { c.uid = null; saveSyncCfg(c); } } showLogin(() => { render(); }); }
  else if (act === 'sync-now') syncNow('manual');
  else if (act === 'sync-off' && confirm('Desligar a sincronização neste aparelho? Os dados continuam aqui e na nuvem.')) { saveSyncCfg(null); render(); toast('Sincronização desligada'); }
}, true);

// Menu: encaixa a seção logo depois de Segurança
const _render2 = render;
render = function () {
  if (ui.gate) return; // tela de login/criação de PIN aberta
  _render2();
  const sec = $('#sec-slot');
  if (sec && !$('#sync-slot')) {
    sec.insertAdjacentHTML('afterend', '<div class="section-title">Conta e sincronização</div><div id="sync-slot"></div>');
    paintSync();
  }
};


// ================= Login (e-mail ou Google) =================
// Conectado uma vez, o aparelho entra só com PIN ou Face ID (lock.js). Os dados continuam
// criptografados com a "senha do planner", que só você sabe — nem com o login do Google dá para lê-los.
const FB_SDK = 'vendor/'; // Firebase 10.14.1 (compat) em cópia local, conferida por SRI
const FB_SRI = { 'firebase-app-compat.js': 'sha384-ZaR6mWzmJtrRibZ1Vm7SoHFr8OXjyAuGAXalGDKqbxFT18oi/z+oZLIRFkpeNor1', 'firebase-auth-compat.js': 'sha384-I1LYojsZ5RM1cOda44Z2h42Qa6YfsQ1XkXxREnhp4ueYBR/4d1pG1K+NZM537Vsj' };
const lg = { step: 'start', mode: 'in', g: null, onOk: null }; // mode: 'in' = Entrar, 'up' = Criar conta
P.google = '<path fill="#4285F4" stroke="none" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3Z"/><path fill="#34A853" stroke="none" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22Z"/><path fill="#FBBC05" stroke="none" d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1a10 10 0 0 0 0 9.2L6.4 14Z"/><path fill="#EA4335" stroke="none" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.8-2.8A10 10 0 0 0 3.1 7.4L6.4 10C7.2 7.7 9.4 6 12 6Z"/>';

function authGate(go) {
  const c = syncCfg();
  if (c && c.uid) return lockCfg() ? go() : createPinScreen(() => render());
  showLogin(() => lockCfg() ? render() : createPinScreen(() => render()));
}
function loginHtml() {
  const top = `<div class="lock-top"><div class="lock-brand">${ic('lock')}<span>Planner</span></div>
    <div class="lock-user"><div class="avatar">${state.profile.photo && PHOTO_RE.test(state.profile.photo) ? `<span class="avatar" style="width:48px;height:48px;background-image:url(${state.profile.photo})"></span>` : ic('user')}</div><div><div class="lock-name">${lg.step === 'gpass' ? 'Quase lá' : 'Bem-vindo'}</div><div class="lock-sub">${lg.step === 'gpass' ? esc(lg.g.email) : 'Seu planner financeiro no Mac e no iPhone'}</div></div></div></div>`;
  if (lg.step === 'gpass') return top + `<form class="lock-mid" data-loginform="gpass">
      <h2>Senha do planner</h2>
      <p>Ela criptografa os seus dados. Use a <b>mesma senha em todos os aparelhos</b>. Primeira vez? Crie uma agora e anote: ela não pode ser recuperada.</p>
      ${field('Senha do planner (mínimo 8 caracteres)', `<input name="pass" type="password" minlength="8" autocomplete="current-password" required>`)}
      <button class="btn primary" style="flex:none">Continuar</button>
      <button type="button" class="btn ghost" style="flex:none" data-login="back">Voltar</button>
      <div class="msg" id="login-msg"></div></form>`;
  const up = lg.mode === 'up';
  return top + `<form class="lock-mid" data-loginform="${up ? 'signup' : 'email'}">
      <div class="seg" style="margin-bottom:4px"><button type="button" class="${up ? '' : 'on'}" data-login="mode-in">Entrar</button><button type="button" class="${up ? 'on' : ''}" data-login="mode-up">Criar conta</button></div>
      <p>${up ? 'Primeira vez? Crie a conta uma vez só e use a mesma no Mac e no iPhone.' : 'Use a mesma conta no Mac e no iPhone para ver tudo igual nos dois.'}</p>
      <button type="button" class="btn google" style="flex:none" data-login="google">${ic('google')} Continuar com Google</button>
      <div class="or">ou com e-mail</div>
      ${field('E-mail', `<input name="email" type="email" autocomplete="username" required>`)}
      ${field('Senha do planner (mínimo 8 caracteres)', `<input name="pass" type="password" minlength="8" autocomplete="${up ? 'new-password' : 'current-password'}" required>`)}
      ${up ? field('Repita a senha', `<input name="pass2" type="password" minlength="8" autocomplete="new-password" required>`) + '<p class="small" style="font-size:12px;line-height:1.5"><b>Anote a senha:</b> ela criptografa seus dados e não pode ser recuperada.</p>' : ''}
      <button class="btn primary" style="flex:none">${up ? 'Criar conta' : 'Entrar com e-mail'}</button>
      <div class="msg" id="login-msg"></div></form>`;
}
function showLogin(onOk) {
  ui.gate = true; lg.onOk = onOk; lg.step = 'start'; lg.g = null;
  $('#view').innerHTML = ''; closeSheet();
  let el = $('#login');
  if (!el) { el = document.createElement('div'); el.id = 'login'; el.className = 'lock login'; document.body.appendChild(el); }
  el.innerHTML = loginHtml();
}
const paintLogin = () => { const el = $('#login'); if (el) el.innerHTML = loginHtml(); };
const loginMsg = (m, bad) => { const el = $('#login-msg'); if (el) el.innerHTML = bad ? `<span class="neg">${esc(m)}</span>` : esc(m); };
function loginDone(remote) {
  const el = $('#login'); if (el) el.remove();
  ui.gate = false;
  const cb = lg.onOk; lg.onOk = null;
  cb ? cb() : render();
  toast(remote ? 'Conectado: seus dados chegaram ✓' : 'Conta conectada ✓');
}
// Liga o aparelho à conta: baixa os dados da nuvem (confere a senha) e junta com o que já existe aqui
async function connectAccount(c) {
  saveSyncCfg(c);
  loginMsg('Verificando os dados na nuvem…');
  let remote;
  try { remote = await pullRemote(c); }
  catch (e) { saveSyncCfg(null); throw /diferente/.test(e.message) ? new Error('Senha do planner diferente da usada nos outros aparelhos.') : e; }
  if (remote) {
    const hasLocal = state.entries.length || state.cards.length || state.accounts.length || state.tx.length || state.recurring.length;
    sy.applying = true;
    state = hasLocal ? mergeStates(state, remote.data) : Object.assign(blank(), remote.data);
    localStorage.setItem(STORE, JSON.stringify(state)); sy.applying = false;
    c.rev = remote.rev; c.dirty = !!hasLocal;
  } else c.dirty = true;
  saveSyncCfg(c);
  await syncNow('login');
  if (sy.err) throw new Error(sy.err);
  return remote;
}
const deviceName = () => /iphone|ipad/i.test(navigator.userAgent) ? 'iPhone' : 'Mac';
// Entrar NUNCA cria conta: e-mail digitado errado não vira uma conta nova vazia. Criar conta é um passo à parte.
async function loginEmail(email, pass, create) {
  email = email.trim().toLowerCase();
  const fb = DEFAULT_FB, { encKey, authPass } = await deriveSecrets(email, pass);
  let a;
  if (create) {
    try { a = await fbAuth(fb, 'signUp', email, authPass); }
    catch (e) { throw /EMAIL_EXISTS/.test(e.code || '') ? new Error('Este e-mail já tem conta (por e-mail ou pelo Google). Toque em Entrar, ou use Continuar com Google se foi assim que você criou.') : e; }
  } else {
    try { a = await fbAuth(fb, 'signInWithPassword', email, authPass); }
    catch (err) {
      if (/EMAIL_NOT_FOUND|INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD/.test(err.code || '')) throw new Error('E-mail ou senha não conferem. Se a conta foi criada pelo Google, use Continuar com Google. Primeira vez? Toque em Criar conta.');
      throw err;
    }
  }
  return connectAccount({ ...fb, email, encKey, uid: a.uid, idToken: a.idToken, refresh: a.refresh, exp: a.exp, rev: 0, dirty: false, device: deviceName(), via: 'email' });
}
function loadScript(src) {
  return new Promise((ok, err) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const s = document.createElement('script'); s.src = src; const f = src.split('/').pop(); if (FB_SRI[f]) s.integrity = FB_SRI[f]; s.onload = ok; s.onerror = () => err(new Error('Sem internet para carregar o login do Google.')); document.head.appendChild(s); });
}
async function fbCompat() {
  await loadScript(FB_SDK + 'firebase-app-compat.js'); await loadScript(FB_SDK + 'firebase-auth-compat.js');
  if (!firebase.apps.length) firebase.initializeApp({ apiKey: DEFAULT_FB.apiKey, authDomain: DEFAULT_FB.projectId + '.firebaseapp.com', projectId: DEFAULT_FB.projectId });
  return firebase.auth();
}
async function loginGoogle() {
  loginMsg('Abrindo o Google…');
  const auth = await fbCompat();
  await auth.setPersistence(firebase.auth.Auth.Persistence.NONE); // a sessão fica com o app, não com o SDK
  const prov = new firebase.auth.GoogleAuthProvider(); prov.setCustomParameters({ prompt: 'select_account' });
  let res;
  try { res = await auth.signInWithPopup(prov); }
  catch (e) {
    if (/popup-blocked|operation-not-supported|web-storage-unsupported/.test(e.code || '')) { sessionStorage.setItem('planner.gredirect', '1'); return auth.signInWithRedirect(prov); }
    throw e;
  }
  return googleUser(res.user);
}
async function googleUser(u) {
  const tok = await u.getIdTokenResult();
  lg.g = { email: (u.email || '').toLowerCase(), uid: u.uid, idToken: tok.token, refresh: u.refreshToken, exp: new Date(tok.expirationTime).getTime() - 60000 };
  lg.step = 'gpass'; paintLogin();
}
async function loginGooglePass(pass) {
  const g = lg.g, { encKey } = await deriveSecrets(g.email, pass);
  return connectAccount({ ...DEFAULT_FB, email: g.email, encKey, uid: g.uid, idToken: g.idToken, refresh: g.refresh, exp: g.exp, rev: 0, dirty: false, device: deviceName(), via: 'google' });
}
const authErr = e => {
  const c = e.code || e.message || '';
  return /popup-closed|cancelled-popup/.test(c) ? 'Login com Google cancelado.'
    : /unauthorized-domain/.test(c) ? 'Este endereço ainda não está liberado para login com Google.'
    : /operation-not-allowed|OPERATION_NOT_ALLOWED/.test(c) ? 'Login com Google ainda não está ativado no Firebase.'
    : /network/.test(c) ? 'Sem internet. Tente de novo.'
    : /TOO_MANY_ATTEMPTS/.test(c) ? 'Muitas tentativas. Espere alguns minutos.'
    : e.message || String(e);
};
document.addEventListener('submit', async e => {
  const f = e.target.closest('[data-loginform]'); if (!f) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const d = Object.fromEntries(new FormData(f)), btn = f.querySelector('button.primary');
  btn.disabled = true; loginMsg('Conectando…');
  if (f.dataset.loginform === 'signup' && d.pass !== d.pass2) { loginMsg('As duas senhas não são iguais.', true); btn.disabled = false; return; }
  try { const remote = f.dataset.loginform === 'gpass' ? await loginGooglePass(d.pass) : await loginEmail(d.email, d.pass, f.dataset.loginform === 'signup'); loginDone(remote); }
  catch (err) { console.error(err); loginMsg(authErr(err), true); btn.disabled = false; }
}, true);
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-login]'); if (!b) return;
  e.stopImmediatePropagation();
  if (b.dataset.login === 'back') { lg.step = 'start'; lg.g = null; return paintLogin(); }
  if (b.dataset.login === 'mode-in' || b.dataset.login === 'mode-up') { lg.mode = b.dataset.login === 'mode-up' ? 'up' : 'in'; return paintLogin(); }
  try { b.disabled = true; await loginGoogle(); }
  catch (err) { console.error(err); loginMsg(authErr(err), true); }
  finally { b.disabled = false; }
}, true);
// volta do login do Google por redirecionamento (quando o navegador bloqueia a janela)
document.addEventListener('DOMContentLoaded', async () => {
  if (!sessionStorage.getItem('planner.gredirect')) return;
  sessionStorage.removeItem('planner.gredirect');
  try { const auth = await fbCompat(); const r = await auth.getRedirectResult(); if (r && r.user && $('#login')) await googleUser(r.user); }
  catch (err) { loginMsg(authErr(err), true); }
});

// ================= Backup em arquivo (criptografado) =================
// O arquivo vai criptografado com a mesma chave da sincronização (PBKDF2 da senha do planner + e-mail):
// para abrir, basta a senha do planner. Backups antigos (JSON aberto) continuam podendo ser restaurados.
async function exportBackup() {
  const c = syncCfg();
  if (!c || !c.encKey || !c.email) return alert('Entre na sua conta para gerar o backup criptografado.');
  const data = await encryptState(state, c.encKey);
  download(`planner-backup-${todayStr()}.planner.json`, JSON.stringify({ format: 'planner-backup', v: 1, email: c.email, at: new Date().toISOString(), data }), 'application/json');
  toast('Backup criptografado gerado');
}
// Validação de schema: só entram campos conhecidos, com os tipos certos (backup corrompido ou adulterado é recusado)
const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isYm = s => typeof s === 'string' && /^\d{4}-\d{2}$/.test(s);
const finite = n => typeof n === 'number' && isFinite(n);
function validateBackup(d) {
  if (!isObj(d)) throw new Error('o arquivo não contém dados do planner');
  const out = blank(), bad = what => { throw new Error('campo inválido: ' + what); };
  const arr = (k, check) => { if (d[k] == null) return; if (!Array.isArray(d[k])) bad(k); d[k].forEach((x, i) => { if (!isObj(x) || typeof x.id !== 'string' || !x.id) bad(`${k}[${i}].id`); check(x, `${k}[${i}]`); }); out[k] = d[k]; };
  const num = (x, f, w, opt) => { if (x[f] == null && opt) return; if (!finite(x[f])) bad(`${w}.${f}`); };
  const date = (x, f, w, opt) => { if (x[f] == null && opt) return; if (!isDate(x[f])) bad(`${w}.${f}`); };
  arr('cards', (x, w) => { num(x, 'closingDay', w); num(x, 'dueDay', w); num(x, 'limit', w, 1); });
  arr('recurring', (x, w) => { num(x, 'amount', w); num(x, 'day', w); if (x.start != null && !isYm(x.start)) bad(w + '.start'); if (x.end != null && !isYm(x.end)) bad(w + '.end'); });
  arr('entries', (x, w) => { num(x, 'amount', w); date(x, 'date', w); });
  arr('accounts', (x, w) => num(x, 'balance', w, 1));
  arr('tx', (x, w) => { num(x, 'amount', w); date(x, 'date', w); });
  arr('cardTx', (x, w) => { num(x, 'amount', w); date(x, 'date', w); if (!isYm(x.ym)) bad(w + '.ym'); });
  for (const k of ['paid', 'paidAdj', 'overrides', 'invoices', 'skipInv', 'rideWho', 'rideCfg', 'catMemory', 'tomb']) if (d[k] != null) { if (!isObj(d[k])) bad(k); out[k] = d[k]; }
  for (const v of Object.values(out.overrides)) if (!finite(v)) bad('overrides');
  if (d.profile != null) {
    if (!isObj(d.profile)) bad('profile');
    out.profile = { name: String(d.profile.name || ''), fullName: String(d.profile.fullName || ''), balance: finite(d.profile.balance) ? d.profile.balance : 0 };
    if (d.profile.photo) { if (!PHOTO_RE.test(d.profile.photo)) bad('profile.photo'); out.profile.photo = d.profile.photo; }
  }
  out.hidden = !!d.hidden;
  return out;
}
function askBackupPass(email) {
  return new Promise(ok => {
    openSheet(`${sheetHead('Senha do planner')}<form data-backuppass="1">
      <p class="small" style="line-height:1.5;margin:0 2px 12px">Este backup foi criptografado pela conta <b>${esc(email)}</b>. Digite a senha do planner dessa conta.</p>
      ${field('Senha do planner', '<input name="pass" type="password" minlength="8" autocomplete="current-password" required>')}
      <div class="btns"><button class="btn primary">Abrir backup</button></div></form>`);
    const f = $('#sheet-root form');
    f.addEventListener('submit', e => { e.preventDefault(); e.stopImmediatePropagation(); ok(new FormData(f).get('pass')); }, true);
  });
}
function importBackup() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
  inp.onchange = async () => {
    try {
      let data = JSON.parse(await inp.files[0].text());
      if (isObj(data) && data.format === 'planner-backup') {
        const c = syncCfg();
        let key = c && c.email === data.email ? c.encKey : null, plain = null;
        if (key) try { plain = await decryptState(data.data, key); } catch { key = null; }
        if (!plain) { const pass = await askBackupPass(data.email); plain = await decryptState(data.data, (await deriveSecrets(data.email, pass)).encKey); }
        data = plain;
      }
      const next = validateBackup(data);
      closeSheet();
      if (!confirm(`Substituir os dados deste aparelho pelo backup? (${next.entries.length} lançamentos, ${next.cards.length} cartões, ${next.tx.length} movimentos de conta)`)) return;
      replaceState(next); render(); toast('Backup restaurado');
    } catch (e) { closeSheet(); alert('Não deu para restaurar: ' + (/diferente/.test(e.message) ? 'senha do planner errada.' : e.message || 'arquivo de backup inválido.')); }
  };
  inp.click();
}

// Sair: envia o que faltar e apaga os dados deste aparelho (eles continuam na nuvem)
document.addEventListener('click', async e => {
  if (!e.target.closest('[data-action="logout"]')) return;
  e.stopImmediatePropagation();
  if (!confirm('Sair da conta neste aparelho? Seus dados continuam salvos na nuvem e voltam quando você entrar de novo.')) return;
  const c = syncCfg();
  if (c && c.dirty) { await syncNow('logout'); if ((syncCfg() || {}).dirty && !confirm('Algumas alterações ainda não foram enviadas (sem internet?). Sair mesmo assim e perdê-las?')) return; }
  localStorage.removeItem(STORE); saveSyncCfg(null); saveLockCfg(null);
  location.reload();
}, true);
