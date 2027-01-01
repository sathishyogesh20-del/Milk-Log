/**
 * auth.js — profile login, creation, and "remembered device" sessions.
 * A session is just { id, name } saved in localStorage on that device, so a
 * device stays logged in until "Switch profile" is used. Logging in on a new
 * device only needs the profile's name + PIN, checked server-side in Supabase
 * (see verify_login in supabase/schema.sql) — the PIN itself never leaves
 * that function.
 */

const SESSION_KEY = 'milklog_session_v1';

const Auth = {
  getSession() {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  },

  setSession(id, name) {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ id, name }));
  },

  clearSession() {
    localStorage.removeItem(SESSION_KEY);
  },

  async login(name, pin) {
    const { data, error } = await supabaseClient.rpc('verify_login', {
      p_name: name, p_pin: pin
    });
    if (error) throw new Error(error.message.includes('Incorrect') ? error.message : 'Could not log in — check the name and PIN.');
    Auth.setSession(data, name.trim());
    return data;
  },

  async createProfile(name, pin) {
    const { data, error } = await supabaseClient.rpc('create_profile', {
      p_name: name, p_pin: pin
    });
    if (error) {
      if (error.message.includes('duplicate') || error.message.includes('unique')) {
        throw new Error('That name is already taken — try logging in, or pick another name.');
      }
      throw new Error(error.message);
    }
    Auth.setSession(data, name.trim());
    return data;
  }
};
