# CareCircle — Combined Product & Functional Specification (PRD + FSD)

## 1. Product Overview
* **Product Name:** CareCircle
* **Core Value Proposition:** One shared workspace for families and caregivers coordinating the medical care, appointments, documents, and daily tasks of loved ones across cities.
* **Non-Goal / Scope Boundary:** CareCircle is strictly a **coordination and record-keeping tool**. It does not diagnose conditions, suggest dosages, interpret lab values, or replace clinical advice.
* **Default Locale & Standards:** `en-IN`, `Asia/Kolkata` (IST) default timezone, metric units, 10-digit Indian mobile numbers (`+91`), emergency numbers pre-seeded (`112`, `108`, `102`).

---

## 2. Authentication, Session Security & Fine-Grained Access Control (RBAC)

### 2.1 Authentication & Session Lifecycle
* **Identity Credentials:** Users authenticate via email/phone + password (`argon2id` hashed).
* **Token Architecture:**
  * **Stateless JWT Access Token (15-minute TTL):** Encodes `{ sub: userId, email }` only—roles are intentionally omitted from the JWT because a single user can hold different roles across multiple `CareGroup` profiles.
  * **Stateful Rotating Refresh Token (30-day TTL):** Issued via `HttpOnly`, `Secure`, `SameSite=Strict` cookie and stored hashed in Redis/MongoDB to support instant logout revocation and token rotation.
* **Socket.IO Authentication:** Handshake validates the JWT access token, queries all `care_groups` where `members.userId === userId`, and subscribes the socket to `user:{userId}` and `group:{groupId}` rooms.
* **Offline Session Security:** On explicit logout or account switch, the PWA wipes the local IndexedDB cache (`dexie.delete()`) so cached SOS cards and medical records cannot be accessed offline by another user on a shared device.

### 2.2 Per-Group RBAC Permission Matrix

Every user can belong to **multiple `CareGroup` instances** (one isolated `CareGroup` per patient/care recipient). Permissions are evaluated per active `groupId` via middleware (`requireGroupRole`) plus resource-level ownership checks.

| Capability / Resource | `PRIMARY_ADMIN` (Group Creator) | `FAMILY_MEMBER` (Co-Carer) | `CARE_RECIPIENT` (Parent/Elderly) | `CAREGIVER` (Nurse/Attendant) |
| :--- | :---: | :---: | :---: | :---: |
| Create a new Patient / `CareGroup` | Yes | Yes | No | No |
| Switch between assigned `CareGroup` profiles | Yes | Yes | Yes (Assigned) | Yes (Assigned) |
| Edit Care Recipient profile & medical summary | Yes | Yes | View Only | View Only |
| Generate invites, remove members, or change roles | Yes | No | No | No |
| Create / edit Appointments & Tasks | Yes | Yes | View Only | View Assigned Only |
| Initiate / reassign **Responsibility Handover** | Yes | Yes | No | No |
| Accept / decline / complete assigned Handover | Yes | Yes | No | Yes (Assigned Only) |
| Create / edit Medication Schedules | Yes | Yes | View Only | View Only |
| Log Medication Dose (`TAKEN` / `SKIPPED`) | Yes | Yes | Yes | Yes |
| Upload Medical Documents to Vault | Yes | Yes | Yes | Yes (Linked Task Only) |
| View Medical Documents | Yes | Yes | Yes | Restricted (`shared_with_caregivers: true`) |
| Delete / Archive Medical Documents | Yes | Uploader Only | No | No |
| Edit Emergency Contact Directory | Yes | Yes | View Only | View Only |
| View Audit Log | Yes | Yes | No | No |

### 2.3 Resource-Level & Offline Replay Authorization Rules
1. **Task Ownership Gate:** A `CAREGIVER` may only accept, decline, or complete tasks where `task.assigneeId === req.user.id` (returns HTTP `403 FORBIDDEN_RESOURCE_OWNER` otherwise).
2. **Document Visibility & S3 Gate:** Queries executed by a `CAREGIVER` automatically enforce `sharedWithCaregivers === true`. Pre-signed S3 `GET` URLs are denied (`403`) if a caregiver requests an unshared document ID directly.
3. **Document Archive Ownership:** `PRIMARY_ADMIN` can soft-archive any document in the group; `FAMILY_MEMBER` can only soft-archive documents where `doc.uploadedBy === req.user.id`.
4. **Offline Mutation Re-Validation:** Queued offline mutations replayed on reconnect undergo full JWT + `requireGroupRole` validation; if a member was removed while offline, queued mutations fail safely with `403` and are flagged in the client sync log.

---

## 3. Core Modules, State Machines & Business Rules

### 3.1 Multi-Patient Care Groups & Member Onboarding
* **Isolated Patient Groups (`1 CareGroup = 1 Care Recipient`):**
  * A family caring for multiple loved ones (e.g., Father and Mother) creates a separate `CareGroup` for each care recipient so clinical documents, medication regimens, timelines, and SOS cards remain cleanly isolated.
  * Users belonging to multiple groups switch between them via the top **Care Recipient / Group Switcher** (`GET /api/groups`).
* **Group Creation (`POST /api/groups`):**
  * Creates a `CareGroup` for one primary `CareRecipient` (name, age/DOB, gender, blood group, known allergies, chronic conditions, and initial emergency contacts). Creator automatically receives `PRIMARY_ADMIN`.
* **Inviting Multiple Family Members & Caregivers:**
  * `PRIMARY_ADMIN` generates a time-bound invite token (`POST /api/groups/:groupId/invites`, expires in **72 hours**, single-use or capped) pre-bound to a target role (`FAMILY_MEMBER`, `CAREGIVER`, or `CARE_RECIPIENT`) and `relationLabel` (e.g., `"Brother • Delhi"`, `"Night Nurse • Mumbai"`).
  * A group supports **unlimited** `FAMILY_MEMBER` co-carers and **multiple** `CAREGIVER` attendants (e.g., day nurse + night attendant).
  * Accepting an invite (`POST /api/groups/invites/:token/accept`) appends the user to `care_groups.members`, subscribes their active Socket.IO session to `group:{groupId}`, and records `MEMBER_JOINED_GROUP` in `audit_logs`.
* **Edge Case — Sole Admin Protection:** A `PRIMARY_ADMIN` cannot leave or downgrade their own role unless at least one other `FAMILY_MEMBER` is promoted to `PRIMARY_ADMIN`.

### 3.2 Responsibility Handover (Core Differentiator)
A task or doctor appointment created by one member and delegated to another with a structured context bundle.

* **Lifecycle State Machine:**
  * `UNASSIGNED` → Task created without a specific owner.
  * `PENDING_ACCEPTANCE` → Assigned to a target member (`assignee_id`). Notification dispatched immediately.
  * `ACCEPTED` → Assignee confirms ownership.
  * `DECLINED` → Assignee rejects with a mandatory `decline_reason`; state reverts to `UNASSIGNED` and creator is alerted.
  * `IN_PROGRESS` → Automatically triggered **2 hours** before `scheduled_at` or when the first checklist item is ticked.
  * `COMPLETED` → Task finished and outcome recorded.
  * `OVERDUE` → `scheduled_at + 2 hours` passed without `COMPLETED` status.
  * `CANCELLED` → Cancelled by creator or admin.

* **Handover Bundle Contents:**
  1. Event details (title, hospital/clinic name, doctor name, Google Maps URL, `scheduled_at`).
  2. Actionable prerequisite checklist (e.g., *"12-hour fasting required"*, *"Carry previous ECG & insurance card"*).
  3. Pre-linked historical documents from the Document Vault.

* **Business Rules & Edge Cases:**
  1. **Completion Gate:** If `requires_document_upload === true`, the API **rejects** transition to `COMPLETED` (`HTTP 422`) unless either `outcome_document_ids.length >= 1` OR `no_document_reason` (min 10 chars) is provided.
  2. **Acceptance SLA & Escalation:** If status remains `PENDING_ACCEPTANCE` for **6 hours** (or **1 hour** prior to `scheduled_at`, whichever comes first), BullMQ fires an escalation alert to the creator and `PRIMARY_ADMIN`.
  3. **Reassignment:** Reassigning an `ACCEPTED` task resets status to `PENDING_ACCEPTANCE` for the new assignee and logs the handover chain in `audit_logs`.

### 3.3 Medication Schedule & Adherence Engine
* **Schedule Types:**
  * `FIXED_TIMES`: Specific daily slots (e.g., `["08:00", "20:00"]`).
  * `INTERVAL_HOURS`: Every $N$ hours starting from `start_time`.
  * `PRN` (As Needed): No scheduled reminders; allows ad-hoc dose logging with cooldown warning (`min_interval_hours`).
* **Dose Instance State Machine:**
  * `SCHEDULED` → Generated ahead of time by the recurrence worker.
  * `REMINDED` → Push/Socket reminder sent at `scheduled_at`.
  * `TAKEN` → Marked taken by any authorized member (`taken_at`, `logged_by`).
  * `SKIPPED` → Explicitly skipped with a reason (e.g., *"Doctor advised pause before fasting test"*).
  * `MISSED` → Auto-transitioned if still `REMINDED` at `scheduled_at + 45 minutes`.
* **Missed-Dose Escalation:** Transition to `MISSED` triggers a high-priority notification to all `FAMILY_MEMBER` and `PRIMARY_ADMIN` users in the group.

### 3.4 Medical Document Vault
* **Allowed File Formats:** `application/pdf`, `image/jpeg`, `image/png`, `image/webp`.
* **Size Limit:** Maximum **15 MB** per file.
* **Required Metadata:** `title`, `category` (`PRESCRIPTION`, `LAB_REPORT`, `DISCHARGE_SUMMARY`, `SCAN_IMAGING`, `INSURANCE`, `OTHER`), `document_date`, `shared_with_caregivers` (boolean, default `false`).
* **Soft Delete Rule:** Deleting a document sets `is_archived = true` and hides it from standard views for 30 days before permanent S3 deletion, preserving audit integrity.

### 3.5 Unified Care Timeline
* **Immutable Chronological Feed:** Automatically aggregates per `CareGroup`:
  * Completed appointments (with summary note & attached report links).
  * Newly uploaded medical documents.
  * Medication regimen starts/stops.
  * Emergency alerts & group onboarding events.
* Supports filtering by `entry_type` and date range.

### 3.6 Emergency Contact Directory & SOS Card
* **Pinned Top-Level Access:** Accessible in 1 tap from the home screen without navigating menus, dynamically reflecting the active `CareGroup` recipient.
* **Fields:** Care Recipient's blood group, critical allergies, active conditions, preferred hospital, ambulance service, primary doctor, health insurance policy number/TPA helpline, and top family emergency contacts.

### 3.7 Offline-First Behavior
* **Read Cache (IndexedDB):** Stores active `CareGroup` emergency cards, current week's tasks/appointments, active medication schedules, and today's dose logs.
* **Offline Write Queue:** Supports queuing `LOG_MEDICATION_DOSE`, `TOGGLE_CHECKLIST_ITEM`, and `ADD_TASK_NOTE` while offline.
* **Sync & Deduplication:** Every offline mutation carries a UUID `idempotency_key` and `client_timestamp`. On reconnect, the client replays mutations FIFO. Server ignores duplicate `idempotency_key`s and resolves checklist toggles via `client_timestamp` (Last-Write-Wins).

---

## 4. Acceptance Criteria (Key Edge Cases)
* **Completion Gate Enforcement:**
  * **Given** a task with `requiresDocumentUpload: true`,
  * **When** the assignee submits completion with empty `uploadedDocIds` and empty `noDocumentReason`,
  * **Then** the API returns `HTTP 422 COMPLETION_DOC_REQUIRED` and keeps status unchanged.
* **72-Hour Invite Expiration:**
  * **Given** an invite token generated more than 72 hours ago,
  * **When** a user attempts `POST /api/groups/invites/:token/accept`,
  * **Then** the API returns `HTTP 410 INVITE_EXPIRED` and does not modify `care_groups.members`.
* **Multi-Group Isolation:**
  * **Given** a user belonging to `grp_father` and `grp_mother`,
  * **When** they upload a lab report inside `grp_mother`,
  * **Then** the report appears only in `grp_mother`'s vault and timeline, never in `grp_father`.
* **Caregiver Document Isolation:**
  * **Given** a document uploaded with `sharedWithCaregivers: false`,
  * **When** any user with role `CAREGIVER` requests the document list or a pre-signed view URL,
  * **Then** the document is omitted from list responses and direct view requests return `HTTP 403`.
* **Revoked Member Offline Sync Rejection:**
  * **Given** a `CAREGIVER` goes offline, logs a dose into IndexedDB, and is removed from the `CareGroup` by `PRIMARY_ADMIN` before reconnecting,
  * **When** the caregiver reconnects and replays the queued mutation,
  * **Then** the server rejects the request with `HTTP 403 NOT_GROUP_MEMBER` without mutating group records.