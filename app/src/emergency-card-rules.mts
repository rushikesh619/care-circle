// The emergency details kept on this device (owner decision, 25 Dec 2026): the few facts the
// Emergency view shows, and nothing else from the snapshot. Pure functions: what goes into a
// card, how a stored card is checked before it is trusted, and when a card is written again.
import { activeMedicines } from './emergency-rules.mts';

export type HealthEntry = { name: string; details?: string };
export type CardContact = {
  name: string;
  category: string;
  phone: string;
  otherPhones?: string[];
  notes?: string;
  priority: number;
};
/** The part of a care circle the Emergency view reads. */
export type EmergencyGroup = {
  timezone: string;
  recipient: {
    name: string;
    dob?: string | null;
    gender?: string;
    bloodGroup?: string;
    allergies?: HealthEntry[] | null;
    chronicConditions?: HealthEntry[] | null;
  };
  emergencyContacts: CardContact[];
  preferredHospital?: string | null;
  /** Where the preferred hospital is, for directions. */
  preferredHospitalPlace?: HospitalSpot | null;
  insurance?: { provider?: string; policyNumber?: string; tpaPhone?: string } | null;
};
/** The hospital's address, its Google place id and its pin. */
export type HospitalSpot = {
  address?: string;
  placeId?: string;
  pin?: { latitude: number; longitude: number; source: 'PERSON' | 'GOOGLE' };
};
export type CardMedicine = { name: string; dosage: string; instructions: string };
/** Everything the Emergency view shows, from live records or from a card. */
export type EmergencyDetails = {
  group: EmergencyGroup;
  medicines: CardMedicine[];
  /** When the server last confirmed these records (its own time). */
  syncedAt: string;
};
/** One circle's details as stored on the device for one account. */
export type EmergencyCard = EmergencyDetails & { v: 1; userId: string; groupId: string };

type SnapshotLike = {
  serverTime: string;
  group: EmergencyGroup & { id: string };
  medications: readonly (CardMedicine & { isActive: boolean })[];
};

/** The hospital's place, field by field; undefined when it holds nothing to go by. */
function spot(place: HospitalSpot | null | undefined): HospitalSpot | undefined {
  if (!place) return undefined;
  const { address, placeId, pin } = place;
  const copy: HospitalSpot = {
    ...(address ? { address } : {}),
    ...(placeId ? { placeId } : {}),
    ...(pin
      ? { pin: { latitude: pin.latitude, longitude: pin.longitude, source: pin.source } }
      : {}),
  };
  return Object.keys(copy).length ? copy : undefined;
}

/**
 * The hospital's place as a device may keep it. A pin that came from Google may be kept for
 * 30 days only (docs/04), and a card has no end date, so such a pin stays off the device: the
 * place id, which may be kept, still lets the maps app find the place by name.
 */
function spotForDevice(place: HospitalSpot | null | undefined): HospitalSpot | undefined {
  if (!place || place.pin?.source !== 'GOOGLE') return spot(place);
  const { pin: _pin, ...rest } = place;
  return spot(rest);
}

const entries = (list: HealthEntry[] | null | undefined): HealthEntry[] | null | undefined =>
  Array.isArray(list)
    ? list.map((e) => (e.details ? { name: e.name, details: e.details } : { name: e.name }))
    : list;

/**
 * The emergency details in a snapshot. Fields are copied one by one, so nothing else in the
 * snapshot (ids, versions, who confirmed what, tasks, doses, members) can end up on the device.
 */
export function detailsFromSnapshot(snap: SnapshotLike): EmergencyDetails {
  const g = snap.group,
    r = g.recipient;
  return {
    group: {
      timezone: g.timezone,
      recipient: {
        name: r.name,
        dob: r.dob ?? null,
        ...(r.gender ? { gender: r.gender } : {}),
        ...(r.bloodGroup ? { bloodGroup: r.bloodGroup } : {}),
        allergies: entries(r.allergies) ?? null,
        chronicConditions: entries(r.chronicConditions) ?? null,
      },
      emergencyContacts: (g.emergencyContacts ?? []).map((c) => ({
        name: c.name,
        category: c.category,
        phone: c.phone,
        ...(c.otherPhones?.length ? { otherPhones: [...c.otherPhones] } : {}),
        ...(c.notes ? { notes: c.notes } : {}),
        priority: c.priority,
      })),
      preferredHospital: g.preferredHospital ?? null,
      // Only when there is one, so a card without it stays as it was written.
      ...(spot(g.preferredHospitalPlace)
        ? { preferredHospitalPlace: spot(g.preferredHospitalPlace) }
        : {}),
      insurance: g.insurance
        ? {
            ...(g.insurance.provider ? { provider: g.insurance.provider } : {}),
            ...(g.insurance.policyNumber ? { policyNumber: g.insurance.policyNumber } : {}),
            ...(g.insurance.tpaPhone ? { tpaPhone: g.insurance.tpaPhone } : {}),
          }
        : null,
    },
    medicines: activeMedicines(snap.medications),
    syncedAt: snap.serverTime,
  };
}

const ID = /^[a-f0-9]{24}$/i;

/** The card for one account and circle, built from that circle's snapshot. */
export function cardFromSnapshot(userId: string, snap: SnapshotLike): EmergencyCard | null {
  if (!ID.test(userId) || !ID.test(snap.group.id)) return null;
  const details = detailsFromSnapshot(snap),
    { preferredHospitalPlace: place, ...group } = details.group,
    kept = spotForDevice(place);
  return {
    v: 1,
    userId,
    groupId: snap.group.id,
    ...details,
    group: kept ? { ...group, preferredHospitalPlace: kept } : group,
  };
}

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const text = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max;
const optionalText = (x: unknown, max: number) => x === undefined || text(x, max);
const nullableText = (x: unknown, max: number) => x === null || optionalText(x, max);
const healthList = (x: unknown) =>
  x === null ||
  x === undefined ||
  (Array.isArray(x) &&
    x.length <= 50 &&
    x.every(
      (e: unknown) =>
        isRecord(e) && text(e.name, 200) && e.name.length > 0 && optionalText(e.details, 500),
    ));
const contact = (c: unknown) =>
  isRecord(c) &&
  text(c.name, 200) &&
  text(c.category, 40) &&
  text(c.phone, 32) &&
  (c.otherPhones === undefined ||
    (Array.isArray(c.otherPhones) &&
      c.otherPhones.length <= 4 &&
      c.otherPhones.every((p: unknown) => text(p, 32)))) &&
  optionalText(c.notes, 500) &&
  typeof c.priority === 'number' &&
  Number.isFinite(c.priority);

const PLACE_ID = /^[A-Za-z0-9_-]{1,300}$/;
const coordinate = (x: unknown, limit: number) =>
  typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= limit;
/** The hospital's place on a card: absent, or an address, a place id and the person's own pin. */
const hospitalSpot = (x: unknown) =>
  x === undefined ||
  x === null ||
  (isRecord(x) &&
    optionalText(x.address, 500) &&
    (x.placeId === undefined || (text(x.placeId, 300) && PLACE_ID.test(x.placeId))) &&
    (x.pin === undefined ||
      (isRecord(x.pin) &&
        coordinate(x.pin.latitude, 90) &&
        coordinate(x.pin.longitude, 180) &&
        x.pin.source === 'PERSON')));

/**
 * A stored card, checked field by field before anything is shown from it. Device storage can
 * be edited by anyone with the browser's tools, so a record of any other shape is refused whole.
 * The size limits are the API contract's own or wider, so no record the server accepts is
 * refused here.
 */
export function parseCard(raw: unknown): EmergencyCard | null {
  if (!isRecord(raw) || raw.v !== 1) return null;
  if (!text(raw.userId, 24) || !ID.test(raw.userId)) return null;
  if (!text(raw.groupId, 24) || !ID.test(raw.groupId)) return null;
  if (!text(raw.syncedAt, 40) || !Number.isFinite(Date.parse(raw.syncedAt))) return null;
  const g = raw.group;
  if (!isRecord(g) || !text(g.timezone, 100) || !isRecord(g.recipient)) return null;
  const r = g.recipient;
  if (!text(r.name, 200) || !r.name) return null;
  if (!nullableText(r.dob, 10) || !optionalText(r.gender, 20) || !optionalText(r.bloodGroup, 20))
    return null;
  if (!healthList(r.allergies) || !healthList(r.chronicConditions)) return null;
  if (
    !Array.isArray(g.emergencyContacts) ||
    g.emergencyContacts.length > 50 ||
    !g.emergencyContacts.every(contact)
  )
    return null;
  if (!nullableText(g.preferredHospital, 500)) return null;
  if (!hospitalSpot(g.preferredHospitalPlace)) return null;
  const i = g.insurance;
  if (
    !(i === null || i === undefined) &&
    !(
      isRecord(i) &&
      optionalText(i.provider, 200) &&
      optionalText(i.policyNumber, 100) &&
      optionalText(i.tpaPhone, 32)
    )
  )
    return null;
  if (
    !Array.isArray(raw.medicines) ||
    raw.medicines.length > 500 ||
    !raw.medicines.every(
      (m: unknown) =>
        isRecord(m) && text(m.name, 200) && text(m.dosage, 200) && text(m.instructions, 2000),
    )
  )
    return null;
  return raw as EmergencyCard;
}

/** How often an unchanged card is written again, so "last synced" stays recent. */
export const CARD_REFRESH_MS = 10 * 60000;

/**
 * Whether `next` should replace the stored card: never with details older than the stored ones
 * (two tabs can hold different snapshots; the newer one wins), always when the details differ,
 * otherwise only once the stored one's sync time is ten minutes behind. Snapshots arrive every
 * half minute; rewriting an identical card each time would be wasted work.
 */
export function cardNeedsSave(
  saved: EmergencyCard | null | undefined,
  next: EmergencyCard,
): boolean {
  if (!saved || saved.userId !== next.userId || saved.groupId !== next.groupId) return true;
  const ahead = Date.parse(next.syncedAt) - Date.parse(saved.syncedAt);
  if (ahead < 0) return false;
  const content = (c: EmergencyCard) => JSON.stringify([c.group, c.medicines]);
  return content(saved) !== content(next) || ahead >= CARD_REFRESH_MS;
}

/** Device setting: emergency details are kept unless the person switched it off here. */
export const CARD_SETTING_KEY = 'ovi.emergencyCard';
export const cardSettingOn = (stored: string | null): boolean => stored !== 'off';

/**
 * Which stored cards stay once `userId` has a session: only their own, and, once their circles
 * are known, only for circles they still belong to. Everything else is erased.
 */
export const cardStays = (
  card: Pick<EmergencyCard, 'userId' | 'groupId'>,
  userId: string,
  groupIds?: readonly string[],
): boolean => card.userId === userId && (!groupIds || groupIds.includes(card.groupId));

/** Why the sign-in screen is showing while emergency details are saved on the device. */
export type SignedOutReason = 'offline' | 'expired' | 'unchecked';
const signedOutNotices: Record<SignedOutReason, string> = {
  offline:
    'Ovi cannot reach the server, so you are not signed in. ' +
    'The emergency details last saved here still open without a connection.',
  expired:
    'Your session has ended, so you are not signed in. ' +
    'The emergency details last saved here still open. Sign in to see current records.',
  unchecked:
    'Your session could not be checked, so you are not signed in. ' +
    'The emergency details last saved here still open without a connection.',
};
/** The sentence above the saved emergency details on the sign-in screen. */
export const signedOutNotice = (startedOffline: boolean, sessionRanOut: boolean): string =>
  signedOutNotices[startedOffline ? 'offline' : sessionRanOut ? 'expired' : 'unchecked'];

/** A sync time for reading, in the circle's own time zone ("25 Dec 2026, 11:07 am"). */
export function formatSynced(iso: string, timezone: string): string {
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return 'at an unknown time';
  const format = (timeZone: string) =>
    at.toLocaleString('en-IN', { timeZone, dateStyle: 'medium', timeStyle: 'short' });
  try {
    return format(timezone);
  } catch {
    return format('Asia/Kolkata');
  }
}
