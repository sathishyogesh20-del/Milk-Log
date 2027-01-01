/**
 * supabaseClient.js — one shared client, built from config.js.
 * Requires the supabase-js UMD build to be loaded first (see index.html).
 */
const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
