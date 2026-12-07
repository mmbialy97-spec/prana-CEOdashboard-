import { latestWeeks, listWeeks, readWeek } from '../lib/dashboard-store.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Use GET.' });
  const action = String(req.query?.action || 'read_latest');
  const weekOf = String(req.query?.week_of || '');
  if (!['read_latest', 'read_weeks', 'read_week'].includes(action) ||
      (action === 'read_week' && !/^\d{4}-\d{2}-\d{2}$/.test(weekOf))) {
    return res.status(400).json({ ok: false, error: 'Choose a valid saved week.' });
  }

  try {
    if (action === 'read_weeks') return res.status(200).json({ ok: true, weeks: await listWeeks() });
    const rows = action === 'read_latest' ? await latestWeeks() : await readWeek(weekOf);
    if (!rows.length || (action === 'read_week' && rows[0].data.week_of !== weekOf)) {
      return res.status(404).json({ ok: false, error: 'This week was not found.' });
    }
    return res.status(200).json({
      ok: true,
      current: rows[0].data,
      ...(rows[1] ? { previous: rows[1].data } : {})
    });
  } catch (error) {
    console.error('[dashboard-read] Neon query failed', error);
    return res.status(503).json({ ok: false, error: 'Dashboard data is temporarily unavailable.' });
  }
}
