/* Retention evidence is independent of membership counts and MRR. */
(function(root) {
  const clean = value => String(value ?? '').trim();
  const key = value => clean(value).toLowerCase();
  const field = (row, names) => {
    for (const name of names) {
      const found = Object.keys(row || {}).find(k => key(k) === key(name));
      const value = found ? clean(row[found]) : '';
      if (value && value !== '-') return value;
    }
    return '';
  };
  const number = value => value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
  const date = value => root.PranaMembership.date(value);
  const timeKey=value=>{
    const m=clean(value).match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
    if(!m) return key(value).replace(/\s/g,'');
    let hour=Number(m[1]);if(m[3])hour=hour%12+(m[3].toLowerCase()==='pm'?12:0);
    return String(hour*60+Number(m[2]));
  };
  const nameKey = value => key(value).normalize('NFKD').replace(/[^\p{L}\p{N}]/gu,'');
  const sameName = (a,b) => a && b && nameKey(a) === nameKey(b);
  function match(person, rows, identify) {
    for (const identity of ['id','email','phone']) {
      if (!person[identity]) continue;
      let matches = rows.filter(row => identify(row)[identity] === person[identity]);
      if (matches.length > 1) {
        const ids=new Set(matches.map(r=>identify(r).id).filter(Boolean));
        const names=new Set(matches.map(r=>key(identify(r).name)));
        if (ids.size!==1 || names.size!==1 || !identify(matches[0]).name) return null;
        const combined={...matches[0]};
        combined._conflicting_counts = new Set(matches.map(r=>field(r,['Check Ins 30 Day']))).size>1;
        if (combined._conflicting_counts) combined['Check Ins 30 Day']='';
        combined.Last=matches.map(r=>date(field(r,['Last','Last Visit']))).filter(Boolean).sort().at(-1)||'';
        if(new Set(matches.map(r=>field(r,['Member Since']))).size>1) combined['Member Since']='';
        combined.Freeze=matches.some(r=>key(field(r,['Freeze']))==='yes')?'Yes':'No';
        matches=[combined];
      }
      if (matches.length === 1) {
        const other = identify(matches[0]);
        const samePhone=person.phone && person.phone===other.phone;
        const sameEmail=person.email && person.email===other.email;
        if (identity === 'email' && !sameName(person.name,other.name) && !samePhone) continue;
        if (identity === 'phone' && (!sameName(person.name,other.name) || (person.email && other.email && !sameEmail))) continue;
        if (identity === 'id' && person.name && other.name && !sameName(person.name,other.name) && !sameEmail && !samePhone) continue;
        if (person.id && other.id && person.id !== other.id && !sameName(person.name,other.name) && !samePhone) continue;
        return matches[0];
      }
    }
    return null;
  }
  function build({active, retention, attendance, week, identify, name, plan, phone, profiles=[], otherAttendance=[], history=[], coverage=null}) {
    const identifyRow=identify,identityCache=new WeakMap();
    identify=row=>{if(!identityCache.has(row))identityCache.set(row,identifyRow(row));return identityCache.get(row);};
    const weekEnd = new Date(week+'T00:00:00Z');
    weekEnd.setUTCDate(weekEnd.getUTCDate()+6);
    const end = weekEnd.toISOString().slice(0,10);
    const today=new Date().toISOString().slice(0,10);
    const summaryAsOf=[end,...retention.map(r=>date(field(r,['Last','Last Visit']))).filter(d=>d && d<=today)].sort().at(-1);
    const asOf=coverage?.end || summaryAsOf;
    const monthStart=new Date(Date.parse(asOf)-29*86400000).toISOString().slice(0,10);
    if(coverage && (!date(coverage.start)||!date(coverage.end)||coverage.start>monthStart||coverage.end<summaryAsOf||coverage.end>today)) throw Error('Visit history must cover at least 30 days through the latest reporting/visit date, with no future dates.');
    if(coverage && history.some(r=>{const d=date(field(r,['Date']));return !d||d<coverage.start||d>coverage.end;})) throw Error('Visit history rows fall outside the declared export dates.');
    if(coverage) {
      if(history.some(r=>!identify(r).id || !/^(signed in|checked in|attended|absent|late cancel|cancelled|canceled|no show|no-show)$/.test(key(field(r,['Status']))))) throw Error('Visit history requires exact client IDs and recognized attendance statuses on every row.');
      const eventIdentity=r=>[identify(r).id,date(field(r,['Date'])),timeKey(field(r,['Start time','Time'])),key(field(r,['Description','Visit Type']))].join('|');
      const signed=r=>/^(signed in|checked in|attended)$/.test(key(field(r,['Status'])));
      const historyEvents=new Set(history.filter(signed).map(eventIdentity));
      if(attendance.some(r=>signed(r)&&date(field(r,['Date']))>=coverage.start&&date(field(r,['Date']))<=coverage.end&&!historyEvents.has(eventIdentity(r)))) throw Error('Visit history is missing confirmed weekly attendance. Export all clients, services and locations for the full selected range.');
    }
    const eventsById=new Map(),eventsByEmail=new Map();
    for(const event of [...attendance,...otherAttendance,...history]) {
      const identity=identify(event);
      const index=identity.id?eventsById:eventsByEmail;
      const value=identity.id||identity.email;
      if(value){if(!index.has(value))index.set(value,[]);index.get(value).push(event);}
    }
    const people = active.map(row => {
      const person = identify(row);
      const profile=match(person,profiles.filter(r=>identify(r).id),identify);
      const source = match(person, retention, identify) || (profile ? match(identify(profile),retention,identify) : null);
      const sourcePerson = source ? identify(source) : {};
      const ids = new Set([person.id,sourcePerson.id,profile && identify(profile).id].filter(Boolean));
      const seenVisits=new Set();
      const eventRows=[...new Set([...ids].flatMap(id=>eventsById.get(id)||[]).concat(eventsByEmail.get(person.email)||[]))];
      const eventKey=v=>[date(field(v,['Date'])),timeKey(field(v,['Start time','Time'])),key(field(v,['Description','Visit Type']))].join('|');
      const matchesVisit=v=>{const identity=identify(v);return identity.id?ids.has(identity.id):person.email && person.email===identity.email && sameName(person.name,identity.name);};
      const negatives=new Set(eventRows.filter(v=>matchesVisit(v) && (/^(absent|late cancel|cancelled|canceled|no show|no-show)$/.test(key(field(v,['Status']))) || key(field(v,['No-show']))==='yes' || key(field(v,['Late Cancel']))==='yes')).map(eventKey));
      let ambiguousVisit=false;
      const verifiedVisits = eventRows.filter(visit => {
        const id = identify(visit);
        const matched = id.id ? ids.has(id.id) : person.email && person.email === id.email && sameName(person.name,id.name);
        const status = key(field(visit,['Status'])) || (key(field(visit,['Late Cancel']))==='no' && key(field(visit,['No-show']))==='no' ? 'attended' : '');
        const day = date(field(visit,['Date']));
        const session=eventKey(visit);
        if(!matched || !/^(signed in|checked in|attended)$/.test(status) || !day || day<(coverage?.start||week) || day>asOf || seenVisits.has(session)) return false;
        if(negatives.has(session)){ambiguousVisit=true;return false;}
        seenVisits.add(session);
        return true;
      });
      const visits=verifiedVisits.filter(v=>{const d=date(field(v,['Date']));return d>=week&&d<=end;});
      const profileDates=profile ? ['First Visit','Last Visit','Last'].map(k=>date(field(profile,[k]))) : [];
      const dates = [date(field(source,['Last','Last Visit'])), ...profileDates,...verifiedVisits.map(v=>date(field(v,['Date'])))].filter(d=>d && d<=asOf).sort();
      const last = dates.at(-1) || null;
      const total = number(field(row,['Total Visits']));
      const ytd = number(field(source,['Check Ins YTD']));
      const c30 = number(field(source,['Check Ins 30 Day']));
      const hasVisited = (total || 0)>0 || (ytd || 0)>0 || (c30 || 0)>0 || Boolean(last);
      const never = total === 0 && !hasVisited && !ambiguousVisit;
      let absent = last ? Math.max(0,Math.round((Date.parse(asOf)-Date.parse(last))/86400000)) : null;
      const freeze = key(field(source,['Freeze']))==='yes';
      // One week of attendance is a lower bound, never a complete 30-day count.
      const exactHistory=Boolean(coverage && !ambiguousVisit && (sourcePerson.id || (profile && identify(profile).id)));
      const recent = exactHistory ? verifiedVisits.filter(v=>date(field(v,['Date']))>=monthStart).length : c30 == null ? null : Math.max(c30,visits.length);
      if(exactHistory && recent===0 && !last && hasVisited) absent=Math.round((Date.parse(asOf)-Date.parse(coverage.start))/86400000)+1;
      const conflictingCounts=!exactHistory && (Boolean(source?._conflicting_counts) || (recent===0 && absent!=null && absent<30) || (recent>0 && absent>=30));
      let health = 'unknown';
      if (freeze) health = 'frozen';
      else if (never || (absent != null && absent>=14)) health='red';
      else if (recent != null && recent>0) health=recent<=2?'amber':'green';
      else if (visits.length>=3) health='green';
      if (!freeze && conflictingCounts && visits.length<3) health='unknown';
      if(!freeze && visits.length>=3 && !(absent>=14)) health='green';
      if(!freeze && ambiguousVisit) health='unknown';
      const since = date(field(source,['Member Since']) || field(row,['Member Since']) || field(profile,['Member Since','Membership Start Date']));
      return {name:name(row), email:field(row,['Email','Email Address']), phone:phone(row), membership:plan(row),
        member_since:since || '', last_visit:last || '', days_absent:absent,
        lifetime_visits:total, checkins_ytd:ytd, checkins_30:recent, visits_so_far:visits.length,
        member_id:sourcePerson.id || person.id || '', attendance_visits:visits.length,
        health, freeze, never_visited:never, visit_evidence:hasVisited, retention_match:Boolean(source),
        conflicting_counts:conflictingCounts,history_complete:exactHistory,
        data_needed:health==='unknown' ? (sourcePerson.id || (profile && identify(profile).id) ? '90-day attendance export' : 'Client directory with exact ID, email and name') : '',
        absence_is_lower_bound:!last && absent!=null};
    });
    const newMembers=people.filter(p=>!p.freeze && p.member_since>=week && p.member_since<=end);
    const eligible = people.filter(p=>!p.freeze && !newMembers.includes(p));
    return {people, health_summary:Object.fromEntries(['green','amber','red','frozen','unknown'].map(h=>[h,people.filter(p=>p.health===h).length])),
      dorian:{
        never_visited:eligible.filter(p=>p.never_visited),
        critical:eligible.filter(p=>p.health==='red' && p.visit_evidence && p.days_absent>=14 && p.days_absent<30),
        lost:eligible.filter(p=>p.health==='red' && p.visit_evidence && p.days_absent>=30),
        watch:eligible.filter(p=>p.health==='amber' && (p.days_absent==null || p.days_absent<14)),
        unknown:eligible.filter(p=>!p.never_visited && p.health==='unknown')
      },
      new_members:newMembers,
      audit:{version:3,as_of:asOf,report_end:end,history_coverage:coverage,history_verified:people.filter(p=>p.history_complete).length,unmatched:people.filter(p=>!p.retention_match).length,unknown:people.filter(p=>p.health==='unknown').length,
        conflicting_counts:people.filter(p=>p.conflicting_counts).length,missing_join_dates:people.filter(p=>!p.member_since).length}
    };
  }
  root.PranaRetention={build,match};
})(globalThis);
