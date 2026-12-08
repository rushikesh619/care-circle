import React, { useState, useMemo, useEffect } from 'react';
import {
  HeartPulse,
  Phone,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Pill,
  CalendarCheck,
  ShieldCheck,
  Wifi,
  WifiOff,
  Plus,
  Upload,
  Eye,
  Lock,
  History,
  UserCheck,
  XCircle,
  MapPin,
  RefreshCw,
  BellRing,
  Search,
  ChevronRight,
  Stethoscope,
  Building2,
  Ambulance,
  FileBadge,
  Users,
  X,
  ArrowRightLeft,
  SlidersHorizontal,
  UserPlus,
  Copy,
  Check,
  FolderHeart
} from 'lucide-react';

/**
 * ============================================================================
 * CARECIRCLE — SPECIFICATION-STRICT DATA MODELS & SEED DATA
 * Follows:
 *  - 01-prd-fsd.md (RBAC Matrix, Multi-Group Isolation, Handover Gate, Offline Queue)
 *  - 02-architecture-db.md (MongoDB Schemas & S3 Pre-signed Validation)
 *  - 03-api-events.md (Socket.IO Real-Time Events & REST DTOs)
 * ============================================================================
 */

const INITIAL_USERS = {
  u_ananya: {
    id: 'u_ananya',
    name: 'Ananya Sharma',
    shortName: 'Ananya (Daughter)',
    role: 'PRIMARY_ADMIN',
    relationLabel: 'Daughter • Bengaluru',
    avatarBg: 'bg-teal-700',
    initials: 'AS'
  },
  u_rohan: {
    id: 'u_rohan',
    name: 'Rohan Sharma',
    shortName: 'Rohan (Son)',
    role: 'FAMILY_MEMBER',
    relationLabel: 'Son • Mumbai',
    avatarBg: 'bg-indigo-700',
    initials: 'RS'
  },
  u_priya: {
    id: 'u_priya',
    name: 'Nurse Priya Nair',
    shortName: 'Nurse Priya (Caregiver)',
    role: 'CAREGIVER',
    relationLabel: 'Day Nurse • Mumbai',
    avatarBg: 'bg-amber-700',
    initials: 'PN'
  }
};

const INITIAL_GROUPS = {
  grp_father: {
    id: 'grp_father',
    name: 'Father — Rajesh Sharma',
    cityLabel: 'Mumbai & Bengaluru',
    timezone: 'Asia/Kolkata',
    memberIds: ['u_ananya', 'u_rohan', 'u_priya'],
    recipient: {
      name: 'Mr. Rajesh Sharma',
      age: 68,
      gender: 'MALE',
      bloodGroup: 'O+',
      allergies: ['Penicillin', 'Sulfa Drugs'],
      chronicConditions: ['Hypertension (Stage 2)', 'Type 2 Diabetes Mellitus']
    },
    emergencyContacts: [
      {
        id: 'ec_1',
        name: 'Dr. Arvind Mehta',
        category: 'DOCTOR',
        phone: '+91 98201 44210',
        notes: 'Senior Cardiologist • Lilavati OPD #402',
        priority: 1
      },
      {
        id: 'ec_2',
        name: 'Lilavati Hospital Emergency',
        category: 'HOSPITAL',
        phone: '+91 22 2675 1000',
        notes: 'Bandra West, Mumbai • Cashless Desk Ext. 114',
        priority: 2
      },
      {
        id: 'ec_3',
        name: 'National / Maharashtra EMS',
        category: 'AMBULANCE',
        phone: '108',
        notes: '24x7 Cardiac ALS Ambulance Dispatch (112 Backup)',
        priority: 3
      },
      {
        id: 'ec_4',
        name: 'Star Health Senior Citizen TPA',
        category: 'INSURANCE',
        phone: '1800 425 2255',
        notes: 'Policy #SH-MUM-8849201 • Pre-Auth Desk',
        priority: 4
      },
      {
        id: 'ec_5',
        name: 'Rohan Sharma (Local Kin)',
        category: 'FAMILY',
        phone: '+91 98192 77304',
        notes: 'Son • Lives 15 mins away in Khar West',
        priority: 5
      }
    ]
  },
  grp_mother: {
    id: 'grp_mother',
    name: 'Mother — Sunita Sharma',
    cityLabel: 'Mumbai & Bengaluru',
    timezone: 'Asia/Kolkata',
    memberIds: ['u_ananya', 'u_rohan', 'u_priya'],
    recipient: {
      name: 'Mrs. Sunita Sharma',
      age: 64,
      gender: 'FEMALE',
      bloodGroup: 'B+',
      allergies: ['Ibuprofen / NSAIDs'],
      chronicConditions: ['Hypothyroidism', 'Osteoarthritis (Right Knee)']
    },
    emergencyContacts: [
      {
        id: 'ec_m1',
        name: 'Dr. Kavita Deshmukh',
        category: 'DOCTOR',
        phone: '+91 98204 11902',
        notes: 'Endocrinologist • Hinduja Healthcare Khar',
        priority: 1
      },
      {
        id: 'ec_m2',
        name: 'Hinduja Healthcare Emergency',
        category: 'HOSPITAL',
        phone: '+91 22 2646 9999',
        notes: 'Khar West, Mumbai • 24x7 Trauma & Ortho',
        priority: 2
      },
      {
        id: 'ec_m3',
        name: 'National / Maharashtra EMS',
        category: 'AMBULANCE',
        phone: '108',
        notes: '24x7 Emergency Ambulance Dispatch',
        priority: 3
      }
    ]
  }
};

const INITIAL_DOCUMENTS = [
  {
    id: 'doc_101',
    groupId: 'grp_father',
    title: 'Dr. Mehta Cardiology Prescription — Dec Review',
    category: 'PRESCRIPTION',
    documentDate: '2026-12-01',
    mimeType: 'application/pdf',
    sizeBytes: 1420000,
    sharedWithCaregivers: true,
    uploadedBy: 'u_ananya',
    isArchived: false,
    summary: 'Telmisartan 40mg OD, Metformin SR 500mg BD. Advised fasting lipid & HbA1c before Dec 8 follow-up.'
  },
  {
    id: 'doc_102',
    groupId: 'grp_father',
    title: 'Metropolis Fasting Blood Sugar & HbA1c Panel',
    category: 'LAB_REPORT',
    documentDate: '2026-12-05',
    mimeType: 'application/pdf',
    sizeBytes: 2850000,
    sharedWithCaregivers: true,
    uploadedBy: 'u_rohan',
    isArchived: false,
    summary: 'HbA1c: 6.9% (improved from 7.4%), Fasting Glucose: 114 mg/dL, Serum Creatinine: 1.02 mg/dL.'
  },
  {
    id: 'doc_103',
    groupId: 'grp_father',
    title: '2D Echocardiography & ECG Strip',
    category: 'SCAN_IMAGING',
    documentDate: '2026-11-18',
    mimeType: 'image/jpeg',
    sizeBytes: 4120000,
    sharedWithCaregivers: false,
    uploadedBy: 'u_ananya',
    isArchived: false,
    summary: 'LVEF 58%, mild LVH, normal wall motion. Carry original film to hospital review.'
  },
  {
    id: 'doc_104',
    groupId: 'grp_father',
    title: 'Star Health Red Carpet Policy & E-Card 2026-27',
    category: 'INSURANCE',
    documentDate: '2026-09-10',
    mimeType: 'application/pdf',
    sizeBytes: 980000,
    sharedWithCaregivers: false,
    uploadedBy: 'u_ananya',
    isArchived: false,
    summary: 'Sum Insured ₹10,00,000 • Zero co-pay network hospital coverage at Lilavati & Hinduja.'
  },
  {
    id: 'doc_105',
    groupId: 'grp_father',
    title: '2025 Angioplasty Discharge Summary',
    category: 'DISCHARGE_SUMMARY',
    documentDate: '2025-04-22',
    mimeType: 'application/pdf',
    sizeBytes: 6340000,
    sharedWithCaregivers: true,
    uploadedBy: 'u_rohan',
    isArchived: false,
    summary: 'Uneventful recovery. Allergies noted: Penicillin & Sulfa drugs.'
  },
  {
    id: 'doc_201',
    groupId: 'grp_mother',
    title: 'Thyroid Profile (TSH, Free T3/T4) & Vitamin D3 Panel',
    category: 'LAB_REPORT',
    documentDate: '2026-12-02',
    mimeType: 'application/pdf',
    sizeBytes: 1750000,
    sharedWithCaregivers: true,
    uploadedBy: 'u_ananya',
    isArchived: false,
    summary: 'TSH: 3.1 mIU/L (within target on Thyronorm 75mcg). Vitamin D3: 24 ng/mL.'
  },
  {
    id: 'doc_202',
    groupId: 'grp_mother',
    title: 'Right Knee Standing X-Ray & Ortho Physiotherapy Plan',
    category: 'SCAN_IMAGING',
    documentDate: '2026-11-20',
    mimeType: 'image/jpeg',
    sizeBytes: 3200000,
    sharedWithCaregivers: true,
    uploadedBy: 'u_rohan',
    isArchived: false,
    summary: 'Grade 2 medial compartment narrowing. Daily quadriceps strengthening advised.'
  }
];

const INITIAL_TASKS = [
  {
    id: 'tsk_201',
    groupId: 'grp_father',
    type: 'APPOINTMENT',
    title: 'Cardiology Follow-up & BP Titration — Dr. Arvind Mehta',
    description: 'Review Dec 5 HbA1c panel and discuss evening mild ankle swelling.',
    scheduledAt: '2026-12-08T10:30:00+05:30',
    scheduledLabel: 'Tomorrow, 08 Dec • 10:30 AM IST',
    location: {
      facilityName: 'Lilavati Hospital & Research Centre',
      address: 'A-791, Bandra Reclamation, Bandra West, Mumbai',
      doctorName: 'Dr. Arvind Mehta (Cardiology OPD 402)',
      mapUrl: 'https://maps.google.com/?q=Lilavati+Hospital+Bandra+Mumbai'
    },
    createdBy: 'u_ananya',
    assigneeId: 'u_rohan',
    status: 'ACCEPTED',
    requiresDocumentUpload: true,
    prerequisiteDocIds: ['doc_101', 'doc_102'],
    checklist: [
      { id: 'chk_1', label: 'Confirm 10-hour overnight fasting (water allowed)', isDone: true, doneBy: 'u_priya', doneAt: '09:15 PM IST' },
      { id: 'chk_2', label: 'Carry printed Metropolis HbA1c report & 2D Echo CD', isDone: true, doneBy: 'u_rohan', doneAt: '10:05 PM IST' },
      { id: 'chk_3', label: 'Carry Star Health TPA E-Card & Aadhaar ID', isDone: false },
      { id: 'chk_4', label: 'Record home BP readings from last 7 days in notebook', isDone: false }
    ]
  },
  {
    id: 'tsk_202',
    groupId: 'grp_father',
    type: 'LAB_TEST',
    title: 'Home Sample Collection — Kidney Function (KFT) & Electrolytes',
    description: 'Phlebotomist visit booked via Metropolis Diagnostics.',
    scheduledAt: '2026-12-09T07:30:00+05:30',
    scheduledLabel: 'Wed, 09 Dec • 07:30 AM IST',
    location: {
      facilityName: 'Home Visit — 402 Sea Breeze Apt, Pali Hill',
      doctorName: 'Ordered by Dr. Arvind Mehta',
      mapUrl: 'https://maps.google.com/?q=Pali+Hill+Bandra+Mumbai'
    },
    createdBy: 'u_ananya',
    assigneeId: 'u_priya',
    status: 'PENDING_ACCEPTANCE',
    requiresDocumentUpload: true,
    prerequisiteDocIds: ['doc_101'],
    checklist: [
      { id: 'chk_21', label: 'Verify phlebotomist OTP at building gate', isDone: false },
      { id: 'chk_22', label: 'Ensure morning Telmisartan is taken AFTER blood draw', isDone: false }
    ]
  },
  {
    id: 'tsk_203',
    groupId: 'grp_father',
    type: 'ERRAND',
    title: 'Refill Monthly Cardiac & Diabetes Medication Strip Pack',
    description: 'Collect 30-day supply from Wellness Forever Pharmacy (15% senior discount).',
    scheduledAt: '2026-12-07T18:00:00+05:30',
    scheduledLabel: 'Today, 07 Dec • 06:00 PM IST',
    location: {
      facilityName: 'Wellness Forever 24x7 Pharmacy',
      address: 'Linking Road, Bandra West, Mumbai',
      mapUrl: 'https://maps.google.com/?q=Linking+Road+Bandra+West+Mumbai'
    },
    createdBy: 'u_rohan',
    assigneeId: 'u_rohan',
    status: 'OVERDUE',
    requiresDocumentUpload: false,
    prerequisiteDocIds: ['doc_101'],
    checklist: [
      { id: 'chk_31', label: 'Show Dec 1 signed prescription PDF at counter', isDone: true, doneBy: 'u_rohan', doneAt: '05:40 PM IST' },
      { id: 'chk_32', label: 'Verify expiry dates on Metformin SR 500mg strips', isDone: false }
    ]
  },
  {
    id: 'tsk_301',
    groupId: 'grp_mother',
    type: 'APPOINTMENT',
    title: 'Endocrinology & Bone Density Follow-up — Dr. Kavita Deshmukh',
    description: 'Review Dec 2 TSH report & knee physiotherapy progress.',
    scheduledAt: '2026-12-10T11:30:00+05:30',
    scheduledLabel: 'Thu, 10 Dec • 11:30 AM IST',
    location: {
      facilityName: 'Hinduja Healthcare Surgical, Khar West',
      doctorName: 'Dr. Kavita Deshmukh (OPD 204)',
      mapUrl: 'https://maps.google.com/?q=Hinduja+Healthcare+Khar+Mumbai'
    },
    createdBy: 'u_ananya',
    assigneeId: 'u_rohan',
    status: 'PENDING_ACCEPTANCE',
    requiresDocumentUpload: true,
    prerequisiteDocIds: ['doc_201', 'doc_202'],
    checklist: [
      { id: 'chk_m1', label: 'Carry Dec 2 Metropolis Thyroid & Vit D3 printout', isDone: true, doneBy: 'u_ananya', doneAt: 'Yesterday IST' },
      { id: 'chk_m2', label: 'Arrange wheelchair assistance at hospital drop-off', isDone: false }
    ]
  }
];

const INITIAL_MEDICATIONS = [
  {
    id: 'med_1',
    groupId: 'grp_father',
    name: 'Telmisartan 40 mg',
    dosage: '1 Tablet (40 mg)',
    instructions: 'Before breakfast with a full glass of water',
    frequencyType: 'FIXED_TIMES',
    fixedTimes: ['08:00'],
    prescribedBy: 'Dr. Arvind Mehta',
    isActive: true
  },
  {
    id: 'med_2',
    groupId: 'grp_father',
    name: 'Metformin SR 500 mg',
    dosage: '1 Tablet (500 mg)',
    instructions: 'Immediately after breakfast & after dinner',
    frequencyType: 'FIXED_TIMES',
    fixedTimes: ['09:00', '21:00'],
    prescribedBy: 'Dr. Arvind Mehta',
    isActive: true
  },
  {
    id: 'med_3',
    groupId: 'grp_father',
    name: 'Atorvastatin 20 mg + Aspirin 75 mg',
    dosage: '1 Capsule',
    instructions: 'After dinner at bedtime',
    frequencyType: 'FIXED_TIMES',
    fixedTimes: ['22:00'],
    prescribedBy: 'Dr. Arvind Mehta',
    isActive: true
  },
  {
    id: 'med_4',
    groupId: 'grp_father',
    name: 'Paracetamol 650 mg (SOS Fever/Ache)',
    dosage: '1 Tablet (Max 3 in 24h)',
    instructions: 'As needed • Minimum 6-hour gap between doses',
    frequencyType: 'PRN',
    intervalHours: 6,
    prescribedBy: 'Dr. Arvind Mehta',
    isActive: true
  },
  {
    id: 'med_m1',
    groupId: 'grp_mother',
    name: 'Thyronorm (Levothyroxine) 75 mcg',
    dosage: '1 Tablet (75 mcg)',
    instructions: 'Empty stomach at 6:30 AM (wait 45 mins before tea)',
    frequencyType: 'FIXED_TIMES',
    fixedTimes: ['06:30'],
    prescribedBy: 'Dr. Kavita Deshmukh',
    isActive: true
  },
  {
    id: 'med_m2',
    groupId: 'grp_mother',
    name: 'Shelcal 500 (Calcium + Vit D3)',
    dosage: '1 Tablet',
    instructions: 'After lunch (avoid taking with Thyronorm)',
    frequencyType: 'FIXED_TIMES',
    fixedTimes: ['13:30'],
    prescribedBy: 'Dr. Kavita Deshmukh',
    isActive: true
  }
];

const INITIAL_DOSE_LOGS = [
  {
    id: 'log_01',
    groupId: 'grp_father',
    medicationId: 'med_1',
    medicationName: 'Telmisartan 40 mg',
    dosage: '1 Tablet (40 mg)',
    instructions: 'Before breakfast',
    scheduledTime: '08:00 AM',
    status: 'TAKEN',
    actedBy: 'u_priya',
    actedAt: '08:06 AM IST'
  },
  {
    id: 'log_02',
    groupId: 'grp_father',
    medicationId: 'med_2',
    medicationName: 'Metformin SR 500 mg (Morning)',
    dosage: '1 Tablet (500 mg)',
    instructions: 'After breakfast',
    scheduledTime: '09:00 AM',
    status: 'TAKEN',
    actedBy: 'u_priya',
    actedAt: '09:14 AM IST'
  },
  {
    id: 'log_03',
    groupId: 'grp_father',
    medicationId: 'med_2',
    medicationName: 'Metformin SR 500 mg (Night)',
    dosage: '1 Tablet (500 mg)',
    instructions: 'After dinner',
    scheduledTime: '09:00 PM',
    status: 'MISSED',
    escalatedToFamily: true
  },
  {
    id: 'log_04',
    groupId: 'grp_father',
    medicationId: 'med_3',
    medicationName: 'Atorvastatin 20 mg + Aspirin 75 mg',
    dosage: '1 Capsule',
    instructions: 'After dinner at bedtime',
    scheduledTime: '10:00 PM',
    status: 'REMINDED'
  },
  {
    id: 'log_m01',
    groupId: 'grp_mother',
    medicationId: 'med_m1',
    medicationName: 'Thyronorm 75 mcg',
    dosage: '1 Tablet (75 mcg)',
    instructions: 'Empty stomach before tea',
    scheduledTime: '06:30 AM',
    status: 'TAKEN',
    actedBy: 'u_priya',
    actedAt: '06:35 AM IST'
  },
  {
    id: 'log_m02',
    groupId: 'grp_mother',
    medicationId: 'med_m2',
    medicationName: 'Shelcal 500 (Calcium + Vit D3)',
    dosage: '1 Tablet',
    instructions: 'After lunch',
    scheduledTime: '01:30 PM',
    status: 'REMINDED'
  }
];

const INITIAL_TIMELINE = [
  {
    id: 'tl_1',
    groupId: 'grp_father',
    entryType: 'DOCUMENT_UPLOADED',
    title: 'Uploaded Metropolis Fasting Blood Sugar & HbA1c Panel',
    summary: 'HbA1c improved to 6.9%. Linked to Dec 8 Cardiology Appointment.',
    actorId: 'u_rohan',
    occurredAt: '05 Dec 2026 • 04:20 PM IST'
  },
  {
    id: 'tl_2',
    groupId: 'grp_father',
    entryType: 'APPOINTMENT_COMPLETED',
    title: 'Completed Tele-Consult with Dr. Arvind Mehta',
    summary: 'Reviewed home BP log (avg 128/82 mmHg). Continued Telmisartan 40mg; scheduled in-person OPD for Dec 8.',
    actorId: 'u_ananya',
    occurredAt: '01 Dec 2026 • 06:45 PM IST'
  },
  {
    id: 'tl_3',
    groupId: 'grp_father',
    entryType: 'MEDICATION_STARTED',
    title: 'Started Clinician Regimen: Metformin SR 500 mg (BD)',
    summary: 'Schedule set for 09:00 AM and 09:00 PM after meals per Dr. Mehta prescription.',
    actorId: 'u_ananya',
    occurredAt: '01 Dec 2026 • 07:05 PM IST'
  },
  {
    id: 'tl_m1',
    groupId: 'grp_mother',
    entryType: 'DOCUMENT_UPLOADED',
    title: 'Uploaded Thyroid Profile (TSH) & Vitamin D3 Panel',
    summary: 'TSH steady at 3.1 mIU/L. Shared with Dr. Kavita Deshmukh.',
    actorId: 'u_ananya',
    occurredAt: '02 Dec 2026 • 05:10 PM IST'
  }
];

const INITIAL_AUDIT_LOGS = [
  {
    id: 'aud_1',
    groupId: 'grp_father',
    action: 'TASK_HANDOVER_ACCEPTED',
    entityType: 'TASK',
    actorId: 'u_rohan',
    detail: 'Rohan Sharma accepted handover for "Cardiology Follow-up — Dr. Arvind Mehta"',
    timestamp: '06 Dec 2026 • 08:12 PM IST'
  },
  {
    id: 'aud_2',
    groupId: 'grp_father',
    action: 'DOC_UPLOADED_S3_VERIFIED',
    entityType: 'DOCUMENT',
    actorId: 'u_rohan',
    detail: 'Uploaded "Metropolis Fasting Blood Sugar & HbA1c Panel" (PDF, 2.85 MB, sharedWithCaregivers=true)',
    timestamp: '05 Dec 2026 • 04:20 PM IST'
  },
  {
    id: 'aud_3',
    groupId: 'grp_father',
    action: 'TASK_HANDOVER_ASSIGNED',
    entityType: 'TASK',
    actorId: 'u_ananya',
    detail: 'Ananya Sharma delegated "Home Sample Collection — KFT" to Nurse Priya Nair',
    timestamp: '05 Dec 2026 • 02:05 PM IST'
  },
  {
    id: 'aud_m1',
    groupId: 'grp_mother',
    action: 'CARE_GROUP_CREATED',
    entityType: 'GROUP',
    actorId: 'u_ananya',
    detail: 'Ananya Sharma created CareCircle profile for Mrs. Sunita Sharma',
    timestamp: '15 Nov 2026 • 10:00 AM IST'
  }
];

/**
 * ============================================================================
 * HELPER FUNCTIONS (STATUS BADGES & RBAC EVALUATION)
 * ============================================================================
 */
function getTaskStatusMeta(status) {
  switch (status) {
    case 'PENDING_ACCEPTANCE':
      return { label: 'Pending Acceptance', classes: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-500' };
    case 'ACCEPTED':
      return { label: 'Accepted', classes: 'bg-sky-50 text-sky-800 border-sky-200', dot: 'bg-sky-500' };
    case 'IN_PROGRESS':
      return { label: 'In Progress', classes: 'bg-indigo-50 text-indigo-800 border-indigo-200', dot: 'bg-indigo-500' };
    case 'COMPLETED':
      return { label: 'Completed', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200', dot: 'bg-emerald-500' };
    case 'OVERDUE':
      return { label: 'Overdue (+2h SLA)', classes: 'bg-rose-50 text-rose-800 border-rose-200', dot: 'bg-rose-600' };
    case 'DECLINED':
      return { label: 'Declined — Reassign', classes: 'bg-rose-50 text-rose-800 border-rose-200', dot: 'bg-rose-600' };
    default:
      return { label: 'Unassigned', classes: 'bg-slate-100 text-slate-700 border-slate-200', dot: 'bg-slate-400' };
  }
}

function getDoseStatusMeta(status) {
  switch (status) {
    case 'TAKEN':
      return { label: 'Taken', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    case 'MISSED':
      return { label: 'Missed (+45m Alert)', classes: 'bg-rose-50 text-rose-800 border-rose-200' };
    case 'SKIPPED':
      return { label: 'Skipped', classes: 'bg-slate-100 text-slate-700 border-slate-300' };
    case 'REMINDED':
      return { label: 'Due / Reminded', classes: 'bg-amber-50 text-amber-800 border-amber-200' };
    default:
      return { label: 'Scheduled', classes: 'bg-slate-50 text-slate-600 border-slate-200' };
  }
}

function getRoleBadge(role) {
  switch (role) {
    case 'PRIMARY_ADMIN':
      return { label: 'Primary Admin', classes: 'bg-teal-50 text-teal-800 border-teal-200' };
    case 'FAMILY_MEMBER':
      return { label: 'Family Member', classes: 'bg-indigo-50 text-indigo-800 border-indigo-200' };
    default:
      return { label: 'External Caregiver', classes: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
}

function formatBytes(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * ============================================================================
 * MAIN APPLICATION COMPONENT
 * ============================================================================
 */
export default function App() {
  // Multi-Group / Care Recipient State
  const [groups, setGroups] = useState(INITIAL_GROUPS);
  const [activeGroupId, setActiveGroupId] = useState('grp_father');
  const group = groups[activeGroupId];

  // Dynamic Users Directory (grows when new Family Member or Caretaker joins)
  const [usersMap, setUsersMap] = useState(INITIAL_USERS);

  // Active Persona (RBAC Simulator)
  const [activeUserKey, setActiveUserKey] = useState('u_ananya');
  const currentUser = usersMap[activeUserKey] || usersMap.u_ananya;

  // Navigation Screen State
  const [activeTab, setActiveTab] = useState('dashboard'); // 'dashboard' | 'handovers' | 'medications' | 'vault' | 'timeline'

  // Core Domain State (scoped by groupId)
  const [tasks, setTasks] = useState(INITIAL_TASKS);
  const [medications, setMedications] = useState(INITIAL_MEDICATIONS);
  const [doseLogs, setDoseLogs] = useState(INITIAL_DOSE_LOGS);
  const [documents, setDocuments] = useState(INITIAL_DOCUMENTS);
  const [timeline, setTimeline] = useState(INITIAL_TIMELINE);
  const [auditLogs, setAuditLogs] = useState(INITIAL_AUDIT_LOGS);

  // Active 72-Hour Invites List
  const [pendingInvites, setPendingInvites] = useState([
    {
      token: 'INV-SHARMA-9482',
      groupId: 'grp_father',
      role: 'CAREGIVER',
      relationLabel: 'Night Attendant',
      expiresIn: '68h remaining'
    }
  ]);

  // Offline-First & IndexedDB Sync Queue Simulator
  const [isOnline, setIsOnline] = useState(true);
  const [offlineQueue, setOfflineQueue] = useState([]);
  const [isSyncing, setIsSyncing] = useState(false);

  // UI States & Modals
  const [simulateEmpty, setSimulateEmpty] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);
  const [sosModalOpen, setSosModalOpen] = useState(false);
  const [completeModalTask, setCompleteModalTask] = useState(null);
  const [declineModalTask, setDeclineModalTask] = useState(null);
  const [reassignModalTask, setReassignModalTask] = useState(null);
  const [newTaskModalOpen, setNewTaskModalOpen] = useState(false);
  const [newMedModalOpen, setNewMedModalOpen] = useState(false);
  const [uploadDocModalOpen, setUploadDocModalOpen] = useState(false);
  const [previewDoc, setPreviewDoc] = useState(null);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [newGroupModalOpen, setNewGroupModalOpen] = useState(false);

  // Filters
  const [taskStatusFilter, setTaskStatusFilter] = useState('ALL');
  const [docCategoryFilter, setDocCategoryFilter] = useState('ALL');
  const [docSearchQuery, setDocSearchQuery] = useState('');
  const [timelineSubTab, setTimelineSubTab] = useState('TIMELINE');
  const [timelineTypeFilter, setTimelineTypeFilter] = useState('ALL');

  // Completion Gate Form State
  const [completeSummary, setCompleteSummary] = useState('');
  const [completeNoDocChecked, setCompleteNoDocChecked] = useState(false);
  const [completeNoDocReason, setCompleteNoDocReason] = useState('');
  const [completeAttachedFile, setCompleteAttachedFile] = useState(null);
  const [completeError, setCompleteError] = useState('');

  // Decline & Reassign Form State
  const [declineReasonInput, setDeclineReasonInput] = useState('');
  const [reassignTargetId, setReassignTargetId] = useState('u_rohan');

  // RBAC Derived Permissions (strictly mapped to Section 2 of 01-prd-fsd.md)
  const permissions = useMemo(() => {
    const role = currentUser.role;
    return {
      canManageGroup: role === 'PRIMARY_ADMIN',
      canCreateTasks: role === 'PRIMARY_ADMIN' || role === 'FAMILY_MEMBER',
      canInitiateHandover: role === 'PRIMARY_ADMIN' || role === 'FAMILY_MEMBER',
      canEditMedications: role === 'PRIMARY_ADMIN' || role === 'FAMILY_MEMBER',
      canLogDose: true,
      canUploadDocs: true,
      canSeeUnsharedDocs: role === 'PRIMARY_ADMIN' || role === 'FAMILY_MEMBER',
      canViewAuditLog: role === 'PRIMARY_ADMIN' || role === 'FAMILY_MEMBER',
      canArchiveDoc: (doc) =>
        role === 'PRIMARY_ADMIN' || (role === 'FAMILY_MEMBER' && doc.uploadedBy === currentUser.id)
    };
  }, [currentUser]);

  // Toast helper
  const showToast = (msg, type = 'success') => {
    setToastMessage({ msg, type });
  };

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 4000);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  // Audit helper
  const appendAudit = (action, entityType, detail) => {
    const newEntry = {
      id: `aud_${Date.now()}`,
      groupId: activeGroupId,
      action,
      entityType,
      actorId: currentUser.id,
      detail,
      timestamp: 'Just now • IST'
    };
    setAuditLogs((prev) => [newEntry, ...prev]);
  };

  /**
   * --------------------------------------------------------------------------
   * OFFLINE-FIRST QUEUE & RECONNECT FIFO REPLAY (Spec Section 3.7)
   * --------------------------------------------------------------------------
   */
  const handleToggleConnection = () => {
    if (isOnline) {
      setIsOnline(false);
      showToast('Offline Mode enabled — mutations will queue in IndexedDB with UUID idempotency keys.', 'warning');
    } else {
      setIsOnline(true);
      if (offlineQueue.length > 0) {
        setIsSyncing(true);
        const count = offlineQueue.length;
        setTimeout(() => {
          setOfflineQueue([]);
          setIsSyncing(false);
          appendAudit('OFFLINE_QUEUE_SYNCED', 'GROUP', `Replayed ${count} queued offline mutation(s) FIFO with deduplication.`);
          showToast(`Reconnected! Synced ${count} offline action(s) to server.`);
        }, 900);
      } else {
        showToast('Back online • Socket.IO room connected.');
      }
    }
  };

  const enqueueOfflineMutation = (actionType, summary) => {
    const mutation = {
      idempotencyKey: `uuid-${Math.random().toString(36).slice(2, 10)}`,
      actionType,
      summary,
      clientTimestamp: new Date().toISOString()
    };
    setOfflineQueue((prev) => [...prev, mutation]);
    showToast(`Saved offline (${mutation.idempotencyKey}). Will sync on reconnect.`, 'warning');
  };

  /**
   * --------------------------------------------------------------------------
   * RESPONSIBILITY HANDOVER ACTIONS & STATE MACHINE
   * --------------------------------------------------------------------------
   */
  const handleAcceptHandover = (taskId) => {
    const target = tasks.find((t) => t.id === taskId);
    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, status: 'ACCEPTED', declineReason: undefined } : t))
    );
    appendAudit('TASK_HANDOVER_ACCEPTED', 'TASK', `${currentUser.name} accepted handover "${target?.title}"`);
    showToast(`Handover accepted! Ownership confirmed for ${currentUser.shortName}.`);
  };

  const handleConfirmDecline = (e) => {
    e.preventDefault();
    if (!declineModalTask || declineReasonInput.trim().length < 5) return;
    setTasks((prev) =>
      prev.map((t) =>
        t.id === declineModalTask.id
          ? { ...t, status: 'DECLINED', declineReason: declineReasonInput.trim() }
          : t
      )
    );
    appendAudit(
      'TASK_HANDOVER_DECLINED',
      'TASK',
      `${currentUser.name} declined "${declineModalTask.title}" (Reason: ${declineReasonInput.trim()})`
    );
    showToast('Handover declined. Creator alerted for reassignment.', 'warning');
    setDeclineModalTask(null);
    setDeclineReasonInput('');
  };

  const handleConfirmReassign = (e) => {
    e.preventDefault();
    if (!reassignModalTask) return;
    const targetUser = usersMap[reassignTargetId];
    setTasks((prev) =>
      prev.map((t) =>
        t.id === reassignModalTask.id
          ? {
              ...t,
              assigneeId: reassignTargetId,
              status: 'PENDING_ACCEPTANCE',
              declineReason: undefined
            }
          : t
      )
    );
    appendAudit(
      'TASK_HANDOVER_REASSIGNED',
      'TASK',
      `${currentUser.name} assigned "${reassignModalTask.title}" to ${targetUser?.name}`
    );
    showToast(`Handover delegated to ${targetUser?.shortName}`);
    setReassignModalTask(null);
  };

  const handleToggleChecklist = (taskId, itemId) => {
    const task = tasks.find((t) => t.id === taskId);
    const item = task?.checklist.find((c) => c.id === itemId);
    const nextDone = !item?.isDone;

    setTasks((prev) =>
      prev.map((t) => {
        if (t.id !== taskId) return t;
        const updatedChecklist = t.checklist.map((c) =>
          c.id === itemId
            ? { ...c, isDone: nextDone, doneBy: nextDone ? currentUser.id : undefined, doneAt: nextDone ? 'Just now IST' : undefined }
            : c
        );
        const nextStatus =
          nextDone && t.status === 'ACCEPTED' ? 'IN_PROGRESS' : t.status;
        return { ...t, checklist: updatedChecklist, status: nextStatus };
      })
    );

    if (!isOnline) {
      enqueueOfflineMutation('TOGGLE_CHECKLIST_ITEM', `${item?.label} -> ${nextDone ? 'DONE' : 'UNDONE'}`);
    } else {
      appendAudit('CHECKLIST_TOGGLED', 'TASK', `${currentUser.name} marked "${item?.label}" as ${nextDone ? 'done' : 'pending'}`);
    }
  };

  const openCompletionGate = (task) => {
    setCompleteModalTask(task);
    setCompleteSummary('');
    setCompleteNoDocChecked(false);
    setCompleteNoDocReason('');
    setCompleteAttachedFile(null);
    setCompleteError('');
  };

  // Enforces Spec Rule 3.2: Completion Gate
  const handleCompleteHandoverSubmit = (e) => {
    e.preventDefault();
    if (!completeModalTask) return;

    if (completeSummary.trim().length < 8) {
      setCompleteError('Please enter a brief outcome summary note for the family (at least 8 characters).');
      return;
    }

    if (completeModalTask.requiresDocumentUpload) {
      const hasDoc = Boolean(completeAttachedFile);
      const hasValidReason = completeNoDocChecked && completeNoDocReason.trim().length >= 10;
      if (!hasDoc && !hasValidReason) {
        setCompleteError(
          'Completion Gate (HTTP 422): Upload the outcome report/prescription OR check "No document issued" and enter a reason (min 10 chars).'
        );
        return;
      }
    }

    let createdDocId = null;
    if (completeAttachedFile) {
      createdDocId = `doc_${Date.now()}`;
      const newDoc = {
        id: createdDocId,
        groupId: activeGroupId,
        title: completeAttachedFile.title || `${completeModalTask.title} — Outcome Report`,
        category: completeAttachedFile.category || 'PRESCRIPTION',
        documentDate: '2026-12-07',
        mimeType: 'application/pdf',
        sizeBytes: 1840000,
        sharedWithCaregivers: true,
        linkedTaskId: completeModalTask.id,
        uploadedBy: currentUser.id,
        isArchived: false,
        summary: completeSummary.trim()
      };
      setDocuments((prev) => [newDoc, ...prev]);
    }

    setTasks((prev) =>
      prev.map((t) =>
        t.id === completeModalTask.id
          ? {
              ...t,
              status: 'COMPLETED',
              outcome: {
                summaryNote: completeSummary.trim(),
                noDocumentReason: completeNoDocChecked ? completeNoDocReason.trim() : undefined,
                uploadedDocIds: createdDocId ? [createdDocId] : [],
                completedBy: currentUser.id,
                completedAt: 'Just now • IST'
              }
            }
          : t
      )
    );

    const newTimelineItem = {
      id: `tl_${Date.now()}`,
      groupId: activeGroupId,
      entryType: 'APPOINTMENT_COMPLETED',
      title: `Completed: ${completeModalTask.title}`,
      summary: completeSummary.trim(),
      actorId: currentUser.id,
      occurredAt: 'Just now • IST'
    };
    setTimeline((prev) => [newTimelineItem, ...prev]);

    appendAudit(
      'TASK_HANDOVER_COMPLETED',
      'TASK',
      `${currentUser.name} completed "${completeModalTask.title}"${createdDocId ? ' with outcome document' : ' (no document issued)'}`
    );

    showToast('Handover completed! Family notified & Care Timeline updated.');
    setCompleteModalTask(null);
  };

  /**
   * --------------------------------------------------------------------------
   * MEDICATION DOSE LOGGING (Spec Section 3.3)
   * --------------------------------------------------------------------------
   */
  const handleAckDose = (logId, status) => {
    const targetLog = doseLogs.find((d) => d.id === logId);
    setDoseLogs((prev) =>
      prev.map((log) =>
        log.id === logId
          ? {
              ...log,
              status,
              actedBy: currentUser.id,
              actedAt: 'Just now • IST',
              escalatedToFamily: false
            }
          : log
      )
    );

    if (!isOnline) {
      enqueueOfflineMutation('LOG_MEDICATION_DOSE', `${targetLog?.medicationName} -> ${status}`);
    } else {
      appendAudit(
        `MEDICATION_DOSE_${status}`,
        'MEDICATION',
        `${currentUser.name} marked ${targetLog?.medicationName} (${targetLog?.scheduledTime}) as ${status}`
      );
      showToast(`Dose marked ${status} for ${targetLog?.medicationName}`);
    }
  };

  /**
   * --------------------------------------------------------------------------
   * FILTERED COLLECTIONS (SCOPED BY ACTIVE CARE GROUP + RBAC ENFORCEMENT)
   * --------------------------------------------------------------------------
   */
  const groupMembers = useMemo(() => {
    return (group.memberIds || []).map((id) => usersMap[id]).filter(Boolean);
  }, [group, usersMap]);

  const groupTasks = useMemo(() => tasks.filter((t) => t.groupId === activeGroupId), [tasks, activeGroupId]);
  const groupMedications = useMemo(() => medications.filter((m) => m.groupId === activeGroupId), [medications, activeGroupId]);
  const groupDoseLogs = useMemo(() => doseLogs.filter((d) => d.groupId === activeGroupId), [doseLogs, activeGroupId]);
  const groupTimeline = useMemo(() => timeline.filter((t) => t.groupId === activeGroupId), [timeline, activeGroupId]);
  const groupAuditLogs = useMemo(() => auditLogs.filter((a) => a.groupId === activeGroupId), [auditLogs, activeGroupId]);

  const visibleDocuments = useMemo(() => {
    return documents
      .filter((doc) => doc.groupId === activeGroupId)
      .filter((doc) => !doc.isArchived)
      .filter((doc) => (permissions.canSeeUnsharedDocs ? true : doc.sharedWithCaregivers))
      .filter((doc) => (docCategoryFilter === 'ALL' ? true : doc.category === docCategoryFilter))
      .filter((doc) =>
        docSearchQuery.trim() === ''
          ? true
          : doc.title.toLowerCase().includes(docSearchQuery.toLowerCase()) ||
            doc.summary.toLowerCase().includes(docSearchQuery.toLowerCase())
      );
  }, [documents, activeGroupId, permissions.canSeeUnsharedDocs, docCategoryFilter, docSearchQuery]);

  const filteredTasks = useMemo(() => {
    return groupTasks.filter((t) => {
      if (taskStatusFilter === 'ALL') return true;
      if (taskStatusFilter === 'ACTION_NEEDED') {
        return ['PENDING_ACCEPTANCE', 'OVERDUE', 'DECLINED'].includes(t.status);
      }
      return t.status === taskStatusFilter;
    });
  }, [groupTasks, taskStatusFilter]);

  const filteredTimeline = useMemo(() => {
    return groupTimeline.filter((item) =>
      timelineTypeFilter === 'ALL' ? true : item.entryType === timelineTypeFilter
    );
  }, [groupTimeline, timelineTypeFilter]);

  const getUserById = (id) =>
    usersMap[id] || { name: 'BullMQ Worker', shortName: 'System', initials: 'SYS', avatarBg: 'bg-slate-600' };

  const adherenceStats = useMemo(() => {
    const taken = groupDoseLogs.filter((d) => d.status === 'TAKEN').length;
    const missed = groupDoseLogs.filter((d) => d.status === 'MISSED').length;
    return { taken, total: groupDoseLogs.length, missed };
  }, [groupDoseLogs]);

  const navItems = [
    { id: 'dashboard', label: 'Home & SOS', icon: HeartPulse, badge: adherenceStats.missed > 0 ? `${adherenceStats.missed}` : null, badgeColor: 'bg-rose-600' },
    { id: 'handovers', label: 'Handovers', icon: CalendarCheck, badge: groupTasks.filter((t) => t.status !== 'COMPLETED').length, badgeColor: 'bg-teal-700' },
    { id: 'medications', label: 'Medications', icon: Pill, badge: null },
    { id: 'vault', label: 'Doc Vault', icon: FileText, badge: visibleDocuments.length, badgeColor: 'bg-slate-600' },
    { id: 'timeline', label: 'Timeline & Audit', icon: History, badge: null }
  ];

  // Handler: Add a new Family Member or Caretaker directly into the Care Group
  const handleAddMemberToGroup = ({ name, role, relationLabel, inviteToken }) => {
    const newId = `u_${Date.now()}`;
    const parts = name.trim().split(' ');
    const initials = parts.length > 1 ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase() : name.slice(0, 2).toUpperCase();
    const avatarBg = role === 'CAREGIVER' ? 'bg-amber-700' : 'bg-sky-700';

    const newUserObj = {
      id: newId,
      name: name.trim(),
      shortName: `${parts[0]} (${relationLabel.split('•')[0].trim()})`,
      role,
      relationLabel,
      avatarBg,
      initials
    };

    setUsersMap((prev) => ({ ...prev, [newId]: newUserObj }));
    setGroups((prev) => ({
      ...prev,
      [activeGroupId]: {
        ...prev[activeGroupId],
        memberIds: [...prev[activeGroupId].memberIds, newId]
      }
    }));

    if (inviteToken) {
      setPendingInvites((prev) => prev.filter((inv) => inv.token !== inviteToken));
    }

    appendAudit(
      'MEMBER_JOINED_GROUP',
      'GROUP',
      `${newUserObj.name} joined ${group.name} as ${role} (${relationLabel})`
    );
    showToast(`${newUserObj.name} joined as ${role === 'CAREGIVER' ? 'Caretaker' : 'Family Member'}!`);
  };

  // Handler: Create a new Care Group / Patient
  const handleCreateNewCareGroup = ({ recipientName, age, gender, bloodGroup, allergies, conditions, doctorName, doctorPhone }) => {
    const newGroupId = `grp_${Date.now()}`;
    const newGroupObj = {
      id: newGroupId,
      name: `${recipientName.split(' ')[0]} — CareCircle`,
      cityLabel: 'India • IST',
      timezone: 'Asia/Kolkata',
      memberIds: ['u_ananya', 'u_rohan'],
      recipient: {
        name: recipientName,
        age: Number(age) || 65,
        gender,
        bloodGroup: bloodGroup || 'O+',
        allergies: allergies.length ? allergies : ['None Recorded'],
        chronicConditions: conditions.length ? conditions : ['Routine Preventive Care']
      },
      emergencyContacts: [
        {
          id: `ec_${Date.now()}_1`,
          name: doctorName || 'Primary Consulting Physician',
          category: 'DOCTOR',
          phone: doctorPhone || '+91 98200 00000',
          notes: 'Primary Care Contact',
          priority: 1
        },
        {
          id: `ec_${Date.now()}_2`,
          name: 'National Emergency / Ambulance',
          category: 'AMBULANCE',
          phone: '108',
          notes: '24x7 Ambulance Dispatch (112 Backup)',
          priority: 2
        }
      ]
    };

    setGroups((prev) => ({ ...prev, [newGroupId]: newGroupObj }));
    setActiveGroupId(newGroupId);
    setTimeline((prev) => [
      {
        id: `tl_${Date.now()}`,
        groupId: newGroupId,
        entryType: 'EMERGENCY_NOTE',
        title: `Created CareCircle Profile for ${recipientName}`,
        summary: `Blood Group ${newGroupObj.recipient.bloodGroup} • Initialized emergency card and family access.`,
        actorId: currentUser.id,
        occurredAt: 'Just now • IST'
      },
      ...prev
    ]);
    setAuditLogs((prev) => [
      {
        id: `aud_${Date.now()}`,
        groupId: newGroupId,
        action: 'CARE_GROUP_CREATED',
        entityType: 'GROUP',
        actorId: currentUser.id,
        detail: `${currentUser.name} created a new Care Group for ${recipientName}`,
        timestamp: 'Just now • IST'
      },
      ...prev
    ]);
    showToast(`Switched to new Care Group: ${recipientName}`);
    setNewGroupModalOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col font-sans antialiased">
      {/* ====================================================================
          TOP CONTROL BAR: BRAND + PATIENT/GROUP SWITCHER + ROLE SWITCHER
         ==================================================================== */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 shadow-xs">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2">
          {/* Brand & Care Recipient / Group Switcher */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="w-9 h-9 rounded-xl bg-teal-700 text-white flex items-center justify-center shadow-xs shrink-0">
              <HeartPulse className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-base sm:text-lg tracking-tight text-slate-900">CareCircle</span>

                {/* Care Recipient / Group Switcher */}
                <div className="flex items-center gap-1 bg-teal-50 border border-teal-200 rounded-xl px-2 py-1">
                  <FolderHeart className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <select
                    aria-label="Switch Care Recipient / Group"
                    value={activeGroupId}
                    onChange={(e) => {
                      if (e.target.value === '__NEW_GROUP__') {
                        setNewGroupModalOpen(true);
                      } else {
                        setActiveGroupId(e.target.value);
                        showToast(`Switched care profile to ${groups[e.target.value].recipient.name}`, 'info');
                      }
                    }}
                    className="bg-transparent text-xs font-bold text-teal-950 focus:outline-none cursor-pointer pr-1"
                  >
                    {Object.values(groups).map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.recipient.bloodGroup})
                      </option>
                    ))}
                    {permissions.canManageGroup && (
                      <option value="__NEW_GROUP__">+ Add New Patient / Care Group...</option>
                    )}
                  </select>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 hidden sm:block mt-0.5">
                Coordinating care for <strong className="text-slate-700">{group.recipient.name}</strong> ({group.recipient.age}y) • {groupMembers.length} active members
              </p>
            </div>
          </div>

          {/* Right Controls: Offline Simulator + Dynamic Role Switcher */}
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            {/* Offline / IndexedDB Queue Toggle */}
            <button
              onClick={handleToggleConnection}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
                isOnline
                  ? 'bg-emerald-50/80 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-amber-100 text-amber-900 border-amber-300 shadow-xs'
              }`}
              title="Toggle network state to test IndexedDB offline queuing & idempotent sync"
            >
              {isSyncing ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-teal-700" />
              ) : isOnline ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-700" />
              )}
              <span>{isSyncing ? 'Syncing...' : isOnline ? 'Online • Live Sync' : 'Offline Mode'}</span>
              {offlineQueue.length > 0 && (
                <span className="ml-1 px-1.5 py-0.2 rounded-full bg-amber-700 text-white text-[10px] font-bold tabular-nums">
                  {offlineQueue.length} queued
                </span>
              )}
            </button>

            {/* Persona / RBAC Role Switcher (Dynamically includes newly invited members!) */}
            <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
              <span className="text-[11px] font-semibold text-slate-500 pl-2 hidden lg:inline">Viewing as:</span>
              <select
                aria-label="Switch Active Role"
                value={activeUserKey}
                onChange={(e) => {
                  setActiveUserKey(e.target.value);
                  showToast(`Switched RBAC session to ${usersMap[e.target.value].shortName}`, 'info');
                }}
                className="bg-white text-slate-800 text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-600 cursor-pointer"
              >
                {groupMembers.map((member) => (
                  <option key={member.id} value={member.id}>
                    {getRoleBadge(member.role).label} — {member.shortName}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Offline Queue Banner if items are waiting in IndexedDB */}
        {(!isOnline || offlineQueue.length > 0) && (
          <div className="bg-amber-50 border-t border-amber-200 px-4 py-1.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2 max-w-7xl mx-auto">
            <div className="flex items-center gap-2">
              <WifiOff className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span>
                <strong>IndexedDB Offline Cache Active:</strong> Emergency card, weekly handovers, and today’s doses remain available offline.
                {offlineQueue.length > 0 && ` (${offlineQueue.length} mutation(s) queued for FIFO replay).`}
              </span>
            </div>
            {!isOnline && (
              <button
                onClick={handleToggleConnection}
                className="underline font-semibold text-amber-900 hover:text-amber-700 cursor-pointer"
              >
                Reconnect &amp; Sync Now
              </button>
            )}
          </div>
        )}
      </header>

      {/* ====================================================================
          MAIN WORKSPACE LAYOUT (DESKTOP SIDEBAR + RESPONSIVE CONTENT)
         ==================================================================== */}
      <div className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-5 pb-24 md:pb-8 flex flex-col md:flex-row gap-6">
        {/* Desktop Left Navigation Rail */}
        <aside className="hidden md:flex flex-col w-60 shrink-0">
          <nav className="space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-all cursor-pointer ${
                    isActive
                      ? 'bg-teal-700 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-white hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className={`w-4 h-4 ${isActive ? 'text-teal-100' : 'text-slate-500'}`} />
                    {item.label}
                  </span>
                  {item.badge && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                        isActive ? 'bg-white/20 text-white' : `${item.badgeColor} text-white`
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* CareCircle Members & Invite Management Card */}
          <div className="mt-6 pt-5 border-t border-slate-200">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-2 mb-2 flex items-center justify-between">
              <span>Care Team ({groupMembers.length})</span>
              {permissions.canManageGroup && (
                <button
                  onClick={() => setInviteModalOpen(true)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100 text-[10px] font-bold cursor-pointer"
                >
                  <UserPlus className="w-3 h-3" /> Invite
                </button>
              )}
            </div>
            <div className="space-y-1.5">
              {groupMembers.map((member) => (
                <button
                  key={member.id}
                  onClick={() => setActiveUserKey(member.id)}
                  className={`w-full flex items-center gap-2.5 p-2 rounded-xl text-left border transition-all cursor-pointer ${
                    activeUserKey === member.id
                      ? 'bg-teal-50/70 border-teal-200'
                      : 'bg-white border-transparent hover:border-slate-200'
                  }`}
                >
                  <div className={`w-7 h-7 rounded-full ${member.avatarBg} text-white text-xs font-bold flex items-center justify-center shrink-0`}>
                    {member.initials}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-xs font-semibold text-slate-800 truncate">{member.name}</p>
                    </div>
                    <p className="text-[10px] text-slate-500 truncate">
                      {member.role === 'CAREGIVER' ? 'Caregiver' : member.role === 'PRIMARY_ADMIN' ? 'Admin' : 'Family'} • {member.relationLabel}
                    </p>
                  </div>
                </button>
              ))}
            </div>

            {permissions.canManageGroup && (
              <div className="mt-3 grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => setInviteModalOpen(true)}
                  className="py-1.5 px-2 rounded-lg bg-white border border-slate-200 hover:border-teal-300 text-[11px] font-semibold text-slate-700 flex items-center justify-center gap-1 cursor-pointer"
                >
                  <UserPlus className="w-3 h-3 text-teal-700" /> + Member
                </button>
                <button
                  onClick={() => setNewGroupModalOpen(true)}
                  className="py-1.5 px-2 rounded-lg bg-white border border-slate-200 hover:border-teal-300 text-[11px] font-semibold text-slate-700 flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3 text-teal-700" /> + Patient
                </button>
              </div>
            )}
          </div>

          {/* Empty State Preview Toggle for Designer QA */}
          <div className="mt-5 p-3 rounded-xl bg-white border border-slate-200">
            <label className="flex items-center justify-between text-xs font-medium text-slate-600 cursor-pointer">
              <span className="flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
                Preview Empty States
              </span>
              <input
                type="checkbox"
                checked={simulateEmpty}
                onChange={(e) => setSimulateEmpty(e.target.checked)}
                className="rounded text-teal-700 focus:ring-teal-600"
              />
            </label>
          </div>
        </aside>

        {/* Main Screen Viewport */}
        <main className="flex-1 min-w-0 space-y-5">
          {/* ================================================================
              SCREEN 1: HOME & PINNED SOS DASHBOARD
             ================================================================ */}
          {activeTab === 'dashboard' && (
            <>
              {/* Pinned 1-Tap Emergency SOS & Recipient Summary Card (Spec 3.6) */}
              <section className="bg-white rounded-2xl border-2 border-rose-200 shadow-xs overflow-hidden">
                <div className="bg-rose-50/90 px-4 sm:px-5 py-3.5 border-b border-rose-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center font-bold text-sm shadow-xs shrink-0">
                      {group.recipient.bloodGroup}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h1 className="text-base sm:text-lg font-bold text-slate-900">
                          {group.recipient.name}
                        </h1>
                        <span className="px-2 py-0.5 rounded-md bg-white border border-rose-200 text-rose-800 text-xs font-semibold">
                          {group.recipient.age} yrs • Blood {group.recipient.bloodGroup}
                        </span>
                      </div>
                      <p className="text-xs text-rose-900 mt-0.5">
                        <strong>Critical Allergies:</strong> {group.recipient.allergies.join(', ')} •{' '}
                        <span className="text-slate-700">{group.recipient.chronicConditions.join(' | ')}</span>
                      </p>
                    </div>
                  </div>

                  <button
                    onClick={() => setSosModalOpen(true)}
                    className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs sm:text-sm flex items-center gap-2 shadow-xs transition-colors cursor-pointer"
                  >
                    <Phone className="w-4 h-4" />
                    1-Tap Emergency SOS Card
                  </button>
                </div>

                {/* Quick Dial Emergency Strip */}
                <div className="p-3 sm:p-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-white">
                  {group.emergencyContacts.slice(0, 3).map((contact) => (
                    <a
                      key={contact.id}
                      href={`tel:${contact.phone.replace(/\s+/g, '')}`}
                      className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 hover:border-rose-300 hover:bg-rose-50/40 transition-all group"
                    >
                      <div className="min-w-0 pr-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-rose-700">
                          {contact.category}
                        </span>
                        <p className="text-xs font-bold text-slate-900 truncate">{contact.name}</p>
                        <p className="text-[11px] text-slate-500 truncate">{contact.phone}</p>
                      </div>
                      <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-700 group-hover:bg-rose-600 group-hover:text-white flex items-center justify-center shrink-0 transition-colors">
                        <Phone className="w-3.5 h-3.5" />
                      </div>
                    </a>
                  ))}
                </div>
              </section>

              {/* Missed-Dose Escalation Banner (BullMQ +45m rule) */}
              {adherenceStats.missed > 0 && !simulateEmpty && (
                <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <BellRing className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-xs sm:text-sm font-bold text-rose-950">
                        Missed-Dose Escalation Alert (+45m SLA Triggered)
                      </p>
                      <p className="text-xs text-rose-800">
                        {groupDoseLogs.find((d) => d.status === 'MISSED')?.medicationName} scheduled at{' '}
                        {groupDoseLogs.find((d) => d.status === 'MISSED')?.scheduledTime} was not logged within 45 minutes.
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setActiveTab('medications')}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 cursor-pointer"
                  >
                    Resolve Dose
                  </button>
                </div>
              )}

              {/* 2-Column Operational Summary: Today's Medications + Active Handovers */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Today's Medication Schedule Card */}
                <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs flex flex-col">
                  <div className="flex items-center justify-between mb-3.5">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">Today’s Medication Adherence</h2>
                      <p className="text-xs text-slate-500">
                        {simulateEmpty ? '0 doses' : `${adherenceStats.taken} of ${adherenceStats.total} doses logged`} • IST
                      </p>
                    </div>
                    <button
                      onClick={() => setActiveTab('medications')}
                      className="text-xs font-semibold text-teal-700 hover:text-teal-900 flex items-center gap-0.5 cursor-pointer"
                    >
                      All Schedules <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  {simulateEmpty ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center py-10 px-4 border border-dashed border-slate-200 rounded-xl">
                      <Pill className="w-8 h-8 text-slate-300 mb-2" />
                      <p className="text-sm font-semibold text-slate-700">No doses scheduled for today</p>
                      <p className="text-xs text-slate-500 mt-1">Add a clinician-prescribed schedule to start reminders.</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {groupDoseLogs.map((log) => {
                        const badge = getDoseStatusMeta(log.status);
                        return (
                          <div
                            key={log.id}
                            className="p-3 rounded-xl border border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2.5"
                          >
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-bold tabular-nums text-teal-800 bg-teal-50 px-2 py-0.5 rounded-md border border-teal-200">
                                  {log.scheduledTime}
                                </span>
                                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${badge.classes}`}>
                                  {badge.label}
                                </span>
                              </div>
                              <p className="text-sm font-bold text-slate-900 mt-1">{log.medicationName}</p>
                              <p className="text-xs text-slate-500">
                                {log.dosage} • {log.instructions}
                                {log.actedBy && ` • Logged by ${getUserById(log.actedBy).shortName}`}
                              </p>
                            </div>

                            {log.status !== 'TAKEN' && log.status !== 'SKIPPED' ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  onClick={() => handleAckDose(log.id, 'TAKEN')}
                                  className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold cursor-pointer"
                                >
                                  Mark Taken
                                </button>
                                <button
                                  onClick={() => handleAckDose(log.id, 'SKIPPED')}
                                  className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                                >
                                  Skip
                                </button>
                              </div>
                            ) : (
                              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Responsibility Handovers Snapshot */}
                <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs flex flex-col">
                  <div className="flex items-center justify-between mb-3.5">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">Responsibility Handovers</h2>
                      <p className="text-xs text-slate-500">Delegated visits, checklists &amp; report gates</p>
                    </div>
                    <button
                      onClick={() => setActiveTab('handovers')}
                      className="text-xs font-semibold text-teal-700 hover:text-teal-900 flex items-center gap-0.5 cursor-pointer"
                    >
                      Open Board <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  {simulateEmpty ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center py-10 px-4 border border-dashed border-slate-200 rounded-xl">
                      <CalendarCheck className="w-8 h-8 text-slate-300 mb-2" />
                      <p className="text-sm font-semibold text-slate-700">No active handovers</p>
                      <p className="text-xs text-slate-500 mt-1">Delegate an upcoming doctor visit with checklists &amp; reports.</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {groupTasks.map((task) => {
                        const assignee = getUserById(task.assigneeId);
                        const statusMeta = getTaskStatusMeta(task.status);
                        const doneCount = task.checklist.filter((c) => c.isDone).length;
                        return (
                          <div
                            key={task.id}
                            onClick={() => setActiveTab('handovers')}
                            className="p-3.5 rounded-xl border border-slate-200 hover:border-teal-300 bg-white transition-all cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2 mb-1.5">
                              <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${statusMeta.classes}`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} />
                                {statusMeta.label}
                              </span>
                              <span className="text-[11px] font-medium text-slate-500">{task.scheduledLabel}</span>
                            </div>
                            <p className="text-sm font-bold text-slate-900">{task.title}</p>
                            <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                              <span className="flex items-center gap-1.5">
                                <span className={`w-5 h-5 rounded-full ${assignee.avatarBg} text-white text-[10px] font-bold flex items-center justify-center`}>
                                  {assignee.initials}
                                </span>
                                Owner: <strong>{assignee.shortName}</strong>
                              </span>
                              <span className="font-semibold tabular-nums text-teal-800">
                                Checklist {doneCount}/{task.checklist.length}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {/* ================================================================
              SCREEN 2: RESPONSIBILITY HANDOVER & APPOINTMENT BOARD
             ================================================================ */}
          {activeTab === 'handovers' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-lg sm:text-xl font-bold text-slate-900">Responsibility Handover Board</h1>
                  <p className="text-xs text-slate-500">
                    Delegate appointments with prerequisite checklists, linked reports, and mandatory outcome gates.
                  </p>
                </div>

                {permissions.canCreateTasks ? (
                  <button
                    onClick={() => setNewTaskModalOpen(true)}
                    className="px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    New Handover / Appointment
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-xs font-medium border border-slate-200">
                    <Lock className="w-3.5 h-3.5" /> Caregivers can accept &amp; complete assigned tasks
                  </span>
                )}
              </div>

              {/* Filter Bar */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {[
                  { id: 'ALL', label: `All (${groupTasks.length})` },
                  { id: 'ACTION_NEEDED', label: 'Action / Escalation Needed' },
                  { id: 'ACCEPTED', label: 'Accepted' },
                  { id: 'IN_PROGRESS', label: 'In Progress' },
                  { id: 'COMPLETED', label: 'Completed' }
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setTaskStatusFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap border transition-all cursor-pointer ${
                      taskStatusFilter === tab.id
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Handover Cards */}
              {simulateEmpty || filteredTasks.length === 0 ? (
                <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center">
                  <CalendarCheck className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                  <h3 className="text-base font-bold text-slate-800">No handovers match this view</h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Create a hospital appointment or errand and assign it to a family member or caregiver.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredTasks.map((task) => {
                    const creator = getUserById(task.createdBy);
                    const assignee = getUserById(task.assigneeId);
                    const statusMeta = getTaskStatusMeta(task.status);
                    const isAssignee = task.assigneeId === currentUser.id;
                    const canActOnTask = isAssignee || permissions.canManageGroup;
                    const linkedDocs = documents.filter((d) => task.prerequisiteDocIds?.includes(d.id));

                    return (
                      <article
                        key={task.id}
                        className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden"
                      >
                        {/* Card Top Header */}
                        <div className="p-4 sm:p-5 border-b border-slate-100">
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-bold uppercase tracking-wider">
                                {task.type.replace('_', ' ')}
                              </span>
                              <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-xs font-semibold ${statusMeta.classes}`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} />
                                {statusMeta.label}
                              </span>
                              {task.requiresDocumentUpload && task.status !== 'COMPLETED' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-50 text-teal-800 border border-teal-200 text-[11px] font-semibold">
                                  <ShieldCheck className="w-3 h-3" /> Report Gate Enabled
                                </span>
                              )}
                            </div>
                            <span className="text-xs font-bold text-slate-700 flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5 text-teal-700" />
                              {task.scheduledLabel}
                            </span>
                          </div>

                          <h2 className="text-base sm:text-lg font-bold text-slate-900">{task.title}</h2>
                          {task.description && <p className="text-xs sm:text-sm text-slate-600 mt-1">{task.description}</p>}

                          {/* Location & Handover Chain Bar */}
                          <div className="mt-3.5 p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-3 text-xs">
                            <div className="flex items-center gap-2 text-slate-700">
                              <MapPin className="w-4 h-4 text-teal-700 shrink-0" />
                              <div>
                                <span className="font-bold text-slate-900">{task.location?.facilityName}</span>
                                {task.location?.doctorName && <span className="text-slate-500"> • {task.location.doctorName}</span>}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-slate-500">
                                Created by <strong>{creator.shortName}</strong>
                              </span>
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-bold text-slate-900">
                                <span className={`w-4 h-4 rounded-full ${assignee.avatarBg} text-white text-[9px] flex items-center justify-center`}>
                                  {assignee.initials}
                                </span>
                                Assigned to {assignee.shortName}
                              </span>
                            </div>
                          </div>

                          {/* Decline Reason Banner if Declined */}
                          {task.status === 'DECLINED' && task.declineReason && (
                            <div className="mt-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
                              <strong>Declined by {assignee.shortName}:</strong> “{task.declineReason}” — Please reassign ownership.
                            </div>
                          )}
                        </div>

                        {/* Handover Bundle Body: Prerequisite Checklist + Linked Reports */}
                        <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-3 gap-5 bg-white">
                          {/* Live Syncing Prerequisite Checklist */}
                          <div className="lg:col-span-2">
                            <div className="flex items-center justify-between mb-2">
                              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                                Prerequisite Handover Checklist (Live Socket.IO Sync)
                              </h3>
                              <span className="text-xs font-bold text-teal-800 tabular-nums">
                                {task.checklist.filter((c) => c.isDone).length}/{task.checklist.length} Done
                              </span>
                            </div>
                            <div className="space-y-2">
                              {task.checklist.map((item) => (
                                <label
                                  key={item.id}
                                  className={`flex items-start gap-2.5 p-2.5 rounded-xl border transition-all cursor-pointer ${
                                    item.isDone
                                      ? 'bg-emerald-50/40 border-emerald-200/80 text-slate-500'
                                      : 'bg-white border-slate-200 hover:border-teal-300 text-slate-800'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={item.isDone}
                                    disabled={task.status === 'COMPLETED'}
                                    onChange={() => handleToggleChecklist(task.id, item.id)}
                                    className="mt-0.5 rounded text-teal-700 focus:ring-teal-600"
                                  />
                                  <div className="flex-1 text-xs sm:text-sm">
                                    <span className={item.isDone ? 'line-through' : 'font-medium'}>{item.label}</span>
                                    {item.isDone && item.doneBy && (
                                      <span className="block text-[11px] text-emerald-700 mt-0.5">
                                        Checked by {getUserById(item.doneBy).shortName} • {item.doneAt}
                                      </span>
                                    )}
                                  </div>
                                </label>
                              ))}
                            </div>
                          </div>

                          {/* Linked Vault Documents Bundle */}
                          <div>
                            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                              Attached Vault Records ({linkedDocs.length})
                            </h3>
                            {linkedDocs.length === 0 ? (
                              <p className="text-xs text-slate-400 italic p-3 rounded-xl border border-dashed border-slate-200">
                                No prerequisite documents attached.
                              </p>
                            ) : (
                              <div className="space-y-2">
                                {linkedDocs.map((doc) => {
                                  const canView = permissions.canSeeUnsharedDocs || doc.sharedWithCaregivers;
                                  return (
                                    <div
                                      key={doc.id}
                                      className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2"
                                    >
                                      <div className="min-w-0">
                                        <p className="text-xs font-bold text-slate-800 truncate">{doc.title}</p>
                                        <p className="text-[10px] text-slate-500">{doc.category} • {doc.documentDate}</p>
                                      </div>
                                      {canView ? (
                                        <button
                                          onClick={() => setPreviewDoc(doc)}
                                          className="p-1.5 rounded-lg bg-white border border-slate-200 hover:border-teal-400 text-teal-700 shrink-0 cursor-pointer"
                                          title="Open 15-min S3 Pre-Signed Preview"
                                        >
                                          <Eye className="w-3.5 h-3.5" />
                                        </button>
                                      ) : (
                                        <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" title="Restricted from Caregiver role" />
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Completed Outcome Summary Box */}
                        {task.status === 'COMPLETED' && task.outcome && (
                          <div className="px-4 sm:px-5 py-3.5 bg-emerald-50/70 border-t border-emerald-200 text-xs">
                            <div className="flex items-center justify-between font-bold text-emerald-950 mb-1">
                              <span>Appointment Summary &amp; Handover Outcome</span>
                              <span>Completed by {getUserById(task.outcome.completedBy).shortName}</span>
                            </div>
                            <p className="text-emerald-900">{task.outcome.summaryNote}</p>
                            {task.outcome.noDocumentReason && (
                              <p className="mt-1 text-emerald-800 italic">
                                Document Waiver Reason: {task.outcome.noDocumentReason}
                              </p>
                            )}
                          </div>
                        )}

                        {/* State-Driven Action Footer */}
                        {task.status !== 'COMPLETED' && (
                          <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              {task.status === 'PENDING_ACCEPTANCE' && canActOnTask && (
                                <>
                                  <button
                                    onClick={() => handleAcceptHandover(task.id)}
                                    className="px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                                  >
                                    <UserCheck className="w-3.5 h-3.5" />
                                    Accept Responsibility
                                  </button>
                                  <button
                                    onClick={() => {
                                      setDeclineModalTask(task);
                                      setDeclineReasonInput('');
                                    }}
                                    className="px-3 py-2 rounded-xl bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                                  >
                                    <XCircle className="w-3.5 h-3.5" />
                                    Decline
                                  </button>
                                </>
                              )}

                              {['ACCEPTED', 'IN_PROGRESS', 'OVERDUE'].includes(task.status) && canActOnTask && (
                                <button
                                  onClick={() => openCompletionGate(task)}
                                  className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                                >
                                  <CheckCircle2 className="w-4 h-4" />
                                  Complete &amp; Share Outcome
                                </button>
                              )}
                            </div>

                            {permissions.canInitiateHandover && (
                              <button
                                onClick={() => {
                                  setReassignModalTask(task);
                                  setReassignTargetId(task.assigneeId || groupMembers[0]?.id || 'u_rohan');
                                }}
                                className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                              >
                                <ArrowRightLeft className="w-3.5 h-3.5" />
                                Reassign Handover
                              </button>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================================================================
              SCREEN 3: MEDICATION SCHEDULE & ADHERENCE ENGINE
             ================================================================ */}
          {activeTab === 'medications' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-lg sm:text-xl font-bold text-slate-900">Medication Schedule &amp; Adherence</h1>
                  <p className="text-xs text-slate-500">
                    Clinician-prescribed regimens only • Escalates missed doses after 45 minutes.
                  </p>
                </div>

                {permissions.canEditMedications && (
                  <button
                    onClick={() => setNewMedModalOpen(true)}
                    className="px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Add Prescribed Schedule
                  </button>
                )}
              </div>

              {/* Scope Boundary Notice (Spec Section 1) */}
              <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200 text-xs text-teal-950 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
                <span>
                  <strong>Coordination Tool Notice:</strong> Schedules reflect instructions provided by {group.recipient.name}’s treating physicians. Always consult the doctor before altering dosages.
                </span>
              </div>

              {/* Today's Dose Instances Timeline */}
              <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs">
                <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500 mb-3">
                  Today’s Dose Instances (07 Dec 2026)
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {groupDoseLogs.map((log) => {
                    const badge = getDoseStatusMeta(log.status);
                    return (
                      <div
                        key={log.id}
                        className={`p-3.5 rounded-xl border flex flex-col justify-between gap-3 ${
                          log.status === 'MISSED' ? 'border-rose-300 bg-rose-50/40' : 'border-slate-200 bg-slate-50/40'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold tabular-nums text-slate-800">{log.scheduledTime}</span>
                            <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${badge.classes}`}>
                              {badge.label}
                            </span>
                          </div>
                          <h3 className="text-sm font-bold text-slate-900 mt-1.5">{log.medicationName}</h3>
                          <p className="text-xs text-slate-600">{log.dosage} • {log.instructions}</p>
                        </div>

                        <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between">
                          {log.actedBy ? (
                            <span className="text-[11px] text-slate-600">
                              Logged by <strong>{getUserById(log.actedBy).shortName}</strong> ({log.actedAt})
                            </span>
                          ) : (
                            <span className="text-[11px] text-amber-800 font-medium">Awaiting confirmation</span>
                          )}

                          {log.status !== 'TAKEN' && log.status !== 'SKIPPED' && (
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => handleAckDose(log.id, 'TAKEN')}
                                className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold cursor-pointer"
                              >
                                Mark Taken
                              </button>
                              <button
                                onClick={() => handleAckDose(log.id, 'SKIPPED')}
                                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                              >
                                Skip
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Master Active Prescriptions List */}
              <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs">
                <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500 mb-3">
                  Active Master Regimens ({groupMedications.length})
                </h2>
                <div className="divide-y divide-slate-100">
                  {groupMedications.map((med) => (
                    <div key={med.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-bold text-slate-900">{med.name}</h3>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-semibold">
                            {med.frequencyType === 'PRN'
                              ? `SOS / PRN (Min ${med.intervalHours}h gap)`
                              : `Fixed: ${med.fixedTimes?.join(', ')} IST`}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {med.dosage} • {med.instructions}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5">Prescribed by {med.prescribedBy}</p>
                      </div>
                      <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-semibold">
                        Active
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* ================================================================
              SCREEN 4: MEDICAL DOCUMENT VAULT (AWS S3 PRE-SIGNED FLOW)
             ================================================================ */}
          {activeTab === 'vault' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-lg sm:text-xl font-bold text-slate-900">Medical Document Vault</h1>
                  <p className="text-xs text-slate-500">
                    Private AES-256 S3 storage • 15-minute pre-signed URL previews • Role-filtered access.
                  </p>
                </div>

                <button
                  onClick={() => setUploadDocModalOpen(true)}
                  className="px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  Upload Record (S3)
                </button>
              </div>

              {/* Caregiver Visibility Enforcement Banner */}
              {currentUser.role === 'CAREGIVER' && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    <strong>RBAC Active (Caregiver Scope):</strong> Showing only records marked <code>sharedWithCaregivers: true</code>. Private insurance &amp; restricted scans are hidden.
                  </span>
                </div>
              )}

              {/* Search & Category Filters */}
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={docSearchQuery}
                    onChange={(e) => setDocSearchQuery(e.target.value)}
                    placeholder="Search prescriptions, lab panels, discharge summaries..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-white border border-slate-200 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <select
                  value={docCategoryFilter}
                  onChange={(e) => setDocCategoryFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700"
                >
                  <option value="ALL">All Categories</option>
                  <option value="PRESCRIPTION">Prescriptions</option>
                  <option value="LAB_REPORT">Lab Reports</option>
                  <option value="SCAN_IMAGING">Scans &amp; Imaging</option>
                  <option value="DISCHARGE_SUMMARY">Discharge Summaries</option>
                  <option value="INSURANCE">Insurance / TPA</option>
                </select>
              </div>

              {/* Document Cards Grid */}
              {simulateEmpty || visibleDocuments.length === 0 ? (
                <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center">
                  <FileText className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                  <h3 className="text-base font-bold text-slate-800">No medical documents available</h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Upload PDFs or lab report scans (up to 15 MB) to share across family cities.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {visibleDocuments.map((doc) => {
                    const uploader = getUserById(doc.uploadedBy);
                    return (
                      <div
                        key={doc.id}
                        className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-col justify-between gap-3"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <span className="px-2 py-0.5 rounded-md bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-bold uppercase">
                              {doc.category.replace('_', ' ')}
                            </span>
                            <span className="text-[11px] text-slate-500 tabular-nums">
                              {doc.documentDate} • {formatBytes(doc.sizeBytes)}
                            </span>
                          </div>
                          <h3 className="text-sm font-bold text-slate-900">{doc.title}</h3>
                          <p className="text-xs text-slate-600 mt-1 line-clamp-2">{doc.summary}</p>
                        </div>

                        <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 text-slate-500">
                            <span>By {uploader.shortName}</span>
                            {!doc.sharedWithCaregivers && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                                <Lock className="w-2.5 h-2.5" /> Family Only
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => setPreviewDoc(doc)}
                              className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Pre-Signed View
                            </button>
                            {permissions.canArchiveDoc(doc) && (
                              <button
                                onClick={() => {
                                  setDocuments((prev) =>
                                    prev.map((d) => (d.id === doc.id ? { ...d, isArchived: true } : d))
                                  );
                                  appendAudit('DOC_SOFT_ARCHIVED', 'DOCUMENT', `${currentUser.name} archived "${doc.title}" (30-day retention)`);
                                  showToast('Document soft-archived (30-day audit retention).', 'info');
                                }}
                                className="px-2 py-1.5 rounded-lg border border-slate-200 hover:bg-rose-50 hover:text-rose-700 text-slate-500 cursor-pointer"
                                title="Soft-archive document (30-day retention)"
                              >
                                Archive
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================================================================
              SCREEN 5: UNIFIED CARE TIMELINE & IMMUTABLE AUDIT LOG
             ================================================================ */}
          {activeTab === 'timeline' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-lg sm:text-xl font-bold text-slate-900">Care Timeline &amp; Audit Trail</h1>
                  <p className="text-xs text-slate-500">
                    Immutable chronological record of completed visits, uploads, and family actions.
                  </p>
                </div>

                {/* Sub-Tab Switcher: Timeline vs Audit Log */}
                <div className="flex items-center bg-white p-1 rounded-xl border border-slate-200">
                  <button
                    onClick={() => setTimelineSubTab('TIMELINE')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      timelineSubTab === 'TIMELINE' ? 'bg-teal-700 text-white' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Care Timeline ({groupTimeline.length})
                  </button>
                  <button
                    disabled={!permissions.canViewAuditLog}
                    onClick={() => permissions.canViewAuditLog && setTimelineSubTab('AUDIT')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 ${
                      !permissions.canViewAuditLog
                        ? 'text-slate-400 cursor-not-allowed'
                        : timelineSubTab === 'AUDIT'
                        ? 'bg-teal-700 text-white cursor-pointer'
                        : 'text-slate-600 hover:text-slate-900 cursor-pointer'
                    }`}
                    title={!permissions.canViewAuditLog ? 'Restricted to Primary Admin & Family Members' : ''}
                  >
                    {!permissions.canViewAuditLog && <Lock className="w-3 h-3" />}
                    Audit Log ({groupAuditLogs.length})
                  </button>
                </div>
              </div>

              {timelineSubTab === 'TIMELINE' ? (
                <>
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {[
                      { id: 'ALL', label: 'All Events' },
                      { id: 'APPOINTMENT_COMPLETED', label: 'Completed Visits' },
                      { id: 'DOCUMENT_UPLOADED', label: 'Document Uploads' },
                      { id: 'MEDICATION_STARTED', label: 'Medication Changes' }
                    ].map((f) => (
                      <button
                        key={f.id}
                        onClick={() => setTimelineTypeFilter(f.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap cursor-pointer ${
                          timelineTypeFilter === f.id
                            ? 'bg-slate-800 text-white border-slate-800'
                            : 'bg-white text-slate-600 border-slate-200'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 shadow-xs">
                    <ol className="relative border-l-2 border-teal-200 ml-3 space-y-6">
                      {filteredTimeline.map((entry) => {
                        const actor = getUserById(entry.actorId);
                        return (
                          <li key={entry.id} className="ml-5">
                            <span className="absolute -left-2.5 mt-1 w-4 h-4 rounded-full bg-teal-700 ring-4 ring-white" />
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-bold uppercase tracking-wider text-teal-800">
                                {entry.entryType.replace('_', ' ')}
                              </span>
                              <span className="text-xs text-slate-400">{entry.occurredAt}</span>
                            </div>
                            <h3 className="text-sm font-bold text-slate-900 mt-0.5">{entry.title}</h3>
                            {entry.summary && <p className="text-xs sm:text-sm text-slate-600 mt-1">{entry.summary}</p>}
                            <p className="text-[11px] text-slate-400 mt-1.5">Recorded by {actor.shortName}</p>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                </>
              ) : (
                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700 flex items-center justify-between">
                    <span>Append-Only Security &amp; Coordination Audit Trail</span>
                    <span className="text-slate-400 font-normal">Collection: audit_logs</span>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {groupAuditLogs.map((log) => {
                      const actor = getUserById(log.actorId);
                      return (
                        <div key={log.id} className="p-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div>
                            <span className="font-mono font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200 mr-2">
                              {log.action}
                            </span>
                            <span className="text-slate-800 font-medium">{log.detail}</span>
                          </div>
                          <div className="text-slate-400 text-[11px]">
                            {actor.shortName} • {log.timestamp}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* ====================================================================
          MOBILE BOTTOM NAVIGATION BAR
         ==================================================================== */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 grid grid-cols-5 py-1.5 px-1 shadow-lg">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center py-1 rounded-lg text-[10px] font-semibold relative ${
                isActive ? 'text-teal-700' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5 mb-0.5" />
              <span className="truncate max-w-full px-1">{item.label.split(' ')[0]}</span>
              {item.badge && (
                <span className={`absolute top-0.5 right-3 px-1.5 rounded-full text-[9px] font-bold text-white ${item.badgeColor}`}>
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* ====================================================================
          MODALS (SOS CARD, COMPLETION GATE, DECLINE, REASSIGN, CREATE, UPLOAD)
         ==================================================================== */}

      {/* 1. FULL EMERGENCY SOS MODAL */}
      {sosModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full overflow-hidden shadow-xl border border-rose-200">
            <div className="bg-rose-600 text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Ambulance className="w-6 h-6" />
                <div>
                  <h3 className="font-bold text-base">Emergency SOS Medical Card</h3>
                  <p className="text-xs text-rose-100">{group.recipient.name} • Blood Group {group.recipient.bloodGroup}</p>
                </div>
              </div>
              <button onClick={() => setSosModalOpen(false)} className="p-1 rounded-lg hover:bg-rose-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs space-y-1">
                <p className="text-rose-950">
                  <strong>CRITICAL ALLERGIES:</strong> {group.recipient.allergies.join(', ')}
                </p>
                <p className="text-slate-800">
                  <strong>CONDITIONS:</strong> {group.recipient.chronicConditions.join(', ')}
                </p>
              </div>

              <div className="space-y-2.5">
                {group.emergencyContacts.map((c) => (
                  <div key={c.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-rose-700">{c.category}</span>
                      <p className="text-sm font-bold text-slate-900">{c.name}</p>
                      <p className="text-xs text-slate-500">{c.notes}</p>
                    </div>
                    <a
                      href={`tel:${c.phone.replace(/\s+/g, '')}`}
                      className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 shrink-0"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      {c.phone}
                    </a>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. RESPONSIBILITY HANDOVER COMPLETION GATE MODAL (Spec 3.2) */}
      {completeModalTask && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full overflow-hidden shadow-xl border border-slate-200">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-slate-900">Complete Handover &amp; Publish Outcome</h3>
                <p className="text-xs text-slate-500 truncate max-w-sm">{completeModalTask.title}</p>
              </div>
              <button onClick={() => setCompleteModalTask(null)} className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCompleteHandoverSubmit} className="p-5 space-y-4">
              {completeError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{completeError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Appointment / Task Outcome Summary for Family *
                </label>
                <textarea
                  rows={3}
                  value={completeSummary}
                  onChange={(e) => setCompleteSummary(e.target.value)}
                  placeholder="e.g., Dr. Mehta reviewed HbA1c (6.9%). BP is controlled at 126/80. Continue same medicines; next review in 3 months."
                  className="w-full p-3 rounded-xl border border-slate-300 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              {completeModalTask.requiresDocumentUpload && (
                <div className="p-3.5 rounded-xl bg-teal-50/60 border border-teal-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-teal-950 flex items-center gap-1.5">
                      <FileBadge className="w-4 h-4 text-teal-700" />
                      Completion Gate: Outcome Report / Prescription
                    </span>
                    <span className="text-[10px] font-bold uppercase text-teal-800">Required</span>
                  </div>

                  {!completeNoDocChecked && (
                    <div>
                      {completeAttachedFile ? (
                        <div className="p-2.5 rounded-lg bg-white border border-teal-300 flex items-center justify-between text-xs">
                          <span className="font-semibold text-teal-900 truncate">
                            ✓ {completeAttachedFile.title} (PDF • 1.84 MB)
                          </span>
                          <button
                            type="button"
                            onClick={() => setCompleteAttachedFile(null)}
                            className="text-rose-600 font-semibold ml-2 cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setCompleteAttachedFile({
                              title: `Dr. Mehta Visit Note & Prescription — 07 Dec 2026`,
                              category: 'PRESCRIPTION'
                            })
                          }
                          className="w-full py-2.5 px-3 rounded-xl border border-dashed border-teal-400 bg-white hover:bg-teal-50 text-teal-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          Attach Signed Prescription / Lab Report (S3 Pre-Signed)
                        </button>
                      )}
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={completeNoDocChecked}
                      onChange={(e) => {
                        setCompleteNoDocChecked(e.target.checked);
                        if (e.target.checked) setCompleteAttachedFile(null);
                      }}
                      className="rounded text-teal-700"
                    />
                    No physical or digital document was issued during this visit
                  </label>

                  {completeNoDocChecked && (
                    <input
                      type="text"
                      value={completeNoDocReason}
                      onChange={(e) => setCompleteNoDocReason(e.target.value)}
                      placeholder="Mandatory reason (min 10 chars), e.g., Routine verbal BP check only..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCompleteModalTask(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
                >
                  Verify &amp; Mark Completed
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 3. DECLINE HANDOVER MODAL */}
      {declineModalTask && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleConfirmDecline} className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl border border-slate-200">
            <h3 className="text-base font-bold text-slate-900">Decline Responsibility Handover</h3>
            <p className="text-xs text-slate-500 mt-1 mb-3">
              A mandatory reason is required so {getUserById(declineModalTask.createdBy).shortName} can reassign this immediately.
            </p>
            <textarea
              rows={3}
              required
              value={declineReasonInput}
              onChange={(e) => setDeclineReasonInput(e.target.value)}
              placeholder="e.g., Traveling out of Mumbai for work on Tuesday morning..."
              className="w-full p-3 rounded-xl border border-slate-300 text-xs sm:text-sm"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeclineModalTask(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
              >
                Confirm Decline
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 4. REASSIGN HANDOVER MODAL */}
      {reassignModalTask && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleConfirmReassign} className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl border border-slate-200">
            <h3 className="text-base font-bold text-slate-900">Reassign Responsibility Handover</h3>
            <p className="text-xs text-slate-500 mt-1 mb-3">
              Resets status to <code>PENDING_ACCEPTANCE</code> and starts a 6-hour BullMQ acceptance SLA timer.
            </p>
            <label className="block text-xs font-bold text-slate-700 mb-1">Select New Owner</label>
            <select
              value={reassignTargetId}
              onChange={(e) => setReassignTargetId(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm font-medium bg-white"
            >
              {groupMembers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.relationLabel})
                </option>
              ))}
            </select>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReassignModalTask(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl text-xs font-bold bg-teal-700 text-white hover:bg-teal-800 cursor-pointer"
              >
                Delegate Handover
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 5. CREATE NEW HANDOVER MODAL */}
      {newTaskModalOpen && (
        <NewHandoverModal
          groupId={activeGroupId}
          groupMembers={groupMembers}
          currentUserId={currentUser.id}
          onClose={() => setNewTaskModalOpen(false)}
          onCreate={(newTask) => {
            setTasks((prev) => [newTask, ...prev]);
            appendAudit('TASK_HANDOVER_CREATED', 'TASK', `${currentUser.name} created & assigned "${newTask.title}"`);
            showToast('Handover bundle created & dispatched!');
            setNewTaskModalOpen(false);
          }}
        />
      )}

      {/* 6. ADD MEDICATION MODAL */}
      {newMedModalOpen && (
        <NewMedicationModal
          groupId={activeGroupId}
          onClose={() => setNewMedModalOpen(false)}
          onCreate={(newMed, newLog) => {
            setMedications((prev) => [newMed, ...prev]);
            if (newLog) setDoseLogs((prev) => [...prev, newLog]);
            setTimeline((prev) => [
              {
                id: `tl_${Date.now()}`,
                groupId: activeGroupId,
                entryType: 'MEDICATION_STARTED',
                title: `Started Clinician Regimen: ${newMed.name}`,
                summary: `${newMed.dosage} • ${newMed.instructions} (${newMed.prescribedBy})`,
                actorId: currentUser.id,
                occurredAt: 'Just now • IST'
              },
              ...prev
            ]);
            appendAudit('MEDICATION_SCHEDULE_CREATED', 'MEDICATION', `${currentUser.name} added ${newMed.name}`);
            showToast('Medication schedule saved & BullMQ reminders queued');
            setNewMedModalOpen(false);
          }}
        />
      )}

      {/* 7. S3 PRE-SIGNED UPLOAD MODAL */}
      {uploadDocModalOpen && (
        <UploadDocumentModal
          groupId={activeGroupId}
          currentUser={currentUser}
          onClose={() => setUploadDocModalOpen(false)}
          onUpload={(newDoc) => {
            setDocuments((prev) => [newDoc, ...prev]);
            setTimeline((prev) => [
              {
                id: `tl_${Date.now()}`,
                groupId: activeGroupId,
                entryType: 'DOCUMENT_UPLOADED',
                title: `Uploaded ${newDoc.title}`,
                summary: newDoc.summary,
                actorId: currentUser.id,
                occurredAt: 'Just now • IST'
              },
              ...prev
            ]);
            appendAudit(
              'DOC_UPLOADED_S3_VERIFIED',
              'DOCUMENT',
              `${currentUser.name} uploaded "${newDoc.title}" (sharedWithCaregivers=${newDoc.sharedWithCaregivers})`
            );
            showToast('Verified S3 upload & published to Care Timeline!');
            setUploadDocModalOpen(false);
          }}
        />
      )}

      {/* 8. PRE-SIGNED S3 DOCUMENT PREVIEW MODAL */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full overflow-hidden shadow-xl border border-slate-200">
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <span className="text-[10px] font-mono uppercase tracking-wider text-teal-300">
                  AWS S3 Pre-Signed GET URL • Expires in 14m 58s
                </span>
                <h3 className="text-sm font-bold truncate max-w-sm">{previewDoc.title}</h3>
              </div>
              <button onClick={() => setPreviewDoc(null)} className="p-1 text-slate-300 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-600 break-all">
                s3://carecircle-prod-vault/{previewDoc.groupId}/docs/{previewDoc.id}.pdf?X-Amz-Expires=900
              </div>
              <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-2">
                <div className="flex justify-between text-slate-500">
                  <span>Category: <strong>{previewDoc.category}</strong></span>
                  <span>Date: <strong>{previewDoc.documentDate}</strong></span>
                </div>
                <p className="text-sm text-slate-800 leading-relaxed pt-2 border-t border-slate-100">
                  {previewDoc.summary}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 9. INVITE / ADD FAMILY MEMBER & CARETAKER MODAL */}
      {inviteModalOpen && (
        <InviteMemberModal
          group={group}
          groupMembers={groupMembers}
          pendingInvites={pendingInvites.filter((i) => i.groupId === activeGroupId)}
          onClose={() => setInviteModalOpen(false)}
          onGenerateInvite={(inviteObj) => {
            setPendingInvites((prev) => [inviteObj, ...prev]);
            appendAudit('INVITE_TOKEN_GENERATED', 'GROUP', `${currentUser.name} generated 72h invite (${inviteObj.role}: ${inviteObj.relationLabel})`);
            showToast(`72-hour invite code ${inviteObj.token} generated!`);
          }}
          onSimulateJoin={(memberPayload) => {
            handleAddMemberToGroup(memberPayload);
          }}
        />
      )}

      {/* 10. CREATE NEW PATIENT / CARE GROUP MODAL */}
      {newGroupModalOpen && (
        <NewCareGroupModal
          onClose={() => setNewGroupModalOpen(false)}
          onCreate={handleCreateNewCareGroup}
        />
      )}

      {/* LIVE TOAST FEEDBACK */}
      {toastMessage && (
        <div className="fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-50 max-w-sm bg-slate-900 text-white px-4 py-3 rounded-xl shadow-lg border border-slate-700 text-xs font-medium flex items-center gap-2.5">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              toastMessage.type === 'warning'
                ? 'bg-amber-400'
                : toastMessage.type === 'info'
                ? 'bg-sky-400'
                : 'bg-emerald-400'
            }`}
          />
          <span>{toastMessage.msg}</span>
        </div>
      )}
    </div>
  );
}

/**
 * ============================================================================
 * SUB-MODAL: CREATE RESPONSIBILITY HANDOVER
 * ============================================================================
 */
function NewHandoverModal({ groupId, groupMembers, currentUserId, onClose, onCreate }) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState('APPOINTMENT');
  const [facilityName, setFacilityName] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [scheduledLabel, setScheduledLabel] = useState('Thu, 10 Dec • 11:00 AM IST');
  const [assigneeId, setAssigneeId] = useState(groupMembers[1]?.id || groupMembers[0]?.id || 'u_rohan');
  const [requiresDoc, setRequiresDoc] = useState(true);
  const [checklistInput, setChecklistInput] = useState('');
  const [checklistItems, setChecklistItems] = useState([
    'Carry previous prescription folder & Aadhaar ID'
  ]);

  const handleAddChecklist = () => {
    if (!checklistInput.trim()) return;
    setChecklistItems((prev) => [...prev, checklistInput.trim()]);
    setChecklistInput('');
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!title.trim() || !facilityName.trim()) return;
    onCreate({
      id: `tsk_${Date.now()}`,
      groupId,
      type,
      title: title.trim(),
      scheduledLabel,
      location: {
        facilityName: facilityName.trim(),
        doctorName: doctorName.trim() || undefined,
        mapUrl: `https://maps.google.com/?q=${encodeURIComponent(facilityName.trim())}`
      },
      createdBy: currentUserId,
      assigneeId,
      status: 'PENDING_ACCEPTANCE',
      requiresDocumentUpload: requiresDoc,
      prerequisiteDocIds: [],
      checklist: checklistItems.map((label, idx) => ({
        id: `chk_${Date.now()}_${idx}`,
        label,
        isDone: false
      }))
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="bg-white rounded-2xl max-w-lg w-full p-5 shadow-xl border border-slate-200 max-h-[90vh] overflow-y-auto space-y-3.5">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900">Create Responsibility Handover</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Type</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium"
            >
              <option value="APPOINTMENT">Doctor Appointment</option>
              <option value="LAB_TEST">Lab / Diagnostic Test</option>
              <option value="ERRAND">Care Errand</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Delegate To *</label>
            <select
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium"
            >
              {groupMembers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.shortName}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Appointment / Responsibility Title *</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Ophthalmology Retina Checkup — Dr. Deshmukh"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Hospital / Location *</label>
            <input
              type="text"
              required
              value={facilityName}
              onChange={(e) => setFacilityName(e.target.value)}
              placeholder="e.g., Hinduja Healthcare, Khar"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Date &amp; Time (IST)</label>
            <input
              type="text"
              value={scheduledLabel}
              onChange={(e) => setScheduledLabel(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Prerequisite Checklist Items</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={checklistInput}
              onChange={(e) => setChecklistInput(e.target.value)}
              placeholder="Add item (e.g., Carry dark sunglasses for dilation)..."
              className="flex-1 px-3 py-1.5 rounded-xl border border-slate-300 text-xs"
            />
            <button
              type="button"
              onClick={handleAddChecklist}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-800 cursor-pointer"
            >
              Add
            </button>
          </div>
          <ul className="mt-2 space-y-1 text-xs text-slate-600">
            {checklistItems.map((item, idx) => (
              <li key={idx} className="flex items-center justify-between px-2.5 py-1 rounded-lg bg-slate-50">
                <span>• {item}</span>
                <button
                  type="button"
                  onClick={() => setChecklistItems((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-rose-500 text-[11px] cursor-pointer"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>

        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={requiresDoc}
            onChange={(e) => setRequiresDoc(e.target.checked)}
            className="rounded text-teal-700"
          />
          Enforce Outcome Report / Prescription Upload Gate on Completion
        </label>

        <div className="pt-2 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 cursor-pointer">
            Cancel
          </button>
          <button type="submit" className="px-4 py-2 rounded-xl text-xs font-bold bg-teal-700 text-white hover:bg-teal-800 cursor-pointer">
            Create &amp; Send Handover
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * ============================================================================
 * SUB-MODAL: ADD MEDICATION SCHEDULE
 * ============================================================================
 */
function NewMedicationModal({ groupId, onClose, onCreate }) {
  const [name, setName] = useState('');
  const [dosage, setDosage] = useState('1 Tablet');
  const [instructions, setInstructions] = useState('After lunch');
  const [timeSlot, setTimeSlot] = useState('13:30');
  const [prescribedBy, setPrescribedBy] = useState('Dr. Arvind Mehta');

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    const medId = `med_${Date.now()}`;
    onCreate(
      {
        id: medId,
        groupId,
        name: name.trim(),
        dosage: dosage.trim(),
        instructions: instructions.trim(),
        frequencyType: 'FIXED_TIMES',
        fixedTimes: [timeSlot],
        prescribedBy,
        isActive: true
      },
      {
        id: `log_${Date.now()}`,
        groupId,
        medicationId: medId,
        medicationName: name.trim(),
        dosage: dosage.trim(),
        instructions: instructions.trim(),
        scheduledTime: `${timeSlot} IST`,
        status: 'SCHEDULED'
      }
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl border border-slate-200 space-y-3.5">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900">Add Clinician-Prescribed Medication</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Medicine Name &amp; Strength *</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Pantoprazole 40 mg"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Dosage</label>
            <input
              type="text"
              value={dosage}
              onChange={(e) => setDosage(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Daily Time (IST)</label>
            <input
              type="time"
              value={timeSlot}
              onChange={(e) => setTimeSlot(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Clinician Instructions</label>
          <input
            type="text"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Prescribing Doctor</label>
          <input
            type="text"
            value={prescribedBy}
            onChange={(e) => setPrescribedBy(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
          />
        </div>

        <div className="pt-2 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 cursor-pointer">
            Cancel
          </button>
          <button type="submit" className="px-4 py-2 rounded-xl text-xs font-bold bg-teal-700 text-white hover:bg-teal-800 cursor-pointer">
            Save &amp; Schedule Reminders
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * ============================================================================
 * SUB-MODAL: S3 PRE-SIGNED DOCUMENT UPLOAD (ENFORCES MIME & <= 15MB SPEC)
 * ============================================================================
 */
function UploadDocumentModal({ groupId, currentUser, onClose, onUpload }) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('LAB_REPORT');
  const [documentDate, setDocumentDate] = useState('2026-12-07');
  const [mimeType, setMimeType] = useState('application/pdf');
  const [sizeMb, setSizeMb] = useState('2.4');
  const [sharedWithCaregivers, setSharedWithCaregivers] = useState(true);
  const [summary, setSummary] = useState('');
  const [validationError, setValidationError] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    const numericMb = parseFloat(sizeMb);
    const allowedMimes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

    if (!allowedMimes.includes(mimeType)) {
      setValidationError('Unsupported format. Allowed: PDF, JPG, PNG, WEBP.');
      return;
    }
    if (isNaN(numericMb) || numericMb <= 0 || numericMb > 15) {
      setValidationError('File size must be between 0.1 MB and 15 MB per S3 bucket policy.');
      return;
    }
    if (!title.trim()) return;

    onUpload({
      id: `doc_${Date.now()}`,
      groupId,
      title: title.trim(),
      category,
      documentDate,
      mimeType,
      sizeBytes: Math.round(numericMb * 1024 * 1024),
      sharedWithCaregivers,
      uploadedBy: currentUser.id,
      isArchived: false,
      summary: summary.trim() || 'Uploaded via S3 pre-signed URL.'
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl border border-slate-200 space-y-3.5">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900">Upload Medical Record (S3 Vault)</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {validationError && (
          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
            {validationError}
          </div>
        )}

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Document Title *</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Serum Electrolytes & Creatinine Lab Report"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Category *</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium"
            >
              <option value="PRESCRIPTION">Prescription</option>
              <option value="LAB_REPORT">Lab Report</option>
              <option value="SCAN_IMAGING">Scan / Imaging</option>
              <option value="DISCHARGE_SUMMARY">Discharge Summary</option>
              <option value="INSURANCE">Insurance / TPA</option>
              <option value="OTHER">Other</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Document Date *</label>
            <input
              type="date"
              value={documentDate}
              onChange={(e) => setDocumentDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">MIME Format</label>
            <select
              value={mimeType}
              onChange={(e) => setMimeType(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            >
              <option value="application/pdf">PDF (application/pdf)</option>
              <option value="image/jpeg">JPEG (image/jpeg)</option>
              <option value="image/png">PNG (image/png)</option>
              <option value="image/webp">WEBP (image/webp)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Simulated Size (Max 15 MB)</label>
            <input
              type="number"
              step="0.1"
              value={sizeMb}
              onChange={(e) => setSizeMb(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Key Summary Note</label>
          <input
            type="text"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="Brief note for family members..."
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
          />
        </div>

        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={sharedWithCaregivers}
            onChange={(e) => setSharedWithCaregivers(e.target.checked)}
            className="rounded text-teal-700"
          />
          Share with External Caregivers (<code>sharedWithCaregivers: true</code>)
        </label>

        <div className="pt-2 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 cursor-pointer">
            Cancel
          </button>
          <button type="submit" className="px-4 py-2 rounded-xl text-xs font-bold bg-teal-700 text-white hover:bg-teal-800 cursor-pointer">
            Request Pre-Signed URL &amp; Upload
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * ============================================================================
 * SUB-MODAL: INVITE & ONBOARD FAMILY MEMBER / CARETAKER (72H INVITE TOKENS)
 * ============================================================================
 */
function InviteMemberModal({ group, groupMembers, pendingInvites, onClose, onGenerateInvite, onSimulateJoin }) {
  const [role, setRole] = useState('CAREGIVER');
  const [relationLabel, setRelationLabel] = useState('Night Nurse • Mumbai');
  const [memberName, setMemberName] = useState('');
  const [copiedToken, setCopiedToken] = useState(null);

  const handleCreateToken = (e) => {
    e.preventDefault();
    const code = `INV-${Math.random().toString(36).substring(2, 6).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`;
    onGenerateInvite({
      token: code,
      groupId: group.id,
      role,
      relationLabel: relationLabel.trim() || (role === 'CAREGIVER' ? 'Caretaker' : 'Family Member'),
      expiresIn: '72h remaining'
    });
  };

  const handleQuickAddMember = (e) => {
    e.preventDefault();
    if (!memberName.trim()) return;
    onSimulateJoin({
      name: memberName.trim(),
      role,
      relationLabel: relationLabel.trim() || (role === 'CAREGIVER' ? 'Caretaker' : 'Family Member')
    });
    setMemberName('');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-lg w-full p-5 shadow-xl border border-slate-200 max-h-[90vh] overflow-y-auto space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">Care Team &amp; Member Invitations</h3>
            <p className="text-xs text-slate-500">Group: {group.name} • 72-hour invite token flow (`POST /invites`)</p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Invite Form */}
        <form onSubmit={handleQuickAddMember} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="text-xs font-bold text-slate-800">Add Family Member or Caretaker</div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Role (RBAC)</label>
              <select
                value={role}
                onChange={(e) => {
                  const nextRole = e.target.value;
                  setRole(nextRole);
                  setRelationLabel(nextRole === 'CAREGIVER' ? 'Night Attendant • Mumbai' : 'Brother • Delhi');
                }}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold"
              >
                <option value="CAREGIVER">External Caregiver (Nurse/Attendant)</option>
                <option value="FAMILY_MEMBER">Family Member (Co-Carer)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Relation / Shift Label</label>
              <input
                type="text"
                value={relationLabel}
                onChange={(e) => setRelationLabel(e.target.value)}
                placeholder="e.g., Night Nurse / Brother"
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Full Name (Instant Accept Simulation)</label>
            <input
              type="text"
              value={memberName}
              onChange={(e) => setMemberName(e.target.value)}
              placeholder={role === 'CAREGIVER' ? 'e.g., Suresh Patil (Night Attendant)' : 'e.g., Vikram Sharma (Brother)'}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={handleCreateToken}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              Generate 72h Invite Code Only
            </button>
            <button
              type="submit"
              disabled={!memberName.trim()}
              className={`px-4 py-2 rounded-xl text-xs font-bold text-white flex items-center gap-1.5 ${
                memberName.trim() ? 'bg-teal-700 hover:bg-teal-800 cursor-pointer' : 'bg-slate-300 cursor-not-allowed'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" /> Add &amp; Accept Invite Now
            </button>
          </div>
        </form>

        {/* Active 72-hour Invite Links */}
        {pendingInvites.length > 0 && (
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
              Active 72-Hour Invite Tokens ({pendingInvites.length})
            </div>
            <div className="space-y-2">
              {pendingInvites.map((inv) => (
                <div key={inv.token} className="p-2.5 rounded-xl border border-teal-200 bg-teal-50/50 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-mono font-bold text-teal-900">{inv.token}</span>
                    <span className="ml-2 px-1.5 py-0.5 rounded bg-white border border-teal-200 text-[10px] font-semibold text-teal-800">
                      {inv.role}
                    </span>
                    <p className="text-[11px] text-slate-600 mt-0.5">{inv.relationLabel} • {inv.expiresIn}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCopiedToken(inv.token);
                      setTimeout(() => setCopiedToken(null), 2000);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedToken === inv.token ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedToken === inv.token ? 'Copied' : 'Copy'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Current Members List */}
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
            Current Group Members ({groupMembers.length})
          </div>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {groupMembers.map((m) => (
              <div key={m.id} className="px-3 py-2 bg-white flex items-center justify-between text-xs">
                <div>
                  <span className="font-bold text-slate-900">{m.name}</span>
                  <span className="text-slate-500 ml-1.5">• {m.relationLabel}</span>
                </div>
                <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${getRoleBadge(m.role).classes}`}>
                  {getRoleBadge(m.role).label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * ============================================================================
 * SUB-MODAL: CREATE NEW CARE GROUP / PATIENT (`POST /api/groups`)
 * ============================================================================
 */
function NewCareGroupModal({ onClose, onCreate }) {
  const [recipientName, setRecipientName] = useState('');
  const [age, setAge] = useState('72');
  const [gender, setGender] = useState('MALE');
  const [bloodGroup, setBloodGroup] = useState('A+');
  const [allergiesText, setAllergiesText] = useState('');
  const [conditionsText, setConditionsText] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [doctorPhone, setDoctorPhone] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!recipientName.trim()) return;
    onCreate({
      recipientName: recipientName.trim(),
      age,
      gender,
      bloodGroup,
      allergies: allergiesText.split(',').map((s) => s.trim()).filter(Boolean),
      conditions: conditionsText.split(',').map((s) => s.trim()).filter(Boolean),
      doctorName: doctorName.trim(),
      doctorPhone: doctorPhone.trim()
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl border border-slate-200 space-y-3.5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">Add New Patient / Care Group</h3>
            <p className="text-xs text-slate-500">Creates an isolated SOS card, vault &amp; schedule (`POST /api/groups`)</p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Care Recipient Full Name *</label>
          <input
            type="text"
            required
            value={recipientName}
            onChange={(e) => setRecipientName(e.target.value)}
            placeholder="e.g., Mr. Mohanlal Verma (Grandfather)"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
          />
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Age</label>
            <input
              type="number"
              value={age}
              onChange={(e) => setAge(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Gender</label>
            <select
              value={gender}
              onChange={(e) => setGender(e.target.value)}
              className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
            >
              <option value="MALE">Male</option>
              <option value="FEMALE">Female</option>
              <option value="OTHER">Other</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Blood Group</label>
            <select
              value={bloodGroup}
              onChange={(e) => setBloodGroup(e.target.value)}
              className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-bold"
            >
              {['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'].map((bg) => (
                <option key={bg} value={bg}>{bg}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Known Allergies (comma-separated)</label>
          <input
            type="text"
            value={allergiesText}
            onChange={(e) => setAllergiesText(e.target.value)}
            placeholder="e.g., Aspirin, Latex"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">Chronic Conditions (comma-separated)</label>
          <input
            type="text"
            value={conditionsText}
            onChange={(e) => setConditionsText(e.target.value)}
            placeholder="e.g., COPD, Hypertension"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Primary Doctor</label>
            <input
              type="text"
              value={doctorName}
              onChange={(e) => setDoctorName(e.target.value)}
              placeholder="Dr. S. Kulkarni"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Doctor Phone</label>
            <input
              type="text"
              value={doctorPhone}
              onChange={(e) => setDoctorPhone(e.target.value)}
              placeholder="+91 98200 12345"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
        </div>

        <div className="pt-2 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 cursor-pointer">
            Cancel
          </button>
          <button type="submit" className="px-4 py-2 rounded-xl text-xs font-bold bg-teal-700 text-white hover:bg-teal-800 cursor-pointer">
            Create Care Group
          </button>
        </div>
      </form>
    </div>
  );
}