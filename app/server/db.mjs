import mongoose from 'mongoose';
import {ensure} from './rules.mjs';
export const oid=x=>{ensure(typeof x==='string'&&/^[a-f0-9]{24}$/i.test(x),400,'INVALID_ID');return new mongoose.Types.ObjectId(x)};
export async function connect(){
  if(process.env.CARE_CIRCLE_STAGE!=='synthetic-local'||!process.env.MONGO_URI||!process.env.JWT_SECRET||Buffer.byteLength(process.env.JWT_SECRET)<32)throw new Error('Synthetic-local stage, Mongo URI and >=32 byte JWT secret required');
  const uri=new URL(process.env.MONGO_URI);
  if(uri.hostname!=='127.0.0.1'||uri.pathname!=='/carecircle_synthetic'||uri.searchParams.get('replicaSet')!=='rs0')throw new Error('Only isolated local synthetic Mongo replica set is permitted');
  await mongoose.connect(process.env.MONGO_URI,{serverSelectionTimeoutMS:5000,readPreference:'primary'});
  const db=mongoose.connection.db;
  const hello=await db.admin().command({hello:1});
  if(!hello.setName)throw new Error('Replica set required');
  for(const [name,keys,opts] of [
    ['group_memberships',{groupId:1,userId:1},{unique:true}],
    ['group_memberships',{userId:1,removedAt:1,groupId:1},{}],
    ['tasks',{groupId:1,assigneeId:1,scheduledAt:1},{}],
    ['medications',{groupId:1,isActive:1},{}],
    ['medication_logs',{groupId:1,scheduledAt:1},{}],
    ['medication_logs',{medicationId:1,slotKey:1},{unique:true,partialFilterExpression:{doseType:'SCHEDULED',activeSlot:true}}],
    ['idempotency_records',{userId:1,groupId:1,operation:1,key:1},{unique:true}],
    ['idempotency_records',{expiresAt:1},{expireAfterSeconds:0}],
    ['outbox_events',{eventId:1},{unique:true}],
    ['outbox_events',{state:1,nextAttemptAt:1},{}],
    ['task_notes',{groupId:1,taskId:1,createdAt:1},{}],
    ['dose_history',{groupId:1,logId:1,recordedAt:1},{}]
  ])await db.collection(name).createIndex(keys,opts);
  return db;
}
export async function tx(fn){
  const session=await mongoose.startSession();
  try{return await session.withTransaction(()=>fn(session),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},readPreference:'primary',maxCommitTimeMS:5000})}
  finally{await session.endSession()}
}
