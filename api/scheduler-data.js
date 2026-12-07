import { listWeeks, readWeek } from '../lib/dashboard-store.js';

export function sanitiseWeek(w) {
  if (!w || !/^\d{4}-\d{2}-\d{2}$/.test(w.week_of || '')) throw new Error('Invalid week');
  return {
    week_of: w.week_of,
    uploaded_at: w.uploaded_at || '',
    class_data: w.class_data || w.raw?.class_data || [],
    class_schedule: w.class_schedule || [],
    instructor_data: w.instructor_data || [],
    peak_days: w.peak_days || [],
    peak_times: w.peak_times || [],
    session_data: w.session_data || []
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Use GET.' });
  const action = String(req.query?.action || 'read_weeks');
  const week = String(req.query?.week_of || '');
  if (!['read_weeks', 'read_week'].includes(action) ||
      (action === 'read_week' && !/^\d{4}-\d{2}-\d{2}$/.test(week))) {
    return res.status(400).json({ ok: false, error: 'Choose a valid saved week.' });
  }
  try {
    if (action === 'read_weeks') return res.status(200).json({ ok: true, weeks: await listWeeks() });
    const rows = await readWeek(week);
    if (!rows.length || rows[0].data.week_of !== week) {
      return res.status(404).json({ ok: false, error: 'This week was not found.' });
    }
    return res.status(200).json({ ok: true, current: sanitiseWeek(rows[0].data) });
  } catch (error) {
    console.error('[scheduler-data] Neon query failed', error);
    return res.status(503).json({ ok: false, error: 'Attendance is temporarily unavailable.' });
  }
}
