import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import './membership-accounting.js';
import './retention-accounting.js';
import processHandler from './api/process.js';
import chatHandler from './api/chat.js';
const engine = globalThis.PranaMembership;
const context = vm.createContext({ console, PranaMembership: engine, PranaRetention: globalThis.PranaRetention });
vm.runInContext(fs.readFileSync(new URL('./dashboard-details.js', import.meta.url), 'utf8'), context);
vm.runInContext(fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8').match(/<script>([\s\S]*)<\/script>/)[1].replace(/\ninit\(\);\s*$/, ''), context);
const row = (plan, extra = {}) => ({ ID: '1', Email: 'member@example.test', 'First Name': 'Member', 'Last name': 'One', 'Membership Type': plan, ...extra });
const build = (active, extra = {}) => engine.build({ active, week: '2026-09-14', product: r => r['Membership Type'].trim(), label: key => key, ...extra });
const week = (date, Founder, Prana, Plus) => ({ week_of: date, member_product_counts: { Founder, Prana, 'Prana Plus': Plus }, membership: {}, revenue: {} });

test('freshness reports internal gaps and completed missing weeks but excludes the unfinished week', () => {
  const gaps = vm.runInContext("reportingGaps([{week_of:'2026-09-07'},{week_of:'2026-09-21'}],new Date('2026-09-30T12:00:00Z'))", context);
  assert.deepEqual(Array.from(gaps), ['2026-09-14']);
});

test('freshness distinguishes current API observations from saved historical uploads', () => {
  const api = vm.runInContext("renderFreshness({week_of:'2026-09-28',uploaded_at:'2026-10-05T10:00:00Z',api_preview:{membership:{observedAt:'2026-10-08T10:00:00Z'},sales:{observedAt:'2026-10-08T11:00:00Z',through:'2026-10-04'}}},[{week_of:'2026-09-28'}])", context);
  assert.match(api, /API observed:/);
  assert.match(api, /Reporting through: 2026-10-04/);
  assert.doesNotMatch(api, /Uploaded:/);
  const saved = vm.runInContext("renderFreshness({week_of:'2026-09-21',uploaded_at:'2026-09-28T10:00:00Z'},[{week_of:'2026-09-21'}])", context);
  assert.match(saved, /Uploaded:/);
  assert.doesNotMatch(saved, /API observed:/);
});

test('counts only rows for the three active plans; MRR is the exact rate calculation', () => {
  const result = build([row('Founder'), row(' Prana '), row('Prana Plus'), row('Student'), row('First Month Free')]);
  assert.equal(result.active_count, 3);
  assert.deepEqual(result.audit.member_product_counts, { Founder: 1, Prana: 1, 'Prana Plus': 1 });
  assert.equal(result.mrr, 828);
});
test('retention, cancellations, freeze flags, dates, phone, IDs and amount fields cannot change counts or MRR', () => {
  const active = [row('Founder', { Freeze: 'Yes', Status: 'Cancelled', 'Monthly Amount': '9999', 'Member Since': '1/1/2000' }), row('Prana', { ID: '3.04e+15' }), row('Prana Plus', { ID: '3.04e+15' })];
  const a = build(active);
  const b = build(active, { retention: Array(500).fill(row('Prana')), cancelled: Array(500).fill(row('Founder')) });
  assert.deepEqual(a, b);
  assert.equal(a.active_count, 3);
  assert.equal(a.mrr, 828);
});
test('zero members in a plan and an empty valid active list are real zeros', () => {
  assert.deepEqual(build([]).audit.member_product_counts, { Founder: 0, Prana: 0, 'Prana Plus': 0 });
  assert.equal(build([]).mrr, 0);
});
test('latest real plan counts give -7 Founder, +4 Prana, +1 Plus, -2 total and -$25 MRR', () => {
  const current = week('2026-09-14', 102, 73, 22);
  current.membership.new_this_week = 500;
  current.membership.churned_this_week = 999;
  engine.reconcile(current, week('2026-09-07', 109, 69, 21));
  assert.deepEqual(current.membership.product_changes, { Founder: -7, Prana: 4, 'Prana Plus': 1 });
  assert.equal(current.membership.net_growth, -2);
  assert.equal(current.revenue.mrr, 46915);
  assert.equal(current.membership.mrr_change, -25);
  assert.equal(current.membership.new_this_week, undefined);
  assert.equal(current.membership.churned_this_week, undefined);
});
test('plan transfers can change MRR without changing total members', () => {
  const current = week('2026-09-14', 0, 1, 0);
  engine.reconcile(current, week('2026-09-07', 1, 0, 0));
  assert.equal(current.membership.net_growth, 0);
  assert.equal(current.membership.mrr_change, 49);
});
test('missing weeks, future uploads and incomplete plan breakdowns never become zero changes', () => {
  for (const previous of [null, week('2026-08-31', 1, 1, 1), week('2026-09-21', 1, 1, 1), {week_of:'2026-09-07', member_product_counts:{Founder:1}}]) {
    const current = week('2026-09-14', 2, 2, 2);
    engine.reconcile(current, previous);
    assert.equal(current.membership.net_growth, null);
    assert.equal(current.membership.product_changes.Prana, null);
  }
});
test('history sorts uploads chronologically before comparing', () => {
  context.weeks = [week('2026-09-14', 102, 73, 22), week('2026-09-07', 109, 69, 21)];
  const result = vm.runInContext('reconcileMembershipSeries(weeks)', context);
  assert.equal(result[1].membership.net_growth, -2);
});
test('active-file plan aliases exclude guest passes', () => {
  assert.equal(vm.runInContext("memberProductFromText('Guest Pass Reformer (Prana Plus Members)')", context), null);
  assert.equal(vm.runInContext("memberProductFromText('Prana Plus Membership')", context), 'prana_plus');
});
test('membership table has count, per-plan change and MRR, not event reconciliation', () => {
  context.current = week('2026-09-14', 102, 73, 22);
  engine.reconcile(context.current, week('2026-09-07', 109, 69, 21));
  const markup = vm.runInContext('renderMembershipAudit(current)', context);
  assert.match(markup, /46,915/);
  assert.match(markup, /-7/);
  assert.doesNotMatch(markup, /cancellations|paused|unexplained|starts/i);
});
async function api(handler, body) {
  let result;
  const key = process.env.ANTHROPIC_KEY;
  delete process.env.ANTHROPIC_KEY;
  try { await handler({ method:'POST', body }, {setHeader(){}, status(){return this;}, json(value){result=value;}}); return result; }
  finally { if (key !== undefined) process.env.ANTHROPIC_KEY = key; }
}
test('weekly member change card shows before/after and signed changes for each plan', () => {
  context.current = week('2026-09-14', 102, 73, 22);
  engine.reconcile(context.current, week('2026-09-07', 109, 69, 21));
  const markup = vm.runInContext('renderMemberChanges(current)', context);
  for (const text of ['Weekly Member Change', 'Founder', 'Prana Plus', '109 → 102', '69 → 73', '21 → 22', '-7', '+4', '+1', 'Total change', '-2', 'vs 2026-09-07']) {
    assert.ok(markup.includes(text), 'Missing ' + text);
  }
  assert.doesNotMatch(markup, /Net Active Change|joined|cancelled|paused|unexplained/i);
});
test('weekly change card preserves zeros and does not invent a missing previous count', () => {
  context.current = week('2026-09-14', 0, 0, 0);
  engine.reconcile(context.current, week('2026-09-07', 0, 0, 0));
  let markup = vm.runInContext('renderMemberChanges(current)', context);
  assert.equal(markup.split('0 → 0').length - 1, 3);
  assert.doesNotMatch(markup, /Previous week unavailable/);
  engine.reconcile(context.current, null);
  markup = vm.runInContext('renderMemberChanges(current)', context);
  assert.equal(markup.split('— → 0').length - 1, 3);
  assert.match(markup, /Previous week unavailable/);
});
test('processing API ignores join/cancellation inputs and derives membership and MRR from counts', async () => {
  const counts = week('2026-09-14',102,73,22);
  const result = await api(processHandler, {...counts, active_count:999, mrr:999, first_visit_count:999, cancelled_count:999,
    history:[week('2026-09-07',109,69,21), week('2026-09-21',1,1,1)]});
  assert.equal(result.ok, true);
  assert.equal(result.current.membership.active_count, 197);
  assert.equal(result.current.revenue.mrr, 46915);
  assert.equal(result.current.membership.net_growth, -2);
  assert.equal(result.current.membership.new_this_week, undefined);
});
test('chat charts derive net changes from plan counts and retain missing-baseline gaps', async () => {
  const result = await api(chatHandler, {question:'Chart net growth', current:week('2026-09-14',102,73,22), history:[week('2026-09-07',109,69,21)]});
  assert.equal(result.ok, true);
  assert.deepEqual(result.charts[0].series[0].values, [null,-2]);
});

// Aggregate-only fixtures captured from all saved weeks on 2026-09-27; no member details.
const savedHistory = [
  ['2026-03-23',85,16915], ['2026-03-30',96,19104],
  ['2026-04-06',103,20497], ['2026-04-13',134,26666],
  ['2026-04-20',129,25800], ['2026-04-27',165,33000],
  ['2026-05-04',184,36800], ['2026-05-11',193,38600],
  ['2026-05-18',203,41007,200,1,2], ['2026-05-25',184,37484,178,3,3],
  ['2026-06-08',169,35773,142,22,5], ['2026-06-15',172,36927,139,26,7],
  ['2026-06-22',177,38873,130,38,9], ['2026-06-29',172,38052,124,38,10],
  ['2026-07-06',175,39255,120,43,12], ['2026-07-13',174,39104,118,44,12],
  ['2026-07-20',168,38132,110,45,13], ['2026-07-27',174,40033,107,52,15],
  ['2026-08-03',170,39623,103,49,18], ['2026-08-10',182,43472,104,53,25],
  ['2026-08-17',178,42103,101,56,21], ['2026-08-24',191,46120,101,63,27],
  ['2026-08-31',187,44246,103,63,21], ['2026-09-07',199,46940,109,69,21],
  ['2026-09-14',197,46915,102,73,22],
].map(([date,active,mrr,Founder,Prana,Plus]) => ({
  week_of:date,
  ...(Founder == null ? {} : {member_product_counts:{Founder,Prana,'Prana Plus':Plus}}),
  membership:{active_count:active,failed_payment_count:2},
  revenue:{mrr,total_weekly:50000,pack_and_class:1000},
  attendance:{total_visits:100},class_data:[],dorian:{watch:[]},
}));

test('all 25 saved weeks retain their exact totals and unrelated data across all six views', () => {
  context.records = structuredClone(savedHistory);
  const records = vm.runInContext('reconcileMembershipSeries(records)', context);
  assert.equal(records.length,25);
  records.forEach((record,index) => {
    const original = savedHistory[index];
    assert.equal(record.membership.active_count, original.membership.active_count);
    assert.deepEqual(record.revenue,original.revenue);
    assert.deepEqual(record.attendance,original.attendance);
    assert.deepEqual(record.dorian,original.dorian);
    assert.deepEqual(record.class_data,original.class_data);
    assert.deepEqual(record.member_product_counts,original.member_product_counts);
    assert.equal(record.membership.failed_payment_count,2);
    const previous = records[index-1];
    const comparable = engine.totals(record.member_product_counts) && engine.totals(previous?.member_product_counts) && Date.parse(record.week_of)-Date.parse(previous.week_of)===604800000;
    for (const plan of engine.PLANS) {
      assert.equal(record.membership.product_changes[plan], comparable ? record.member_product_counts[plan]-previous.member_product_counts[plan] : null);
    }
    context.current=record; context.previous=previous || null;
    for (const tab of ['overview','members','revenue','classes','trends','chat']) {
      context.tab=tab;
      const markup=vm.runInContext('state.dashData={current,previous};state.allWeeksData=records;state.tab=tab;renderDashboard()',context);
      assert.ok(markup.length>100,record.week_of+' '+tab);
      assert.doesNotMatch(markup,/NaN|undefined/);
    }
  });
  assert.equal(records.find(r=>r.week_of==='2026-06-08').membership.net_growth,null);
  const firstPass=JSON.stringify(records);
  vm.runInContext('reconcileMembershipSeries(records)',context);
  assert.equal(JSON.stringify(records),firstPass,'repeated hydration must be stable');
});

test('legacy weeks display saved totals without inventing Founder counts or zero-priced plan MRR', () => {
  context.current=structuredClone(savedHistory[0]);
  engine.reconcile(context.current,null);
  const markup=vm.runInContext("state.dashData={current,previous:null};state.tab='overview';renderDashboard()",context);
  assert.match(markup,/16,915/);
  assert.match(markup,/Saved total · plan breakdown unavailable/);
  assert.doesNotMatch(markup,/85 Founder|0 Prana|0\/mo/);
  context.tab='members';
  const members=vm.runInContext('state.tab=tab;renderDashboard()',context);
  assert.match(members,/plan breakdown unavailable/i);
  assert.doesNotMatch(members,/>null<|\$0\/mo/);
});

test('loading older weeks in reverse order preserves all 25 records and recomputes only valid comparisons', async () => {
  context.fetch = async url => ({ok:true,json:async()=>({ok:true,current:structuredClone(savedHistory.find(w=>w.week_of===new URL(url,'http://localhost').searchParams.get('week_of')))})});
  vm.runInContext('state.allWeeksData=[]',context);
  for (const record of [...savedHistory].reverse()) {
    context.date=record.week_of;
    await vm.runInContext('loadWeekRecord(date)',context);
  }
  const result=vm.runInContext('state.allWeeksData',context);
  assert.equal(result.length,25);
  assert.deepEqual(Array.from(result,w=>w.week_of),savedHistory.map(w=>w.week_of));
  assert.equal(result.at(-1).membership.net_growth,-2);
  assert.equal(result.find(w=>w.week_of==='2026-06-08').membership.net_growth,null);
});

test('chat history preserves all 25 dates and legacy totals with gaps for missing plan counts', async () => {
  const before=JSON.stringify(savedHistory);
  const result=await api(chatHandler,{question:'Chart active members and MRR',current:savedHistory.at(-1),history:savedHistory});
  assert.equal(result.ok,true);
  const series=result.charts.flatMap(chart=>chart.series);
  assert.ok(series.some(s=>JSON.stringify(s.values)===JSON.stringify(savedHistory.map(w=>w.membership.active_count))));
  assert.ok(series.some(s=>JSON.stringify(s.values)===JSON.stringify(savedHistory.map(w=>w.revenue.mrr))));
  assert.equal(JSON.stringify(savedHistory),before,'chat must not mutate its history input');
});

test('MindBody revenue categories are mutually exclusive and keep member add-ons outside member revenue', () => {
  const cases = {
    'No Show Fee':'fees', 'Late Cancel Fee':'fees',
    'Single Session':'single_sessions', 'Pilates Reformer Single Session (Member)':'single_sessions',
    '3 Pack Yoga':'packs', '9 Pack Reformer Pilates':'packs',
    'ClassPass':'other', 'Affliate Membership (Yoga)':'other'
  };
  for (const [item, expected] of Object.entries(cases)) {
    context.item=item;
    assert.equal(vm.runInContext('automationRevenueCategory(item)',context),expected,item);
  }
});

test('processing API preserves a reconciled revenue breakdown and rejects one that does not match its total', async () => {
  const input={...week('2026-09-14',102,73,22),active_count:197,mrr:46915,total_weekly_revenue:60245,non_autopay_total:13330,
    automation_breakdown:{fees:2490,single_sessions:7336.5,packs:3494.5,other:9},history:[
      {...week('2026-08-31',103,63,21),non_autopay_total:12499},
      {...week('2026-09-07',109,69,21),non_autopay_total:12683}
    ]};
  let result=await api(processHandler,input);
  assert.deepEqual(result.current.revenue.automation_breakdown,input.automation_breakdown);
  assert.equal(result.current.revenue.total_weekly,60245);
  assert.equal(result.current.revenue.monthly_automation,38512);
  assert.equal(result.current.revenue.monthly_total,85427);
  assert.equal(result.current.revenue.monthly_reporting_weeks,3);
  assert.equal(result.current.revenue.revenue_per_member,238);
  assert.equal(result.current.revenue.mrr_pct,55);
  result=await api(processHandler,{...input,automation_breakdown:{...input.automation_breakdown,other:10}});
  assert.equal(result.current.revenue.automation_breakdown,null);
});

test('revenue view uses one monthly MRR plus every automation week ending in the month', () => {
  context.current=week('2026-09-14',102,73,22);
  context.current.revenue={mrr:46915,total_weekly:60245,pack_and_class:13330,automation_breakdown:{fees:2490,single_sessions:7336.5,packs:3494.5,other:9}};
  context.current.membership.active_count=197;
  engine.reconcile(context.current,week('2026-09-07',109,69,21));
  context.previous=week('2026-09-07',109,69,21);
  context.previous.revenue={mrr:46940,total_weekly:55000,pack_and_class:8060};
  context.aug31={...week('2026-08-31',103,63,21),revenue:{mrr:44246,pack_and_class:12499}};
  context.previous.revenue.pack_and_class=12683;
  vm.runInContext('state.allWeeksData=[aug31,previous,current]',context);
  const markup=vm.runInContext("state.dashData={current,previous};state.tab='revenue';renderDashboard()",context);
  for(const text of ['September 2026 Total Revenue','$85,427','Monthly Member Revenue','$46,915','Monthly MindBody Automation Revenue','$38,512','3 uploaded reporting weeks through Sep 20, 2026','This Week: MindBody Automation','$13,330','Fees','$2,490','Single Sessions','$7,336.50','Packs','$3,494.50','Other Revenue','$9','Previous breakdown unavailable']) assert.ok(markup.includes(text),'Missing '+text);
  assert.doesNotMatch(markup,/Weekly Sales|Total weekly revenue|MRR contribution \+ non-autopay/i);
});

test('a reporting week belongs to the month in which its Sunday falls', () => {
  context.date='2026-08-31';
  assert.equal(vm.runInContext('reportingMonthForWeek(date)',context),'2026-09');
  context.date='2026-08-24';
  assert.equal(vm.runInContext('reportingMonthForWeek(date)',context),'2026-08');
});
