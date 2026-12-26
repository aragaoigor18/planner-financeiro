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
  return { fields: j.fields || {}, updateTime: j.updateTime };
}
const fsErr = j => { const m = j.error && (j.error.status || j.error.message) || 'erro'; return m === 'PERMISSION_DENIED' ? 'Sem permissão no Firestore (versão do app antiga ou regras): feche e abra o app para atualizar.' : m === 'NOT_FOUND' ? 'Banco Firestore não encontrado: crie o banco no projeto.' : 'Firebase: ' + m; };
const sv = s => ({ stringValue: s }), iv = n => ({ integerValue: String(n) });

// Versão do formato de envio. O servidor (firestore.rules) recusa envio de apps mais antigos que esta,
// e este app recusa enviar se a nuvem já foi gravada por uma versão mais nova (item 9).
const APP_BUILD = 24;
// Fila de saída persistente: cada gravação local soma 1 em planner.syncSeq; c.sentSeq é o que já subiu.
// "Há alterações para enviar" = syncSeq > sentSeq. Sobrevive a fechar o app, a erro e a sync em andamento.
const SEQ_KEY = 'planner.syncSeq', FORCE_KEY = 'planner.syncForce';
const curSeq = () => +localStorage.getItem(SEQ_KEY) || 0;
const bumpSeq = () => localStorage.setItem(SEQ_KEY, String(curSeq() + 1));
const isDirty = c => !!c && curSeq() > (c.sentSeq || 0);
function updCfg(fn) { const c = syncCfg(); if (!c) return null; fn(c); saveSyncCfg(c); return c; } // relê antes de gravar
(() => { const c = syncCfg(); if (c && 'dirty' in c) { c.sentSeq = curSeq(); if (c.dirty) bumpSeq(); delete c.dirty; saveSyncCfg(c); } })(); // v23 → v24

async function pullRemote(c, onlyIfNewerThan = -1, tries = 4) {
  for (let i = 1; ; i++) {
    try { return await pullOnce(c, onlyIfNewerThan); }
    catch (e) { if (!/em andamento/.test(e.message) || i >= tries) throw e; await new Promise(r => setTimeout(r, 1500 * i)); }
  }
}
async function pullOnce(c, onlyIfNewerThan) {
  const doc = await fsGet(c, 'sync/meta');
  if (!doc) return null;
  const m = doc.fields, rev = +m.rev.integerValue, n = +m.chunks.integerValue, app = m.app ? +m.app.integerValue : 0;
  const [at, dev] = (m.at ? m.at.stringValue : '').split('|');
  const info = { rev, time: doc.updateTime, app, at, device: dev || (m.device ? m.device.stringValue : '') };
  if (rev <= onlyIfNewerThan) return { ...info, data: null }; // nada novo: não baixa tudo de novo
  const pre = app ? 'sync/p' : 'sync/part'; // v23 gravava part0..; a partir da v24, p0.. num commit atômico
  const parts = [];
  for (let i = 0; i < n; i++) { const d = await fsGet(c, pre + i); if (!d || +d.fields.rev.integerValue !== rev) throw new Error('Sincronização em andamento no outro aparelho; tentando de novo.'); parts.push(d.fields.data.stringValue); }
  return { ...info, data: await decryptState(parts.join(''), c.encKey) };
}
// Envio atômico (itens 2 e 5): partes + meta num único commit do Firestore, condicionado à versão do meta
// que este aparelho leu (updateTime). Se outro aparelho gravou no meio, o servidor recusa e a gente
// baixa, junta e tenta de novo — nada é sobrescrito em silêncio, e um envio interrompido não grava nada.
async function pushRemote(c, rev, prevTime, keepalive, data = state) { // data: cópia candidata (v68), fora da junção automática
  const candidate = data !== state, json = JSON.stringify(data), seq = curSeq(); // decidido antes de qualquer espera // foto do estado e da fila no mesmo instante
  const blob = await encryptState(JSON.parse(json), c.encKey);
  const n = Math.max(1, Math.ceil(blob.length / CHUNK));
  const base = `projects/${c.projectId}/databases/(default)/documents/users/${c.uid}/sync/`, writes = [];
  for (let i = 0; i < n; i++) writes.push({ update: { name: base + 'p' + i, fields: { rev: iv(rev), data: sv(blob.slice(i * CHUNK, (i + 1) * CHUNK)) } } });
  writes.push({ update: { name: base + 'meta', fields: { rev: iv(rev), chunks: iv(n), at: sv(new Date().toISOString() + '|' + (c.device || '')), app: iv(APP_BUILD) } },
    currentDocument: prevTime ? { updateTime: prevTime } : { exists: false } });
  const body = JSON.stringify({ writes }), t0 = Date.now();
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(c.projectId)}/databases/(default)/documents:commit`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + await fbToken(c), 'Content-Type': 'application/json' }, body, keepalive: !!keepalive && body.length < 60000, ...(candidate && AbortSignal.timeout ? { signal: AbortSignal.timeout(25000) } : {}) });
  const j = await r.json().catch(() => ({})), t1 = Date.now();
  if (!r.ok) {
    const st = j.error && j.error.status;
    if (/FAILED_PRECONDITION|ABORTED|ALREADY_EXISTS|NOT_FOUND/.test(st || '')) throw Object.assign(new Error('Outro aparelho enviou ao mesmo tempo'), { conflict: true });
    throw new Error(fsErr(j));
  }
  const wr = j.writeResults || [];
  // relógio deste aparelho × hora do servidor do Firebase no envio (meio do caminho da requisição)
  const srv = Date.parse(j.commitTime || ''), skew = Number.isFinite(srv) ? Math.round((t0 + t1) / 2 - srv) : null;
  return { time: (wr[wr.length - 1] || {}).updateTime || j.commitTime, seq, skew, kb: Math.round(body.length / 1024), ka: !!keepalive && body.length < 60000 };
}

// ---------- Junção (quando os dois aparelhos mudaram) ----------
// Item a item, vence a versão mais recente (upd nos itens de listas; relógio em state.tomb para as chaves de
// objetos, o perfil e "ocultar valores"). Apagado só some se a exclusão for mais nova que a última alteração:
// um item recriado com o mesmo id depois de excluído não é mais morto pela lápide antiga.
function mergeStates(local, remote) {
  local = migrateState(local); remote = migrateState(remote, 1); // dado antigo do outro aparelho: abertura "antiga"
  const TL = local.tomb || {}, TR = remote.tomb || {}, tomb = { ...TR };
  for (const [k, v] of Object.entries(TL)) if (!(k in tomb) || Math.abs(v) > Math.abs(tomb[k])) tomb[k] = v;
  const out = Object.assign(blank(), remote, local);
  out.v = Math.max(local.v || 0, remote.v || 0);
  for (const k of TOMB_ARR) {
    const L = local[k] || [], R = remote[k] || [], rm = new Map(R.map(x => [x && x.id, x])), seen = new Set(), res = [];
    for (const l of L) { const r = rm.get(l && l.id); seen.add(l && l.id); res.push(r && (r.upd || 0) > (l.upd || 0) ? r : l); }
    for (const r of R) if (!seen.has(r && r.id)) res.push(r);
    out[k] = res.filter(x => { const t = tomb[k + '|' + (x && x.id)]; return !(t > 0 && ((x && x.upd) || 0) < t); });
  }
  // contas: a abertura (saldo informado/extrato) mais nova vale, mesmo que o outro lado tenha mudado só o apelido
  const allAcc = [...(local.accounts || []), ...(remote.accounts || [])];
  const stamp = o => Math.max(o.baseAt || 0, o.undoAt || 0); // conferência desfeita também é uma mudança nova
  out.accounts = out.accounts.map(a => {
    const best = allAcc.filter(o => o.id === a.id).sort((x, y) => stamp(y) - stamp(x))[0];
    if (!best || stamp(best) <= stamp(a)) return a;
    const { noBase, ...rest } = a;
    return { ...rest, base: best.base, baseAt: best.baseAt, balanceDate: best.balanceDate, ...(best.noBase ? { noBase: true } : {}), ...(best.undoAt ? { undoAt: best.undoAt } : {}) };
  });
  const pickKey = (L, R, stampKey, key, o) => {
    const sl = TL[stampKey] || 0, sr = TR[stampKey] || 0;
    if (!sl && !sr) { if (key in L) o[key] = L[key]; else if (key in R) o[key] = R[key]; return; }
    const [W, st, O] = Math.abs(sl) >= Math.abs(sr) ? [L, sl, R] : [R, sr, L];
    if (key in W) o[key] = W[key];
    else if (!(st > 0) && key in O) o[key] = O[key];
  };
  for (const k of TOMB_OBJ) {
    const L = local[k] || {}, R = remote[k] || {}, o = {}, keys = new Set([...Object.keys(L), ...Object.keys(R)]);
    for (const key of keys) pickKey(L, R, k + '|' + key, key, o);
    out[k] = o;
  }
  for (const k of TOMB_TOP) { const o = {}; pickKey(local, remote, 'top|' + k, k, o); if (k in o) out[k] = o[k]; }
  out.tomb = tomb;
  return out;
}

// ---------- Ciclo de sincronização ----------
// Aplica o que veio da nuvem. Com folha aberta ou app bloqueado, a tela é redesenhada ao fechar/desbloquear (item 4).
function applyRemoteState(next) {
  sy.applying = true;
  try { state = next; localStorage.setItem(STORE, JSON.stringify(state)); } finally { sy.applying = false; }
  if (typeof settlePaidAdj === 'function') settlePaidAdj();
  if (!ui.gate && !lk.locked && !document.querySelector('#sheet-root .sheet')) render(); else ui.renderPending = true;
}
async function syncNow(reason = '') {
  const c0 = syncCfg(); if (!c0 || !c0.uid || c0.expired) return;
  if (sy.busy) { sy.again = true; return; } // não descarta: roda de novo assim que terminar
  if (!navigator.onLine) { sy.status = 'Sem internet: sincroniza quando voltar'; paintSync(); return; }
  sy.busy = true; sy.again = false; sy.status = 'Sincronizando…'; paintSync();
  try {
    for (let attempt = 1; ; attempt++) {
      const c = syncCfg(); if (!c || !c.uid) return;
      const force = localStorage.getItem(FORCE_KEY) === '1'; // backup restaurado: este aparelho manda
      const remote = await pullRemote(c, force ? Infinity : (c.rev || 0));
      if (remote && remote.app > APP_BUILD) throw Object.assign(new Error('A nuvem foi gravada por uma versão mais nova do app. Feche e abra este aparelho para atualizar.'), { stop: true });
      if (remote && remote.data) {
        const dirty = isDirty(syncCfg());
        const incoming = migrateState(remote.data, 1);
        applyRemoteState(dirty ? mergeStates(state, incoming) : Object.assign(blank(), incoming));
        updCfg(x => { x.rev = remote.rev; x.metaTime = remote.time; });
      } else if (remote) updCfg(x => { x.metaTime = remote.time; });
      const needPush = force || !remote || !remote.app || isDirty(syncCfg());
      if (needPush) {
        const rev = (remote ? remote.rev : 0) + 1;
        try {
          const r = await pushRemote(syncCfg(), rev, remote ? remote.time : null, reason === 'hide');
          updCfg(x => { x.rev = rev; x.metaTime = r.time; x.sentSeq = Math.max(x.sentSeq || 0, r.seq); x.lastPushAt = new Date().toISOString(); if (r.skew != null) x.skew = r.skew; });
          if (force) localStorage.removeItem(FORCE_KEY);
        } catch (e) { if (e.conflict && attempt < 5) continue; throw e; }
      }
      break;
    }
    updCfg(x => { x.lastOk = new Date().toISOString(); x.lastErr = ''; });
    sy.status = ''; sy.err = ''; sy.fails = 0;
  } catch (e) {
    console.error(e); sy.err = e.message || String(e);
    updCfg(x => { x.lastErr = sy.err; x.lastErrAt = new Date().toISOString(); });
    if (!e.stop) { sy.fails = (sy.fails || 0) + 1; clearTimeout(sy.retry); sy.retry = setTimeout(() => syncNow('retry'), Math.min(300000, 5000 * 3 ** (sy.fails - 1))); } // 5 s, 15 s, 45 s… até 5 min
  } finally {
    sy.busy = false; paintSync();
    if (sy.again || (!sy.err && isDirty(syncCfg()))) scheduleSync(600);
  }
}
function scheduleSync(ms = 1500) { clearTimeout(sy.timer); sy.timer = setTimeout(syncNow, ms); }
// Fechando/escondendo o app: manda direto (sem baixar antes), com keepalive, contra o meta já conhecido.
// Se o outro aparelho tiver enviado nesse meio-tempo, o servidor recusa e a alteração sobe na próxima abertura.
async function flushOnHide() {
  const c = syncCfg();
  if (!c || !c.uid || c.expired || !isDirty(c) || sy.busy || !navigator.onLine) return;
  if (!c.metaTime) return syncNow('hide');
  sy.busy = true; clearTimeout(sy.timer);
  try {
    const r = await pushRemote(c, (c.rev || 0) + 1, c.metaTime, true);
    updCfg(x => { x.rev = (c.rev || 0) + 1; x.metaTime = r.time; x.sentSeq = Math.max(x.sentSeq || 0, r.seq); x.lastOk = x.lastPushAt = new Date().toISOString(); x.lastErr = ''; if (r.skew != null) x.skew = r.skew;
      x.lastHide = `enviado · ${r.kb} KB${r.ka ? '' : ' (acima de 60 KB: o iOS pode cortar; o que faltar sobe ao abrir)'} · ${new Date().toISOString()}`; });
  } catch (e) { console.warn('envio ao fechar', e && e.message); updCfg(x => { x.lastHide = `não enviado (${e.message || e}): sobe ao abrir · ${new Date().toISOString()}`; }); }
  finally { sy.busy = false; paintSync(); }
}

// toda gravação local entra na fila e agenda o envio
const _save = save;
save = function () {
  _save();
  if (sy.applying || holdSave) return; // prévia em cópia: nada entra na fila de envio
  const c = syncCfg(); if (!c || !c.uid) return;
  bumpSeq(); scheduleSync(); paintSync();
};
document.addEventListener('visibilitychange', () => { if (document.hidden) flushOnHide(); else scheduleSync(300); });
window.addEventListener('pagehide', flushOnHide);
window.addEventListener('online', () => scheduleSync(300));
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
    <p class="note">Com e-mail ou conta Google. Seus dados ficam salvos e criptografados na nuvem e aparecem no Mac e no iPhone.</p>`);
  if (c.expired) return card(`${linkRow('cloud', '<span class="neg">Sessão expirada</span>', 'Entrar de novo', 'sync-relogin')}<p class="note">Seus dados continuam aqui. Entre de novo para voltar a sincronizar.</p>`);
  const line = sy.err ? `<span class="neg">${esc(sy.err)}</span>` : sy.status ? esc(sy.status) : (isDirty(c) ? 'Alterações aguardando envio' : 'Sincronizado ' + ago(c.lastOk));
  const st = syncState();
  return card(`<div class="sync-head"><span class="sync-ic ${st ? st[0] : ''}">${ic('cloud')}</span><span class="grow"><span class="t">Sincronização ativada</span><span class="s" id="sync-line">${line}</span><span class="s">${esc(c.email)}</span></span></div>
    <div class="btns"><button class="btn outline" data-action="sync-diag">Diagnóstico</button><button class="btn primary" data-action="sync-now">Sincronizar agora</button></div>`);
}
function paintSync() { const slot = $('#sync-slot'); if (slot) slot.innerHTML = syncSection(); paintInd(); }
// Indicador global (item 7): nuvem com ponto verde (sincronizado), amarelo (enviando/aguardando) ou vermelho (erro)
function syncState() {
  const c = syncCfg();
  if (!c || !c.uid) return null;
  if (c.expired) return ['err', 'Sessão expirada: entre de novo'];
  if (sy.err) return ['err', 'Erro: ' + sy.err];
  if (sy.busy) return ['wait', 'Sincronizando…'];
  if (!navigator.onLine) return ['wait', 'Sem internet: alterações guardadas aqui'];
  if (isDirty(c)) return ['wait', 'Alterações aguardando envio'];
  return ['ok', 'Sincronizado ' + ago(c.lastOk)];
}
function paintInd() {
  const el = $('#sync-ind'); if (!el) return;
  const s = syncState();
  el.innerHTML = s ? `<button class="icon-btn sync-ind ${s[0]}" data-action="sync-diag" aria-label="${esc(s[1])}" title="${esc(s[1])}">${ic('cloud')}<i class="dot"></i></button>` : '';
}
window.addEventListener('offline', paintInd);

// Diagnóstico (item 8): tudo o que é preciso para comparar Mac × iPhone em segundos
const canon = x => Array.isArray(x) ? '[' + x.map(canon).join(',') + ']' : x && typeof x === 'object' ? '{' + Object.keys(x).sort().map(k => JSON.stringify(k) + ':' + canon(x[k])).join(',') + '}' : JSON.stringify(x);
async function dataPrint() { // "impressão digital" dos dados: igual nos dois aparelhos = dados idênticos
  const o = {};
  for (const k of Object.keys(state).sort()) {
    if (k === 'tomb' || k === 'hidden') continue;
    let v = state[k];
    if (Array.isArray(v)) v = v.map(x => { const { upd, dev, ...rest } = x || {}; return rest; }).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    o[k] = v;
  }
  // Horários internos (hora da abertura, hora em que um pagamento venceu em cada aparelho) não entram:
  // mudam de um aparelho para o outro sem mudar nada que você vê. No lugar entram os saldos calculados.
  o.accounts = (o.accounts || []).map(a => { const { baseAt, ...rest } = a || {}; return rest; });
  if (o.profile) { const { baseAt, ...rest } = o.profile; o.profile = rest; }
  if (o.paidAdj) o.paidAdj = Object.fromEntries(Object.entries(o.paidAdj).map(([k, x]) => { if (!x || typeof x !== 'object') return [k, x]; const { at, ...rest } = x; return [k, rest]; }));
  o.saldos = [...state.accounts.map(a => [a.id, accBal(a)]), ['perfil', profBal()]];
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(canon(o))));
  return toHex(h.slice(0, 4)).toUpperCase();
}
// Diferença para a hora do servidor, medida no último envio. Acima de 2 min a junção Mac × iPhone pode errar.
function clockLine(skew) {
  if (skew == null) return 'medido no próximo envio';
  const a = Math.abs(skew), txt = a < 60000 ? (a / 1000).toFixed(1).replace('.', ',') + ' s' : Math.round(a / 60000) + ' min';
  if (a <= 120000) return `certo (diferença de ${txt})`;
  return `${skew > 0 ? 'adiantado' : 'atrasado'} ${txt}: ative a hora automática (Ajustes → Geral → Data e Hora)`;
}
function diagRows(c, remote, print) {
  const dt = iso => iso ? `${ago(iso)} (${new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' })})` : '—';
  // cada linha: [rótulo, valor, grupo]; o grupo decide em que cartão ela aparece (não a posição)
  const rows = [
    ['Versão do app', APP_VERSION + ' · formato ' + APP_BUILD, 'dev'],
    ['Este aparelho', `${c.device || deviceName()} · ${DEVICE_ID}`, 'dev'],
    ['Login', c.via === 'google' ? 'Google' : c.via === 'email' ? 'E-mail' : 'E-mail (conta antiga)', 'dev'],
    ['Conta (código)', (c.uid || '').slice(0, 6), 'dev'],
    ['Rev neste aparelho', String(c.rev || 0), 'sync'],
    ['Rev na nuvem', remote === undefined ? 'consultando…' : remote === null ? 'sem dados na nuvem' : remote.err ? 'erro: ' + remote.err : `${remote.rev}${remote.device ? ' · enviado pelo ' + remote.device : ''}${remote.at ? ' ' + ago(remote.at) : ''}${remote.app ? '' : ' · formato antigo (v23)'}`, 'sync'],
    ['Alterações pendentes', isDirty(c) ? `Sim (${curSeq() - (c.sentSeq || 0)})` : 'Não', 'sync'],
    ['Último sucesso', dt(c.lastOk), 'sync'],
    ['Último erro', c.lastErr ? `${c.lastErr} · ${dt(c.lastErrAt)}` : 'nenhum', 'sync'],
    ['Impressão digital dos dados', print || '…', 'sync'],
    ['Relógio deste aparelho', clockLine(c.skew), 'dev'],
    ['Faturas repetidas removidas', (() => { try { const l = JSON.parse(localStorage.getItem('planner.dedupelog')) || []; return l.length ? l.slice(-3).reverse().map(s => s.replace(/^(\S+) · /, (_, t) => ago(t) + ' · ')).join(' | ') : 'nenhuma'; } catch { return 'nenhuma'; } })(), 'data'],
    ['Último envio ao fechar', c.lastHide ? c.lastHide.replace(/ · (\d{4}-[^ ]+)$/, (_, t) => ' · ' + ago(t)) : '—', 'sync'],
    ['Lançamentos', String(state.entries.length), 'data'],
    ['Contas fixas', String(state.recurring.length), 'data'],
    ['Movimentos de conta', String(state.tx.length), 'data'],
    ['Compras de cartão importadas', String(state.cardTx.length), 'data'],
    ...(hasAccounts() ? state.accounts.map(a => ['Saldo · ' + a.name, money(accBal(a)), 'bal']) : [['Saldo', money(profBal()), 'bal']]),
    ['Saldo total', money(totalBalance()), 'bal'],
  ];
  return rows;
}
// Resumo do diagnóstico em uma frase (só leitura: compara o que já foi consultado)
function diagVerdict(c, remote) {
  if (sy.err) return ['err', 'Erro na sincronização', sy.err];
  if (c && c.skew != null && Math.abs(c.skew) > 120000) return ['err', 'Relógio deste aparelho fora da hora', 'Relógio ' + clockLine(c.skew) + '. Com o relógio errado, a junção com o outro aparelho pode escolher a versão errada.'];
  if (remote === undefined) return ['wait', 'Conferindo com a nuvem…', 'Isso leva alguns segundos.'];
  if (remote && remote.err) return ['err', 'Não foi possível consultar a nuvem', 'Confira a internet e toque em Sincronizar agora.'];
  if (remote === null) return ['wait', 'Ainda não há dados na nuvem', 'Toque em Sincronizar agora para enviar os dados deste aparelho.'];
  if (isDirty(c)) return ['wait', 'Alterações aguardando envio', 'Elas sobem sozinhas em instantes, ou toque em Sincronizar agora.'];
  if (Number(remote.rev) === Number(c.rev || 0)) return ['ok', 'Este aparelho está igual à nuvem', 'Compare a impressão digital com o outro aparelho: se for igual, os dados são idênticos.'];
  return ['wait', 'Nuvem com uma versão diferente', 'Toque em Sincronizar agora para buscar a versão mais recente.'];
}
function paintDiag(c, remote, print) {
  const box = $('#diag-box'); if (!box) return;
  const rows = diagRows(c, remote, print), v = diagVerdict(c, remote);
  const grp = (title, key) => { const list = rows.filter(r => r[2] === key); return list.length ? `<div class="section-title">${title}</div><div class="card diag-card">${list.map(([k, val]) => `<div class="diag-row"><span class="k">${esc(k)}</span><span class="v">${esc(val)}</span></div>`).join('')}</div>` : ''; };
  box.innerHTML = `<div class="diag-verdict ${v[0]}"><span class="sync-ic ${v[0]}">${ic('cloud')}</span><span class="grow"><span class="t">${esc(v[1])}</span><span class="s">${esc(v[2])}</span></span></div>
    ${grp('Sincronização', 'sync')}${grp('Este aparelho', 'dev')}${grp('Dados guardados', 'data')}${grp('Saldos', 'bal')}`;
  box.dataset.txt = rows.map(([k, val]) => `${k}: ${val}`).join('\n');
}
async function sheetDiag() {
  const c = syncCfg();
  if (!c || !c.uid) return toast('Entre na conta para sincronizar');
  openSheet(`${sheetHead('Diagnóstico da sincronização')}
    <div id="diag-box"></div>
    <p class="note">Abra esta tela no Mac e no iPhone: com <b>Rev</b>, <b>Impressão digital</b> e <b>saldos</b> iguais, os dois aparelhos estão com exatamente os mesmos dados.</p>
    <div class="btns"><button class="btn outline" data-action="sync-copy">Copiar</button><button class="btn primary" data-action="sync-now">Sincronizar agora</button></div>`);
  paintDiag(c, undefined, null);
  return refreshDiag(c);
}
// Reconsulta e repinta só o conteúdo (a folha continua aberta, na mesma posição de rolagem)
async function refreshDiag(c) {
  const print = await dataPrint(); paintDiag(syncCfg() || c, undefined, print);
  let remote; try { remote = await pullRemote(c, Infinity); } catch (e) { remote = { err: e.message }; }
  paintDiag(syncCfg() || c, remote, print);
}
// Projeto Firebase do app. Esta configuração é pública por natureza (identifica o projeto);
// a proteção vem das regras (cada conta só acessa a própria pasta) e da criptografia com a sua senha.
const DEFAULT_FB = { apiKey: 'AIzaSyBrtyaYUwxQO3R68x7bwpu7ljJ91zPaDpI', projectId: 'planner-sync-f5219' };
document.addEventListener('click', e => {
  const a = e.target.closest('[data-action^="sync-"]'); if (!a) return;
  e.stopImmediatePropagation();
  const act = a.dataset.action;
  if (act === 'sync-setup' || act === 'sync-relogin') { if (act === 'sync-relogin') { const c = syncCfg(); if (c) { c.uid = null; saveSyncCfg(c); } } showLogin(() => { render(); }); }
  else if (act === 'sync-now') {
    if (!$('#diag-box')) { syncNow('manual'); return; }
    a.disabled = true;
    syncNow('manual').then(() => { const c = syncCfg(); if ($('#diag-box') && c && c.uid) return refreshDiag(c); }).finally(() => { a.disabled = false; });
  }
  else if (act === 'sync-diag') sheetDiag();
  else if (act === 'sync-copy') { const t = ($('#diag-box') || {}).dataset?.txt || ''; navigator.clipboard && navigator.clipboard.writeText(t).then(() => toast('Diagnóstico copiado'), () => toast('Não deu para copiar')); }
  else if (act === 'sync-off' && confirm('Desligar a sincronização neste aparelho? Os dados continuam aqui e na nuvem.')) { saveSyncCfg(null); render(); toast('Sincronização desligada'); }
}, true);

// Menu: encaixa a seção logo depois de Segurança
const _render2 = render;
render = function () {
  if (ui.gate) return; // tela de login/criação de PIN aberta
  ui.renderPending = false;
  _render2();
  paintInd();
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
    <div class="lock-user"><div class="avatar">${state.profile.photo && PHOTO_RE.test(state.profile.photo) ? `<span class="avatar" style="background-image:url(${state.profile.photo})"></span>` : ic('user')}</div><div><div class="lock-name">${lg.step === 'gpass' ? 'Quase lá' : 'Bem-vindo'}</div><div class="lock-sub">${lg.step === 'gpass' ? esc(lg.g.email) : 'Seu planner financeiro no Mac e no iPhone'}</div></div></div></div>`;
  if (lg.step === 'gpass') return top + `<form class="lock-mid" data-loginform="gpass">
      <div class="login-alert" id="login-alert" hidden></div>
      <h2>Senha do planner</h2>
      <p>Ela criptografa os seus dados. Use a <b>mesma senha em todos os aparelhos</b>. Primeira vez? Crie uma agora e anote: ela não pode ser recuperada.</p>
      ${field('Senha do planner (mínimo 8 caracteres)', `<input name="pass" type="password" minlength="8" autocomplete="current-password" required>`)}
      <button class="btn primary">Continuar</button>
      <button type="button" class="btn ghost" data-login="back">Voltar</button>
      <div class="msg" id="login-msg"></div></form>`;
  const up = lg.mode === 'up';
  return top + `<form class="lock-mid" data-loginform="${up ? 'signup' : 'email'}">
      <div class="login-alert" id="login-alert" hidden></div>
      <div class="seg"><button type="button" class="${up ? '' : 'on'}" data-login="mode-in">Entrar</button><button type="button" class="${up ? 'on' : ''}" data-login="mode-up">Criar conta</button></div>
      <p>${up ? 'Primeira vez? Crie a conta uma vez só e use a mesma no Mac e no iPhone.' : 'Use a mesma conta no Mac e no iPhone para ver tudo igual nos dois.'}</p>
      <button type="button" class="btn google" data-login="google">${ic('google')} ${lg.alert ? 'Tentar de novo com Google' : 'Continuar com Google'}</button>
      <button type="button" class="btn ghost" id="login-cancel" data-login="cancel" hidden>Cancelar</button>
      <div class="or">ou com e-mail</div>
      ${field('E-mail', `<input name="email" type="email" autocomplete="username" required>`)}
      ${field('Senha do planner (mínimo 8 caracteres)', `<input name="pass" type="password" minlength="8" autocomplete="${up ? 'new-password' : 'current-password'}" required>`)}
      ${up ? field('Repita a senha', `<input name="pass2" type="password" minlength="8" autocomplete="new-password" required>`) + '<p class="login-hint"><b>Anote a senha:</b> ela criptografa seus dados e não pode ser recuperada.</p>' : ''}
      <button class="btn primary">${up ? 'Criar conta' : 'Entrar com e-mail'}</button>
      <div class="msg" id="login-msg"></div>
      <details class="login-log"><summary>Diagnóstico do login</summary><pre id="login-log">${esc(loginLogText())}</pre><p class="login-hint">O e-mail da conta aparece mascarado (ex.: ar•••@gmail.com). Envie só para quem está ajudando você.</p><button type="button" class="btn ghost mt-2" data-login="copylog">Copiar diagnóstico</button></details></form>`;
}
function showLogin(onOk) {
  ui.gate = true; lg.onOk = onOk; lg.step = 'start'; lg.g = null; lg.alert = null;
  try { const g = JSON.parse(sessionStorage.getItem(GPASS_KEY)); if (g && g.uid && g.refresh) { lg.g = g; lg.step = 'gpass'; logLogin('retomando "Quase lá" de ' + g.email); } } catch {}
  $('#view').innerHTML = ''; closeSheet(); // só a tela: os dados deste aparelho continuam intactos
  let el = $('#login');
  if (!el) { el = document.createElement('div'); el.id = 'login'; el.className = 'lock login'; document.body.appendChild(el); }
  el.innerHTML = loginHtml();
  fbCompat().catch(() => {}); // pré-carrega o SDK: no toque o popup abre na hora
}
const paintLogin = () => { const el = $('#login'); if (!el) return; el.innerHTML = loginHtml(); if (lg.alert) loginAlert(lg.alert.msg, lg.alert.code); };
const loginMsg = (m, bad) => { const el = $('#login-msg'); if (el) el.innerHTML = bad ? `<span class="neg">${esc(m)}</span>` : esc(m); };
function loginDone(remote) {
  sessionStorage.removeItem(GPASS_KEY); localStorage.removeItem(REDIR_KEY); logLogin('login concluído');
  if (GAUTH.auth) GAUTH.auth.signOut().catch(() => {}); // a sessão fica com o app (tokens próprios), não com o SDK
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
    state = hasLocal ? mergeStates(state, remote.data) : migrateState(Object.assign(blank(), remote.data), 1);
    localStorage.setItem(STORE, JSON.stringify(state)); sy.applying = false;
    c.rev = remote.rev; c.metaTime = remote.time; c.sentSeq = curSeq(); saveSyncCfg(c);
    if (hasLocal || !remote.app) bumpSeq(); // junta o que já havia aqui / converte a nuvem para o formato novo
  } else {
    const n = state.entries.length + state.recurring.length + state.cards.length;
    if (!confirm(`A conta ${c.email} ainda não tem nenhum dado na nuvem.\n\nSe você já usa o planner em outro aparelho, toque em Cancelar: provavelmente entrou com outra conta.\n\nOK = começar esta conta com os dados deste aparelho (${n} itens).`)) {
      saveSyncCfg(null);
      throw Object.assign(new Error('Login cancelado: nada foi enviado e os dados deste aparelho continuam aqui.'), { code: 'planner/conta-vazia' });
    }
    c.sentSeq = curSeq(); saveSyncCfg(c); bumpSeq();
  }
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
  return connectAccount({ ...fb, email, encKey, uid: a.uid, idToken: a.idToken, refresh: a.refresh, exp: a.exp, rev: 0, device: deviceName(), via: 'email' });
}
function loadScript(src) {
  return new Promise((ok, err) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const s = document.createElement('script'); s.src = src; const f = src.split('/').pop(); if (FB_SRI[f]) s.integrity = FB_SRI[f]; s.onload = ok; s.onerror = () => err(new Error('Sem internet para carregar o login do Google.')); document.head.appendChild(s); });
}
// ---------- Login com Google ----------
// Regras para funcionar no iPhone (Safari e app instalado):
//  - o SDK é pré-carregado quando a tela de login aparece; no toque, o popup é aberto NA HORA (sem nenhum await
//    antes), senão o iOS considera que a janela não veio do gesto e o retorno nunca chega;
//  - no app instalado (tela cheia) o popup não volta: vai direto por redirecionamento;
//  - o domínio de autenticação é o próprio endereço do app quando ele roda no Firebase Hosting
//    (planner-sync-f5219.web.app): mesmo site, sem armazenamento particionado pelo Safari;
//  - tempo limite de 25 s e botão Cancelar: a tela nunca fica parada em "Abrindo o Google…".
const GAUTH = { auth: null, loading: null };
const authHost = () => /\.(web\.app|firebaseapp\.com)$/.test(location.hostname) ? location.host : DEFAULT_FB.projectId + '.firebaseapp.com';
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// O diagnóstico do login fica no localStorage (sobrevive a fechar o app e a um loop de login), últimas 60 linhas
const GPASS_KEY = 'planner.gpass', LGLOG_KEY = 'planner.loginlog', REDIR_KEY = 'planner.gredirect';
function logLogin(m) {
  const l = (() => { try { return JSON.parse(localStorage.getItem(LGLOG_KEY)) || []; } catch { return []; } })();
  const d = new Date();
  l.push(`${d.toLocaleDateString('pt-BR').slice(0, 5)} ${d.toLocaleTimeString('pt-BR')} ${m}`); while (l.length > 60) l.shift();
  localStorage.setItem(LGLOG_KEY, JSON.stringify(l));
  const el = $('#login-log'); if (el) el.textContent = maskEmails(l.join('\n'));
}
// E-mail mascarado no que aparece e no que é copiado (ex.: ar•••@gmail.com); o registro local fica igual
const maskEmails = s => s.replace(/([A-Za-z0-9._%+-]{1,2})[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+)/g, '$1•••@$2');
const loginLogText = () => { try { return maskEmails((JSON.parse(localStorage.getItem(LGLOG_KEY)) || []).join('\n')); } catch { return ''; } };
function fbCompat() {
  if (GAUTH.auth) return Promise.resolve(GAUTH.auth);
  return GAUTH.loading ||= (async () => {
    logLogin('carregando o SDK do Google…');
    await loadScript(FB_SDK + 'firebase-app-compat.js'); await loadScript(FB_SDK + 'firebase-auth-compat.js');
    if (!firebase.apps.length) firebase.initializeApp({ apiKey: DEFAULT_FB.apiKey, authDomain: authHost(), projectId: DEFAULT_FB.projectId });
    const auth = firebase.auth();
    // SESSION: a sessão do Google sobrevive a um recarregamento da aba na volta do popup/redirect (some ao fechar o app)
    await auth.setPersistence(firebase.auth.Auth.Persistence.SESSION);
    auth.onAuthStateChanged(u => { if (u && $('#login') && lg.step === 'start') { logLogin('sessão do Google encontrada: ' + (u.email || '')); googleUser(u); } });
    GAUTH.auth = auth;
    logLogin(`SDK pronto · domínio ${authHost()} · ${isStandalone() ? 'app instalado' : 'navegador'}`);
    return auth;
  })().catch(e => { GAUTH.loading = null; logLogin('falha ao carregar o SDK: ' + (e.code || e.message)); throw e; });
}
const googleProvider = () => { const p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); return p; };
function setGoogleBusy(on) {
  lg.busy = on;
  const b = $('#login [data-login="google"]'); if (b) b.disabled = on;
  const c = $('#login-cancel'); if (c) c.hidden = !on;
}
function googleRedirect(auth) {
  logLogin(`indo para o Google por redirecionamento (domínio ${authHost()})`);
  localStorage.setItem(REDIR_KEY, String(Date.now())); // na volta: se não vier conta nenhuma, avisa (não volta mudo)
  setGoogleBusy(true); loginMsg('Indo para o Google…');
  lg.cancel = () => { localStorage.removeItem(REDIR_KEY); setGoogleBusy(false); loginMsg(''); loginAlert('Login com Google cancelado. Nada foi alterado.', 'planner/cancelado'); };
  return auth.signInWithRedirect(googleProvider()).catch(e => { localStorage.removeItem(REDIR_KEY); lg.cancel = null; loginFail(e); });
}
// Chamado direto do toque: nada de await antes do signInWithPopup
function startGoogle() {
  loginAlert(null);
  const auth = GAUTH.auth;
  if (!auth) { // SDK ainda chegando (primeiro acesso, internet lenta): não dá para abrir no gesto
    loginMsg('Preparando o login do Google… toque de novo em instantes.');
    fbCompat().then(() => loginMsg('Pronto: toque em Continuar com Google.'), loginFail);
    return;
  }
  if (isStandalone()) return googleRedirect(auth);
  logLogin('abrindo a janela do Google');
  const popup = auth.signInWithPopup(googleProvider());
  setGoogleBusy(true); loginMsg('Abrindo o Google…');
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('O Google não respondeu. Toque em Tentar de novo ou abra o app no Safari.'), { code: 'planner/tempo-esgotado' })), 25000); });
  const cancel = new Promise((_, rej) => { lg.cancel = () => rej(Object.assign(new Error('Login com Google cancelado. Nada foi alterado.'), { code: 'planner/cancelado' })); });
  Promise.race([popup, timeout, cancel])
    .then(res => { logLogin('Google respondeu: ' + (res.user && res.user.email)); return googleUser(res.user); })
    .catch(e => {
      if (/popup-blocked|operation-not-supported|web-storage-unsupported/.test(e.code || '')) { logLogin('popup indisponível (' + e.code + ')'); return googleRedirect(auth); }
      loginFail(e);
    })
    .finally(() => { clearTimeout(timer); lg.cancel = null; setGoogleBusy(false); });
}
function loginFail(e) {
  console.error(e);
  logLogin('erro: ' + (e.code || '') + ' ' + (e.message || e));
  loginMsg('');
  loginAlert(authErr(e), e.code || '');
  setGoogleBusy(false);
}
// Erro fica numa caixa fixa no topo do formulário (com o código), até a próxima tentativa
function loginAlert(msg, code) {
  lg.alert = msg ? { msg, code } : null;
  const el = $('#login-alert'); if (!el) return;
  el.hidden = !msg;
  el.innerHTML = msg ? `<b>Não deu para entrar.</b> ${esc(msg)}${code ? `<div class="code">código: ${esc(code)}</div>` : ''}` : '';
}
async function googleUser(u) {
  if (lg.step === 'gpass' && lg.g && lg.g.uid === u.uid) return;
  const tok = await u.getIdTokenResult();
  lg.g = { email: (u.email || '').toLowerCase(), uid: u.uid, idToken: tok.token, refresh: u.refreshToken, exp: new Date(tok.expirationTime).getTime() - 60000 };
  sessionStorage.setItem(GPASS_KEY, JSON.stringify(lg.g)); // recarregou na volta do Google? retoma no "Quase lá"
  logLogin('conta Google confirmada: ' + lg.g.email);
  lg.step = 'gpass'; loginAlert(null); paintLogin();
}
async function loginGooglePass(pass) {
  const g = lg.g, { encKey } = await deriveSecrets(g.email, pass);
  return connectAccount({ ...DEFAULT_FB, email: g.email, encKey, uid: g.uid, idToken: g.idToken, refresh: g.refresh, exp: g.exp, rev: 0, device: deviceName(), via: 'google' });
}
const authErr = e => {
  const c = e.code || e.message || '';
  return /popup-closed|cancelled-popup|user-cancelled/.test(c) ? 'Você fechou a janela do Google antes de terminar. Nada foi alterado.'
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
  catch (err) { loginFail(err); btn.disabled = false; }
}, true);
document.addEventListener('click', e => {
  const b = e.target.closest('[data-login]'); if (!b) return;
  e.stopImmediatePropagation();
  if (b.dataset.login === 'back') { lg.step = 'start'; lg.g = null; sessionStorage.removeItem(GPASS_KEY); if (GAUTH.auth) GAUTH.auth.signOut().catch(() => {}); return paintLogin(); }
  if (b.dataset.login === 'mode-in' || b.dataset.login === 'mode-up') { lg.mode = b.dataset.login === 'mode-up' ? 'up' : 'in'; return paintLogin(); }
  if (b.dataset.login === 'cancel') { logLogin('cancelado pelo usuário'); return lg.cancel && lg.cancel(); }
  if (b.dataset.login === 'copylog') { const t = `Planner ${APP_VERSION} · ${location.host} · ${isStandalone() ? 'app instalado' : 'navegador'} · ${navigator.userAgent}\n` + loginLogText(); return navigator.clipboard ? navigator.clipboard.writeText(t).then(() => toast('Diagnóstico copiado'), () => toast('Não deu para copiar: segure o texto e copie')) : null; }
  if (b.dataset.login === 'google') startGoogle(); // síncrono: o popup sai dentro do toque
}, true);
// Na abertura, sem conta conectada: sempre confere se está voltando de um redirecionamento do Google
// (sem depender de marcador), e pré-carrega o SDK para o toque abrir o popup na hora.
function checkRedirectReturn() {
  const c = syncCfg(); if (c && c.uid) return;
  const mark = +localStorage.getItem(REDIR_KEY) || 0, fresh = mark && Date.now() - mark < 15 * 60e3;
  if (mark) logLogin(`abriu com marca de redirecionamento de ${Math.round((Date.now() - mark) / 1000)} s atrás`);
  const empty = why => {
    localStorage.removeItem(REDIR_KEY);
    if (!fresh) return;
    logLogin('retorno do Google veio vazio (' + why + ') · domínio ' + authHost() + ' · ' + (isStandalone() ? 'app instalado' : 'navegador'));
    // No endereço novo o retorno vazio é, na prática, o Cancelar dentro da folha do Google
    if (/\.(web\.app|firebaseapp\.com)$/.test(location.hostname)) return loginAlert('Login com Google cancelado. Nada foi alterado. Se você não cancelou, toque em "Diagnóstico do login" para copiar os detalhes.', 'planner/cancelado');
    loginAlert('O Google voltou sem confirmar a conta. No app instalado pelo endereço antigo isso é esperado: use o app do endereço planner-sync-f5219.web.app. Toque em "Diagnóstico do login" para copiar os detalhes.', 'planner/retorno-vazio');
  };
  fbCompat().then(auth => auth.getRedirectResult().then(r => {
    setGoogleBusy(false); loginMsg('');
    if (r && r.user) { localStorage.removeItem(REDIR_KEY); logLogin('voltou do redirecionamento: ' + r.user.email); if ($('#login')) return googleUser(r.user); return; }
    if (auth.currentUser) { localStorage.removeItem(REDIR_KEY); logLogin('sessão do Google já ativa: ' + auth.currentUser.email); if ($('#login')) return googleUser(auth.currentUser); return; }
    empty('sem resultado');
  })).catch(e => {
    setGoogleBusy(false); loginMsg('');
    if (/no-auth-event|null-user/.test(e.code || '')) return empty(e.code);
    localStorage.removeItem(REDIR_KEY); loginFail(e);
  });
}
// Na abertura, sem conta conectada: sempre confere se está voltando do Google (com ou sem marca)
document.addEventListener('DOMContentLoaded', checkRedirectReturn);
// iOS às vezes devolve a página do cache de navegação (sem recarregar): limpa "Indo para o Google…" e confere de novo
window.addEventListener('pageshow', e => { if (e.persisted && $('#login')) { setGoogleBusy(false); loginMsg(''); checkRedirectReturn(); } });

// ================= Backup em arquivo (criptografado) =================
// O arquivo vai criptografado com a mesma chave da sincronização (PBKDF2 da senha do planner + e-mail):
// para abrir, basta a senha do planner. Backups antigos (JSON aberto) continuam podendo ser restaurados.
// Sem conta conectada (item 13): pede uma senha só para este arquivo, na hora, e criptografa com ela.
const LOCAL_BACKUP = 'backup-local';
function ask68(title, html, buttons) { // folha com escolha explícita; fechar pelo X = não decidir
  return new Promise(ok => {
    openSheet(`${sheetHead(title)}${html}${buttons.map(([v, label, cls]) => `<button type="button" class="btn ${cls || 'outline'} block mt-2" data-ask68="${v}">${label}</button>`).join('')}`);
    for (const b of document.querySelectorAll('#sheet-root [data-ask68]')) b.onclick = () => { closeSheet(); ok(b.dataset.ask68); };
  });
}
const NOHELP68 = 'Não consegui preparar o backup com segurança. Feche e abra o app e tente de novo.';
async function exportBackup() {
  if (typeof fqBackupState !== 'function') return toast(NOHELP68); // nunca exporta o estado inteiro
  if (await ask68('Gerar backup', '<p class="sheet-hint">O arquivo guarda os dados do Planner e as propostas que já chegaram à Caixa. A chave para abrir novas mensagens do WhatsApp fica na sincronização protegida. Se trocar de aparelho, sincronize antes de restaurar.</p>',
    [['go', 'Entendi, gerar arquivo', 'primary'], ['', 'Cancelar']]) !== 'go') return;
  const c = syncCfg();
  let email, key;
  if (c && c.encKey && c.email) { email = c.email; key = c.encKey; }
  else {
    const pass = await askNewBackupPass(); if (!pass) return;
    toast('Criptografando…');
    email = LOCAL_BACKUP; key = (await deriveSecrets(LOCAL_BACKUP, pass)).encKey;
  }
  const data = await encryptState(fqBackupState(state), key);
  download(`planner-backup-${todayStr()}.planner.json`, JSON.stringify({ format: 'planner-backup', v: 1, email, at: new Date().toISOString(), data }), 'application/json');
  toast('Backup criptografado gerado');
}
function askNewBackupPass() {
  return new Promise(ok => {
    openSheet(`${sheetHead('Senha do backup')}<form data-backuppass="1">
      <p class="sheet-hint">Você não está conectado a uma conta, então o backup vai protegido por uma senha <b>só deste arquivo</b>. Anote: sem ela o backup não abre.</p>
      ${field('Senha (mínimo 8 caracteres)', '<input name="pass" type="password" minlength="8" autocomplete="new-password" required>')}
      ${field('Repita a senha', '<input name="pass2" type="password" minlength="8" autocomplete="new-password" required>')}
      <div class="btns"><button class="btn primary">Gerar backup</button></div></form>`);
    const f = $('#sheet-root form');
    f.addEventListener('submit', e => { e.preventDefault(); e.stopImmediatePropagation(); const d = Object.fromEntries(new FormData(f)); if (d.pass !== d.pass2) return alert('As duas senhas não são iguais.'); closeSheet(); ok(d.pass); }, true);
  });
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
  arr('accounts', (x, w) => { num(x, 'balance', w, 1); num(x, 'base', w, 1); num(x, 'baseAt', w, 1); });
  arr('tx', (x, w) => { num(x, 'amount', w); date(x, 'date', w); });
  arr('cardTx', (x, w) => { num(x, 'amount', w); date(x, 'date', w); if (!isYm(x.ym)) bad(w + '.ym'); });
  for (const k of ['paid', 'paidAdj', 'overrides', 'invoices', 'skipInv', 'rideWho', 'rideCfg', 'catMemory', 'tomb']) if (d[k] != null) { if (!isObj(d[k])) bad(k); out[k] = d[k]; }
  for (const v of Object.values(out.overrides)) if (!finite(v)) bad('overrides');
  if (d.profile != null) {
    if (!isObj(d.profile)) bad('profile');
    out.profile = { name: String(d.profile.name || ''), fullName: String(d.profile.fullName || '') };
    for (const f of ['balance', 'base', 'baseAt']) if (finite(d.profile[f])) out.profile[f] = d.profile[f];
    if (d.profile.photo) { if (!PHOTO_RE.test(d.profile.photo)) bad('profile.photo'); out.profile.photo = d.profile.photo; }
  }
  out.hidden = !!d.hidden;
  out.v = finite(d.v) ? d.v : 2; if (out.v < 3) delete out.profile.base;
  return migrateState(out);
}
function askBackupPass(email) {
  return new Promise(ok => {
    openSheet(`${sheetHead('Senha do planner')}<form data-backuppass="1">
      <p class="sheet-hint">${email === LOCAL_BACKUP ? 'Este backup foi gerado sem conta conectada. Digite a senha que você criou ao gerá-lo.' : `Este backup foi criptografado pela conta <b>${esc(email)}</b>. Digite a senha do planner dessa conta.`}</p>
      ${field(email === LOCAL_BACKUP ? 'Senha do backup' : 'Senha do planner', '<input name="pass" type="password" minlength="8" autocomplete="current-password" required>')}
      <div class="btns"><button class="btn primary">Abrir backup</button></div></form>`);
    const f = $('#sheet-root form');
    f.addEventListener('submit', e => { e.preventDefault(); e.stopImmediatePropagation(); ok(new FormData(f).get('pass')); }, true);
  });
}
async function restore68(next) {
  const c = syncCfg(), online = !!(c && c.uid);
  const pick = await ask68('Restaurar backup', `<p class="sheet-hint">A restauração substitui os dados deste aparelho e pode substituir a cópia sincronizada. As propostas do arquivo voltam à Caixa. Mensagens que ainda estão na fila precisam da configuração anterior.</p>
    <p class="note">No arquivo: ${next.entries.length} lançamentos, ${next.cards.length} cartões, ${next.tx.length} movimentos de conta.</p>
    <p class="note">${fqKeys().length ? 'A configuração do WhatsApp deste aparelho será mantida.' : online ? 'Primeiro o Planner lê a cópia sincronizada, para recuperar a configuração do WhatsApp.' : 'Sem a sincronização anterior, você terá de reativar o WhatsApp. As mensagens antigas que ainda não chegaram à Caixa não poderão ser abertas com a nova configuração.'}</p>`,
    [['go', online ? 'Sincronizar e restaurar' : 'Restaurar só com o arquivo', 'primary'], ['', 'Cancelar']]);
  if (pick !== 'go') return;
  if (online) { // lê a nuvem antes de qualquer substituição
    const wait = async () => { for (let i = 0; i < 80 && sy.busy; i++) await new Promise(r => setTimeout(r, 250)); };
    await wait(); if (!c.expired && navigator.onLine) await syncNow('restaurar'); await wait();
    if (c.expired || !navigator.onLine || sy.busy || sy.err) return alert('Não deu para ler a cópia sincronizada agora. Nada foi substituído. Entre na conta, confira a internet e tente de novo.');
  }
  replaceState(fqKeepKeys(next)); if (syncCfg()) { localStorage.setItem(FORCE_KEY, '1'); bumpSeq(); scheduleSync(300); } render(); toast('Backup restaurado');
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
      if (typeof fqBackupState !== 'function' || typeof fqKeepKeys !== 'function') throw new Error(NOHELP68);
      const next = fqBackupState(validateBackup(data)); // chave vinda de arquivo nunca entra
      closeSheet();
      await restore68(next);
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
  if (isDirty(c)) { await syncNow('logout'); if (isDirty(syncCfg()) && !confirm('Algumas alterações ainda não foram enviadas (sem internet?). Sair mesmo assim e perdê-las?')) return; }
  localStorage.removeItem(STORE); localStorage.removeItem(SEQ_KEY); localStorage.removeItem(FORCE_KEY); saveSyncCfg(null); saveLockCfg(null);
  location.reload();
}, true);
