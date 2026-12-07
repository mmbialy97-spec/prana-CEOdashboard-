import {test} from 'node:test';
import assert from 'node:assert/strict';
import {capacityFor,generateMonth,validateAvailability,buildGrowthScheduleOptions} from '../scheduler/engine.js';
const template=[{id:'1',day:'Monday',time:'09:00',end_time:'10:00',name:'Reformer Pilates',room:'Reformer studio'}];
const profile=(month,status='needs_review')=>({instructor:'Alex',month,status,availability:{classes:['Reformer Pilates'],windows:[{day:'Monday',start:'09:00',end:'12:00'}],datesOff:[],maxDaily:1,maxWeekly:2}});
const analysis={classes:[]};
test('studio capacity defaults and ceilings apply without inventing unknown capacities',()=>{
 assert.equal(capacityFor({name:'Power Reformer Pilates',capacity:32}),6);
 assert.equal(capacityFor({name:'Heated Vinyasa'}),32);
 assert.equal(capacityFor({name:'Reformer Pilates',capacity:4}),4);
 assert.equal(capacityFor({name:'Unknown'}),'');
 assert.equal(capacityFor({name:'Reformer Pilates',capacity:6,room:'Small'},{small:4}),4);
});
for(const month of ['2027-01','2027-02','2027-03'])test(`${month}: saved responses staff drafts without approving them`,()=>{
 const p=profile(month),r=generateMonth({month,template,analysis,availability:[p]});
 assert.ok(r.rows.length>=4);assert.ok(r.rows.every(x=>x.instructor==='Alex'&&x.capacity===6));
 assert.ok(r.rows.every(x=>x.issues.includes('Saved availability awaiting coordinator review')));
 assert.equal(p.status,'needs_review');
 validateAvailability(r.rows,[p],{month});assert.equal(r.rows[0].coverage,'covered');
 assert.ok(buildGrowthScheduleOptions(template.map(r=>({...r,instructor:"Alex"})),analysis,[p],{month}).length===0); // daily limit already used
});
test('pending and wrong-month responses never create confirmed assignments',()=>{
 for(const p of [profile('2027-02','pending'),profile('2027-01')]){
 const r=generateMonth({month:'2027-02',template,analysis,availability:[p]});assert.ok(r.rows.every(x=>!x.instructor));
 }
});
test('dates off and daily workload remain enforced',()=>{
 const p=profile('2027-02','submitted');p.availability.datesOff=['2027-02-01'];
 const r=generateMonth({month:'2027-02',template:[...template,{...template[0],id:'2',time:'10:00',end_time:'11:00'}],analysis,availability:[p]});
 assert.ok(r.rows.filter(x=>x.date==='2027-02-01').every(x=>!x.instructor));
 assert.equal(r.rows.filter(x=>x.date==='2027-02-08'&&x.instructor).length,1);
});
