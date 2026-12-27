import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const publicKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const ownerId = import.meta.env.VITE_SCAN_STATS_OWNER_ID || "";
export const scanStatsConfigured = Boolean(url && publicKey && ownerId);
export const supabaseConfigured = Boolean(url && publicKey);

export const supabase = url && publicKey ? createClient(url, publicKey) : null;
// Keep anonymous bill-history sessions separate from the owner's dashboard login.
export const billHistoryClient = url && publicKey
  ? createClient(url, publicKey, {
      auth: {
        storageKey: "bill-splitter-bill-history-auth",
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    })
  : null;

// This sends no receipt image, item names, prices, or other bill details.
export async function recordSuccessfulScan() {
  if (!supabase) return;
  const { error } = await supabase.from("scan_events").insert({});
  if (error) throw error;
}

export async function ensureBillHistoryUser() {
  if (!billHistoryClient) throw new Error("Supabase bill history is not configured.");
  const { data: sessionData, error: sessionError } = await billHistoryClient.auth.getSession();
  if (sessionError) throw sessionError;
  const currentUser = sessionData.session?.user;
  if (currentUser?.is_anonymous) return currentUser;
  if (currentUser) throw new Error("The bill-history browser session is unavailable.");
  const { data, error } = await billHistoryClient.auth.signInAnonymously();
  if (error) throw error;
  if (!data.user?.is_anonymous) throw new Error("Could not start a private browser session.");
  return data.user;
}

async function requireBillSession(userId) {
  const client = userId === ownerId && ownerId ? supabase : billHistoryClient;
  if (!client || !userId) throw new Error("Supabase bill history is not configured.");
  const { data, error } = await client.auth.getUser();
  const user = data?.user;
  if (error || !user || user.id !== userId || (!user.is_anonymous && user.id !== ownerId)) {
    throw new Error("This saved-bill session is unavailable.");
  }
  return { client, user };
}

export async function saveBillRecord({
  userId,
  billDate,
  items,
  subtotalCents,
  taxCents,
  totalCents,
  taxEnabled,
}) {
  const { client, user } = await requireBillSession(userId);
  const billItems = items.map((item) => ({
    name: String(item.name).trim(),
    quantity: Math.max(1, Math.floor(Number(item.quantity) || 1)),
    price_cents: Math.max(0, Math.round(Number(item.price) * 100)),
  }));
  const { data, error } = await client
    .from("saved_bills")
    .insert({
      owner_id: user.id,
      bill_date: billDate,
      items: billItems,
      subtotal_cents: subtotalCents,
      tax_cents: taxCents,
      total_cents: totalCents,
      tax_enabled: taxEnabled,
    })
    .select("id, bill_date, items, subtotal_cents, tax_cents, total_cents, tax_enabled, created_at")
    .single();
  if (error) throw error;
  return data;
}

export async function getSavedBills(userId) {
  const { client } = await requireBillSession(userId);
  const { data, error } = await client
    .from("saved_bills")
    .select("id, bill_date, items, subtotal_cents, tax_cents, total_cents, tax_enabled, created_at")
    .eq("owner_id", userId)
    .order("bill_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return data || [];
}
