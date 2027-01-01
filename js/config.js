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
