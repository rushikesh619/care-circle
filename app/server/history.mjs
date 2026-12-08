import {oid} from './db.mjs';
import {ensure,taskReadable} from './rules.mjs';
import {dto} from './contracts.mjs';
import {careService,manager,id,clean} from './care-service.mjs';
export function mountHistory(api,db,auth,scope){
 const {c,opt,read,page,route,event}=careService(api,db,auth,scope);
 read('/groups/:groupId/timeline',async(req,a,s)=>{
  const g=oid(req.params.groupId),{member}=await scope(a,g,s),filter={};
  const types=['GROUP_CREATED','MEMBER_JOINED','MEMBER_REMOVED','TASK_COMPLETED','TASK_CORRECTED','DOCUMENT_UPLOADED','MEDICATION_STARTED','MEDICATION_UPDATED','MEDICATION_STOPPED','EMERGENCY_NOTE'];
  if(req.query.entryType){ensure(types.includes(req.query.entryType),400,'INVALID_REQUEST');filter.entryType=req.query.entryType}
  if(req.query.from||req.query.to){filter.occurredAt={};for(const [q,op] of [['from','$gte'],['to','$lt']])if(req.query[q]){const d=new Date(req.query[q]);ensure(Number.isFinite(+d),400,'INVALID_REQUEST');filter.occurredAt[op]=d}}
  return page(req,{a,g,s,member,req},'timeline_entries',filter,'occurredAt',async r=>{
   if(r.sourceType==='TASK'){const t=await c('tasks').findOne({_id:r.referenceId,groupId:g},opt(s));if(!t||!taskReadable(member.role,a.userId,t))return null}
   else if(r.sourceType==='MEDICATION'){if(!await c('medications').findOne({_id:r.referenceId,groupId:g},opt(s)))return null}
   else if(r.sourceType==='EMERGENCY_NOTE'){if(!await c('emergency_notes').findOne({_id:r.referenceId,groupId:g},opt(s)))return null}
   else if(!['GROUP','MEMBERSHIP'].includes(r.sourceType))return null; // Vault/emergency note sources remain unavailable.
   if(!types.includes(r.entryType))return null;
   return dto('Timeline',{...r,...(r.sourceType==='MEMBERSHIP'?{sourceType:'GROUP',referenceId:g}:{}),summary:r.sourceType==='EMERGENCY_NOTE'?r.summary:undefined});
  },'TimelinePage')
 });
 route({path:'/groups/:groupId/emergency-notes',contract:'/groups/{groupId}/emergency-notes',operation:'ADD_EMERGENCY_NOTE',collection:'timeline_entries',schema:'Timeline',status:201,project:r=>dto('Timeline',r),authorize:x=>ensure(manager(x.member),403,'INSUFFICIENT_GROUP_ROLE'),apply:async(x,_,b)=>{
  const now=new Date(),n={_id:id(),groupId:x.g,text:clean(b.text),createdBy:x.a.userId,createdAt:now,version:1};await c('emergency_notes').insertOne(n,opt(x.s));
  const t={_id:id(),groupId:x.g,entryType:'EMERGENCY_NOTE',sourceType:'EMERGENCY_NOTE',referenceId:n._id,title:'Emergency coordination note',summary:n.text,actorId:x.a.userId,occurredAt:now,createdAt:now,version:1};
  await c('timeline_entries').insertOne(t,opt(x.s));await event(x,'EMERGENCY_NOTE_ADDED','GROUP',{_id:x.g,version:x.group.version});return t
 }});
 read('/groups/:groupId/audit-logs',async(req,a,s)=>{
  const g=oid(req.params.groupId),{member}=await scope(a,g,s);ensure(manager(member),403,'INSUFFICIENT_GROUP_ROLE');const filter={};
  if(req.query.from||req.query.to){filter.occurredAt={};for(const [q,op] of [['from','$gte'],['to','$lt']])if(req.query[q]){const d=new Date(req.query[q]);ensure(Number.isFinite(+d),400,'INVALID_REQUEST');filter.occurredAt[op]=d}}
  return page(req,{a,g,s,member,req},'audit_logs',filter,'occurredAt',r=>dto('Audit',{...r,metadata:r.metadata||{}}),'AuditPage')
 });
}
