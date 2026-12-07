import {neon} from '@neondatabase/serverless';
import {randomUUID,createHmac,createHash,timingSafeEqual} from 'node:crypto';
export const getSQL=()=>{if(!process.env.DATABASE_URL)throw Error('Availability storage is not configured.');return neon(process.env.DATABASE_URL);};
export const hash=s=>createHash('sha256').update(String(s)).digest('hex');
export const ownerAllowed=key=>!!process.env.SCHEDULER_ADMIN_KEY&&timingSafeEqual(Buffer.from(hash(key||'')),Buffer.from(hash(process.env.SCHEDULER_ADMIN_KEY)));
export const requestToken=id=>createHmac('sha256',process.env.SCHEDULER_ADMIN_KEY).update('prana-availability:'+id).digest('hex');
let schema;
export async function ensureSchema(){
 if(!schema)schema=getSQL()`CREATE TABLE IF NOT EXISTS prana_scheduler_availability (
  id uuid PRIMARY KEY, instructor text NOT NULL, month text NOT NULL, token_hash text NOT NULL UNIQUE,
  allowed_classes jsonb NOT NULL, timezone text NOT NULL, availability jsonb,
  status text NOT NULL DEFAULT 'pending', revision integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(instructor, month)
 )`.then(()=>getSQL()`ALTER TABLE prana_scheduler_availability ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0`).catch(e=>{schema=null;throw e;});
 await schema;
}
export function validateSubmission(input,request){
 if(!input||typeof input!=='object')throw Error('Provide your availability.');
 const days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
 const toMin=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v)?Number(v.slice(0,2))*60+Number(v.slice(3)):NaN;
 const windows=input.windows;
 if(!Array.isArray(windows)||windows.length>42)throw Error('Use up to 42 weekly teaching windows.');
 const cleanWindows=windows.map(w=>{if(!days.includes(w.day)||!(toMin(w.end)>toMin(w.start)))throw Error('Each teaching window needs a day and an end time after its start.');return {day:w.day,start:w.start,end:w.end};});
 const datesOff=input.datesOff;
 if(!Array.isArray(datesOff)||datesOff.length>31||datesOff.some(d=>typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)||!d.startsWith(request.month+'-')||isNaN(Date.parse(d))||new Date(d+'T12:00:00Z').toISOString().slice(0,10)!==d))throw Error('Days off must be valid dates in the requested month.');
 const classes=input.classes;
 if(!Array.isArray(classes)||classes.length>100||classes.some(c=>!request.allowed_classes.includes(c)))throw Error('Choose from the listed class types.');
 if(cleanWindows.length&&!classes.length)throw Error('Choose at least one class you can teach, or remove the teaching windows.');
 const maxDaily=Number(input.maxDaily),maxWeekly=Number(input.maxWeekly);
 if(!Number.isInteger(maxDaily)||maxDaily<1||maxDaily>15||!Number.isInteger(maxWeekly)||maxWeekly<1||maxWeekly>80)throw Error('Choose a daily limit (1–15) and weekly limit (1–80).');
 return {windows:cleanWindows,datesOff:[...new Set(datesOff)],classes:[...new Set(classes)],maxDaily,maxWeekly,timezone:request.timezone};
}
export async function createRequest({instructor,month,classes,timezone}){
 if(typeof instructor!=='string'||!instructor.trim()||instructor.length>120||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month||''))throw Error('Provide an instructor and month.');
 if(!Array.isArray(classes)||!classes.length||classes.length>100||classes.some(c=>typeof c!=='string'||!c.trim()||c.length>180))throw Error('Provide the class types for this instructor.');
 try{new Intl.DateTimeFormat('en',{timeZone:timezone});if(!timezone)throw Error();}catch{throw Error('Set the club timezone first.');}
 const id=randomUUID(),token=requestToken(id),sql=getSQL();
 const rows=await sql`INSERT INTO prana_scheduler_availability (id,instructor,month,token_hash,allowed_classes,timezone)
 VALUES (${id},${instructor.trim()},${month},${hash(token)},${JSON.stringify([...new Set(classes)])}::jsonb,${timezone})
 ON CONFLICT (instructor,month) DO NOTHING RETURNING *`;
 const row=rows[0]||(await sql`SELECT * FROM prana_scheduler_availability WHERE instructor=${instructor.trim()} AND month=${month}`)[0];
 return {...row,token:requestToken(row.id),token_hash:undefined};
}
