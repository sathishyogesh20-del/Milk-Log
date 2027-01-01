/**
 * storage.js — all persistence for Milk Card, now backed by Supabase.
 * Every function is scoped to the currently signed-in profile (Auth.getSession().id).
 * All functions are async — callers must await them.
 */

const Storage = {

  _profileId() {
    const session = Auth.getSession();
    if (!session) throw new Error('Not signed in');
    return session.id;
  },

  /** Returns entries as { "YYYY-MM-DD": {morning, evening} }, same shape as before. */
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
    const { error } = await supabaseClient
      .from('entries')
      .upsert({
        profile_id: Storage._profileId(),
        entry_date: dateStr,
        morning: Number(morning),
        evening: Number(evening)
      }, { onConflict: 'profile_id,entry_date' });
    if (error) throw error;
    return { morning: Number(morning), evening: Number(evening) };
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
      morning: Number(r.morning) || 0,
      evening: Number(r.evening) || 0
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

  /** Adds a new rate effective from today. Does not touch past entries. */
  async setRate(newRate) {
    const today = Calculations.todayStr();
    const { error } = await supabaseClient
      .from('rate_history')
      .upsert({
        profile_id: Storage._profileId(),
        effective_date: today,
        rate: Number(newRate)
      }, { onConflict: 'profile_id,effective_date' });
    if (error) throw error;
    return Storage.getSettings();
  },

  async exportAll() {
    const [entries, settings] = await Promise.all([Storage.getEntries(), Storage.getSettings()]);
    return JSON.stringify({ entries, settings, exportedAt: new Date().toISOString() }, null, 2);
  }
};
