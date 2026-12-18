'use strict';
/* Bloqueio do app: PIN (guardado só como hash PBKDF2) + Face ID/Touch ID (WebAuthn do próprio aparelho).
   A configuração fica fora do backup, então restaurar um backup não muda o PIN. */

const LOCK_KEY = 'planner.lock';
const AUTO_LOCK_MS = 60 * 1000; // bloqueia de novo após 1 min fora do app
P.lock = '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><path d="M12 14.5v2.5"/>';
P.faceid = '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 16a3.5 3.5 0 0 0 5 0"/>';
P.backspace = '<path d="M21 5H8.5L3 12l5.5 7H21Z"/><path d="M11.5 9.5l5 5M16.5 9.5l-5 5"/>';

const lockCfg = () => { try { return JSON.parse(localStorage.getItem(LOCK_KEY)); } catch { return null; } };
const saveLockCfg = c => c ? localStorage.setItem(LOCK_KEY, JSON.stringify(c)) : localStorage.removeItem(LOCK_KEY);
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const randBytes = n => crypto.getRandomValues(new Uint8Array(n));

async function hashPin(pin, saltB64) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations: 150000 }, key, 256);
  return b64(bits);
}
async function checkPin(pin) {
  const c = lockCfg();
  return !!c && (await hashPin(pin, c.salt)) === c.hash;
}
async function setPin(pin) {
  const old = lockCfg() || {};
  const salt = b64(randBytes(16));
  saveLockCfg({ ...old, salt, hash: await hashPin(pin, salt), len: pin.length });
}

// ---------- Face ID / Touch ID ----------
async function bioAvailable() {
  try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); }
  catch { return false; }
}
async function bioEnroll() {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: randBytes(32), rp: { name: 'Planner Financeiro' },
    user: { id: randBytes(16), name: 'planner', displayName: 'Planner Financeiro' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
    timeout: 60000,
  } });
  const c = lockCfg(); c.cred = b64(cred.rawId); saveLockCfg(c);
}
async function bioVerify() {
  const c = lockCfg(); if (!c || !c.cred) return false;
  try {
    await navigator.credentials.get({ publicKey: { challenge: randBytes(32), allowCredentials: [{ type: 'public-key', id: unb64(c.cred), transports: ['internal'] }], userVerification: 'required', timeout: 60000 } });
    return true;
  } catch { return false; }
}

// ---------- Tela de bloqueio ----------
const lk = { pin: '', fails: 0, until: 0, onOk: null, locked: false };
function lockScreenHtml() {
  const c = lockCfg(), name = (state.profile.name || '').trim();
  const initials = (name || 'Eu').split(/\s+/).map(s => s[0]).slice(0, 2).join('').toUpperCase();
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', c.cred ? 'bio' : '', '0', 'del'];
  return `<div class="lock-top">
      <div class="lock-brand">${ic('lock')}<span>Planner</span></div>
      <div class="lock-user"><div class="avatar">${esc(initials)}</div><div><div class="lock-name">${esc(name || 'Olá')}</div><div class="lock-sub">Digite seu PIN para entrar</div></div></div>
    </div>
    <div class="lock-mid">
      <div class="lock-dots" id="lk-dots">${Array.from({ length: c.len }, (_, i) => `<i class="${i < lk.pin.length ? 'on' : ''}"></i>`).join('')}</div>
      <div class="lock-msg" id="lk-msg"></div>
    </div>
    <div class="lock-pad">${keys.map(k => k === '' ? '<span></span>'
      : k === 'bio' ? `<button data-lk="bio" aria-label="Face ID ou Touch ID">${ic('faceid')}</button>`
      : k === 'del' ? `<button data-lk="del" aria-label="Apagar">${ic('backspace')}</button>`
      : `<button data-lk="${k}">${k}</button>`).join('')}</div>
    <button class="lock-forgot" data-lk="forgot">Esqueci o PIN</button>`;
}
function showLock(onOk) {
  const c = lockCfg(); if (!c) { onOk && onOk(); return; }
  lk.pin = ''; lk.onOk = onOk; lk.locked = true;
  $('#view').innerHTML = ''; closeSheet();
  let el = $('#lock');
  if (!el) { el = document.createElement('div'); el.id = 'lock'; el.className = 'lock'; document.body.appendChild(el); }
  el.innerHTML = lockScreenHtml();
  if (c.cred) setTimeout(tryBio, 350);
}
function unlock() {
  lk.locked = false; lk.fails = 0;
  const el = $('#lock'); if (el) el.remove();
  const cb = lk.onOk; lk.onOk = null; cb ? cb() : render();
}
async function tryBio() { if (lk.locked && await bioVerify()) unlock(); }
function paintDots(msg = '') {
  const c = lockCfg();
  $('#lk-dots').innerHTML = Array.from({ length: c.len }, (_, i) => `<i class="${i < lk.pin.length ? 'on' : ''}"></i>`).join('');
  $('#lk-msg').textContent = msg;
}
async function lockKey(k) {
  const c = lockCfg();
  if (k === 'bio') return tryBio();
  if (k === 'forgot') {
    const logged = typeof syncCfg === 'function' && syncCfg() && syncCfg().uid;
    if (logged ? confirm('Para criar outro PIN, saia e entre de novo com a sua conta. Seus dados estão salvos na nuvem e voltam ao entrar. Continuar?')
      : confirm('Sem o PIN, a única forma de entrar é apagar os dados deste aparelho (você pode restaurar um backup depois). Apagar tudo?')
      && confirm('Tem certeza? Isso não pode ser desfeito.')) {
      localStorage.removeItem(STORE); localStorage.removeItem('planner.sync'); saveLockCfg(null); location.reload();
    }
    return;
  }
  if (Date.now() < lk.until) return paintDots(`Muitas tentativas. Aguarde ${Math.ceil((lk.until - Date.now()) / 1000)}s.`);
  if (k === 'del') { lk.pin = lk.pin.slice(0, -1); return paintDots(); }
  if (lk.pin.length >= c.len) return;
  lk.pin += k; paintDots();
  if (lk.pin.length === c.len) {
    const ok = await checkPin(lk.pin);
    if (ok) return unlock();
    lk.fails++; lk.pin = '';
    if (lk.fails % 5 === 0) lk.until = Date.now() + 30000;
    $('#lk-dots').classList.add('shake'); setTimeout(() => $('#lk-dots') && $('#lk-dots').classList.remove('shake'), 400);
    paintDots(lk.fails % 5 === 0 ? 'Muitas tentativas. Aguarde 30s.' : 'PIN incorreto');
  }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-lk]');
  if (b) { e.stopImmediatePropagation(); lockKey(b.dataset.lk); }
}, true);
document.addEventListener('keydown', e => {
  if (!lk.locked) return;
  if (/^\d$/.test(e.key)) lockKey(e.key);
  else if (e.key === 'Backspace') lockKey('del');
});
// bloqueia de novo quando o app fica um tempo em segundo plano
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (!lockCfg()) return;
  if (document.hidden) hiddenAt = Date.now();
  else if (!lk.locked && hiddenAt && Date.now() - hiddenAt > AUTO_LOCK_MS) showLock();
});
function lockGate(cb) { lockCfg() ? showLock(cb) : cb(); }

// ---------- Menu: segurança ----------
async function securitySection() {
  const c = lockCfg(), bio = await bioAvailable();
  return card(!c ? `
      ${linkRow('lock', 'Bloquear o app com PIN', '', 'lock-setup')}
      <p class="small" style="line-height:1.5;margin:8px 0 0">Pede um PIN${bio ? ' ou Face ID/Touch ID' : ''} ao abrir o app e depois de 1 minuto fora dele.</p>`
    : `${linkRow('lock', 'Bloqueio com PIN', '<span class="pos">Ativado</span>', 'lock-change')}
      ${bio ? linkRow('faceid', 'Face ID / Touch ID', c.cred ? '<span class="pos">Ativado</span>' : 'Desativado', 'lock-bio') : ''}
      ${linkRow('lock', 'Bloquear agora', '', 'lock-now')}
`);
}
function pinForm(kind) {
  const title = { setup: 'Criar PIN', change: 'Alterar PIN', off: 'Desativar bloqueio' }[kind];
  openSheet(`${sheetHead(title)}
    <form data-lockform="${kind}">
      ${kind !== 'setup' ? field('PIN atual', `<input name="cur" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" required>`) : ''}
      ${kind !== 'off' ? `${field('Novo PIN (4 a 6 números)', `<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,6}" minlength="4" maxlength="6" autocomplete="off" required>`)}
        ${field('Repita o novo PIN', `<input name="pin2" type="password" inputmode="numeric" pattern="[0-9]{4,6}" minlength="4" maxlength="6" autocomplete="off" required>`)}` : ''}
      <p class="small" style="margin:0 2px 12px;line-height:1.5">${kind === 'off' ? 'O app vai abrir sem pedir PIN.' : 'Não existe recuperação de PIN: se esquecer, só apagando os dados do aparelho. Mantenha um backup em dia.'}</p>
      <div class="btns"><button class="btn primary">${kind === 'off' ? 'Desativar' : 'Salvar'}</button></div>
    </form>`);
}
document.addEventListener('submit', async e => {
  const f = e.target.closest('[data-lockform]'); if (!f) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const kind = f.dataset.lockform, d = Object.fromEntries(new FormData(f));
  if (kind !== 'setup' && !(await checkPin(d.cur))) return alert('PIN atual incorreto.');
  if (kind === 'off') { saveLockCfg(null); closeSheet(); render(); return toast('Bloqueio desativado'); }
  if (!/^\d{4,6}$/.test(d.pin)) return alert('Use de 4 a 6 números.');
  if (d.pin !== d.pin2) return alert('Os PINs não são iguais.');
  await setPin(d.pin); closeSheet();
  if (kind === 'setup' && await bioAvailable() && confirm('Quer também entrar com Face ID ou Touch ID?')) {
    try { await bioEnroll(); toast('PIN e Face ID/Touch ID ativados'); } catch { toast('PIN ativado (Face ID/Touch ID não foi configurado)'); }
  } else toast(kind === 'setup' ? 'Bloqueio ativado' : 'PIN alterado');
  render();
}, true);
async function lockAction(a) {
  if (a === 'lock-setup') pinForm('setup');
  else if (a === 'lock-change') pinForm('change');
  else if (a === 'lock-off') pinForm('off');
  else if (a === 'lock-now') showLock();
  else if (a === 'lock-bio') {
    const c = lockCfg();
    if (c.cred) { if (confirm('Desativar Face ID/Touch ID? O PIN continua valendo.')) { delete c.cred; saveLockCfg(c); render(); } }
    else { try { await bioEnroll(); toast('Face ID/Touch ID ativado'); render(); } catch { alert('Não foi possível ativar Face ID/Touch ID neste aparelho.'); } }
  }
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-action^="lock-"]');
  if (a) { e.stopImmediatePropagation(); lockAction(a.dataset.action); }
}, true);

// a tela só é desenhada com o app desbloqueado; o Menu ganha a seção Segurança
const _render = render;
render = function () {
  if (lk.locked || ui.gate) return;
  _render();
  const slot = $('#sec-slot');
  if (slot) securitySection().then(h => { const s2 = $('#sec-slot'); if (s2) s2.innerHTML = h; });
};

// ---------- Criar PIN depois do login (obrigatório: daí em diante entra só com PIN ou Face ID) ----------
const pc = { a: '', b: '', stage: 'a', onOk: null, bio: false };
const PIN_LEN = 6;
function createPinHtml() {
  if (pc.stage === 'bio') return `<div class="lock-top"><div class="lock-brand">${ic('lock')}<span>Planner</span></div>
      <div class="lock-user"><div class="avatar">${ic('faceid')}</div><div><div class="lock-name">Entrar com Face ID?</div><div class="lock-sub">Mais rápido que digitar o PIN</div></div></div></div>
    <div class="lock-mid" style="padding:26px 24px;align-items:stretch;justify-content:flex-start;gap:12px">
      <p class="small" style="font-size:14px;line-height:1.5;margin:0">Use Face ID (iPhone) ou Touch ID (Mac) para abrir o app. O PIN continua valendo como reserva.</p>
      <button class="btn primary" style="flex:none" data-lkc="bio-yes">Ativar Face ID / Touch ID</button>
      <button class="btn ghost" style="flex:none" data-lkc="bio-no">Agora não</button>
    </div>`;
  const cur = pc.stage === 'a' ? pc.a : pc.b;
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'];
  return `<div class="lock-top"><div class="lock-brand">${ic('lock')}<span>Planner</span></div>
      <div class="lock-user"><div class="avatar">${ic('lock')}</div><div><div class="lock-name">${pc.stage === 'a' ? 'Crie seu PIN' : 'Repita o PIN'}</div><div class="lock-sub">${pc.stage === 'a' ? `${PIN_LEN} números para abrir o app neste aparelho` : 'Para confirmar'}</div></div></div></div>
    <div class="lock-mid"><div class="lock-dots" id="pc-dots">${Array.from({ length: PIN_LEN }, (_, i) => `<i class="${i < cur.length ? 'on' : ''}"></i>`).join('')}</div><div class="lock-msg" id="pc-msg">${pc.msg || ''}</div></div>
    <div class="lock-pad">${keys.map(k => k === '' ? '<span></span>' : k === 'del' ? `<button data-lkc="del" aria-label="Apagar">${ic('backspace')}</button>` : `<button data-lkc="${k}">${k}</button>`).join('')}</div>
    <p class="small" style="text-align:center;margin:0 24px calc(env(safe-area-inset-bottom) + 18px);line-height:1.5">Não existe recuperação de PIN. Se esquecer, é só sair e entrar de novo com a sua conta.</p>`;
}
function createPinScreen(onOk) {
  ui.gate = true; Object.assign(pc, { a: '', b: '', stage: 'a', onOk, msg: '' });
  $('#view').innerHTML = ''; closeSheet();
  let el = $('#pincreate');
  if (!el) { el = document.createElement('div'); el.id = 'pincreate'; el.className = 'lock'; document.body.appendChild(el); }
  el.innerHTML = createPinHtml();
}
function pinCreateDone() {
  const el = $('#pincreate'); if (el) el.remove();
  ui.gate = false; const cb = pc.onOk; pc.onOk = null; cb ? cb() : render();
}
async function pinCreateKey(k) {
  const el = $('#pincreate'); if (!el) return;
  if (k === 'bio-yes') { try { await bioEnroll(); toast('Face ID / Touch ID ativado'); } catch { toast('Não foi possível ativar agora. Dá para ativar depois no Perfil.'); } return pinCreateDone(); }
  if (k === 'bio-no') return pinCreateDone();
  const key = pc.stage === 'a' ? 'a' : 'b';
  if (k === 'del') pc[key] = pc[key].slice(0, -1);
  else if (pc[key].length < PIN_LEN) pc[key] += k;
  pc.msg = '';
  if (pc[key].length === PIN_LEN) {
    if (key === 'a') pc.stage = 'b';
    else if (pc.a !== pc.b) { Object.assign(pc, { a: '', b: '', stage: 'a', msg: 'Os PINs não são iguais. Tente de novo.' }); }
    else {
      await setPin(pc.a);
      if (await bioAvailable()) { pc.stage = 'bio'; } else { toast('PIN criado ✓'); return pinCreateDone(); }
    }
  }
  el.innerHTML = createPinHtml();
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-lkc]');
  if (b) { e.stopImmediatePropagation(); pinCreateKey(b.dataset.lkc); }
}, true);
document.addEventListener('keydown', e => {
  if (!$('#pincreate') || pc.stage === 'bio') return;
  if (/^\d$/.test(e.key)) pinCreateKey(e.key); else if (e.key === 'Backspace') pinCreateKey('del');
});
