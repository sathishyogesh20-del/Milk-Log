/**
 * storage.js — offline-first persistence for Milk Card.
 * - Mirrors entries & rate history in localStorage so the app works offline.
 * - Queues writes when offline (or if a request fails) and flushes them to
 *   Supabase automatically when back online.
 * - Syncs preferences, monthly payments, and daily notes to Supabase when the
 *   optional v2 tables exist (falls back cleanly to localStorage otherwise).
 */

const PREFS_KEY_PREFIX = 'milkcard_prefs_v1_';
const PAYMENTS_KEY_PREFIX = 'milkcard_payments_v1_';
const NOTES_KEY_PREFIX = 'milkcard_notes_v1_';
const ENTRIES_CACHE_PREFIX = 'milkcard_entries_cache_v1_';
const SETTINGS_CACHE_PREFIX = 'milkcard_settings_cache_v1_';
const QUEUE_KEY_PREFIX = 'milkcard_queue_v1_';

const DEFAULT_PREFS = {
  defaultMorning: 1,
  defaultEvening: 0.5,
  milkmanName: '',
  milkmanPhone: '',
  theme: 'system', // 'system' | 'light' | 'dark'
  reminderEnabled: false,
  reminderTime: '20:00',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
  lastNotifiedDate: ''
};

let cloudMetaSupported = null; // null = unknown, true/false after first probe
let isFlushing = false;

function isMissingTableError(err) {
  if (!err) return false;
  const msg = String(err.message || err.details || '');
  const code = String(err.code || '');
  return code === 'PGRST205' || code === '42P01' || /does not exist|Could not find the table/i.test(msg);
}

function isNetworkError(err) {
  if (!navigator.onLine) return true;
  if (!err) return false;
  const msg = String(err.message || '');
  return /Failed to fetch|NetworkError|Load failed|network|timeout/i.test(msg);
}

const Storage = {

  _profileId() {
    const session = Auth.getSession();
    if (!session) throw new Error('Not signed in');
    return session.id;
  },

  _readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  },

  _writeJSON(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {
      // ignore quota errors
    }
  },

  // ---------- Offline Sync Queue ----------

  getQueue() {
    const session = Auth.getSession();
    if (!session) return [];
    return Storage._readJSON(QUEUE_KEY_PREFIX + session.id, []);
  },

  getPendingCount() {
    return Storage.getQueue().length;
  },

  _setQueue(items) {
    const session = Auth.getSession();
    if (!session) return;
    Storage._writeJSON(QUEUE_KEY_PREFIX + session.id, items);
    window.dispatchEvent(new CustomEvent('milkcard:queue-changed', { detail: { count: items.length } }));
  },

  _enqueue(op) {
    const queue = Storage.getQueue();
    // Deduplicate latest operation on the same target key for compact replay
    const dedupeKey = `${op.type}:${op.key || ''}`;
    const filtered = queue.filter(item => `${item.type}:${item.key || ''}` !== dedupeKey);
    filtered.push({ ...op, queuedAt: Date.now() });
    Storage._setQueue(filtered);
  },

  async flushQueue() {
    if (isFlushing || !navigator.onLine) {
      return { synced: 0, remaining: Storage.getPendingCount() };
    }
    const session = Auth.getSession();
    if (!session) return { synced: 0, remaining: 0 };

    const queue = Storage.getQueue();
    if (!queue.length) return { synced: 0, remaining: 0 };

    isFlushing = true;
    const remaining = [];
    let synced = 0;

    try {
      for (const op of queue) {
        try {
          await Storage._replayOp(op);
          synced++;
        } catch (err) {
          if (isMissingTableError(err)) {
            cloudMetaSupported = false;
            continue; // drop optional cloud-meta op if migration not applied yet
          }
          remaining.push(op);
          if (isNetworkError(err)) {
            // Stop early if we lost connectivity again; keep rest in order
            const idx = queue.indexOf(op);
            remaining.push(...queue.slice(idx + 1));
            break;
          }
        }
      }
      Storage._setQueue(remaining);
      return { synced, remaining: remaining.length };
    } finally {
      isFlushing = false;
    }
  },

  async _replayOp(op) {
    const profileId = Storage._profileId();
    switch (op.type) {
      case 'saveEntry': {
        const { error } = await supabaseClient
          .from('entries')
          .upsert({
            profile_id: profileId,
            entry_date: op.key,
            morning: op.payload.morning,
            evening: op.payload.evening
          }, { onConflict: 'profile_id,entry_date' });
        if (error) throw error;
        break;
      }
      case 'deleteEntry': {
        const { error } = await supabaseClient
          .from('entries')
          .delete()
          .eq('profile_id', profileId)
          .eq('entry_date', op.key);
        if (error) throw error;
        break;
      }
      case 'setRate': {
        const { error } = await supabaseClient
          .from('rate_history')
          .upsert({
            profile_id: profileId,
            effective_date: op.key,
            rate: op.payload.rate
          }, { onConflict: 'profile_id,effective_date' });
        if (error) throw error;
        break;
      }
      case 'deleteRate': {
        const { error } = await supabaseClient
          .from('rate_history')
          .delete()
          .eq('profile_id', profileId)
          .eq('effective_date', op.key);
        if (error) throw error;
        break;
      }
      case 'savePrefs': {
        const p = op.payload;
        const { error } = await supabaseClient
          .from('profile_prefs')
          .upsert({
            profile_id: profileId,
            default_morning: Number(p.defaultMorning) || 0,
            default_evening: Number(p.defaultEvening) || 0,
            milkman_name: p.milkmanName || '',
            milkman_phone: p.milkmanPhone || '',
            theme: p.theme || 'system',
            reminder_enabled: Boolean(p.reminderEnabled),
            reminder_time: p.reminderTime || '20:00',
            timezone: p.timezone || 'Asia/Kolkata',
            updated_at: new Date().toISOString()
          }, { onConflict: 'profile_id' });
        if (error) throw error;
        break;
      }
      case 'setPayment': {
        const { error } = await supabaseClient
          .from('monthly_payments')
          .upsert({
            profile_id: profileId,
            year_month: op.key,
            paid: Boolean(op.payload.paid),
            paid_on: op.payload.paidOn || null,
            updated_at: new Date().toISOString()
          }, { onConflict: 'profile_id,year_month' });
        if (error) throw error;
        break;
      }
      case 'setNote': {
        if (op.payload.note) {
          const { error } = await supabaseClient
            .from('entry_notes')
            .upsert({
              profile_id: profileId,
              entry_date: op.key,
              note: op.payload.note,
              updated_at: new Date().toISOString()
            }, { onConflict: 'profile_id,entry_date' });
          if (error) throw error;
        } else {
          const { error } = await supabaseClient
            .from('entry_notes')
            .delete()
            .eq('profile_id', profileId)
            .eq('entry_date', op.key);
          if (error) throw error;
        }
        break;
      }
      default:
        break;
    }
  },

  // ---------- Entries (offline-first with local mirror) ----------

  getCachedEntries() {
    const session = Auth.getSession();
    if (!session) return {};
    return Storage._readJSON(ENTRIES_CACHE_PREFIX + session.id, {});
  },

  _cacheEntries(entries) {
    const session = Auth.getSession();
    if (!session) return;
    Storage._writeJSON(ENTRIES_CACHE_PREFIX + session.id, entries);
  },

  /** Returns entries as { "YYYY-MM-DD": {morning, evening} }. Falls back to cache offline. */
  async getEntries() {
    if (!navigator.onLine) {
      return Storage.getCachedEntries();
    }
    try {
      const { data, error } = await supabaseClient
        .from('entries')
        .select('entry_date, morning, evening')
        .eq('profile_id', Storage._profileId());
      if (error) throw error;

      const out = {};
      for (const row of data) {
        out[row.entry_date] = { morning: Number(row.morning), evening: Number(row.evening) };
      }

      // Apply any unsynced local entry mutations on top so UI never flickers backwards
      for (const op of Storage.getQueue()) {
        if (op.type === 'saveEntry') out[op.key] = { ...op.payload };
        if (op.type === 'deleteEntry') delete out[op.key];
      }

      Storage._cacheEntries(out);
      return out;
    } catch (err) {
      if (isNetworkError(err)) {
        return Storage.getCachedEntries();
      }
      throw err;
    }
  },

  async saveEntry(dateStr, { morning, evening }) {
    const m = Math.max(0, Number(morning) || 0);
    const e = Math.max(0, Number(evening) || 0);
    const entry = { morning: m, evening: e };

    // Optimistic local mirror update
    const cached = Storage.getCachedEntries();
    cached[dateStr] = entry;
    Storage._cacheEntries(cached);

    if (!navigator.onLine) {
      Storage._enqueue({ type: 'saveEntry', key: dateStr, payload: entry });
      return { ...entry, offlineQueued: true };
    }

    try {
      const { error } = await supabaseClient
        .from('entries')
        .upsert({
          profile_id: Storage._profileId(),
          entry_date: dateStr,
          morning: m,
          evening: e
        }, { onConflict: 'profile_id,entry_date' });
      if (error) throw error;
      return entry;
    } catch (err) {
      if (isNetworkError(err)) {
        Storage._enqueue({ type: 'saveEntry', key: dateStr, payload: entry });
        return { ...entry, offlineQueued: true };
      }
      throw err;
    }
  },

  async deleteEntry(dateStr) {
    const cached = Storage.getCachedEntries();
    delete cached[dateStr];
    Storage._cacheEntries(cached);

    if (!navigator.onLine) {
      Storage._enqueue({ type: 'deleteEntry', key: dateStr });
      return { offlineQueued: true };
    }

    try {
      const { error } = await supabaseClient
        .from('entries')
        .delete()
        .eq('profile_id', Storage._profileId())
        .eq('entry_date', dateStr);
      if (error) throw error;
      return { offlineQueued: false };
    } catch (err) {
      if (isNetworkError(err)) {
        Storage._enqueue({ type: 'deleteEntry', key: dateStr });
        return { offlineQueued: true };
      }
      throw err;
    }
  },

  /** rows: [{ entry_date, morning, evening }, ...] — one round trip for a whole sheet import. */
  async bulkUpsertEntries(rows) {
    const profileId = Storage._profileId();
    const payload = rows.map(r => ({
      profile_id: profileId,
      entry_date: r.entry_date,
      morning: Math.max(0, Number(r.morning) || 0),
      evening: Math.max(0, Number(r.evening) || 0)
    }));
    const { error } = await supabaseClient
      .from('entries')
      .upsert(payload, { onConflict: 'profile_id,entry_date' });
    if (error) throw error;

    const cached = Storage.getCachedEntries();
    for (const r of payload) {
      cached[r.entry_date] = { morning: r.morning, evening: r.evening };
    }
    Storage._cacheEntries(cached);
    return payload.length;
  },

  // ---------- Rate History (offline-first with local mirror) ----------

  getCachedSettings() {
    const session = Auth.getSession();
    const fallback = { rateHistory: [{ date: Calculations.todayStr(), rate: 60 }] };
    if (!session) return fallback;
    return Storage._readJSON(SETTINGS_CACHE_PREFIX + session.id, fallback);
  },

  _cacheSettings(settings) {
    const session = Auth.getSession();
    if (!session) return;
    Storage._writeJSON(SETTINGS_CACHE_PREFIX + session.id, settings);
  },

  /** Returns { rateHistory: [{date, rate}, ...] } sorted ascending by date. */
  async getSettings() {
    if (!navigator.onLine) {
      return Storage.getCachedSettings();
    }
    try {
      const { data, error } = await supabaseClient
        .from('rate_history')
        .select('effective_date, rate')
        .eq('profile_id', Storage._profileId())
        .order('effective_date', { ascending: true });
      if (error) throw error;

      let rateHistory = data.map(r => ({ date: r.effective_date, rate: Number(r.rate) }));

      // Overlay any pending local rate ops
      for (const op of Storage.getQueue()) {
        if (op.type === 'setRate') {
          rateHistory = rateHistory.filter(r => r.date !== op.key);
          rateHistory.push({ date: op.key, rate: Number(op.payload.rate) });
        }
        if (op.type === 'deleteRate') {
          rateHistory = rateHistory.filter(r => r.date !== op.key);
        }
      }
      rateHistory.sort((a, b) => a.date.localeCompare(b.date));

      const settings = { rateHistory: rateHistory.length ? rateHistory : [{ date: Calculations.todayStr(), rate: 60 }] };
      Storage._cacheSettings(settings);
      return settings;
    } catch (err) {
      if (isNetworkError(err)) {
        return Storage.getCachedSettings();
      }
      throw err;
    }
  },

  /** Adds or updates a rate effective from effectiveDate (defaults to today). */
  async setRate(newRate, effectiveDate) {
    const targetDate = effectiveDate || Calculations.todayStr();
    const rate = Number(newRate);

    const cached = Storage.getCachedSettings();
    const nextList = cached.rateHistory.filter(r => r.date !== targetDate);
    nextList.push({ date: targetDate, rate });
    nextList.sort((a, b) => a.date.localeCompare(b.date));
    const nextSettings = { rateHistory: nextList };
    Storage._cacheSettings(nextSettings);

    if (!navigator.onLine) {
      Storage._enqueue({ type: 'setRate', key: targetDate, payload: { rate } });
      return nextSettings;
    }

    try {
      const { error } = await supabaseClient
        .from('rate_history')
        .upsert({
          profile_id: Storage._profileId(),
          effective_date: targetDate,
          rate
        }, { onConflict: 'profile_id,effective_date' });
      if (error) throw error;
      return Storage.getSettings();
    } catch (err) {
      if (isNetworkError(err)) {
        Storage._enqueue({ type: 'setRate', key: targetDate, payload: { rate } });
        return nextSettings;
      }
      throw err;
    }
  },

  /** Deletes a rate history entry for the given date. */
  async deleteRate(effectiveDate) {
    const cached = Storage.getCachedSettings();
    const nextList = cached.rateHistory.filter(r => r.date !== effectiveDate);
    const nextSettings = { rateHistory: nextList.length ? nextList : [{ date: Calculations.todayStr(), rate: 60 }] };
    Storage._cacheSettings(nextSettings);

    if (!navigator.onLine) {
      Storage._enqueue({ type: 'deleteRate', key: effectiveDate });
      return nextSettings;
    }

    try {
      const { error } = await supabaseClient
        .from('rate_history')
        .delete()
        .eq('profile_id', Storage._profileId())
        .eq('effective_date', effectiveDate);
      if (error) throw error;
      return Storage.getSettings();
    } catch (err) {
      if (isNetworkError(err)) {
        Storage._enqueue({ type: 'deleteRate', key: effectiveDate });
        return nextSettings;
      }
      throw err;
    }
  },

  // ---------- Cross-device cloud sync for prefs, payments & notes (#7) ----------

  async syncMetaFromCloud() {
    if (!navigator.onLine || cloudMetaSupported === false) return false;
    const profileId = Storage._profileId();

    try {
      const [prefsRes, payRes, notesRes] = await Promise.all([
        supabaseClient.from('profile_prefs').select('*').eq('profile_id', profileId).maybeSingle(),
        supabaseClient.from('monthly_payments').select('year_month, paid, paid_on').eq('profile_id', profileId),
        supabaseClient.from('entry_notes').select('entry_date, note').eq('profile_id', profileId)
      ]);

      if (isMissingTableError(prefsRes.error) || isMissingTableError(payRes.error) || isMissingTableError(notesRes.error)) {
        cloudMetaSupported = false;
        return false;
      }

      if (prefsRes.error || payRes.error || notesRes.error) {
        return false;
      }

      cloudMetaSupported = true;

      if (prefsRes.data) {
        const d = prefsRes.data;
        const local = Storage.getPrefs();
        const merged = {
          ...local,
          defaultMorning: Number(d.default_morning),
          defaultEvening: Number(d.default_evening),
          milkmanName: d.milkman_name || '',
          milkmanPhone: d.milkman_phone || '',
          theme: d.theme || local.theme,
          reminderEnabled: Boolean(d.reminder_enabled),
          reminderTime: d.reminder_time || '20:00',
          timezone: d.timezone || local.timezone
        };
        Storage._writeJSON(PREFS_KEY_PREFIX + profileId, merged);
      }

      if (payRes.data) {
        const localPay = Storage.getAllPayments();
        for (const row of payRes.data) {
          localPay[row.year_month] = { paid: Boolean(row.paid), paidOn: row.paid_on || null };
        }
        // Apply unsynced payment ops on top
        for (const op of Storage.getQueue()) {
          if (op.type === 'setPayment') localPay[op.key] = { ...op.payload };
        }
        Storage._writeJSON(PAYMENTS_KEY_PREFIX + profileId, localPay);
      }

      if (notesRes.data) {
        const localNotes = Storage.getAllNotes();
        for (const row of notesRes.data) {
          if (row.note) localNotes[row.entry_date] = row.note;
        }
        for (const op of Storage.getQueue()) {
          if (op.type === 'setNote') {
            if (op.payload.note) localNotes[op.key] = op.payload.note;
            else delete localNotes[op.key];
          }
        }
        Storage._writeJSON(NOTES_KEY_PREFIX + profileId, localNotes);
      }

      return true;
    } catch {
      return false;
    }
  },

  isCloudMetaSupported() {
    return cloudMetaSupported;
  },

  // ---------- Household preferences (local + async cloud sync) ----------

  getPrefs() {
    const session = Auth.getSession();
    if (!session) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...Storage._readJSON(PREFS_KEY_PREFIX + session.id, {}) };
  },

  savePrefs(partial) {
    const session = Auth.getSession();
    if (!session) return { ...DEFAULT_PREFS };
    const next = { ...Storage.getPrefs(), ...partial };
    Storage._writeJSON(PREFS_KEY_PREFIX + session.id, next);

    if (cloudMetaSupported !== false) {
      const op = { type: 'savePrefs', key: 'prefs', payload: next };
      if (!navigator.onLine) {
        Storage._enqueue(op);
      } else {
        Storage._replayOp(op).catch((err) => {
          if (isMissingTableError(err)) cloudMetaSupported = false;
          else if (isNetworkError(err)) Storage._enqueue(op);
        });
      }
    }
    return next;
  },

  // ---------- Monthly payment status (local + async cloud sync) ----------

  getAllPayments() {
    const session = Auth.getSession();
    if (!session) return {};
    return Storage._readJSON(PAYMENTS_KEY_PREFIX + session.id, {});
  },

  getPaymentStatus(yearMonth) {
    return Storage.getAllPayments()[yearMonth] || { paid: false, paidOn: null };
  },

  setPaymentStatus(yearMonth, paid) {
    const session = Auth.getSession();
    if (!session) return { paid: false, paidOn: null };
    const all = Storage.getAllPayments();
    const record = {
      paid: Boolean(paid),
      paidOn: paid ? Calculations.todayStr() : null
    };
    all[yearMonth] = record;
    Storage._writeJSON(PAYMENTS_KEY_PREFIX + session.id, all);

    if (cloudMetaSupported !== false) {
      const op = { type: 'setPayment', key: yearMonth, payload: record };
      if (!navigator.onLine) {
        Storage._enqueue(op);
      } else {
        Storage._replayOp(op).catch((err) => {
          if (isMissingTableError(err)) cloudMetaSupported = false;
          else if (isNetworkError(err)) Storage._enqueue(op);
        });
      }
    }
    return record;
  },

  // ---------- Daily notes (local + async cloud sync) ----------

  getAllNotes() {
    const session = Auth.getSession();
    if (!session) return {};
    return Storage._readJSON(NOTES_KEY_PREFIX + session.id, {});
  },

  getNote(dateStr) {
    return Storage.getAllNotes()[dateStr] || '';
  },

  setNote(dateStr, noteText) {
    const session = Auth.getSession();
    if (!session) return '';
    const all = Storage.getAllNotes();
    const clean = String(noteText || '').trim();
    if (clean) all[dateStr] = clean;
    else delete all[dateStr];
    Storage._writeJSON(NOTES_KEY_PREFIX + session.id, all);

    if (cloudMetaSupported !== false) {
      const op = { type: 'setNote', key: dateStr, payload: { note: clean } };
      if (!navigator.onLine) {
        Storage._enqueue(op);
      } else {
        Storage._replayOp(op).catch((err) => {
          if (isMissingTableError(err)) cloudMetaSupported = false;
          else if (isNetworkError(err)) Storage._enqueue(op);
        });
      }
    }
    return clean;
  },

  // ---------- Web Push Subscriptions (#10) ----------

  async savePushSubscription(sub) {
    if (!sub || !navigator.onLine) return false;
    const json = sub.toJSON();
    const { error } = await supabaseClient
      .from('push_subscriptions')
      .upsert({
        profile_id: Storage._profileId(),
        endpoint: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth
      }, { onConflict: 'profile_id,endpoint' });
    if (error) {
      if (isMissingTableError(error)) {
        cloudMetaSupported = false;
        return false;
      }
      throw error;
    }
    return true;
  },

  async deletePushSubscription(endpoint) {
    if (!endpoint || !navigator.onLine) return false;
    const { error } = await supabaseClient
      .from('push_subscriptions')
      .delete()
      .eq('profile_id', Storage._profileId())
      .eq('endpoint', endpoint);
    if (error && !isMissingTableError(error)) throw error;
    return true;
  },

  // ---------- Backup Export / Import ----------

  async exportAll() {
    const [entries, settings] = await Promise.all([Storage.getEntries(), Storage.getSettings()]);
    return JSON.stringify({
      version: 4,
      entries,
      settings,
      prefs: Storage.getPrefs(),
      payments: Storage.getAllPayments(),
      notes: Storage.getAllNotes(),
      exportedAt: new Date().toISOString()
    }, null, 2);
  },

  async importBackup(jsonText) {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object' || !parsed.entries) {
      throw new Error('Invalid backup file — missing entries.');
    }

    const rows = Object.entries(parsed.entries).map(([dateStr, val]) => ({
      entry_date: dateStr,
      morning: Number(val.morning) || 0,
      evening: Number(val.evening) || 0
    }));

    let importedEntries = 0;
    if (rows.length) {
      importedEntries = await Storage.bulkUpsertEntries(rows);
    }

    if (parsed.settings && Array.isArray(parsed.settings.rateHistory)) {
      for (const r of parsed.settings.rateHistory) {
        if (r.date && r.rate != null) {
          await Storage.setRate(r.rate, r.date);
        }
      }
    }

    if (parsed.prefs && typeof parsed.prefs === 'object') {
      Storage.savePrefs(parsed.prefs);
    }

    if (parsed.payments && typeof parsed.payments === 'object') {
      const session = Auth.getSession();
      if (session) {
        const merged = { ...Storage.getAllPayments(), ...parsed.payments };
        Storage._writeJSON(PAYMENTS_KEY_PREFIX + session.id, merged);
      }
    }

    if (parsed.notes && typeof parsed.notes === 'object') {
      const session = Auth.getSession();
      if (session) {
        const merged = { ...Storage.getAllNotes(), ...parsed.notes };
        Storage._writeJSON(NOTES_KEY_PREFIX + session.id, merged);
      }
    }

    return importedEntries;
  }
};
