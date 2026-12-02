import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const publicKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const ownerId = import.meta.env.VITE_SCAN_STATS_OWNER_ID || "";
export const scanStatsConfigured = Boolean(url && publicKey && ownerId);

export const supabase = url && publicKey ? createClient(url, publicKey) : null;

// This sends no receipt image, item names, prices, or other bill details.
export async function recordSuccessfulScan() {
  if (!supabase) return;
  const { error } = await supabase.from("scan_events").insert({});
  if (error) throw error;
}
