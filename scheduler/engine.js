export const DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const key = x => String(x || '').trim().toLowerCase().replace(/\s+/g,' ');
const classFamily = x => {
  const value=key(x);
  if(value.includes('private'))return value;
  if(value.includes('power reformer'))return 'power reformer pilates';
  if(value.includes('reformer'))return 'reformer pilates';
  if(value.includes('power mat pilates'))return 'heated power mat pilates';
  if(value.includes('mat pilates'))return 'heated mat pilates';
  if(value.includes('ignite'))return 'ignite';
  if(value.includes('sculpt'))return 'heated sculpt';
  if(value.includes('vinyasa'))return 'heated vinyasa';
  return value;
};
// Saved responses can staff a draft; approval remains required for reviewed export.
export const usableAvailability = p => ['submitted','needs_review'].includes(p.status) && !!p.availability;
export function studioCapacity(name) {
  const value=key(name);
  if(value.includes('reformer'))return 6;
  if(/yoga|vinyasa|sculpt|ignite|mat pilates|yin|restorative|hatha/.test(value))return 32;
  return '';
}
export function capacityFor(row,roomCaps={}) {
  const limits=[studioCapacity(row.name),num(row.capacity),num(roomCaps[key(row.room)])].filter(n=>n>0);
  return limits.length?Math.min(...limits):'';
}
const num = x => Number.isFinite(Number(x)) ? Math.max(0, Number(x)) : 0;
export function timeOf(value) {
  const t = String(value ?? '').trim().match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm)?$/i);
  if (!t) return '';
  let h=Number(t[1]), m=Number(t[2]||0);
  if (m>59 || (t[3] ? h<1||h>12 : h>23)) return '';
  if(t[3]) h=h%12+(t[3].toLowerCase()==='pm'?12:0);
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
}
export function minutes(t) { const s=timeOf(t); return s ? Number(s.slice(0,2))*60+Number(s.slice(3)) : NaN; }
export function validDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) && new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s; }
export function normaliseTemplate(rows) {
  const seen=new Set();
  return rows.map((r,i)=>{
    const day = DAYS.find(d=>key(d)===key(r.day)) || '';
    const row={id:String(r.id||i+1),day,time:timeOf(r.time),end_time:timeOf(r.end_time),name:String(r.name||'').trim(),instructor:String(r.instructor||'').trim(),room:String(r.room||'').trim(),capacity:capacityFor(r),locked:!!r.locked,inferred:!!r.inferred,oneOff:!!r.oneOff,sourceReason:r.sourceReason||'',aiDecision:!!r.aiDecision,aiReason:r.aiReason||'',aiOriginalName:r.aiOriginalName||''};
    const signature=JSON.stringify({...row,id:undefined});
    if(seen.has(signature))return null; seen.add(signature);return row;
  }).filter(Boolean).sort((a,b)=>((DAYS.indexOf(a.day)+6)%7-(DAYS.indexOf(b.day)+6)%7)||a.time.localeCompare(b.time));
}

// The dashboard's uploaded timetable is the operational baseline whenever it
// contains the fields needed to create a real weekly slot. Attendance then
// informs changes to this schedule rather than reconstructing it from summary
// metrics alone.
export function templateFromDashboardSchedule(rows) {
  return normaliseTemplate((rows||[]).filter(r=>r?.name&&r?.day&&timeOf(r.time)&&timeOf(r.end_time)));
}
export function analyseHistory(records, month) {
  const unique=new Map();
  for(const r of records) if(validDate(r.week_of) && r.week_of < month+'-01') {
    const prev=unique.get(r.week_of);
    if(!prev || String(r.uploaded_at||'')>=String(prev.uploaded_at||''))unique.set(r.week_of,r);
  }
  const weeks=[...unique.values()].sort((a,b)=>a.week_of.localeCompare(b.week_of));
  const recent=weeks.slice(-8), map=new Map();
  recent.forEach((w,i)=>{
    const weight=1+i/Math.max(1,recent.length-1); // most recent week counts up to twice as much
    for(const c of (w.class_data||w.raw?.class_data||[])) {
      if(!c.name)continue;
      const k=key(c.name), a=map.get(k)||{name:c.name,visits:0,sessions:0,cancels:0,members:0,memberSamples:0,weightedVisits:0,weightedSessions:0,weeks:0,observations:[]};
      const sessions=num(c.sessions_count);
      if(!sessions)continue; // never turn unknown session counts into zero attendance
      a.visits+=num(c.visits);a.sessions+=sessions;a.cancels+=num(c.late_cancels);a.weeks++;
      if(c.member_visits!=null||c.founder_visits!=null){a.members+=num(c.member_visits??c.founder_visits);a.memberSamples++;}
      a.weightedVisits+=num(c.visits)*weight;a.weightedSessions+=sessions*weight;
      a.observations.push({week:w.week_of,average:num(c.visits)/sessions});map.set(k,a);
    }
  });
  const classes=[...map.values()].map(c=>({...c,average:c.visits/c.sessions,score:c.weightedVisits/c.weightedSessions,memberShare:c.memberSamples===c.weeks&&c.visits?c.members/c.visits:null}));
  const visits=classes.reduce((n,c)=>n+c.weightedVisits,0), sessions=classes.reduce((n,c)=>n+c.weightedSessions,0);
  const benchmark=sessions?visits/sessions:0;
  for(const c of classes) { c.action='Needs timetable'; c.reason='Add a complete timetable to compare classes with similar room capacity.'; }
  return {weeks, recent, classes:classes.sort((a,b)=>b.score-a.score), benchmark, latest:weeks.at(-1)||null};
}
export function applyPeerComparisons(analysis, template) {
  const groups=new Map();
  for(const c of analysis.classes){
    const slots=template.filter(r=>key(r.name)===key(c.name));
    const signatures=new Set(slots.filter(r=>r.room&&Number(r.capacity)>0).map(r=>key(r.room)+'|'+Number(r.capacity)));
    c.group=slots.length&&signatures.size===1&&slots.every(r=>r.room&&Number(r.capacity)>0)?[...signatures][0]:null;
    if(c.group){const g=groups.get(c.group)||[];g.push(c);groups.set(c.group,g);}
  }
  for(const c of analysis.classes){
    const peers=c.group?groups.get(c.group):[];
    if(!peers||peers.length<2){c.action='Needs comparison';c.reason='No comparable class group with a confirmed room and capacity.';continue;}
    c.peerAverage=peers.reduce((n,p)=>n+p.weightedVisits,0)/peers.reduce((n,p)=>n+p.weightedSessions,0);
    c.action=c.sessions<4||c.weeks<2?'Collect data':c.score>=c.peerAverage*1.2?'Grow':c.score<c.peerAverage*.7?'Review':'Keep';
    c.reason=c.action==='Collect data'?'Too few measured sessions to change the timetable.':c.action==='Grow'?'At least 20% above the attendance average for classes in the same room and capacity group.':c.action==='Review'?'Below 70% of the attendance average for classes in the same room and capacity group.':'Demand supports keeping this class in its current group.';
  }
  return analysis;
}
function roomResources(room){
  const text=key(room);const prefix=text.match(/^(studio|room)\s+/)?.[0]||'';
  return text.split(/\s*[&,]\s*/).map(r=>/^[a-z0-9]$/.test(r)?prefix+r:r);
}
function sharesRoom(a,b){return a&&b&&roomResources(a).some(r=>roomResources(b).includes(r));}
export function proposeWeekly(template, analysis, mode='demand') {
  const rows=normaliseTemplate(template).map(r=>({...r,original_name:r.aiOriginalName||r.name,decision:r.aiDecision?(r.aiOriginalName?'AI change':'AI addition'):'Keep',reason:r.aiDecision?r.aiReason:'Retained from the weekly timetable.'}));
  const metrics=new Map(analysis.classes.map(c=>[key(c.name),c]));
  const counts=new Map();rows.forEach(r=>counts.set(key(r.name),(counts.get(key(r.name))||0)+1));
  const maxSwaps=Math.floor(rows.length*.1);let changes=0;
  const low=[...rows].sort((a,b)=>(metrics.get(key(a.name))?.score??Infinity)-(metrics.get(key(b.name))?.score??Infinity));
  for(const row of low) {
    const metric=metrics.get(key(row.name));
    if(row.inferred&&!row.aiDecision){row.decision='Proposed';row.reason=row.sourceReason;continue;}
    if(row.aiDecision)continue;
    if(!metric){row.reason='No usable attendance history for this class. Timetable retained.';continue;}
    row.reason=`${metric.score.toFixed(1)} recent weighted check-ins per session across ${metric.sessions} measured sessions. ${metric.reason}`;
    if(mode!=='demand'||row.locked||metric.action!=='Review'||changes>=maxSwaps||counts.get(key(row.name))<=1)continue;
    // Preserve classes used mainly by members until the coordinator reviews them.
    if(metric.memberShare===null||metric.memberShare>=.6)continue;
    const alternative=analysis.classes.find(c=>c.action==='Grow'&&c.group===metric.group&&key(c.name)!==key(row.name)&&rows.some(r=>key(r.instructor)===key(row.instructor)&&r.instructor&&key(r.name)===key(c.name)&&r.room&&key(r.room)===key(row.room)&&minutes(r.end_time)-minutes(r.time)===minutes(row.end_time)-minutes(row.time)));
    if(!alternative)continue;
    const old=row.name;row.name=alternative.name;row.decision='Swap';
    row.reason=`Proposed ${old} → ${row.name}: ${metric.score.toFixed(1)} vs ${alternative.score.toFixed(1)} recent weighted check-ins/session. Instructor, room and duration match an existing timetable pairing. Other weekly ${old} sessions remain. Availability and qualification still require confirmation.`;
    counts.set(key(old),counts.get(key(old))-1);counts.set(key(row.name),(counts.get(key(row.name))||0)+1);changes++;
  }
  return rows;
}

// Build the small set of changes an AI reviewer is permitted to choose from.
// Each option preserves day, time, teacher, room and duration from the live
// timetable, and reuses an instructor/class pairing already present there.
export function buildSafeScheduleOptions(template, analysis) {
  const rows=normaliseTemplate(template), metrics=new Map(analysis.classes.map(c=>[key(c.name),c]));
  const counts=new Map();rows.forEach(r=>counts.set(key(r.name),(counts.get(key(r.name))||0)+1));
  const options=[];
  for(const row of rows){
    const current=metrics.get(key(row.name));
    if(row.locked||!current||current.action!=='Review'||current.memberShare===null||current.memberShare>=.6||counts.get(key(row.name))<=1)continue;
    const candidate=analysis.classes.find(next=>next.action==='Grow'&&key(next.name)!==key(row.name)&&rows.some(pair=>key(pair.name)===key(next.name)&&key(pair.instructor)===key(row.instructor)&&key(pair.room)===key(row.room)&&minutes(pair.end_time)-minutes(pair.time)===minutes(row.end_time)-minutes(row.time)));
    if(!candidate)continue;
    options.push({
      id:`swap:${row.id}:${key(candidate.name)}`,
      templateId:row.id,
      from:row.name,
      to:candidate.name,
      day:row.day,
      time:row.time,
      endTime:row.end_time,
      instructor:row.instructor,
      room:row.room,
      fromScore:Number(current.score.toFixed(2)),
      toScore:Number(candidate.score.toFixed(2)),
      reason:`${row.name} is marked Review while ${candidate.name} is marked Grow. The existing ${row.instructor} / ${row.room} / ${row.time} pairing is retained.`
    });
  }
  return options;
}

export function findEveningGaps(template,{start='18:00',end='20:00',blockMinutes=60}={}){
  const rows=normaliseTemplate(template), first=minutes(start), last=minutes(end), gaps=[];
  if(!(first>=0&&last>first&&Number.isInteger(blockMinutes)&&blockMinutes>0))return gaps;
  for(const day of [...DAYS.slice(1),DAYS[0]])for(let time=first;time+blockMinutes<=last;time+=blockMinutes){
    const covered=rows.some(row=>row.day===day&&minutes(row.time)<=time&&minutes(row.end_time)>=time+blockMinutes);
    if(!covered)gaps.push({key:`${day}|${time}`,day,start:time,end:time+blockMinutes});
  }
  return gaps;
}

// Evening additions are generated only from approved qualifications and
// availability. The model chooses among these candidates; it cannot invent a
// class, instructor, time, room, or capacity.
export function buildEveningScheduleOptions(template,analysis,profiles,{month,roomCaps={}}={}){
  const rows=normaliseTemplate(template), submitted=(profiles||[]).filter(p=>p.month===month&&usableAvailability(p));
  const fmt=value=>`${String(Math.floor(value/60)).padStart(2,'0')}:${String(value%60).padStart(2,'0')}`;
  const familyMetrics=new Map();
  for(const metric of analysis.classes||[]){const family=classFamily(metric.name),current=familyMetrics.get(family)||{visits:0,sessions:0,weeks:0};current.visits+=num(metric.weightedVisits||metric.visits);current.sessions+=num(metric.weightedSessions||metric.sessions);current.weeks=Math.max(current.weeks,num(metric.weeks));familyMetrics.set(family,current);}
  const monthDates=[];if(/^\d{4}-\d{2}$/.test(month||'')){const [year,mon]=month.split('-').map(Number),days=new Date(Date.UTC(year,mon,0)).getUTCDate();for(let d=1;d<=days;d++){const date=`${month}-${String(d).padStart(2,'0')}`;monthDates.push({date,day:DAYS[new Date(date+'T12:00:00Z').getUTCDay()]});}}
  const rooms=[...new Map(rows.filter(r=>r.room).map(r=>[key(r.room),{name:r.room,capacity:Number(r.capacity)||Number(roomCaps[key(r.room)])||''}])).values()];
  const options=[];
  for(const gap of findEveningGaps(rows)){
    const candidates=[];
    for(const profile of submitted){
      const a=profile.availability,window=(a.windows||[]).find(w=>w.day===gap.day&&minutes(w.start)<=gap.start&&minutes(w.end)>=gap.end);if(!window)continue;
      const dates=monthDates.filter(d=>d.day===gap.day),availableDates=dates.filter(d=>!(a.datesOff||[]).includes(d.date)).length;if(!availableDates)continue;
      const existingTeacher=rows.filter(r=>r.day===gap.day&&key(r.instructor)===key(profile.instructor));
      const dayLimit=Number(a.maxDaily)||Infinity;if(existingTeacher.length>=dayLimit)continue;
      for(const className of a.classes||[]){
        const family=classFamily(className),metric=familyMetrics.get(family),sameClass=rows.filter(r=>classFamily(r.name)===family),teacherPair=sameClass.some(r=>key(r.instructor)===key(profile.instructor));
        const preferredRooms=[...sameClass.filter(r=>r.room),...rows.filter(r=>key(r.instructor)===key(profile.instructor)&&r.room),...rooms.map(r=>({room:r.name,capacity:r.capacity}))];
        const roomRow=preferredRooms.find(candidate=>!rows.some(r=>r.day===gap.day&&sharesRoom(r.room,candidate.room)&&minutes(r.time)<gap.end&&gap.start<minutes(r.end_time)));
        const room=roomRow?.room||'',capacity=Number(roomRow?.capacity)||Number(roomCaps[key(room)])||'';
        const score=(metric?.sessions?metric.visits/metric.sessions:0)+(teacherPair?3:0)+sameClass.filter(r=>r.day===gap.day).length*2+sameClass.filter(r=>r.time===fmt(gap.start)).length+availableDates/dates.length;
        candidates.push({
          id:`add:${gap.day.toLowerCase()}:${fmt(gap.start).replace(':','')}:${key(className).replace(/[^a-z0-9]+/g,'-')}:${key(profile.instructor).replace(/[^a-z0-9]+/g,'-')}`,
          type:'add',gapKey:gap.key,day:gap.day,time:fmt(gap.start),endTime:fmt(gap.end),className,instructor:profile.instructor,room,capacity,score:Number(score.toFixed(2)),
          availabilityCoverage:`${availableDates}/${dates.length}`,
          reason:`Approved to teach ${className} during this evening block on ${availableDates} of ${dates.length} ${gap.day}s. ${metric?.sessions?`${(metric.visits/metric.sessions).toFixed(1)} weighted check-ins per session from uploaded attendance.`:'No reliable attendance average yet.'} ${teacherPair?'This instructor/class pairing appears in the uploaded timetable.':'This is a qualified new pairing from submitted availability.'}`
        });
      }
    }
    const seen=new Set();candidates.sort((a,b)=>b.score-a.score||a.className.localeCompare(b.className)||a.instructor.localeCompare(b.instructor));
    for(const candidate of candidates)if(!seen.has(classFamily(candidate.className))&&seen.size<5){seen.add(classFamily(candidate.className));options.push(candidate);}
  }
  return options;
}

// Build optional growth choices from approved qualifications and availability.
// These are deliberately broader than the required evening gaps, but every
// choice still names a real instructor, qualified class and available window.
export function buildGrowthScheduleOptions(template,analysis,profiles,{month,duration=60,limit=80}={}){
  const rows=normaliseTemplate(template),submitted=(profiles||[]).filter(p=>p.month===month&&usableAvailability(p));
  const metrics=new Map((analysis.classes||[]).map(metric=>[classFamily(metric.name),metric]));
  const fmt=value=>`${String(Math.floor(value/60)).padStart(2,'0')}:${String(value%60).padStart(2,'0')}`;
  const candidates=[];
  for(const profile of submitted){
    const a=profile.availability,teacherRows=rows.filter(r=>key(r.instructor)===key(profile.instructor));
    const weeklyLimit=Number(a.maxWeekly)||Infinity;
    if(teacherRows.length>=weeklyLimit)continue;
    for(const window of a.windows||[]){
      const first=minutes(window.start),last=minutes(window.end),daily=teacherRows.filter(r=>r.day===window.day).length,dailyLimit=Number(a.maxDaily)||Infinity;
      if(!(first>=0&&last>first)||daily>=dailyLimit)continue;
      for(let start=Math.ceil(first/30)*30;start+duration<=last;start+=30){
        const end=start+duration;
        if(teacherRows.some(r=>r.day===window.day&&start<minutes(r.end_time)&&minutes(r.time)<end))continue;
        for(const className of a.classes||[]){
          if(rows.some(r=>r.day===window.day&&r.time===fmt(start)&&classFamily(r.name)===classFamily(className)))continue;
          const metric=metrics.get(classFamily(className)),samePair=rows.some(r=>classFamily(r.name)===classFamily(className)&&key(r.instructor)===key(profile.instructor));
          const score=(metric?.score||0)+(samePair?3:0)-Math.abs(start-18*60)/720;
          candidates.push({
            id:`grow:${window.day.toLowerCase()}:${fmt(start).replace(':','')}:${key(className).replace(/[^a-z0-9]+/g,'-')}:${key(profile.instructor).replace(/[^a-z0-9]+/g,'-')}`,
            type:'add',required:false,gapKey:`growth|${window.day}|${start}`,day:window.day,time:fmt(start),endTime:fmt(end),className,instructor:profile.instructor,room:'',capacity:'',score:Number(score.toFixed(2)),availabilityCoverage:'approved',
            reason:`Optional growth slot within ${profile.instructor}'s approved ${window.day} availability. They are qualified for ${className}. ${metric?.sessions?`${metric.score.toFixed(1)} weighted check-ins per session across ${metric.sessions} measured sessions.`:'No reliable attendance average yet.'}`
          });
        }
      }
    }
  }
  candidates.sort((a,b)=>b.score-a.score||a.day.localeCompare(b.day)||a.time.localeCompare(b.time));
  const perGap=new Map(),result=[];
  for(const candidate of candidates){const count=perGap.get(candidate.gapKey)||0;if(count>=3)continue;perGap.set(candidate.gapKey,count+1);result.push(candidate);if(result.length>=limit)break;}
  return result;
}

// Treat model output as a selection from the allow-listed options above.
// This keeps the model out of the business of inventing rooms, staff, times,
// capacities, or classes, while letting it make a data-informed choice.
export function applySafeScheduleOptions(template, options, selectedIds) {
  const allowed=new Map(options.map(option=>[option.id,option]));
  const max=Math.floor(normaliseTemplate(template).length*.1);
  const selected=[], usedRows=new Set(),usedGaps=new Set();let swaps=0;
  for(const id of selectedIds||[]){
    const option=allowed.get(id);
    if(!option)continue;
    if(option.type==='add'){
      const overlaps=selected.some(chosen=>chosen.type==='add'&&chosen.day===option.day&&key(chosen.instructor)===key(option.instructor)&&minutes(chosen.time)<minutes(option.endTime)&&minutes(option.time)<minutes(chosen.endTime));
      if(usedGaps.has(option.gapKey)||overlaps)continue;selected.push(option);usedGaps.add(option.gapKey);continue;
    }
    if(usedRows.has(option.templateId)||swaps>=max)continue;
    selected.push(option);usedRows.add(option.templateId);swaps++;
  }
  // The evening brief is mandatory. If the model omits a block, use the
  // highest-scoring prevalidated candidate for that block.
  for(const option of options)if(option.type==='add'&&option.required!==false&&!usedGaps.has(option.gapKey)){selected.push(option);usedGaps.add(option.gapKey);}
  const selectedByRow=new Map(selected.filter(option=>option.type!=='add').map(option=>[option.templateId,option]));
  const additions=selected.filter(option=>option.type==='add').map((option,index)=>({id:`ai-addition-${index+1}-${option.day}-${option.time}`,day:option.day,time:option.time,end_time:option.endTime,name:option.className,instructor:option.instructor,room:option.room,capacity:option.capacity,locked:false,inferred:true,aiDecision:true,aiReason:`AI addition: ${option.reason}`}));
  return {
    template:normaliseTemplate([...normaliseTemplate(template).map(row=>{
      const option=selectedByRow.get(row.id);
      return option?{...row,name:option.to,aiDecision:true,aiOriginalName:option.from,aiReason:`AI-selected change: ${option.from} → ${option.to}. ${option.reason}`} : row;
    }),...additions]),
    selected
  };
}
export function generateMonth({month, template, analysis, mode='demand', closures=[], unavailable=[], buffer=0, maxDaily=0, availability=[]}) {
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||Number(month.slice(0,4))<2000||Number(month.slice(0,4))>2100)throw Error('Choose a month between 2000 and 2100.');
  if(!template.length)throw Error('No class slots could be proposed from this history.');
  const weekly=proposeWeekly(template,analysis,mode), rows=[];
  const [year,mon]=month.split('-').map(Number), days=new Date(Date.UTC(year,mon,0)).getUTCDate();
  const closed=new Set(closures), skipped=[];
  for(let day=1;day<=days;day++) {
    const date=`${month}-${String(day).padStart(2,'0')}`, weekday=DAYS[new Date(date+'T12:00:00Z').getUTCDay()];
    if(closed.has(date)){skipped.push(date);continue;}
    for(const w of weekly.filter(x=>x.day===weekday&&(!x.oneOff||!rows.some(r=>r.templateId===x.id))))rows.push({...w,templateId:w.id,id:date+'-'+w.id,date,issues:[]});
  }
  assignFromAvailability(rows,availability,{month,buffer,maxDaily,unavailable});
  const missingDays=weekly.filter(w=>!w.day).length;
  const conflicts=validateRows(rows,{unavailable,buffer,maxDaily});
  return {month, rows, weekly, skipped, days, missingDays, conflicts, changes:weekly.filter(w=>w.decision==='Swap').length, generatedAt:new Date().toISOString()};
}
export function validateRows(rows,{unavailable=[],buffer=0,maxDaily=0,confirmed=false}={}) {
  rows.forEach(r=>{
    r.issues=[];
    if(r.availabilityNeedsReview)r.issues.push('Saved availability awaiting coordinator review');
    for(const [field,label] of [['name','Class'],['instructor','Instructor'],['room','Room'],['time','Start time'],['end_time','End time'],['capacity','Capacity']])if(!r[field]&&!(field==='instructor'&&r.coverage==='uncovered'))r.issues.push(label+' missing');
    if(r.coverage==='uncovered')r.issues.push('No saved instructor fits this class, day and workload');
    if(r.inferred&&!confirmed)r.issues.push('Proposed slot: confirm duration, room and availability');
    if(!validDate(r.date))r.issues.push('Invalid date');
    if(r.time&&r.end_time&&!(minutes(r.end_time)>minutes(r.time)))r.issues.push('End time must follow start time');
    if(r.capacity&&(!Number.isInteger(Number(r.capacity))||Number(r.capacity)<1))r.issues.push('Invalid capacity');
    if(unavailable.some(u=>key(u.instructor)===key(r.instructor)&&u.date===r.date))r.issues.push('Instructor unavailable');
  });
  for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){
    const a=rows[i],b=rows[j];if(a.date!==b.date)continue;
    const overlap=minutes(a.time)<minutes(b.end_time)+num(buffer)&&minutes(b.time)<minutes(a.end_time)+num(buffer);
    if(!overlap)continue;
    if(a.instructor&&key(a.instructor)===key(b.instructor)){a.issues.push('Instructor overlap / break');b.issues.push('Instructor overlap / break');}
    if(sharesRoom(a.room,b.room)){a.issues.push('Room overlap / turnaround');b.issues.push('Room overlap / turnaround');}
  }
  if(num(maxDaily)>0){const counts=new Map();for(const r of rows){const k=r.date+'|'+key(r.instructor);counts.set(k,(counts.get(k)||0)+1);}for(const r of rows)if(counts.get(r.date+'|'+key(r.instructor))>Number(maxDaily))r.issues.push('Instructor daily limit exceeded');}
  rows.forEach(r=>r.issues=[...new Set(r.issues)]);
  return rows.filter(r=>r.issues.length).length;
}
export function toCSV(headers, rows) {
  const cell=v=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
  return '\uFEFF'+[headers,...rows].map(r=>r.map(cell).join(',')).join('\r\n');
}
export function scheduleCSV(result, {confirmed=false,timezone='',sourceWeek=''}={}) {
  return toCSV(['Date','Day','Start Time','End Time','Class','Instructor','Room','Capacity','Timezone','Status','Decision','Original Class','Reason','Issues','Source Week','Availability','Availability Updated'],result.rows.map(r=>[r.date,r.day,r.time,r.end_time,r.name,r.instructor,r.room,r.capacity,timezone,confirmed&&!r.issues.length?'Reviewed draft':'Needs review',r.decision,r.original_name,r.reason,r.issues.join('; '),sourceWeek,r.coverage||'unconfirmed',r.availabilityRevision||'']));
}
export function parseCSV(text) {
  const rows=[];let row=[],field='',quoted=false;
  text=String(text).replace(/^\uFEFF/,'');
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}
    else if(c===','&&!quoted){row.push(field);field='';}
    else if((c==='\r'||c==='\n')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);if(row.some(v=>v.trim()))rows.push(row);row=[];field='';}
    else field+=c;
  }
  if(quoted)throw Error('CSV has an unclosed quoted field.');
  row.push(field);if(row.some(v=>v.trim()))rows.push(row);
  if(rows.length<2)throw Error('CSV needs a header and at least one class.');
  const headers=rows.shift().map(key);
  if(new Set(headers).size!==headers.length)throw Error('CSV has duplicate column names.');
  return rows.map((values,index)=>{if(values.length!==headers.length)throw Error(`CSV row ${index+2} has the wrong number of columns.`);return Object.fromEntries(headers.map((h,i)=>[h,values[i]]));});
}
export function templateFromCSV(text) {
  const data=parseCSV(text), headers=Object.keys(data[0]);
  if(!headers.some(h=>['class','class name','name','description'].includes(h))||!headers.some(h=>['day','weekday','day of week'].includes(h)))throw Error('Use the weekly template headers: Day, Start Time, End Time, Class, Instructor, Room, Capacity.');
  const take=(r,keys)=>keys.map(k=>r[k]).find(x=>x?.trim())||'';
  return normaliseTemplate(data.map(r=>({day:take(r,['day','weekday','day of week']),time:take(r,['start time','time']),end_time:take(r,['end time']),name:take(r,['class','class name','name','description']),instructor:take(r,['instructor','teacher','staff']),room:take(r,['room','studio','location']),capacity:take(r,['capacity','max capacity']),locked:key(r.locked)==='true'})));
}

// Build an explicitly provisional weekly rhythm from the attendance summaries.
// The marginal favourite day/time/teacher are preferences, not evidence of a joint session.
export function inferTemplate(analysis,{duration=60,buffer=0,maxDaily=0,mode='demand',roomCaps={}}={}) {
  if(!analysis.recent.length)throw Error('No attendance history was loaded for this month.');
  duration=Number(duration);if(!Number.isInteger(duration)||duration<15||duration>180)throw Error('Suggested duration must be 15–180 minutes.');
  const roomVotes=new Map(), byClass=new Map(), globalDays=new Map(), globalTimes=new Map(), exactSessions=new Map();
  const add=(map,k,n)=>{if(k)map.set(k,(map.get(k)||0)+n);};
  analysis.recent.forEach((w,i)=>{
    const weight=1+i/Math.max(1,analysis.recent.length-1);
    for(const session of w.session_data||[]){if(session.name&&DAYS.includes(session.day)&&timeOf(session.time)&&session.instructor){const k=key(session.name), list=exactSessions.get(k)||[];list.push({...session,time:timeOf(session.time)});exactSessions.set(k,list);}}
    for(const r of w.class_schedule||[])if(r.instructor&&r.room&&key(r.instructor)!=='teacher'){
      const votes=roomVotes.get(key(r.instructor))||new Map();add(votes,r.room,1);roomVotes.set(key(r.instructor),votes);
    }
    for(const d of w.peak_days||[])if(DAYS.includes(d.day))add(globalDays,d.day,num(d.visits)*weight);
    for(const t of w.peak_times||[])if(timeOf(t.time))add(globalTimes,timeOf(t.time),num(t.visits)*weight);
    for(const c of w.class_data||[]){
      if(!c.name||!num(c.sessions_count))continue;
      const k=key(c.name),a=byClass.get(k)||{name:c.name,sessions:0,days:new Map(),times:new Map(),instructors:new Map(),seen:0,last:w.week_of};
      a.sessions+=num(c.sessions_count)*weight;a.seen++;a.last=w.week_of;
      if(DAYS.includes(c.top_day))add(a.days,c.top_day,weight);
      if(timeOf(c.top_time))add(a.times,timeOf(c.top_time),weight);
      if(c.top_instructor)add(a.instructors,c.top_instructor,weight);
      byClass.set(k,a);
    }
  });
  const totalWeight=analysis.recent.reduce((n,_,i)=>n+1+i/Math.max(1,analysis.recent.length-1),0);
  const lastTwo=analysis.recent.slice(-2).map(w=>w.week_of);
  const active=[...byClass.values()].filter(c=>lastTwo.includes(c.last));
  for(const c of analysis.classes)if(!active.some(a=>key(a.name)===key(c.name))){c.action='Not in recent uploads';c.reason='Not observed in the latest two loaded weeks; excluded from the proposed month.';}
  const rows=[], metrics=new Map(analysis.classes.map(c=>[key(c.name),c]));
  const preference=(map,k)=>map.size?(map.get(k)||0)/Math.max(...map.values()):0;
  const allDays=[...globalDays.keys()];if(!allDays.length)for(const c of active)for(const day of c.days.keys())if(!allDays.includes(day))allDays.push(day);
  const desired=new Map(active.map(c=>[key(c.name),c.seen===1?1:Math.max(1,Math.round(c.sessions/totalWeight))]));
  for(const c of active) {
    const m=metrics.get(key(c.name));if(m?.sessions>=4&&m.weeks>=3){
      const old=m.observations.slice(0,-2),recent=m.observations.slice(-2);
      const mean=a=>a.reduce((n,x)=>n+x.average,0)/a.length;
      const change=old.length&&mean(old)>0?mean(recent)/mean(old)-1:0;
      m.trend=change;m.action=change>=.15?'Grow':change<=-.15?'Review':'Keep';
      m.reason=`${change>=0?'+':''}${Math.round(change*100)}% attendance per session in the latest two observations versus earlier observations for this same class. Historical capacity changes are unknown.`;
      if(mode==='demand'&&change>=.15&&c.seen>1)desired.set(key(c.name),Math.max(1,Math.round(desired.get(key(c.name))*1.1)));
      // Do not automatically remove offerings from aggregate attendance alone.
    }else if(m){m.action='Collect data';m.reason='Insufficient repeated observations for a reliable trend. One-off events need confirmation before repeating.';}
  }
  // Fill repeated rounds so one high-frequency class does not take every prime slot first.
  const ordered=active.sort((a,b)=>(metrics.get(key(b.name))?.trend||0)-(metrics.get(key(a.name))?.trend||0));
  const max=Math.max(0,...desired.values());
  for(let round=0;round<max;round++)for(const c of ordered){
    if(round>=desired.get(key(c.name)))continue;
    const candidates=[];
    const observedTimes=[...new Set([...c.times.keys(),...globalTimes.keys()])];
    const times=[...observedTimes];
    if(observedTimes.length){const low=Math.min(...observedTimes.map(minutes)),high=Math.max(...observedTimes.map(minutes));for(let t=low;t<=high;t+=30){const value=`${String(Math.floor(t/60)).padStart(2,'0')}:${String(t%60).padStart(2,'0')}`;if(!times.includes(value))times.push(value);}}
    const exact=exactSessions.get(key(c.name))||[];
    if(exact.length){for(const x of exact){if(!times.includes(x.time))times.push(x.time);if(!c.instructors.has(x.instructor))c.instructors.set(x.instructor,.5);}}
    const instructors=[...c.instructors.entries()].sort((a,b)=>b[1]-a[1]);
    for(const day of allDays)for(const time of times)for(const [instructor,teacherScore] of instructors){
      if(exact.length&&!exact.some(s=>s.day===day&&s.time===time&&key(s.instructor)===key(instructor)))continue;
      const observed=exact.find(s=>s.day===day&&s.time===time&&key(s.instructor)===key(instructor)&&timeOf(s.end_time));
      const start=minutes(time),end=observed&&minutes(observed.end_time)>start?minutes(observed.end_time):start+duration;if(end>1439)continue;
      const votes=[...(roomVotes.get(key(instructor))||new Map()).entries()].sort((a,b)=>b[1]-a[1]);
      const total=votes.reduce((n,v)=>n+v[1],0);
      const room=votes[0]&&votes[0][1]/total>=.8?votes[0][0]:'';
      const occupied=rows.filter(r=>r.day===day&&minutes(r.time)<end+Number(buffer)&&start<minutes(r.end_time)+Number(buffer));
      if(occupied.some(r=>key(r.instructor)===key(instructor)||sharesRoom(r.room,room)))continue;
      if(Number(maxDaily)>0&&rows.filter(r=>r.day===day&&key(r.instructor)===key(instructor)).length>=Number(maxDaily))continue;
      if(rows.some(r=>r.day===day&&r.time===time&&key(r.name)===key(c.name)))continue;
      const dailyCount=rows.filter(r=>r.day===day&&key(r.name)===key(c.name)).length;
      const score=preference(c.days,day)*2+preference(c.times,time)*2+preference(globalDays,day)+preference(globalTimes,time)*.5+teacherScore/Math.max(...c.instructors.values())-dailyCount*2-(observedTimes.includes(time)?0:2);
      candidates.push({day,time,end_time:`${String(Math.floor(end/60)).padStart(2,'0')}:${String(end%60).padStart(2,'0')}`,instructor,room,score});
    }
    candidates.sort((a,b)=>b.score-a.score||DAYS.indexOf(a.day)-DAYS.indexOf(b.day)||a.time.localeCompare(b.time));
    const best=candidates[0]||{day:'',time:'',end_time:'',instructor:instructors[0]?.[0]||'',room:''};
    const metric=metrics.get(key(c.name));
    rows.push({id:String(rows.length+1),day:best.day,time:best.time,end_time:best.end_time,instructor:best.instructor,room:best.room,capacity:roomCaps[key(best.room)]||'',name:c.name,locked:false,inferred:true,oneOff:c.seen===1,sourceReason:`Proposed from attendance: ${(c.sessions/totalWeight).toFixed(1)} measured sessions/week; ${metric?.score.toFixed(1)||'unknown'} weighted check-ins/session. ${metric?.reason||''} ${exact.length?'Day, time and instructor match an observed attendance session.':'Day, time and instructor are combined preferences, not a verified historical booking.'} ${duration}-minute duration assumed; room ${best.room?'inferred from instructor history':'unconfirmed'}; capacity and availability unconfirmed.`});
  }
  return rows;
}

export function assignFromAvailability(rows, profiles, {month,buffer=0,maxDaily=0,unavailable=[]}={}) {
  const submitted=profiles.filter(p=>p.month===month&&usableAvailability(p));
  const assigned=[], weekKey=date=>{const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.toISOString().slice(0,10);};
  for(const row of rows){
    const duration=minutes(row.end_time)-minutes(row.time), candidates=[];
    row.suggestedInstructor=row.instructor;
    if(!(duration>0)){row.instructor='';row.coverage='uncovered';continue;}
    for(const profile of submitted){
      const a=profile.availability,instructor=profile.instructor;
      if(!(a.classes||[]).some(c=>classFamily(c)===classFamily(row.name))||(a.datesOff||[]).includes(row.date)||unavailable.some(u=>key(u.instructor)===key(instructor)&&u.date===row.date))continue;
      const teacherRows=assigned.filter(r=>key(r.instructor)===key(instructor));
      const daily=teacherRows.filter(r=>r.date===row.date).length, weekly=teacherRows.filter(r=>weekKey(r.date)===weekKey(row.date)).length;
      const dayLimits=[Number(a.maxDaily),Number(maxDaily)].filter(n=>n>0),dayLimit=dayLimits.length?Math.min(...dayLimits):Infinity;
      if(daily>=dayLimit||Number(a.maxWeekly)>0&&weekly>=Number(a.maxWeekly))continue;
      for(const window of a.windows||[]){
        if(window.day!==row.day)continue;
        const first=minutes(window.start),last=minutes(window.end);
        const starts=[minutes(row.time)];for(let start=first;start+duration<=last;start+=15)if(!starts.includes(start))starts.push(start);
        for(const start of starts){const end=start+duration;if(start<first||end>last)continue;
          if(assigned.some(r=>r.date===row.date&&(key(r.instructor)===key(instructor)||sharesRoom(r.room,row.room))&&start<minutes(r.end_time)+Number(buffer)&&minutes(r.time)<end+Number(buffer)))continue;
          const score=(key(instructor)===key(row.suggestedInstructor)?5:0)-Math.abs(start-minutes(row.time))/60-daily*.5-weekly*.05;
          candidates.push({instructor,start,end,score,availabilityRevision:profile.updated_at,availabilityNeedsReview:profile.status==='needs_review'});
        }
      }
    }
    candidates.sort((a,b)=>b.score-a.score||a.instructor.localeCompare(b.instructor)||a.start-b.start);
    const choice=candidates[0];
    if(choice){
      const fmt=m=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
      const changed=key(row.instructor)!==key(choice.instructor)||minutes(row.time)!==choice.start;
      row.instructor=choice.instructor;row.time=fmt(choice.start);row.end_time=fmt(choice.end);row.coverage='covered';row.availabilityRevision=choice.availabilityRevision;row.availabilityNeedsReview=choice.availabilityNeedsReview;
      row.reason+=` Assigned within ${choice.instructor}'s submitted availability${changed?'; time or teacher adjusted to fit':''}.`;
      assigned.push(row);
    }else{row.instructor='';row.coverage='uncovered';row.reason+=' Uncovered: no confirmed instructor fits this class, day and remaining workload. The displayed time remains a proposed slot.';}
  }
  return rows;
}
export function validateAvailability(rows,profiles,{month,buffer=0}={}){
 const confirmed=profiles.filter(p=>p.month===month&&usableAvailability(p));
 const weekKey=date=>{const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.toISOString().slice(0,10);};
 for(const row of rows){
  if(!row.instructor)continue;
  const p=confirmed.find(p=>key(p.instructor)===key(row.instructor)),a=p?.availability;
  row.availabilityNeedsReview=p?.status==='needs_review';
  if(row.availabilityNeedsReview)row.issues.push('Saved availability awaiting coordinator review');
  const valid=a&&(a.classes||[]).some(c=>classFamily(c)===classFamily(row.name))&&!(a.datesOff||[]).includes(row.date)&&(a.windows||[]).some(w=>w.day===row.day&&minutes(row.time)>=minutes(w.start)&&minutes(row.end_time)<=minutes(w.end));
  if(!valid){row.issues.push('Outside confirmed instructor availability');row.coverage='uncovered';continue;}
  const teacherRows=rows.filter(r=>key(r.instructor)===key(row.instructor));
  if(a.maxDaily&&teacherRows.filter(r=>r.date===row.date).length>a.maxDaily)row.issues.push('Submitted daily limit exceeded');
  if(a.maxWeekly&&teacherRows.filter(r=>weekKey(r.date)===weekKey(row.date)).length>a.maxWeekly)row.issues.push('Submitted weekly limit exceeded');
  row.issues=[...new Set(row.issues)];
 }
 return rows.filter(r=>r.issues.length).length;
}
