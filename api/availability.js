import {getSQL,hash,requestToken,ensureSchema,validateSubmission,createRequest} from '../lib/availability.js';
const publicRequest=r=>({instructor:r.instructor,month:r.month,classes:r.allowed_classes,timezone:r.timezone,status:r.status,availability:r.availability,updated_at:r.updated_at,revision:r.revision});
export default async function handler(req,res){
 res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
 if(!['GET','POST'].includes(req.method))return res.status(405).json({ok:false,error:'Method not allowed.'});
 if(!process.env.DATABASE_URL||!process.env.SCHEDULER_ADMIN_KEY)return res.status(503).json({ok:false,error:'Availability collection is not configured yet.'});
 try{
  const body=req.body||{},admin=!String(req.headers.authorization||'').startsWith('Bearer ') && body.action!=='public-submit',token=String(req.headers.authorization||'').replace(/^Bearer /,'');
  if(!admin&&!token&&req.method==='POST'&&body.action==='public-submit'){
   if(JSON.stringify(body).length>20000)return res.status(413).json({ok:false,error:'Availability response is too large.'});
   await ensureSchema();
   const availability=validateSubmission(body.availability,{month:body.month,allowed_classes:body.classes||[],timezone:body.timezone});
   const created=await createRequest(body),sql=getSQL();
   const updated=await sql`UPDATE prana_scheduler_availability SET availability=${JSON.stringify(availability)}::jsonb,status='needs_review',updated_at=now(),revision=revision+1 WHERE id=${created.id} AND status='pending' RETURNING *`;
   if(!updated.length)return res.status(409).json({ok:false,error:'A response already exists for this name and month. Ask your coordinator for your private update link.'});
   return res.status(200).json({ok:true,request:{...publicRequest(updated[0]),token:created.token},message:'Availability saved. Keep your personal link to update it.'});
  }
  if(!admin&&!/^[a-f0-9]{64}$/.test(token))return res.status(401).json({ok:false,error:'Open your private availability link.'});
  await ensureSchema();const sql=getSQL();
  if(admin){
   if(req.method==='POST'&&body.action==='approve'){
    const updated=await sql`UPDATE prana_scheduler_availability SET status='submitted',updated_at=now(),revision=revision+1 WHERE id=${String(body.id||'')}::uuid AND status='needs_review' RETURNING id`;
    return res.status(200).json({ok:true,approved:updated.length>0});
   }
   if(req.method==='GET'){
    const month=String(req.query.month||'');if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))return res.status(400).json({ok:false,error:'Choose a month.'});
    const rows=await sql`SELECT * FROM prana_scheduler_availability WHERE month=${month} ORDER BY instructor`;
    return res.status(200).json({ok:true,requests:rows.map(r=>({...publicRequest(r),id:r.id,token:requestToken(r.id)}))});
   }
   const request=await createRequest(body);return res.status(200).json({ok:true,request:{...publicRequest(request),id:request.id,token:request.token}});
  }
  const rows=await sql`SELECT * FROM prana_scheduler_availability WHERE token_hash=${hash(token)}`;const row=rows[0];
  if(!row)return res.status(404).json({ok:false,error:'This availability link is not recognised.'});
  const monthEnd=new Date(row.month+'-01T00:00:00Z');monthEnd.setUTCMonth(monthEnd.getUTCMonth()+1);
  if(Date.now()>=monthEnd.getTime())return res.status(410).json({ok:false,error:'This month has ended. Ask for a new monthly link.'});
  if(req.method==='GET')return res.status(200).json({ok:true,request:publicRequest(row)});
  if(JSON.stringify(body).length>20000)return res.status(413).json({ok:false,error:'Availability response is too large.'});
  const availability=validateSubmission(body.availability,row);
  if(!Number.isInteger(body.revision)||body.revision!==row.revision)return res.status(409).json({ok:false,error:'Your availability changed in another window. Reload before editing.'});
  const updated=await sql`UPDATE prana_scheduler_availability SET availability=${JSON.stringify(availability)}::jsonb,status=${row.status==='needs_review'?'needs_review':'submitted'},updated_at=now(),revision=revision+1 WHERE id=${row.id} AND revision=${row.revision} RETURNING *`;
  if(!updated.length)return res.status(409).json({ok:false,error:'Another update arrived. Reload and try again.'});
  return res.status(200).json({ok:true,request:publicRequest(updated[0])});
 }catch(e){const validation=/Provide|Choose|Set the|teaching|Days off|class you|daily limit|requested month|Each/.test(e.message);return res.status(validation?400:500).json({ok:false,error:validation?e.message:'Availability could not be saved. Please retry.'});}
}
