(function () {
  'use strict';

  const SUPABASE_URL = 'https://gytxwjlicawlfdehszil.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_w7pTF5fWOfc7zGlQS5c61Q_x6IFM0Ir';
  const SYNC_KEY_LOCAL = 'guitar-tabs-sync-key';
  const TABS_KEY = 'guitar-tabs';

  // ── Key management ────────────────────────────────────────────────────────

  function getOrCreateKey() {
    let k = localStorage.getItem(SYNC_KEY_LOCAL);
    if (!k) {
      k = crypto.randomUUID();
      localStorage.setItem(SYNC_KEY_LOCAL, k);
    }
    return k;
  }

  function adoptKey(k) {
    localStorage.setItem(SYNC_KEY_LOCAL, k);
  }

  // ── Supabase REST ─────────────────────────────────────────────────────────

  async function apiFetch(path, opts = {}) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      ...opts,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        ...(opts.headers || {}),
      },
    });
    if (!res.ok) throw new Error(`${res.status}`);
    return res.status === 204 ? null : res.json();
  }

  async function fetchRemote(syncKey) {
    const rows = await apiFetch(
      `user_data?sync_key=eq.${encodeURIComponent(syncKey)}&select=tabs,updated_at`
    );
    return rows && rows[0] ? rows[0] : null;
  }

  async function pushRemote(syncKey, tabs) {
    await apiFetch('user_data', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify({ sync_key: syncKey, tabs, updated_at: new Date().toISOString() }),
    });
  }

  // ── Merge ─────────────────────────────────────────────────────────────────

  function mergeTabs(local, remote) {
    const map = new Map();
    for (const t of [...remote, ...local]) {
      // local wins on same id (more recent action on this device)
      if (!map.has(t.id)) map.set(t.id, t);
    }
    return [...map.values()].sort((a, b) =>
      (b.addedAt || '') > (a.addedAt || '') ? 1 : -1
    );
  }

  // ── Status ────────────────────────────────────────────────────────────────

  let status = 'idle'; // idle | syncing | ok | error
  let lastSyncTime = null;

  function setStatus(s) {
    status = s;
    if (s === 'ok') lastSyncTime = new Date();
    renderStatusUI();
  }

  // ── Core sync ─────────────────────────────────────────────────────────────

  let syncing = false;

  async function sync() {
    if (syncing) return;
    syncing = true;
    setStatus('syncing');
    try {
      const syncKey = getOrCreateKey();
      const local = loadTabs();
      const remote = await fetchRemote(syncKey);

      const merged = remote ? mergeTabs(local, remote.tabs || []) : local;

      // Update local if remote had new data
      if (JSON.stringify(merged) !== JSON.stringify(local)) {
        localStorage.setItem(TABS_KEY, JSON.stringify(merged));
        updateNavCount();
        window.dispatchEvent(new CustomEvent('sync-updated'));
      }

      await pushRemote(syncKey, merged);
      setStatus('ok');
    } catch (e) {
      console.warn('[sync]', e.message);
      setStatus('error');
    } finally {
      syncing = false;
    }
  }

  let pushTimer;
  function scheduleSync() {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(sync, 1200);
  }

  window.scheduleSync = scheduleSync;

  // ── Dialog ────────────────────────────────────────────────────────────────

  function xIcon() {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`;
  }

  let dialog;

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.className = 'sync-dialog';
    dialog.innerHTML = `
      <div class="sync-dialog-inner">
        <div class="sync-dialog-header">
          <h2 class="sync-dialog-title">סנכרון מכשירים</h2>
          <button type="button" class="icon-btn sync-close-btn" aria-label="סגירה">
            <span class="icon">${xIcon()}</span>
          </button>
        </div>

        <p class="sync-desc">הזן את הקוד הזה בכל מכשיר נוסף כדי לסנכרן את הטאבים שלך.</p>

        <div class="sync-key-box">
          <code class="sync-key-code" id="dlg-key"></code>
          <button type="button" class="btn btn-ghost btn-sm" id="dlg-copy">העתקה</button>
        </div>

        <div class="sync-status-line" id="dlg-status"></div>

        <hr class="sync-hr">

        <p class="sync-connect-label">יש לך קוד ממכשיר אחר?</p>
        <div class="sync-connect-row">
          <input type="text" class="sync-key-input" id="dlg-input"
            placeholder="הזן קוד…" spellcheck="false" autocomplete="off" dir="ltr">
          <button type="button" class="btn btn-primary btn-sm" id="dlg-connect">התחבר</button>
        </div>
        <p class="sync-msg" id="dlg-msg" hidden></p>
      </div>
    `;
    document.body.appendChild(dialog);

    dialog.querySelector('.sync-close-btn').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

    dialog.querySelector('#dlg-copy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(getOrCreateKey());
        const btn = dialog.querySelector('#dlg-copy');
        btn.textContent = 'הועתק ✓';
        setTimeout(() => { btn.textContent = 'העתקה'; }, 2000);
      } catch {}
    });

    dialog.querySelector('#dlg-connect').addEventListener('click', async () => {
      const input = dialog.querySelector('#dlg-input');
      const msg = dialog.querySelector('#dlg-msg');
      const key = input.value.trim().toLowerCase();

      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key)) {
        showMsg(msg, 'קוד לא תקין. בדוק ונסה שוב.', 'error');
        return;
      }

      const btn = dialog.querySelector('#dlg-connect');
      btn.disabled = true;
      showMsg(msg, 'מתחבר…', '');

      try {
        const remote = await fetchRemote(key);
        if (!remote) {
          showMsg(msg, 'לא נמצאו נתונים עבור הקוד הזה.', 'error');
          return;
        }
        adoptKey(key);
        const merged = mergeTabs(loadTabs(), remote.tabs || []);
        localStorage.setItem(TABS_KEY, JSON.stringify(merged));
        await pushRemote(key, merged);
        updateNavCount();
        window.dispatchEvent(new CustomEvent('sync-updated'));
        dialog.querySelector('#dlg-key').textContent = key;
        input.value = '';
        showMsg(msg, `מחובר! ${merged.length} שירים נטענו.`, 'ok');
        setStatus('ok');
      } catch {
        showMsg(msg, 'שגיאת חיבור. נסה שוב.', 'error');
      } finally {
        btn.disabled = false;
      }
    });

    return dialog;
  }

  function showMsg(el, text, type) {
    el.textContent = text;
    el.className = `sync-msg ${type}`;
    el.hidden = false;
  }

  function openDialog() {
    const d = ensureDialog();
    d.querySelector('#dlg-key').textContent = getOrCreateKey();
    renderStatusUI();
    d.showModal();
  }

  // ── Topbar button ─────────────────────────────────────────────────────────

  function buildBtn() {
    const btn = document.createElement('button');
    btn.id = 'sync-btn';
    btn.type = 'button';
    btn.className = 'icon-btn';
    btn.setAttribute('aria-label', 'סנכרון');
    btn.title = 'סנכרון מכשירים';
    btn.innerHTML = `<span class="icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
      <path d="M3 3v5h5"/>
      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/>
      <path d="M16 16h5v5"/>
    </svg></span>`;
    btn.addEventListener('click', openDialog);
    return btn;
  }

  function renderStatusUI() {
    const btn = document.getElementById('sync-btn');
    if (btn) {
      btn.classList.toggle('sync-ok', status === 'ok');
      btn.classList.toggle('sync-error', status === 'error');
      btn.classList.toggle('sync-spinning', status === 'syncing');
      const label = { ok: 'סנכרון: מסונכרן', error: 'סנכרון: שגיאה — הקש לפרטים', syncing: 'סנכרון: מסנכרן…' }[status] || 'סנכרון בין מכשירים';
      btn.setAttribute('aria-label', label);
      btn.title = label;
    }

    const line = dialog && dialog.querySelector('#dlg-status');
    if (line) {
      if (status === 'ok' && lastSyncTime) {
        line.textContent = `מסונכרן · ${lastSyncTime.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}`;
        line.className = 'sync-status-line ok';
      } else if (status === 'error') {
        line.textContent = 'שגיאת סנכרון. בדוק חיבור אינטרנט.';
        line.className = 'sync-status-line error';
      } else if (status === 'syncing') {
        line.textContent = 'מסנכרן…';
        line.className = 'sync-status-line';
      } else {
        line.textContent = '';
      }
    }
  }

  // ── Init ──────────────────────────────────────────────────────────────────

  function init() {
    const inner = document.querySelector('.topbar-inner');
    if (inner) inner.appendChild(buildBtn());
    sync();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
