# Private scan counter setup

The app records one event after OCR finds at least one possible item. Failed scans and photos with no detected items do not count. The event stores only its timestamp and an id. Receipt images, item names, prices, and participant names stay in the browser.

## 1. Create the Supabase project

Create a free Supabase project, then open its SQL Editor. Create your owner account in Authentication first (disable public sign-ups after creating it). Find that account's UUID under **Authentication → Users**.

## 2. Create the private counter table

Open `supabase/setup.sql`, replace `OWNER_AUTH_USER_UUID` with the UUID from the previous step, then run the whole file in SQL Editor. Row Level Security allows public clients to add timestamp-only scan events, but only the configured owner account can read them. This follows Supabase's RLS and `auth.uid()` access-control pattern: [Supabase Row Level Security guide](https://supabase.com/docs/guides/database/postgres/row-level-security).

## 3. Add the browser connection settings

In Supabase **Project Settings → API**, copy the Project URL and the publishable key (the legacy anon key also works). Copy `.env.example` to `.env.local`, then fill in:

- `VITE_SUPABASE_URL`: your Project URL
- `VITE_SUPABASE_ANON_KEY`: your publishable/anon key
- `VITE_SCAN_STATS_OWNER_ID`: the same owner UUID used in the SQL policy

Restart the local dev server after saving `.env.local`. Never put a Supabase secret/service-role key in this app; those keys bypass database protections. Supabase's browser client uses a publishable key, while RLS protects the data: [Supabase JavaScript client docs](https://supabase.com/docs/reference/javascript/auth).

## Password reset links

In Supabase **Authentication → URL Configuration**, set the local **Site URL** to `http://localhost:5177` and add `http://localhost:5177/**` to the allowed redirect URLs. When deployed, add the public website URL there too. In the app, open **Owner stats → Forgot password?**; the reset link returns to Bill Splitter, where you can set a new password. Supabase requires the app to handle the recovery session and submit the new password: [Password reset guide](https://supabase.com/docs/guides/auth/passwords).

## Netlify deployment

The repository includes `netlify.toml` with the Vite build command and `dist` publish folder. In Netlify, add these three environment variables under the project's environment settings so production builds can connect to Supabase:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY` (use the publishable or legacy anon key)
- `VITE_SCAN_STATS_OWNER_ID`

Do not add the Supabase secret/service-role key. After Netlify assigns the permanent `*.netlify.app` URL, add that origin as the Auth **Site URL** and add `https://YOUR-SITE.netlify.app/**` to allowed redirect URLs.

## 4. View the count

Use the **Owner stats** link in the app footer and sign in with the owner account. The dashboard shows the all-time count and counts by month. The database access rule is the actual privacy boundary; the hidden link and owner UUID in the frontend are only UI details.

This lightweight counter is approximate: as with any public app that accepts anonymous event inserts, someone could submit extra timestamp-only events. No receipt information is exposed by those inserts. If you need stronger protection against fake counts, move event recording behind a server-side function with rate limiting.
