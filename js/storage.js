/**
 * storage.js — persistence for Milk Card.
 * Entries and rate history live in Supabase, scoped to the signed-in profile.
 * Household preferences & monthly payment status are stored in localStorage
 * scoped per profile so they work immediately with zero database migrations.
 */

const PREFS_KEY_PREFIX = 'milkcard_prefs_v1_';
const PAYMENTS_KEY_PREFIX = 'milkcard_payments_v1_';
const NOTES_KEY_PREFIX = 'milkcard_notes_v1_';

const DEFAULT_PREFS = {
  defaultMorning: 1,
  defaultEvening: 0.5,
  milkmanName: '',
  milkmanPhone: '',
  theme: 'system', // 'system' | 'light' | 'dark'
  reminderEnabled: false,
  reminderTime: '20:00',
  lastNotifiedDate: ''
};

const Storage = {

  _profileId() {
    const session = Auth.getSession();
    if (!session) throw new Error('Not signed in');
    return session.id;
  },

  /** Returns entries as { "YYYY-MM-DD": {morning, evening} }. */
  async getEntries() {
    const { data, error } = await supabaseClient
      .from('entries')
      .select('entry_date, morning, evening')
      .eq('profile_id', Storage._profileId());
    if (error) throw error;

    const out = {};
    for (const row of data) {
      out[row.entry_date] = { morning: Number(row.morning), evening: Number(row.evening) };
    }
    return out;
  },

  async saveEntry(dateStr, { morning, evening }) {
    const m = Math.max(0, Number(morning) || 0);
    const e = Math.max(0, Number(evening) || 0);
    const { error } = await supabaseClient
      .from('entries')
      .upsert({
        profile_id: Storage._profileId(),
        entry_date: dateStr,
        morning: m,
        evening: e
      }, { onConflict: 'profile_id,entry_date' });
    if (error) throw error;
    return { morning: m, evening: e };
  },

  async deleteEntry(dateStr) {
    const { error } = await supabaseClient
      .from('entries')
      .delete()
      .eq('profile_id', Storage._profileId())
      .eq('entry_date', dateStr);
    if (error) throw error;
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
    return payload.length;
  },

  /** Returns { rateHistory: [{date, rate}, ...] } sorted ascending by date. */
  async getSettings() {
    const { data, error } = await supabaseClient
      .from('rate_history')
      .select('effective_date, rate')
      .eq('profile_id', Storage._profileId())
      .order('effective_date', { ascending: true });
    if (error) throw error;

    const rateHistory = data.map(r => ({ date: r.effective_date, rate: Number(r.rate) }));
    return { rateHistory: rateHistory.length ? rateHistory : [{ date: Calculations.todayStr(), rate: 60 }] };
  },

  /** Adds or updates a rate effective from effectiveDate (defaults to today). */
  async setRate(newRate, effectiveDate) {
    const targetDate = effectiveDate || Calculations.todayStr();
    const { error } = await supabaseClient
      .from('rate_history')
      .upsert({
        profile_id: Storage._profileId(),
        effective_date: targetDate,
        rate: Number(newRate)
      }, { onConflict: 'profile_id,effective_date' });
    if (error) throw error;
    return Storage.getSettings();
  },

  /** Deletes a rate history entry for the given date. */
  async deleteRate(effectiveDate) {
    const { error } = await supabaseClient
      .from('rate_history')
      .delete()
      .eq('profile_id', Storage._profileId())
      .eq('effective_date', effectiveDate);
    if (error) throw error;
    return Storage.getSettings();
  },

  // ---------- Local household preferences (instant, zero migration) ----------

  getPrefs() {
    try {
      const session = Auth.getSession();
      if (!session) return { ...DEFAULT_PREFS };
      const raw = localStorage.getItem(PREFS_KEY_PREFIX + session.id);
      return raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : { ...DEFAULT_PREFS };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  },

  savePrefs(partial) {
    const session = Auth.getSession();
    if (!session) return { ...DEFAULT_PREFS };
    const next = { ...Storage.getPrefs(), ...partial };
    localStorage.setItem(PREFS_KEY_PREFIX + session.id, JSON.stringify(next));
    return next;
  },

  // ---------- Local monthly payment status ----------

  getAllPayments() {
    try {
      const session = Auth.getSession();
      if (!session) return {};
      const raw = localStorage.getItem(PAYMENTS_KEY_PREFIX + session.id);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  },

  getPaymentStatus(yearMonth) {
    const all = Storage.getAllPayments();
    return all[yearMonth] || { paid: false, paidOn: null };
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
    localStorage.setItem(PAYMENTS_KEY_PREFIX + session.id, JSON.stringify(all));
    return record;
  },

  // ---------- Local daily notes ----------

  getAllNotes() {
    try {
      const session = Auth.getSession();
      if (!session) return {};
      const raw = localStorage.getItem(NOTES_KEY_PREFIX + session.id);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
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
    localStorage.setItem(NOTES_KEY_PREFIX + session.id, JSON.stringify(all));
    return clean;
  },

  // ---------- Backup Export / Import ----------

  async exportAll() {
    const [entries, settings] = await Promise.all([Storage.getEntries(), Storage.getSettings()]);
    return JSON.stringify({
      version: 3,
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
        localStorage.setItem(PAYMENTS_KEY_PREFIX + session.id, JSON.stringify(merged));
      }
    }

    if (parsed.notes && typeof parsed.notes === 'object') {
      const session = Auth.getSession();
      if (session) {
        const merged = { ...Storage.getAllNotes(), ...parsed.notes };
        localStorage.setItem(NOTES_KEY_PREFIX + session.id, JSON.stringify(merged));
      }
    }

    return importedEntries;
  }
};
