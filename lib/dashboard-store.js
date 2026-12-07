import { neon } from '@neondatabase/serverless';

function database() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error('Dashboard database is not configured');
  return neon(url);
}

export async function listWeeks() {
  const rows = await database()`SELECT week_of, data->>'uploaded_at' AS uploaded_at
    FROM public.prana_dashboard_revisions ORDER BY week_of`;
  return rows.map(row => ({ week_of: row.week_of, uploaded_at: row.uploaded_at || '' }));
}

export async function latestWeeks() {
  return database()`SELECT data FROM public.prana_dashboard_revisions ORDER BY week_of DESC LIMIT 2`;
}

export async function readWeek(weekOf) {
  return database()`SELECT data FROM public.prana_dashboard_revisions
    WHERE week_of <= ${weekOf} ORDER BY week_of DESC LIMIT 2`;
}

export async function saveWeek(weekOf, data) {
  const rows = await database()`INSERT INTO public.prana_dashboard_revisions (week_of, data, saved_at)
    VALUES (${weekOf}, ${JSON.stringify(data)}::jsonb, now())
    ON CONFLICT (week_of) DO UPDATE SET data = EXCLUDED.data, saved_at = EXCLUDED.saved_at
    RETURNING week_of, data->>'uploaded_at' AS uploaded_at`;
  return rows[0];
}
