/**
 * config.js — Supabase project settings.
 *
 * From your Supabase dashboard: Project Settings → API.
 * Use the "Project URL" and the "anon public" key — NOT the service_role key,
 * and NEVER the database password or the postgres:// connection string here.
 * The anon key is meant to be public in frontend code; Row Level Security
 * (see supabase/schema.sql) is what actually controls access.
 */
const SUPABASE_URL = 'https://yjingotnvfxuogjbmqzu.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_egwRU-3sUhRpoGlriARntQ_XltDvN1J';

/**
 * Optional: Web Push VAPID public key for true background daily reminders
 * (even when the app/browser is closed). Leave empty to use in-app / browser
 * reminders only. See README.md for the 4-step setup.
 */
const VAPID_PUBLIC_KEY = 'BCY6aJgg2O2j-Joyymhd4GUnFzb8Y2CvrVk525iETL-WcRCoAhQrweFrvpYc_c_Oyz-oPShXUVeVb9815jTN84c';
