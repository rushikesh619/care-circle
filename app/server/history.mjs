import {oid} from './db.mjs';
import {ensure,taskReadable} from './rules.mjs';
import {dto} from './contracts.mjs';
import {careService,manager} from './care-service.mjs';
export function mountHistory(api,db,auth,scope){
 const {c,opt,read,page}=careService(api,db,auth,scope);
 read('/groups/:groupId/timeline',async(req,a,s)=>{
  const g=oid(req.params.groupId),{member}=await scope(a,g,s),filter={};
  const types=['GROUP_CREATED','MEMBER_JOINED','MEMBER_REMOVED','TASK_COMPLETED','TASK_CORRECTED','DOCUMENT_UPLOADED','MEDICATION_STARTED','MEDICATION_UPDATED','MEDICATION_STOPPED','EMERGENCY_NOTE'];
  if(req.query.entryType){ensure(types.includes(req.query.entryType),400,'INVALID_REQUEST');filter.entryType=req.query.entryType}
  if(req.query.from||req.query.to){filter.occurredAt={};for(const [q,op] of [['from','$gte'],['to','$lt']])if(req.query[q]){const d=new Date(req.query[q]);ensure(Number.isFinite(+d),400,'INVALID_REQUEST');filter.occurredAt[op]=d}}
  return page(req,{a,g,s,member,req},'timeline_entries',filter,'occurredAt',async r=>{
   if(r.sourceType==='TASK'){const t=await c('tasks').findOne({_id:r.referenceId,groupId:g},opt(s));if(!t||!taskReadable(member.role,a.userId,t))return null}
   else if(r.sourceType==='MEDICATION'){if(!await c('medications').findOne({_id:r.referenceId,groupId:g},opt(s)))return null}
   else if(!['GROUP','MEMBERSHIP'].includes(r.sourceType))return null; // Vault/emergency note sources remain unavailable.
   if(!types.includes(r.entryType))return null;
   return dto('Timeline',{...r,...(r.sourceType==='MEMBERSHIP'?{sourceType:'GROUP',referenceId:g}:{}),summary:undefined});
  },'TimelinePage')
 });
}
