# CareCircle — REST API & Socket.IO Event Contract

## 1. Conventions, Auth Headers & Error Format
* **Authentication:** Bearer JWT (`Authorization: Bearer <token>`, 15-minute expiry) on all `/api/*` routes except `/api/auth/register`, `/api/auth/login`, and `/api/auth/refresh`.
* **Refresh Cookie:** `HttpOnly; Secure; SameSite=Strict` cookie (`cc_refresh_token`, 30-day expiry) rotated on every `/api/auth/refresh` call.
* **Group & Resource Authorization:** All group-scoped (`/api/groups/:groupId/*`) and resource-scoped (`/api/tasks/:taskId/*`, `/api/documents/:docId/*`) endpoints resolve `groupId` and enforce `requireGroupRole` + ownership gates.
* **Standard Error Payload:**
```json
{
  "error": {
    "code": "COMPLETION_DOC_REQUIRED",
    "message": "Upload a report or provide a reason why no document was issued before completing this task.",
    "details": {}
  }
}
```
* **Standard Auth & RBAC Error Codes:**
  * `401 TOKEN_EXPIRED` / `INVALID_TOKEN` — Client triggers silent `/api/auth/refresh`.
  * `403 NOT_GROUP_MEMBER` — Caller is not in `care_groups.members`.
  * `403 INSUFFICIENT_GROUP_ROLE` — Caller's `GroupRole` lacks permission per RBAC matrix.
  * `403 FORBIDDEN_RESOURCE_OWNER` — Caller is not the assigned owner (`assigneeId`) or document uploader (`uploadedBy`).
  * `403 CAREGIVER_DOC_RESTRICTED` — Document has `sharedWithCaregivers: false`.

---

## 2. REST Endpoints

### 2.1 Auth, Multi-Patient Care Groups & Invites
* `POST /api/auth/register` — Create user account (`argon2id` password hash) and issue token pair.
* `POST /api/auth/login` — Authenticate via email/phone + password; returns `{ accessToken, user }` and sets `HttpOnly` refresh cookie.
* `POST /api/auth/refresh` — Rotate refresh token cookie and issue a fresh 15-minute `accessToken`.
* `POST /api/auth/logout` — Revoke refresh token family, clear cookie, and disconnect active user sockets.
* `GET /api/groups` — List all `CareGroup` profiles where `members.userId === req.user.id` (powers the top Care Recipient Switcher).
* `POST /api/groups` — Create a new `CareGroup` for an additional patient / care recipient:
  ```json
  // Request
  {
    "name": "Mother — Sunita Sharma",
    "recipient": {
      "name": "Mrs. Sunita Sharma",
      "dob": "1962-04-14",
      "gender": "FEMALE",
      "bloodGroup": "B+",
      "allergies": ["Ibuprofen"],
      "chronicConditions": ["Hypothyroidism"]
    },
    "emergencyContacts": [
      { "name": "Dr. Kavita Deshmukh", "category": "DOCTOR", "phone": "+919820411902", "priority": 1 }
    ]
  }
  ```
* `GET /api/groups/:groupId` — Fetch group details, members list, active invites, and emergency SOS card.
* `POST /api/groups/:groupId/invites` — Generate 72-hour invite token (`PRIMARY_ADMIN` only):
  ```json
  // Request
  { "role": "CAREGIVER", "relationLabel": "Night Nurse • Mumbai", "maxUses": 1 }
  // Response (201 Created)
  { "token": "INV-SHARMA-9482", "expiresAt": "2026-12-10T08:30:00.000Z" }
  ```
* `POST /api/groups/invites/:token/accept` — Validate token (`status === 'PENDING'` and `expiresAt > now`), add user to `care_groups.members`, invalidate Redis RBAC cache, join user's live Socket.IO session to `group:{groupId}`, and emit `group:member_joined`.
* `PATCH /api/groups/:groupId/members/:userId` — Update member role or `relationLabel` (`PRIMARY_ADMIN` only; invalidates Redis RBAC cache).
* `DELETE /api/groups/:groupId/members/:userId` — Remove member from group (`PRIMARY_ADMIN` only; invalidates Redis RBAC cache and evicts user from `group:{groupId}` socket room).

### 2.2 Tasks & Responsibility Handovers
* `GET /api/groups/:groupId/tasks?status=&assigneeId=&from=&to=` — Filtered task list.
* `POST /api/groups/:groupId/tasks` — Create appointment/task (optionally assigns immediately).
* `PATCH /api/tasks/:taskId/assign` — Assign or reassign to a member (`{ assigneeId }`). Sets `PENDING_ACCEPTANCE`.
* `POST /api/tasks/:taskId/respond` — Assignee responds:
  ```json
  // Request
  { "action": "ACCEPT" | "DECLINE", "declineReason": "Out of town on Tuesday" }
  ```
* `PATCH /api/tasks/:taskId/checklist/:itemId` — Toggle checklist item (`{ isDone, clientTimestamp }`).
* `POST /api/tasks/:taskId/complete` — Complete task & generate timeline entry:
  ```json
  // Request
  {
    "summaryNote": "Dr. Mehta reduced Metformin to 500mg once daily. Next review in 3 months.",
    "uploadedDocIds": ["67531a..."],
    "noDocumentReason": null
  }
  ```

### 2.3 Medications & Adherence
* `POST /api/groups/:groupId/medications` — Create schedule & trigger immediate dose generation for next 48h.
* `PATCH /api/medications/:medId/stop` — Deactivate medication (`isActive: false`), cancel pending BullMQ dose jobs, log to timeline.
* `GET /api/groups/:groupId/medication-logs?date=YYYY-MM-DD` — Daily dose schedule & statuses.
* `POST /api/medication-logs/:logId/ack` — Mark dose `TAKEN` or `SKIPPED` (supports `Idempotency-Key` header):
  ```json
  // Request
  { "status": "TAKEN" | "SKIPPED", "skipReason": null, "actedAt": "2026-12-06T08:35:00.000Z" }
  ```

### 2.4 Medical Document Vault
* `POST /api/groups/:groupId/documents/presign-upload` — Returns `{ uploadUrl, s3Key, expiresIn: 300 }`.
* `POST /api/groups/:groupId/documents` — Commit document metadata after S3 upload succeeds.
* `GET /api/groups/:groupId/documents?category=&q=` — List accessible documents (automatically filters `sharedWithCaregivers: true` if caller is `CAREGIVER`).
* `GET /api/documents/:docId/presign-view` — Verifies RBAC and returns `{ viewUrl, expiresIn: 900 }`.
* `DELETE /api/documents/:docId` — Soft-archives document (`isArchived: true`).

### 2.5 Timeline, Emergency & Audit
* `GET /api/groups/:groupId/timeline?cursor=&limit=20` — Paginated chronological care history.
* `PUT /api/groups/:groupId/emergency-contacts` — Replace/reorder emergency contacts.
* `GET /api/groups/:groupId/audit-logs?cursor=&limit=30` — Immutable activity log (`PRIMARY_ADMIN` and `FAMILY_MEMBER` only).

---

## 3. Socket.IO Real-Time Contract

### 3.1 Connection & Rooms
* **Handshake:** Client passes `{ auth: { token: "<JWT>" } }`.
* **Auto-Join Rooms:** Server verifies JWT, queries user's `care_groups`, and joins sockets to `user:{userId}` and `group:{groupId}` for every group they belong to.

### 3.2 Server → Client Events
| Event Name | Room Target | Payload | UI Behavior |
| :--- | :--- | :--- | :--- |
| `group:member_joined` | `group:{groupId}` | `{ groupId, userId, name, role, relationLabel }` | Refreshes Care Team list & handover assignee dropdowns live. |
| `task:handover_updated` | `group:{groupId}` | `{ taskId, status, assigneeId, actorId, declineReason? }` | Updates handover badge & refreshes task card. |
| `task:checklist_toggled` | `group:{groupId}` | `{ taskId, itemId, isDone, doneBy, doneAt }` | Live-ticks checklist item across all open screens. |
| `task:completed` | `group:{groupId}` | `{ taskId, title, completedBy, summaryNote }` | Moves task to Completed tab & shows toast alert. |
| `medication:status_changed` | `group:{groupId}` | `{ logId, medicationName, status, actedBy, actedAt }` | Updates daily pill tracker in real time. |
| `medication:missed_alert` | `group:{groupId}` | `{ logId, medicationName, scheduledAt }` | Triggers urgent banner for family members. |
| `document:uploaded` | `group:{groupId}` | `{ docId, title, category, uploadedBy, linkedTaskId? }` | Appends document to Vault & Timeline. |