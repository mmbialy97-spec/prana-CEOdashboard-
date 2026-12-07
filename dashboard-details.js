/* Read-only explanations use the selected saved snapshot. */
function reportingGaps(manifest, now = new Date()) {
  const weeks = [...new Set(manifest.map(w => w.week_of).filter(w => /^\d{4}-\d{2}-\d{2}$/.test(w)))].sort();
  if (!weeks.length) return [];
  const end = new Date(now);
  end.setUTCHours(0,0,0,0);
  end.setUTCDate(end.getUTCDate() - (end.getUTCDay()+6)%7 - 7);
  const missing = [];
  const present = new Set(weeks);
  for (let day = Date.parse(weeks[0]); day <= end.getTime(); day += 604800000) {
    const key = new Date(day).toISOString().slice(0,10);
    if (!present.has(key)) missing.push(key);
  }
  return missing;
}
function renderFreshness(current, manifest) {
  const weeks = [...manifest].sort((a,b)=>a.week_of.localeCompare(b.week_of));
  const latest = weeks.at(-1);
  const selected = weeks.find(w=>w.week_of===current.week_of);
  const stamp = current.uploaded_at || selected?.uploaded_at;
  const uploaded = stamp && !Number.isNaN(Date.parse(stamp)) ? new Date(stamp).toLocaleString() : 'Upload time unavailable';
  const apiTimes = [current.api_preview?.membership?.observedAt, current.api_preview?.sales?.observedAt,
    current.api_preview?.classes?.observedAt, current.api_preview?.retention?.observedAt,
    current.api_preview?.clients?.observedAt].filter(value => value && !Number.isNaN(Date.parse(value)));
  const apiObserved = apiTimes.length ? new Date(Math.max(...apiTimes.map(Date.parse))).toLocaleString() : null;
  const reportingThrough = current.api_preview?.sales?.through || current.api_preview?.classes?.through || null;
  const gaps = reportingGaps(weeks);
  return `<div style="font-size:12px;line-height:1.7;margin:12px 0 18px;color:var(--ink-2)">
    <strong>Latest reporting week: ${esc(latest?.week_of || current.week_of)}</strong>
    <div>Selected week: ${esc(current.week_of)} · ${apiObserved ? `API observed: ${esc(apiObserved)}${reportingThrough ? ` · Reporting through: ${esc(reportingThrough)}` : ''}` : `Uploaded: ${esc(uploaded)}`}</div>
    ${gaps.length ? `<details><summary style="cursor:pointer;color:var(--amber)">${gaps.length} missing reporting week${gaps.length===1?'':'s'}</summary>${gaps.map(esc).join(', ')}</details>` : '<div>No missing completed weeks since the first upload</div>'}
  </div>`;
}
function detailMetric(label, value) {
  const supported = /Active Members|^Founder$|^Prana$|^Prana Plus$|MRR|Revenue|Automation|Forecasted ARR/.test(label);
  if (!supported) return value;
  return `<button type="button" data-calculation="${esc(label)}" onclick="openCalculation(this.dataset.calculation)" aria-label="View calculation: ${esc(label)}" style="font:inherit;color:inherit;background:none;border:0;padding:0;text-align:left;cursor:pointer;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:5px">${value}</button>`;
}
async function openCalculation(label) {
  if (historyHydrationPromise) await historyHydrationPromise;
  const c = state.dashData.current;
  const monthly = monthlyRevenueSummary(c,state.allWeeksData);
  const plans = PranaMembership.PLANS;
  const counts = c.member_product_counts || {};
  const roster = c.calculation_sources?.members;
  const sales = c.calculation_sources?.sales;
  const memberOnly = /Active Members|^Founder$|^Prana$|^Prana Plus$/.test(label);
  const table = (headers, rows) => `<div style="overflow:auto"><table style="width:100%;border-collapse:collapse;text-align:left"><thead><tr>${headers.map(h=>`<th style="padding:9px;border-bottom:1px solid var(--border)">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(cell=>`<td style="padding:9px;border-bottom:1px solid var(--border)">${esc(String(cell))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  let body = `<p>Reporting week: ${esc(c.week_of)}</p>`;
  body += table(['Plan','Active members','Monthly rate','MRR'],plans.map(plan=>[plan,counts[plan]??'Unavailable',fmtRevenue(PranaMembership.RATES[plan]),Number.isFinite(counts[plan])?fmtRevenue(counts[plan]*PranaMembership.RATES[plan]):'Unavailable']));
  if (memberOnly) {
    body += '<p>Source: 03_members_active. Each included report row counts once.</p>';
    if (roster) {
      for (const plan of plans.filter(p=>!plans.includes(label)||p===label)) {
        body += `<h3>${esc(plan)}</h3>` + table(['Member'],roster.filter(row=>row.plan===plan).map(row=>[row.name || 'Name unavailable']));
      }
    } else body += '<p>Member names were not saved with this historical upload. The saved plan totals are shown above.</p>';
  } else {
    body += `<p>Current monthly member revenue: ${fmtRevenue(c.revenue?.mrr)}. Forecasted ARR = MRR × 12. Revenue per member = MRR ÷ active members.</p>`;
    body += `<h3>Monthly calculation</h3><p>${fmtRevenue(monthly.member)} member MRR + ${fmtRevenue(monthly.automation)} automation = ${fmtRevenue(monthly.total)}.</p><p>${monthly.weeks.length} reporting week${monthly.weeks.length===1?'':'s'} included. Whole reporting weeks belong to the month their Sunday falls in. This combines a membership run rate with recorded sales; it is not a cash-collected total.</p>`;
    body += table(['Week of','Automation revenue'],monthly.weeks.map(w=>[w.week_of,fmtRevenue(w.revenue.pack_and_class)]));
    const salesSource = c.api_preview?.sales?.applied
      ? 'Mindbody API sales projection in Neon'
      : '01_sales CSV';
    body += `<h3>Selected week: sales source</h3><p>${salesSource}, excluding Founder, Prana and Prana Plus membership purchases. Fees, single sessions, packs and other items are added once.</p>`;
    if (sales) body += table(['Item','Category','Amount'],sales.map(row=>[row.item,row.category,fmtRevenue(row.amount)]));
    else {
      body += '<p>Individual sales items were not saved with this historical upload.</p>';
      if (c.revenue?.automation_breakdown) body += table(['Category','Amount'],Object.entries(c.revenue.automation_breakdown).map(([key,value])=>[key.replaceAll('_',' '),fmtRevenue(value)]));
    }
  }
  document.getElementById('calculation-dialog')?.remove();
  const dialog = document.createElement('dialog');
  dialog.id = 'calculation-dialog';
  dialog.setAttribute('aria-labelledby','calculation-title');
  dialog.style.cssText='width:min(760px,calc(100vw - 32px));max-height:85vh;box-sizing:border-box;border:1px solid var(--border);border-radius:8px;padding:22px;color:var(--ink);background:var(--surface);overflow:auto';
  dialog.innerHTML=`<form method="dialog" style="float:right"><button aria-label="Close calculation" style="font-size:24px;cursor:pointer;background:none;border:0;color:inherit">×</button></form><h2 id="calculation-title" style="font-size:20px;margin:0 32px 16px 0">${esc(label)}</h2>${body}`;
  document.body.append(dialog);
  dialog.addEventListener('close',()=>dialog.remove());
  dialog.showModal();
}
