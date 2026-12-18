'use strict';
/* Sincronização automática Mac ↔ iPhone pelo Firebase (plano grátis), com criptografia de ponta a ponta.
   - Os dados são compactados e criptografados (AES-GCM 256) NO APARELHO antes de sair.
   - A chave vem da senha de sincronização (PBKDF2). O Firebase só recebe uma senha de login DERIVADA,
     da qual não dá para chegar à chave: nem o Google consegue ler os dados.
   - Usa só as APIs REST (sem SDK). A configuração do Firebase fica só no aparelho, nunca no código público. */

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
function mergeStates(local, remote) {
  const out = Object.assign(blank(), remote);
  for (const k of Object.keys(out)) {
    const L = local[k], R = remote[k];
    if (Array.isArray(R) && Array.isArray(L)) {
      const byId = new Map(R.map(x => [x && x.id, x]));
      for (const x of L) byId.set(x && x.id, x); // mesma coisa nos dois: vale a versão deste aparelho
      out[k] = [...byId.values()];
    } else if (R && L && typeof R === 'object' && typeof L === 'object' && !Array.isArray(R) && k !== 'profile') {
      out[k] = Object.assign({}, R, L);
    } else if (L !== undefined) out[k] = L;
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
function syncSetupSheet() {
  openSheet(`${sheetHead('Sincronização')}
    <form data-syncform="1">
      <p class="small" style="line-height:1.5;margin:0 2px 12px">Seus dados vão criptografados para a nuvem e chegam sozinhos no outro aparelho.</p>
      ${field('E-mail (pode ser o seu Gmail)', `<input name="email" type="email" autocomplete="username" required>`)}
      ${field('Senha de sincronização (mínimo 8 caracteres)', `<input name="pass" type="password" minlength="8" autocomplete="new-password" required>`)}
      <p class="small" style="margin:0 2px 12px;line-height:1.5">Use a <b>mesma senha</b> no Mac e no iPhone. Ela criptografa seus dados e <b>não pode ser recuperada</b>: anote num lugar seguro.</p>
      <details style="margin:0 2px 12px"><summary class="small">Avançado: usar outro projeto Firebase</summary>
        ${field('Configuração do Firebase (opcional)', `<textarea name="cfg" rows="4" placeholder='const firebaseConfig = { apiKey: "...", projectId: "...", ... }' style="font-family:ui-monospace,monospace;font-size:12px"></textarea>`)}
      </details>
      <div class="btns"><button class="btn primary">Ativar sincronização</button></div>
      <div id="sync-msg" class="small" style="margin-top:10px"></div>
    </form>`);
}
function parseFbConfig(txt) {
  // tolera aspas curvas (Notas/iPhone), espaços e caracteres invisíveis
  const t = String(txt).normalize('NFKC').replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ');
  const k = /AIza[0-9A-Za-z_-]{35}/.exec(t);
  const p = /projectId\W+([a-z0-9-]{4,})/i.exec(t);
  const apiKey = k && k[0], projectId = p && p[1].toLowerCase();
  if (!apiKey || !projectId) throw new Error('Não achei apiKey e projectId no texto colado.');
  return { apiKey, projectId };
}
document.addEventListener('submit', async e => {
  const f = e.target.closest('[data-syncform]'); if (!f) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const msg = $('#sync-msg'), btn = f.querySelector('button.primary');
  const d = Object.fromEntries(new FormData(f));
  try {
    btn.disabled = true; msg.textContent = 'Conectando…';
    const fb = (d.cfg || '').trim() ? parseFbConfig(d.cfg) : DEFAULT_FB, email = d.email.trim().toLowerCase();
    const { encKey, authPass } = await deriveSecrets(email, d.pass);
    let a, created = false;
    try { a = await fbAuth(fb, 'signInWithPassword', email, authPass); }
    catch (err) {
      if (/EMAIL_NOT_FOUND|INVALID_LOGIN_CREDENTIALS/.test(err.code || '')) {
        try { a = await fbAuth(fb, 'signUp', email, authPass); created = true; }
        catch (e2) { throw /EMAIL_EXISTS/.test(e2.code || '') ? new Error('Senha de sincronização diferente da usada no outro aparelho.') : e2; }
      } else throw err;
    }
    const c = { ...fb, email, encKey, uid: a.uid, idToken: a.idToken, refresh: a.refresh, exp: a.exp, rev: 0, dirty: false, device: /iphone|ipad/i.test(navigator.userAgent) ? 'iPhone' : 'Mac' };
    saveSyncCfg(c);
    msg.textContent = 'Verificando os dados na nuvem…';
    const remote = await pullRemote(c);
    if (remote) {
      const hasLocal = state.entries.length || state.cards.length || state.accounts.length || state.tx.length || state.recurring.length;
      state = hasLocal ? mergeStates(state, remote.data) : Object.assign(blank(), remote.data);
      localStorage.setItem(STORE, JSON.stringify(state));
      c.rev = remote.rev; c.dirty = !!hasLocal; saveSyncCfg(c);
    } else { c.dirty = true; saveSyncCfg(c); }
    await syncNow('setup');
    if (sy.err) throw new Error(sy.err);
    closeSheet(); render();
    toast(remote ? 'Sincronizado com o outro aparelho ✓' : 'Sincronização ativada ✓');
  } catch (err) {
    console.error(err);
    const m = err.code === 'OPERATION_NOT_ALLOWED' ? 'Ative o login por E-mail/senha no Firebase (Authentication → Sign-in method).'
      : /API key not valid|API_KEY_INVALID/.test(err.message) ? 'apiKey inválida: confira a configuração colada (ela deve começar com AIza).'
      : err.message;
    if (!syncCfg() || !syncCfg().lastOk) saveSyncCfg(null);
    msg.innerHTML = `<span class="neg">${esc(m)}</span>`; btn.disabled = false;
  }
}, true);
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
const FB_SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
const lg = { step: 'start', g: null, onOk: null };
P.google = '<path fill="#4285F4" stroke="none" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3Z"/><path fill="#34A853" stroke="none" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22Z"/><path fill="#FBBC05" stroke="none" d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1a10 10 0 0 0 0 9.2L6.4 14Z"/><path fill="#EA4335" stroke="none" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.8-2.8A10 10 0 0 0 3.1 7.4L6.4 10C7.2 7.7 9.4 6 12 6Z"/>';

function authGate(go) {
  const c = syncCfg();
  if (c && c.uid) return lockCfg() ? go() : createPinScreen(() => render());
  showLogin(() => lockCfg() ? render() : createPinScreen(() => render()));
}
function loginHtml() {
  const top = `<div class="lock-top"><div class="lock-brand">${ic('lock')}<span>Planner</span></div>
    <div class="lock-user"><div class="avatar">${state.profile.photo ? `<span class="avatar" style="width:48px;height:48px;background-image:url(${state.profile.photo})"></span>` : ic('user')}</div><div><div class="lock-name">${lg.step === 'gpass' ? 'Quase lá' : 'Bem-vindo'}</div><div class="lock-sub">${lg.step === 'gpass' ? esc(lg.g.email) : 'Seu planner financeiro no Mac e no iPhone'}</div></div></div></div>`;
  if (lg.step === 'gpass') return top + `<form class="lock-mid" data-loginform="gpass">
      <h2>Senha do planner</h2>
      <p>Ela criptografa os seus dados. Use a <b>mesma senha em todos os aparelhos</b>. Primeira vez? Crie uma agora e anote: ela não pode ser recuperada.</p>
      ${field('Senha do planner (mínimo 8 caracteres)', `<input name="pass" type="password" minlength="8" autocomplete="current-password" required>`)}
      <button class="btn primary" style="flex:none">Continuar</button>
      <button type="button" class="btn ghost" style="flex:none" data-login="back">Voltar</button>
      <div class="msg" id="login-msg"></div></form>`;
  return top + `<form class="lock-mid" data-loginform="email">
      <h2>Entrar</h2>
      <p>Use a mesma conta no Mac e no iPhone para ver tudo igual nos dois.</p>
      <button type="button" class="btn google" style="flex:none" data-login="google">${ic('google')} Continuar com Google</button>
      <div class="or">ou com e-mail</div>
      ${field('E-mail', `<input name="email" type="email" autocomplete="username" required>`)}
      ${field('Senha do planner (mínimo 8 caracteres)', `<input name="pass" type="password" minlength="8" autocomplete="current-password" required>`)}
      <button class="btn primary" style="flex:none">Entrar com e-mail</button>
      <p class="small" style="font-size:12px">Primeiro acesso? Digite seu e-mail e crie a senha: a conta é criada na hora. A senha criptografa seus dados e não pode ser recuperada — anote.</p>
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
  toast(remote ? 'Conectado: seus dados chegaram ✓' : 'Conta criada ✓');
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
async function loginEmail(email, pass) {
  email = email.trim().toLowerCase();
  const fb = DEFAULT_FB, { encKey, authPass } = await deriveSecrets(email, pass);
  let a;
  try { a = await fbAuth(fb, 'signInWithPassword', email, authPass); }
  catch (err) {
    if (!/EMAIL_NOT_FOUND|INVALID_LOGIN_CREDENTIALS/.test(err.code || '')) throw err;
    try { a = await fbAuth(fb, 'signUp', email, authPass); }
    catch (e2) { throw /EMAIL_EXISTS/.test(e2.code || '') ? new Error('Senha diferente da usada nos outros aparelhos — ou esta conta entra pelo Google.') : e2; }
  }
  return connectAccount({ ...fb, email, encKey, uid: a.uid, idToken: a.idToken, refresh: a.refresh, exp: a.exp, rev: 0, dirty: false, device: deviceName(), via: 'email' });
}
function loadScript(src) {
  return new Promise((ok, err) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => err(new Error('Sem internet para carregar o login do Google.')); document.head.appendChild(s); });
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
  try { const remote = f.dataset.loginform === 'gpass' ? await loginGooglePass(d.pass) : await loginEmail(d.email, d.pass); loginDone(remote); }
  catch (err) { console.error(err); loginMsg(authErr(err), true); btn.disabled = false; }
}, true);
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-login]'); if (!b) return;
  e.stopImmediatePropagation();
  if (b.dataset.login === 'back') { lg.step = 'start'; lg.g = null; return paintLogin(); }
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
