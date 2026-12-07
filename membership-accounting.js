/* Membership totals and changes use the active-members report only. */
(function (root) {
  'use strict';
  const RATES = { Founder: 200, Prana: 249, 'Prana Plus': 379 };
  const PLANS = Object.keys(RATES);
  const clean = value => String(value ?? '').trim();
  const norm = value => clean(value).toLowerCase();
  function field(row, names) {
    for (const name of names) {
      const key = Object.keys(row).find(key => norm(key) === norm(name));
      if (key && clean(row[key]) && clean(row[key]) !== '-') return clean(row[key]);
    }
    return '';
  }
  // Identity helpers are used by retention views, never to change membership totals.
  function identity(row) {
    const rawId = field(row, ['ID', 'Client ID', 'Member ID']);
    let name = `${field(row, ['First name'])} ${field(row, ['Last name'])}`.trim() || field(row, ['Name', 'Client']);
    if (name.includes(',')) name = name.split(',').reverse().map(clean).join(' ');
    return { id: /[eE][+-]\d+/.test(rawId) ? '' : rawId, email: norm(field(row, ['Email', 'Email Address'])), name };
  }
  function uniqueMatch(person, rows, identify = identity) {
    for (const key of ['email', 'id']) {
      if (!person[key]) continue;
      const matches = rows.filter(row => identify(row)[key] === person[key]);
      if (matches.length === 1) return matches[0];
      if (matches.length > 1) return null;
    }
    return null;
  }
  function date(value) {
    const raw = clean(value).replace(/^Terminated (?:from|on)\s*/i, '');
    const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:T|\s|$)/);
    const us = raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2}|\d{4})(?:\s|$)/);
    if (!iso && !us) return null;
    let [y,m,d] = iso ? iso.slice(1).map(Number) : [Number(us[3]), Number(us[1]), Number(us[2])];
    if (y < 100) y += 2000;
    const parsed = new Date(Date.UTC(y,m-1,d));
    return parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m-1 && parsed.getUTCDate() === d ? parsed.toISOString().slice(0,10) : null;
  }
  function totals(counts) {
    if (!counts || !PLANS.every(plan => Number.isInteger(counts[plan]) && counts[plan] >= 0)) return null;
    const mrr_by_product = Object.fromEntries(PLANS.map(plan => [plan, counts[plan] * RATES[plan]]));
    return { active_count: PLANS.reduce((sum, plan) => sum + counts[plan], 0),
      mrr: Object.values(mrr_by_product).reduce((a,b) => a+b, 0), mrr_by_product };
  }
  function build({ active, week, product, label }) {
    const activeRows = active.filter(row => PLANS.includes(label(product(row))));
    const counts = Object.fromEntries(PLANS.map(plan => [plan, 0]));
    activeRows.forEach(row => counts[label(product(row))]++);
    return { activeRows, ...totals(counts), audit: {
      version: 3, source: '03_members_active', week_of: week,
      active_count: activeRows.length, member_product_counts: counts, rates: { ...RATES },
      source_rows: active.length, excluded_rows: active.length - activeRows.length
    } };
  }
  function reconcile(current, previous) {
    const m = current.membership || (current.membership = {});
    const now = totals(current.member_product_counts);
    const before = totals(previous?.member_product_counts);
    const consecutive = Boolean(previous && Date.parse(current.week_of) - Date.parse(previous.week_of) === 7 * 86400000);
    const comparable = Boolean(now && before && consecutive);
    if (now) {
      m.active_count = now.active_count;
      current.revenue = { ...current.revenue, mrr: now.mrr };
      m.mrr_by_product = now.mrr_by_product;
    }
    m.net_growth = comparable ? now.active_count - before.active_count : null;
    m.product_changes = Object.fromEntries(PLANS.map(plan => [plan,
      comparable ? current.member_product_counts[plan] - previous.member_product_counts[plan] : null]));
    m.mrr_change = comparable ? now.mrr - before.mrr : null;
    m.comparison_week = comparable ? previous.week_of : null;
    m.comparison_status = comparable ? 'consecutive_snapshots' : 'missing_previous_week';
    for (const key of ['new_this_week','churned_this_week','paused_count','newly_paused','resumed_this_week',
      'flow_net','unexplained_change','other_status_changes','churn_rate_pct','retention_rate_pct']) delete m[key];
    return m;
  }
  root.PranaMembership = { RATES, PLANS, build, reconcile, totals, identity, uniqueMatch, date };
})(globalThis);
