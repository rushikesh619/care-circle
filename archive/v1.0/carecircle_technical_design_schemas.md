# CareCircle — Technical Design & Database Schemas (TDD + MongoDB ERD)

## 1. High-Level Architecture
* **Client:** React + TypeScript (Vite PWA with Service Worker + IndexedDB via Dexie.js).
* **API Server:** Node.js + Express/Fastify + TypeScript (modular monolith structure).
* **Real-Time Layer:** Socket.IO server with Redis Adapter (`@socket.io/redis-adapter`) for horizontal scalability.
* **Async Jobs & Schedulers:** BullMQ backed by Redis.
* **Database:** MongoDB (Mongoose ODM with strict TypeScript interfaces).
* **File Storage:** AWS S3 (private bucket, server-side encryption `AES256`, CORS restricted to app domain).

---

## 2. MongoDB Collections & Indexes

### 2.1 `users` & `refresh_tokens`
```typescript
export interface IUser {
  _id: ObjectId;
  name: string;
  email: string;               // unique, lowercase
  phone?: string;              // E.164 format (+91...)
  passwordHash: string;        // argon2id hash
  timezone: string;            // default: "Asia/Kolkata"
  fcmTokens: string[];         // push notification device tokens
  createdAt: Date;
  updatedAt: Date;
}

export interface IRefreshToken {
  _id: ObjectId;
  userId: ObjectId;
  tokenHash: string;           // SHA-256 hash of HttpOnly refresh token
  familyId: string;            // detects refresh token reuse/theft
  expiresAt: Date;
  revokedAt?: Date;
  createdAt: Date;
}
// Indexes:
// users: { email: 1 } (unique), { phone: 1 } (sparse)
// refresh_tokens: { tokenHash: 1 } (unique), { expiresAt: 1 } (TTL index)
```

### 2.2 `care_groups` (1 CareGroup = 1 Care Recipient / Patient)
```typescript
export type GroupRole = 'PRIMARY_ADMIN' | 'FAMILY_MEMBER' | 'CARE_RECIPIENT' | 'CAREGIVER';

export interface ICareGroup {
  _id: ObjectId;
  name: string;                // e.g., "Father — Rajesh Sharma"
  recipient: {
    name: string;
    dob: Date;
    gender: 'MALE' | 'FEMALE' | 'OTHER';
    bloodGroup?: string;
    allergies: string[];
    chronicConditions: string[];
  };
  members: Array<{
    userId: ObjectId;
    role: GroupRole;           // Supports multiple FAMILY_MEMBER & CAREGIVER entries
    relationLabel: string;     // e.g., "Son", "Daughter", "Day Nurse", "Night Attendant"
    joinedAt: Date;
  }>;
  emergencyContacts: Array<{
    _id: ObjectId;
    name: string;
    category: 'DOCTOR' | 'HOSPITAL' | 'AMBULANCE' | 'FAMILY' | 'INSURANCE';
    phone: string;
    notes?: string;
    priority: number;
  }>;
  createdBy: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}
// Indexes: { "members.userId": 1 } (supports fast multi-group lookup for switcher)
```

### 2.3 `group_invites` (72-Hour Token Onboarding)
```typescript
export interface IGroupInvite {
  _id: ObjectId;
  groupId: ObjectId;
  token: string;               // unique, e.g., "INV-SHARMA-9482"
  role: Exclude<GroupRole, 'PRIMARY_ADMIN'>;
  relationLabel: string;       // e.g., "Night Nurse • Mumbai" or "Brother • Delhi"
  invitedBy: ObjectId;
  maxUses: number;             // default: 1
  usedCount: number;           // default: 0
  status: 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED';
  expiresAt: Date;             // createdAt + 72 hours
  createdAt: Date;
}
// Indexes: { token: 1 } (unique), { groupId: 1, status: 1 }, { expiresAt: 1 } (TTL cleanup)
```

### 2.4 `tasks` (Appointments & Responsibilities)
```typescript
export type TaskStatus =
  | 'UNASSIGNED'
  | 'PENDING_ACCEPTANCE'
  | 'ACCEPTED'
  | 'DECLINED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'OVERDUE'
  | 'CANCELLED';

export interface ITask {
  _id: ObjectId;
  groupId: ObjectId;
  type: 'APPOINTMENT' | 'ERRAND' | 'LAB_TEST';
  title: string;
  description?: string;
  scheduledAt: Date;
  location?: {
    facilityName: string;
    address?: string;
    doctorName?: string;
    mapUrl?: string;
  };
  createdBy: ObjectId;
  assigneeId?: ObjectId;
  status: TaskStatus;
  declineReason?: string;
  checklist: Array<{
    _id: ObjectId;
    label: string;
    isDone: boolean;
    doneBy?: ObjectId;
    doneAt?: Date;
  }>;
  prerequisiteDocIds: ObjectId[];
  requiresDocumentUpload: boolean;
  outcome?: {
    summaryNote: string;
    noDocumentReason?: string;
    uploadedDocIds: ObjectId[];
    completedBy: ObjectId;
    completedAt: Date;
  };
  reminderJobIds: string[];    // BullMQ job IDs for cancellation/rescheduling
  createdAt: Date;
  updatedAt: Date;
}
// Indexes: { groupId: 1, scheduledAt: 1 }, { assigneeId: 1, status: 1 }
```

### 2.5 `medications` & `medication_logs`
```typescript
export interface IMedication {
  _id: ObjectId;
  groupId: ObjectId;
  name: string;
  dosage: string;              // e.g., "500 mg", "1 tablet"
  instructions: string;        // e.g., "After breakfast"
  frequencyType: 'FIXED_TIMES' | 'INTERVAL_HOURS' | 'PRN';
  fixedTimes?: string[];       // ["08:30", "21:00"] in group timezone
  intervalHours?: number;
  startDate: Date;
  endDate?: Date;
  isActive: boolean;
  prescribedBy?: string;
  linkedPrescriptionDocId?: ObjectId;
  createdBy: ObjectId;
}

export interface IMedicationLog {
  _id: ObjectId;
  groupId: ObjectId;
  medicationId: ObjectId;
  medicationName: string;      // denormalized for fast timeline/offline read
  dosage: string;
  scheduledAt: Date;
  status: 'SCHEDULED' | 'REMINDED' | 'TAKEN' | 'SKIPPED' | 'MISSED';
  actedBy?: ObjectId;
  actedAt?: Date;
  skipReason?: string;
  idempotencyKey?: string;     // prevents duplicate offline sync logs
}
// Indexes:
// medications: { groupId: 1, isActive: 1 }
// medication_logs: { groupId: 1, scheduledAt: -1 }, { idempotencyKey: 1 } (unique, sparse)
```

### 2.6 `medical_documents`
```typescript
export interface IMedicalDocument {
  _id: ObjectId;
  groupId: ObjectId;
  title: string;
  category: 'PRESCRIPTION' | 'LAB_REPORT' | 'DISCHARGE_SUMMARY' | 'SCAN_IMAGING' | 'INSURANCE' | 'OTHER';
  documentDate: Date;
  s3Key: string;               // groups/{groupId}/docs/{uuid}-{filename}
  mimeType: string;
  sizeBytes: number;
  sharedWithCaregivers: boolean;
  linkedTaskId?: ObjectId;
  uploadedBy: ObjectId;
  isArchived: boolean;
  createdAt: Date;
}
// Indexes: { groupId: 1, isArchived: 1, documentDate: -1 }
```

### 2.7 `timeline_entries` & `audit_logs`
```typescript
export interface ITimelineEntry {
  _id: ObjectId;
  groupId: ObjectId;
  entryType: 'APPOINTMENT_COMPLETED' | 'DOCUMENT_UPLOADED' | 'MEDICATION_STARTED' | 'MEDICATION_STOPPED' | 'EMERGENCY_NOTE';
  title: string;
  summary?: string;
  referenceId: ObjectId;       // points to Task, MedicalDocument, or Medication
  actorId: ObjectId;
  occurredAt: Date;
}

export interface IAuditLog {
  _id: ObjectId;
  groupId: ObjectId;
  actorId: ObjectId;
  action: string;              // e.g., "MEMBER_JOINED_GROUP", "TASK_HANDOVER_ACCEPTED", "DOC_SOFT_ARCHIVED"
  entityType: 'GROUP' | 'TASK' | 'MEDICATION' | 'DOCUMENT';
  entityId: ObjectId;
  metadata: Record<string, unknown>; // before/after diff
  createdAt: Date;
}
// Indexes:
// timeline_entries: { groupId: 1, occurredAt: -1 }
// audit_logs: { groupId: 1, createdAt: -1 }
```

---

## 3. Two-Layer Authentication & Authorization Architecture

### 3.1 Request Security Pipeline & Redis Role Cache
Because roles are scoped per `CareGroup`, the API server executes a 3-stage authorization pipeline:
1. **`authenticateJWT`:** Verifies the 15-minute Bearer JWT (`sub: userId`), attaches `req.user = { id }`.
2. **`requireGroupRole(allowedRoles)`:**
   * Reads `groupId` from `req.params.groupId` (or resolves `groupId` from the target resource such as `taskId` / `docId`).
   * Checks Redis cache key `rbac:group:${groupId}:members` (TTL **60s**) before querying MongoDB `care_groups`.
   * Verifies `req.user.id` exists in `members` and `member.role` is included in `allowedRoles`; attaches `req.groupRole` and `req.groupId`.
   * Cache is **immediately invalidated** (`DEL rbac:group:${groupId}:members`) whenever a member joins via invite, changes role, or is removed.
3. **Service-Layer Resource Gate:** Enforces fine-grained checks (`task.assigneeId === req.user.id` for `CAREGIVER` actions, `doc.sharedWithCaregivers === true` before S3 `GetObjectCommand` signing, and `doc.uploadedBy === req.user.id` for `FAMILY_MEMBER` archival).

### 3.2 Reference Express + TypeScript Middleware
```typescript
export function requireGroupRole(allowedRoles: GroupRole[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const groupId = req.params.groupId || res.locals.resolvedGroupId;
    const members = await getCachedGroupMembers(groupId); // Redis 60s TTL -> Mongo fallback
    const membership = members.find((m) => m.userId === req.user.id);

    if (!membership) {
      return res.status(403).json({
        error: { code: 'NOT_GROUP_MEMBER', message: 'You do not have access to this Care Group.' }
      });
    }
    if (!allowedRoles.includes(membership.role)) {
      return res.status(403).json({
        error: { code: 'INSUFFICIENT_GROUP_ROLE', message: `Role ${membership.role} cannot perform this action.` }
      });
    }

    req.groupRole = membership.role;
    req.groupId = groupId;
    next();
  };
}
```

---

## 4. AWS S3 Pre-Signed Upload & View Pipeline
1. Client requests `POST /api/groups/:groupId/documents/presign-upload` with `{ fileName, mimeType, sizeBytes }`.
2. Backend verifies group membership, validates MIME type (`PDF`, `JPEG`, `PNG`, `WEBP`) and size ($\le 15\text{ MB}$), generates `s3Key = groups/${groupId}/docs/${uuid}-${fileName}`, and returns a **5-minute pre-signed `PUT` URL**.
3. Client uploads binary directly to S3 via HTTP `PUT` (keeps file bytes off your Node.js server).
4. Client calls `POST /api/groups/:groupId/documents` with metadata + `s3Key`. Backend verifies object existence via `HeadObjectCommand`, saves `IMedicalDocument`, appends `ITimelineEntry`, writes an `IAuditLog`, and emits `document:uploaded` to `group:{groupId}`.
5. Viewing any document requires calling `GET /api/documents/:docId/presign-view`, which verifies role permissions (`CAREGIVER` check on `sharedWithCaregivers`) and generates a **15-minute pre-signed `GET` URL**.

---

## 5. BullMQ Queues & Workers

| Queue Name | Job Type | Trigger / Delay | Action Performed |
| :--- | :--- | :--- | :--- |
| `notifications` | `TASK_REMINDER` | Delayed until `scheduledAt - 24h` and `scheduledAt - 2h` | Sends push + Socket notification to `assigneeId`. |
| `notifications` | `DOSE_REMINDER` | Delayed until `dose.scheduledAt` | Updates dose `SCHEDULED -> REMINDED`, pushes alert to group. |
| `escalations` | `HANDOVER_ACCEPT_SLA` | Delayed `+6h` from assignment (or `scheduledAt - 1h`) | If task still `PENDING_ACCEPTANCE`, notifies creator & admin. |
| `escalations` | `MISSED_DOSE_CHECK` | Delayed `+45m` from `dose.scheduledAt` | If dose still `REMINDED`, marks `MISSED` and notifies family members. |
| `recurrence` | `GENERATE_DAILY_DOSES` | Repeatable cron every 6 hours | Generates upcoming 48h `medication_logs` and enqueues `DOSE_REMINDER` + `MISSED_DOSE_CHECK` jobs. |