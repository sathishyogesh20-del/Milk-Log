// Supabase Edge Function: send-daily-reminders
// Checks profiles with reminder_enabled = true and sends a Web Push notification
// if it is past their reminder_time (in their local timezone) and today's entry
// hasn't been logged yet.
//
// Required secrets (set with `supabase secrets set`):
//   VAPID_PUBLIC_KEY
//   VAPID_PRIVATE_KEY
//   VAPID_SUBJECT  (e.g. mailto:you@example.com)
//
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY")!;
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY")!;
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:admin@example.com";

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

function localDateAndTime(tz: string): { dateStr: string; timeStr: string } {
  const now = new Date();
  const dateStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const timeStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(now);
  return { dateStr, timeStr };
}

serve(async () => {
  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

  const { data: prefsList, error } = await supabase
    .from("profile_prefs")
    .select("profile_id, reminder_time, timezone")
    .eq("reminder_enabled", true);

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  let sent = 0;
  let removed = 0;

  for (const pref of prefsList || []) {
    const tz = pref.timezone || "Asia/Kolkata";
    const { dateStr, timeStr } = localDateAndTime(tz);
    const targetTime = pref.reminder_time || "20:00";

    // Only send during the target hour so an hourly cron fires once per day
    const [nowH] = timeStr.split(":").map(Number);
    const [targetH] = targetTime.split(":").map(Number);
    if (nowH !== targetH) continue;

    // Skip if today's entry is already logged
    const { data: entry } = await supabase
      .from("entries")
      .select("id")
      .eq("profile_id", pref.profile_id)
      .eq("entry_date", dateStr)
      .maybeSingle();

    if (entry) continue;

    const { data: subs } = await supabase
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("profile_id", pref.profile_id);

    for (const sub of subs || []) {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          JSON.stringify({
            title: "Milk Card reminder",
            body: "You haven't logged today's milk yet. Tap to record AM/PM litres.",
            url: "./index.html",
          })
        );
        sent++;
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        // Clean up expired subscriptions automatically
        if (statusCode === 404 || statusCode === 410) {
          await supabase.from("push_subscriptions").delete().eq("id", sub.id);
          removed++;
        }
      }
    }
  }

  return new Response(
    JSON.stringify({ ok: true, sent, removed }),
    { headers: { "Content-Type": "application/json" } }
  );
});
