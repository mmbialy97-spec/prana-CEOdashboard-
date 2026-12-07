import { saveWeek } from '../lib/dashboard-store.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Use POST.' });
  const { week_of: weekOf, data } = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(weekOf || '')) ||
      !data || typeof data !== 'object' || data.week_of !== weekOf) {
    return res.status(400).json({ ok: false, error: 'Invalid weekly upload.' });
  }
  try {
    const saved = await saveWeek(weekOf, data);
    if (saved?.week_of !== weekOf) throw new Error('The database did not confirm this upload');
    return res.status(200).json({ ok: true, week_of: saved.week_of, uploaded_at: saved.uploaded_at });
  } catch (error) {
    console.error('[dashboard-save] Neon save failed', error);
    return res.status(503).json({ ok: false, error: 'The weekly upload could not be saved. Please try again.' });
  }
}
