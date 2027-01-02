// Derived from contracts/openapi.json (REST 2.31.0). Regenerate when response schemas change.
export type ApiErrorBody = {
  error: { code: string; message: string; details: Record<string, unknown>; requestId: string };
};
export type User = {
  id: string;
  name: string;
  timezone: string;
  mfaEnabled?: boolean;
  pictureVersion?: number;
};
export type MfaRecoveryCodes = { codes: Array<string>; createdAt: string };
export type MfaRecoveryStatus = { remaining: number; createdAt: string | null };
export type PasswordChange = { currentPassword: string; newPassword: string };
export type ProfileUpdate = { name: string };
export type ProfilePictureUpdate = { image: string };
export type ProfilePicture = { userId: string; version: number; image: string };
export type Auth = { accessToken: string; user: User; expiresIn: 900 };
export type Member = {
  userId: string;
  name: string;
  role: 'PRIMARY_ADMIN' | 'FAMILY_MEMBER' | 'CARE_RECIPIENT' | 'CAREGIVER';
  relationLabel?: string;
  version: number;
  pictureVersion?: number;
};
export type Recipient = {
  name: string;
  dob?: string | null;
  gender?: 'MALE' | 'FEMALE' | 'OTHER' | 'UNKNOWN';
  bloodGroup?: 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-' | 'UNKNOWN';
  allergies?: Array<HealthEntry> | null;
  chronicConditions?: Array<HealthEntry> | null;
  verifiedAt?: string | null;
};
export type Contact = {
  id?: string;
  name: string;
  category: 'DOCTOR' | 'HOSPITAL' | 'AMBULANCE' | 'FAMILY' | 'INSURANCE';
  phone: string;
  otherPhones?: Array<string>;
  notes?: string;
  priority: number;
  verifiedAt?: string | null;
};
export type Insurance = { provider?: string; policyNumber?: string; tpaPhone?: string };
export type GroupInput = {
  name: string;
  timezone: string;
  recipient: Recipient;
  emergencyContacts?: Array<Contact>;
  preferredHospital?: string | null;
  insurance?: Insurance | null;
  consent: {
    authorityType: 'SELF' | 'AUTHORIZED_REPRESENTATIVE' | 'OTHER_REVIEWED';
    noticeVersion: string;
    scope: string;
    authorityRef?: string;
  };
};
export type Group = {
  id: string;
  version: number;
  membershipVersion: number;
  name: string;
  timezone: string;
  recipient: Recipient;
  emergencyContacts: Array<Contact>;
  preferredHospital?: string | null;
  preferredHospitalPlace?: HospitalPlace | null;
  places?: PlaceFeatures;
  insurance?: Insurance | null;
  role: 'PRIMARY_ADMIN' | 'FAMILY_MEMBER' | 'CARE_RECIPIENT' | 'CAREGIVER';
  updatedAt: string;
};
export type Invite = {
  id: string;
  groupId: string;
  version: number;
  role: 'FAMILY_MEMBER' | 'CARE_RECIPIENT' | 'CAREGIVER';
  relationLabel?: string;
  maxUses: number;
  usedCount: number;
  status: 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED';
  expiresAt: string;
  canRevealCode?: boolean;
  canRotateCode?: boolean;
  email?: string;
  needsApproval?: boolean;
};
export type InviteIssued = {
  invite: Invite;
  token: string;
  delivery?: 'SENT' | 'EMAIL_UNAVAILABLE' | 'ADDRESS_NOT_EMAILED' | 'DAILY_LIMIT' | 'SEND_FAILED';
};
export type InviteCreated = { invite: Invite; token: string; invites?: Array<InviteIssued> };
export type Redemption = {
  id: string;
  groupId: string;
  version: number;
  userId: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
};
export type Checklist = {
  id: string;
  label: string;
  isDone: boolean;
  modifiedAt: string;
  modifiedBy?: string | null;
  doneAt?: string | null;
  doneBy?: string | null;
};
export type Location = {
  facilityName: string;
  address?: string;
  doctorName?: string;
  mapUrl?: string;
  placeId?: string;
  pin?: PlacePin;
};
export type TaskInput = {
  type: 'APPOINTMENT' | 'ERRAND' | 'LAB_TEST';
  title: string;
  description?: string;
  scheduledAt: string;
  location?: Location;
  assigneeId?: string | null;
  requiresDocumentUpload: boolean;
  prerequisiteDocIds?: Array<string>;
  checklist?: Array<{ label: string }>;
};
export type Outcome = {
  summaryNote: string;
  uploadedDocIds: Array<string>;
  noDocumentReason?: string | null;
  incompleteChecklistReason?: string | null;
  completedBy: string;
  completedAt: string;
  revision: number;
};
export type Task = {
  id: string;
  groupId: string;
  version: number;
  assignmentVersion: number;
  scheduleVersion: number;
  createdBy: string;
  type: 'APPOINTMENT' | 'ERRAND' | 'LAB_TEST';
  title: string;
  description?: string;
  scheduledAt: string;
  location?: Location;
  assigneeId: string | null;
  assignmentStatus: 'UNASSIGNED' | 'PENDING_ACCEPTANCE' | 'ACCEPTED';
  executionStatus: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  isOverdue: boolean;
  requiresDocumentUpload: boolean;
  prerequisiteDocIds: Array<string>;
  checklist: Array<Checklist>;
  outcome?: Outcome;
  updatedAt: string;
  noteSummary?: {
    total: number;
    LOW: number;
    MEDIUM: number;
    HIGH: number;
    CRITICAL: number;
    UNRATED: number;
  };
  reassignReason?: string;
};
export type TaskNote = {
  id: string;
  taskId: string;
  authorId: string;
  text: string;
  occurredAt: string;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
};
export type MedicationInput =
  | {
      name: string;
      dosage: string;
      instructions: string;
      source: string;
      startAt: string;
      endAt?: string | null;
      linkedPrescriptionDocId?: string | null;
      frequencyType: 'FIXED_TIMES';
      fixedTimes: Array<string>;
    }
  | {
      name: string;
      dosage: string;
      instructions: string;
      source: string;
      startAt: string;
      endAt?: string | null;
      linkedPrescriptionDocId?: string | null;
      frequencyType: 'INTERVAL_HOURS';
      intervalHours: number;
    }
  | {
      name: string;
      dosage: string;
      instructions: string;
      source: string;
      startAt: string;
      endAt?: string | null;
      linkedPrescriptionDocId?: string | null;
      frequencyType: 'PRN';
      minIntervalHours: number;
    };
export type Medication =
  | {
      name: string;
      dosage: string;
      instructions: string;
      source: string;
      startAt: string;
      endAt?: string | null;
      linkedPrescriptionDocId?: string | null;
      frequencyType: 'FIXED_TIMES';
      fixedTimes: Array<string>;
      id: string;
      groupId: string;
      version: number;
      scheduleVersion: number;
      timezone: string;
      isActive: boolean;
      updatedAt: string;
    }
  | {
      name: string;
      dosage: string;
      instructions: string;
      source: string;
      startAt: string;
      endAt?: string | null;
      linkedPrescriptionDocId?: string | null;
      frequencyType: 'INTERVAL_HOURS';
      intervalHours: number;
      id: string;
      groupId: string;
      version: number;
      scheduleVersion: number;
      timezone: string;
      isActive: boolean;
      updatedAt: string;
    }
  | {
      name: string;
      dosage: string;
      instructions: string;
      source: string;
      startAt: string;
      endAt?: string | null;
      linkedPrescriptionDocId?: string | null;
      frequencyType: 'PRN';
      minIntervalHours: number;
      id: string;
      groupId: string;
      version: number;
      scheduleVersion: number;
      timezone: string;
      isActive: boolean;
      updatedAt: string;
    };
export type Dose = {
  id: string;
  groupId: string;
  medicationId: string;
  version: number;
  scheduleVersion: number;
  doseType: 'SCHEDULED' | 'PRN';
  scheduledAt?: string | null;
  status: 'SCHEDULED' | 'TAKEN' | 'SKIPPED' | 'MISSED' | 'CANCELLED';
  reminderState: 'NOT_APPLICABLE' | 'PENDING' | 'SENT' | 'FAILED';
  medicationName: string;
  dosage: string;
  instructions: string;
  actedBy?: string;
  actedAt?: string;
  recordedAt?: string;
  skipReason?: string;
  lateReason?: string;
  claim?: { userId: string; expiresAt: string } | null;
};
export type Document = {
  id: string;
  groupId: string;
  version: number;
  title: string;
  category:
    | 'PRESCRIPTION'
    | 'LAB_REPORT'
    | 'DISCHARGE_SUMMARY'
    | 'SCAN_IMAGING'
    | 'INSURANCE'
    | 'OTHER';
  documentDate: string;
  summary?: string;
  summaryProvenance?: 'USER_ENTERED' | 'CLINICIAN_PROVIDED';
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  sharedWithCaregivers: boolean;
  linkedTaskId?: string | null;
  uploadedBy: string;
  isArchived: boolean;
  archivedAt?: string;
  purgeAfter?: string;
  createdAt: string;
};
export type Upload = {
  id: string;
  version: number;
  state: 'PENDING' | 'UPLOADED' | 'VALIDATED' | 'COMMITTED' | 'FAILED' | 'EXPIRED';
  expiresAt: string;
  uploadUrl?: string;
  formFields?: Record<string, string>;
  committedDocId?: string;
};
export type Timeline = {
  id: string;
  groupId: string;
  entryType:
    | 'GROUP_CREATED'
    | 'MEMBER_JOINED'
    | 'MEMBER_REMOVED'
    | 'TASK_COMPLETED'
    | 'TASK_CORRECTED'
    | 'DOCUMENT_UPLOADED'
    | 'MEDICATION_STARTED'
    | 'MEDICATION_UPDATED'
    | 'MEDICATION_STOPPED'
    | 'EMERGENCY_NOTE';
  title: string;
  summary?: string;
  sourceType: 'GROUP' | 'TASK' | 'MEDICATION' | 'DOCUMENT' | 'EMERGENCY_NOTE';
  referenceId: string;
  actorId?: string | null;
  occurredAt: string;
  actorName?: string;
  detailBasis?: 'EVENT' | 'PARTIAL';
  sourceTitle?: string;
  details?: Array<{ label: string; value: string; kind?: 'TEXT' | 'DATETIME' }>;
};
export type Audit = {
  id: string;
  groupId: string;
  actorType: 'USER' | 'SYSTEM';
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  requestId: string;
  metadata: {
    changedFields?: Array<string>;
    reasonCode?: string;
    oldVersion?: number;
    newVersion?: number;
    oldRole?: 'PRIMARY_ADMIN' | 'FAMILY_MEMBER' | 'CARE_RECIPIENT' | 'CAREGIVER';
    newRole?: 'PRIMARY_ADMIN' | 'FAMILY_MEMBER' | 'CARE_RECIPIENT' | 'CAREGIVER';
  };
  occurredAt: string;
  actorName?: string;
};
export type Notification = {
  id: string;
  groupId: string;
  version: number;
  type: string;
  priority: 'NORMAL' | 'HIGH';
  state: 'UNREAD' | 'READ' | 'RESOLVED';
  createdAt: string;
  sourceType?: 'TASK' | 'DOSE' | 'JOIN_REQUEST';
  sourceId?: string;
  sourceTitle?: string;
  actorName?: string;
  subjectId?: string;
  subjectName?: string;
};
export type Device = {
  id: string;
  version: number;
  platform: 'WEB' | 'ANDROID' | 'IOS';
  lastSeenAt: string;
};
export type PrivacyRequest = {
  id: string;
  version: number;
  type: 'ACCESS' | 'EXPORT' | 'RECTIFY' | 'DELETE' | 'WITHDRAW';
  status: 'PENDING' | 'IN_REVIEW' | 'RESOLVED' | 'REJECTED';
  requestedAt: string;
  resolvedAt?: string;
  note?: string;
  exportAvailableUntil?: string;
};
export type Snapshot = {
  snapshotId: string;
  serverTime: string;
  group: Group;
  tasks: Array<Task>;
  medications: Array<Medication>;
  doseLogs: Array<Dose>;
  truncated: boolean;
  members: Array<Member>;
  documentCount?: number;
  consent?: ConsentSummary;
};
export type GroupPage = { items: Array<Group>; nextCursor: string | null };
export type MemberPage = { items: Array<Member>; nextCursor: string | null };
export type InvitePage = { items: Array<Invite>; nextCursor: string | null };
export type RedemptionPage = { items: Array<Redemption>; nextCursor: string | null };
export type TaskPage = { items: Array<Task>; nextCursor: string | null };
export type TaskNotePage = { items: Array<TaskNote>; nextCursor: string | null };
export type MedicationPage = { items: Array<Medication>; nextCursor: string | null };
export type DosePage = { items: Array<Dose>; nextCursor: string | null };
export type PlannedDose = {
  medicationId: string;
  medicationName: string;
  dosage: string;
  instructions: string;
  scheduledAt: string;
};
export type PlannedDosePage = { items: Array<PlannedDose>; nextCursor: null };
export type DocumentPage = { items: Array<Document>; nextCursor: string | null };
export type TimelinePage = { items: Array<Timeline>; nextCursor: string | null };
export type AuditPage = { items: Array<Audit>; nextCursor: string | null };
export type NotificationPage = { items: Array<Notification>; nextCursor: string | null };
export type NotificationUnreadCount = { count: number; capped: boolean };
export type NotificationReadAll = { updated: number };
export type PrivacyRequestPage = { items: Array<PrivacyRequest>; nextCursor: string | null };
export type PrivacyExport = {
  requestId: string;
  exportedAt: string;
  availableUntil: string;
  account: {
    id: string;
    name: string;
    timezone: string;
    email?: string;
    emailVerifiedAt?: string | null;
    mfaEnabled: boolean;
    createdAt: string;
  };
  circles: Array<{
    id: string;
    name: string;
    role: 'PRIMARY_ADMIN' | 'FAMILY_MEMBER' | 'CARE_RECIPIENT' | 'CAREGIVER';
    relationLabel: string | null;
    joinedAt: string | null;
    removedAt: string | null;
  }>;
  records: Record<string, Array<Record<string, unknown>>>;
  truncated: Array<string>;
};
export type AdminRedemption = {
  id: string;
  groupId: string;
  version: number;
  userId: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  name: string | null;
  email: string | null;
  pictureVersion?: number;
};
export type AdminRedemptionPage = { items: Array<AdminRedemption>; nextCursor: string | null };
export type NotificationPreferencesUpdate = {
  emailEnabled: boolean;
  emailScope: 'ALL' | 'HIGH_PRIORITY';
  allUpdates?: boolean;
};
export type NotificationPreferences = {
  emailEnabled: boolean;
  emailScope: 'ALL' | 'HIGH_PRIORITY';
  emailDeliverable: boolean;
  allUpdates?: boolean;
};
export type ConsentSummary = {
  authorityType: string;
  noticeVersion?: string;
  recordedAt: string;
  recordedBy?: string | null;
};
export type HealthEntry = { name: string; details?: string };
export type DoseSummaryDay = {
  date: string;
  taken: number;
  skipped: number;
  missed: number;
  notYet: number;
  cancelled: number;
  asNeeded: number;
};
export type DoseSummaryMedicineDay = {
  date: string;
  marks: Array<'TAKEN' | 'SKIPPED' | 'MISSED' | 'SCHEDULED'>;
  cancelled: number;
  asNeeded: number;
};
export type DoseSummaryMedicine = {
  medicationId: string;
  name: string;
  dosage: string;
  instructions: string;
  isActive: boolean;
  days: Array<DoseSummaryMedicineDay>;
};
export type DoseSummary = {
  groupId: string;
  timezone: string;
  start: string;
  end: string;
  today: string;
  days: Array<DoseSummaryDay>;
  medications: Array<DoseSummaryMedicine>;
  truncated: boolean;
};
export type PlaceSearchStatus = { enabled: boolean; map: boolean };
export type PlaceSuggestionsRequest = { query: string; sessionToken: string };
export type PlaceSuggestion = { placeId: string; name: string; detail?: string };
export type PlaceSuggestions = { suggestions: Array<PlaceSuggestion> };
export type PlaceDetailsRequest = { placeId: string; sessionToken: string };
export type PlaceDetails = {
  placeId: string;
  address?: string;
  latitude: number;
  longitude: number;
};
export type PlacePin = {
  latitude: number;
  longitude: number;
  source: 'PERSON' | 'GOOGLE';
  setAt?: string;
};
export type HospitalPlace = { address?: string; placeId?: string; pin?: PlacePin };
export type SavedPlaceInput = { name: string; address?: string; placeId?: string; pin?: PlacePin };
export type SavedPlace = {
  id: string;
  groupId: string;
  version: number;
  name: string;
  address?: string;
  placeId?: string;
  pin?: PlacePin;
  removedAt?: string;
};
export type SavedPlaceList = { items: Array<SavedPlace>; truncated: boolean };
export type PlaceLinkRequest = { url: string };
export type PlaceLink = {
  position?: { latitude: number; longitude: number };
  name?: string;
  query?: string;
};
export type PlaceFeatures = { search: boolean; map: boolean };
export type VaultStatus = { enabled: boolean; virusScanning?: boolean };
export interface ApiSchemas {
  Error: ApiErrorBody;
  User: User;
  MfaRecoveryCodes: MfaRecoveryCodes;
  MfaRecoveryStatus: MfaRecoveryStatus;
  PasswordChange: PasswordChange;
  ProfileUpdate: ProfileUpdate;
  ProfilePictureUpdate: ProfilePictureUpdate;
  ProfilePicture: ProfilePicture;
  Auth: Auth;
  Member: Member;
  Recipient: Recipient;
  Contact: Contact;
  Insurance: Insurance;
  GroupInput: GroupInput;
  Group: Group;
  Invite: Invite;
  InviteIssued: InviteIssued;
  InviteCreated: InviteCreated;
  Redemption: Redemption;
  Checklist: Checklist;
  Location: Location;
  TaskInput: TaskInput;
  Outcome: Outcome;
  Task: Task;
  TaskNote: TaskNote;
  MedicationInput: MedicationInput;
  Medication: Medication;
  Dose: Dose;
  Document: Document;
  Upload: Upload;
  Timeline: Timeline;
  Audit: Audit;
  Notification: Notification;
  Device: Device;
  PrivacyRequest: PrivacyRequest;
  Snapshot: Snapshot;
  GroupPage: GroupPage;
  MemberPage: MemberPage;
  InvitePage: InvitePage;
  RedemptionPage: RedemptionPage;
  TaskPage: TaskPage;
  TaskNotePage: TaskNotePage;
  MedicationPage: MedicationPage;
  DosePage: DosePage;
  PlannedDose: PlannedDose;
  PlannedDosePage: PlannedDosePage;
  DocumentPage: DocumentPage;
  TimelinePage: TimelinePage;
  AuditPage: AuditPage;
  NotificationPage: NotificationPage;
  NotificationUnreadCount: NotificationUnreadCount;
  NotificationReadAll: NotificationReadAll;
  PrivacyRequestPage: PrivacyRequestPage;
  PrivacyExport: PrivacyExport;
  AdminRedemption: AdminRedemption;
  AdminRedemptionPage: AdminRedemptionPage;
  NotificationPreferencesUpdate: NotificationPreferencesUpdate;
  NotificationPreferences: NotificationPreferences;
  ConsentSummary: ConsentSummary;
  HealthEntry: HealthEntry;
  DoseSummaryDay: DoseSummaryDay;
  DoseSummaryMedicineDay: DoseSummaryMedicineDay;
  DoseSummaryMedicine: DoseSummaryMedicine;
  DoseSummary: DoseSummary;
  PlaceSearchStatus: PlaceSearchStatus;
  PlaceSuggestionsRequest: PlaceSuggestionsRequest;
  PlaceSuggestion: PlaceSuggestion;
  PlaceSuggestions: PlaceSuggestions;
  PlaceDetailsRequest: PlaceDetailsRequest;
  PlaceDetails: PlaceDetails;
  PlacePin: PlacePin;
  HospitalPlace: HospitalPlace;
  SavedPlaceInput: SavedPlaceInput;
  SavedPlace: SavedPlace;
  SavedPlaceList: SavedPlaceList;
  PlaceLinkRequest: PlaceLinkRequest;
  PlaceLink: PlaceLink;
  PlaceFeatures: PlaceFeatures;
  VaultStatus: VaultStatus;
}
