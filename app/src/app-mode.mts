// Which flow the app renders (real-flow switch, R2). The server decides from APP_ENV and reports
// it as `dataMode` on /health/live: "synthetic" for dev, "real" for stage and production. This
// module holds everything that differs between the two on the client: wording, phone format and
// the consent terms sent at circle creation. The server enforces the same rules; nothing here
// grants anything.
export type DataMode = 'synthetic' | 'real';

/** The flow named by a /health/live body. Anything but an explicit "real" is synthetic. */
export function parseDataMode(health: unknown): DataMode | null {
  if (typeof health !== 'object' || health === null) return null;
  const body = health as { status?: unknown; dataMode?: unknown };
  if (body.status !== 'ok') return null;
  // An older server without the field is a synthetic-only server.
  return body.dataMode === 'real' ? 'real' : 'synthetic';
}

/** Consent notice version and scope a new circle records in each flow (same as the server). */
export const consentTerms = (mode: DataMode) =>
  mode === 'real'
    ? { noticeVersion: 'v1-draft', scope: 'CARE_COORDINATION' }
    : { noticeVersion: 'synthetic-v1', scope: 'SYNTHETIC_TEST_ONLY' };

/**
 * HTML pattern for a phone field in the synthetic flow: reserved fictional numbers. The real
 * flow takes Indian numbers through its own mobile/landline fields (src/phone-rules.mts).
 */
export const fictionalPhonePattern = '\\+120255501[0-9]{2}';

/**
 * Whether saved numbers are offered as call links in the Emergency view. Never in the synthetic
 * flow: its numbers are fictional, and a tester must not be able to ring 112 from a test screen.
 */
export const dialLinksEnabled = (mode: DataMode): boolean => mode === 'real';

const synthetic = {
  documentTitle: 'Ovi — Staging',
  authNotice: 'Synthetic staging • No real patient data',
  workspaceNotice:
    'Synthetic staging • No real patient data • No emergency dispatch or clinical advice',
  footer: 'Ovi · Synthetic staging foundation · Not for clinical use',
  sidebarNote: 'Synthetic staging only',
  signedOutTitle: 'Connect a synthetic session',
  emergencyDisclaimer: 'Do not rely on this staging app for emergencies.',
  emergencyCallNote:
    'Calling is switched off in this staging app: the numbers here are fictional. Use your ' +
    'phone to call for real help.',
  contactConfirmed: 'Test confirmed ',
  registerHint:
    'Pilot with synthetic test data only. Use your invited email address or a fictional ' +
    '@example.test address, and a password you use nowhere else. Never enter real patient ' +
    'information.',
  circleName: 'Fictional circle name',
  recipientName: 'Fictional recipient name',
  dob: 'Date of birth (fictional)',
  healthStepHint:
    'Everything here is optional and fictional. Anything you leave out is shown as Unknown ' +
    'and can be added later from the profile.',
  consentNotice:
    "Test notice synthetic-v1. This circle stores the recipient's name and the health " +
    'details, medications, tasks and documents that members add. Members you invite see them ' +
    'according to their role. Only fictional test data may be entered.',
  consentConfirm: 'I confirm this is synthetic test data, not actual patient information.',
  consentFootnote:
    'Pilot consent covers fictional test data only. Real patient consent is not enabled yet.',
  inviteEmailPlaceholder: 'member@example.test',
  inviteHelp:
    'Invitations expire after 72 hours. Single-use invitations are bound to a verified test ' +
    'email; multi-use invitations require administrator approval.',
  inviteEmail: 'Intended test email',
  registerSent:
    'Registration submitted. If this address can register, a verification code is on its way. ' +
    'Check your inbox and spam folder; the code expires in 10 minutes. Without email delivery, ' +
    'ask the local development operator.',
  resetSent:
    'If an account exists for this address, a reset code is on its way. Check your inbox and ' +
    'spam folder; the code expires in 10 minutes. Without email delivery, ask the local ' +
    'development operator.',
  registeredToast: 'Registration submitted. Verify your test account.',
  profileHint: 'Synthetic records only. Do not enter real patient details or telephone numbers.',
  hospital: 'Fictional hospital',
  insurance: 'Insurance (fictional)',
  tpaPhone: 'TPA helpline (test phone)',
  phoneTitle: 'Use a reserved fictional number, +12025550100 to +12025550199',
  contactsHelp:
    'For testing use reserved fictional numbers +12025550100 through +12025550199. Public ' +
    '112/108/102 must be labeled “Public…” and set to Ambulance. Save each contact, then use ' +
    'Confirm test contact to attest to the saved fictional details. This is not telephone ' +
    'ownership verification and these are not dial links.',
  contactPhone: 'Test phone',
  confirmContact: 'Confirm test contact',
  reconfirmContact: 'Reconfirm test contact',
  contactConfirmPrompt:
    'Confirm that these saved fictional contact details have been reviewed? This does not ' +
    'verify phone ownership.',
  healthListSpecify: 'Specify fictional details',
  allergenPlaceholder: 'Fictional allergen',
  reactionPlaceholder: 'Fictional reaction',
  conditionPlaceholder: 'Fictional condition',
  conditionDetailsPlaceholder: 'Fictional details',
  facility: 'Fictional facility',
  clinician: 'Fictional clinician',
  medicationHint:
    'Copy only fictional clinician-provided details. This app does not prescribe or calculate ' +
    'treatment.',
  historyNote: 'Fictional coordination records only. Does not dispatch emergency services.',
  vaultFormats: 'Fictional documents only · PDF, JPEG, PNG or WebP · up to 15 MB.',
  vaultUnscanned:
    'Pilot vault: files are checked for type, size and integrity but are not virus-scanned. ' +
    "Upload only fictional files you created, and download others' files with care.",
  vaultConfirm: 'I confirm this file contains fictional test data only.',
  privacyIntro: 'Synthetic test requests only. A reviewer handles each request: ',
  emailUnreachable:
    'Email cannot reach this account yet: this pilot either has no email sender set up, or ' +
    'your verified address is not on its invite list. Your choice is saved and takes effect ' +
    'when email becomes available.',
};

export type Wording = typeof synthetic;

const real: Wording = {
  documentTitle: 'Ovi',
  authNotice: 'Ovi helps families coordinate care. It is not an emergency or medical service.',
  workspaceNotice: 'Not an emergency or medical service • In an emergency call 112',
  footer: 'Ovi · Care coordination · Not an emergency or medical service',
  sidebarNote: 'Care coordination',
  signedOutTitle: 'Sign in to continue',
  emergencyDisclaimer:
    'Ovi does not contact emergency services or these numbers. In an emergency call 112.',
  emergencyCallNote:
    'Call buttons open the dialler on this device. Ovi does not place calls for you.',
  contactConfirmed: 'Confirmed ',
  registerHint:
    'Use an email address you can open now: we send a code to confirm it. Choose a password ' +
    'you use nowhere else.',
  circleName: 'Circle name',
  recipientName: 'Name of the person receiving care',
  dob: 'Date of birth',
  healthStepHint:
    'Everything here is optional. Anything you leave out is shown as Unknown and can be added ' +
    'later from the profile. Enter only what you know to be correct.',
  consentNotice:
    'Notice v1-draft. Ovi stores the name of the person receiving care and the health ' +
    'details, medications, tasks and documents that members of this circle add, so the circle ' +
    'can coordinate their care. Members you invite see them according to their role. Create a ' +
    'circle only if you are that person, or they have agreed to you doing this for them. You ' +
    'can ask for a copy of the data, its deletion, or withdraw this consent from Privacy.',
  consentConfirm: 'I have read this notice and agree to it.',
  consentFootnote: 'Ovi is not an emergency or medical service and gives no clinical advice.',
  inviteEmailPlaceholder: 'name@example.com',
  inviteHelp:
    'Invitations expire after 72 hours. An invitation for one person works only for the email ' +
    'address you enter here. An invitation for several people needs your approval for each ' +
    'person who joins.',
  inviteEmail: 'Their email address',
  registerSent:
    'If this address can register, a verification code is on its way. Check your inbox and ' +
    'spam folder; the code expires in 10 minutes.',
  resetSent:
    'If an account exists for this address, a reset code is on its way. Check your inbox and ' +
    'spam folder; the code expires in 10 minutes.',
  registeredToast: 'Check your email for the verification code.',
  profileHint:
    'Enter only details you know to be correct. Everyone in this circle with access to the ' +
    'profile can see them.',
  hospital: 'Preferred hospital',
  insurance: 'Insurance',
  tpaPhone: 'TPA helpline',
  phoneTitle: 'A 10-digit mobile number, or a landline as STD code and number',
  contactsHelp:
    'Choose Mobile (10 digits; +91 is added for you) or Landline (STD code and number). For ' +
    'public 112/108/102 choose Public emergency, label the contact “Public…” and set it to ' +
    'Ambulance. Save each contact, then use ' +
    'Confirm contact once someone has checked the saved details. This is not telephone ' +
    'ownership verification. In the Emergency view every saved number becomes a call button, ' +
    'so check each digit.',
  contactPhone: 'Phone',
  confirmContact: 'Confirm contact',
  reconfirmContact: 'Reconfirm contact',
  contactConfirmPrompt:
    'Confirm that these saved contact details have been checked? This does not verify phone ' +
    'ownership.',
  healthListSpecify: 'List them',
  allergenPlaceholder: 'e.g. Peanuts, penicillin, dust',
  reactionPlaceholder: 'e.g. Itching, rash, swelling, breathing difficulty',
  conditionPlaceholder: 'e.g. Hypertension, type 2 diabetes',
  conditionDetailsPlaceholder: 'e.g. Since 2015, on medication, last episode',
  facility: 'Hospital or clinic',
  clinician: 'Doctor',
  medicationHint:
    'Copy details exactly as the doctor or prescription gives them. This app does not ' +
    'prescribe or calculate treatment.',
  historyNote: 'Care coordination records. Does not dispatch emergency services.',
  vaultFormats: 'PDF, JPEG, PNG or WebP · up to 15 MB.',
  vaultUnscanned:
    'Files are checked for type, size and integrity but are not virus-scanned. Upload only ' +
    'files you trust, and open files from other members with care.',
  vaultConfirm: 'I confirm I may share this document with this circle.',
  privacyIntro: 'A reviewer handles each request: ',
  emailUnreachable:
    'Email cannot reach this account yet: no email sender is set up, or your address is not ' +
    'verified. Your choice is saved and takes effect when email becomes available.',
};

/** Every piece of text that differs between the flows. */
export const wording = (mode: DataMode): Wording => (mode === 'real' ? real : synthetic);
