import type { Request } from 'express';
import type mongoose from 'mongoose';
export type Id = mongoose.Types.ObjectId;
export type Session = mongoose.ClientSession;
export type Authenticated = { userId: Id; sid: Id; epoch: number };
export type Auth = (request: Request) => Promise<Authenticated>;
export type SessionRow = {
  _id: Id;
  userId: Id;
  familyId?: Id;
  expiresAt: Date;
  createdAt: Date;
  mfaAt?: Date | null;
  revokedAt?: Date | null;
  lastUsedAt?: Date;
};
export type SessionCheck = (actor: Authenticated, session: Session) => Promise<SessionRow>;
export type UserRow = {
  _id: Id;
  synthetic: boolean;
  name: string;
  timezone: string;
  emailNormalized?: string;
  passwordHash?: string;
  sessionEpoch: number;
  mfaEnabled?: boolean;
  mfaSecretEncrypted?: string;
  mfaLastStep?: number;
  mfaRecoveryHashes?: string[];
  mfaRecoveryCreatedAt?: Date | null;
  emailVerifiedAt?: Date | null;
  phoneVerifiedAt?: Date | null;
  disabledAt?: Date | null;
  /** Set while the account has a profile picture (account.mts). */
  pictureVersion?: number;
  isDeleted?: boolean;
  authFence?: number;
  challengeFence?: number;
  onboardingFence?: number;
  createdAt: Date;
  updatedAt: Date;
  version: number;
};

export type MemberRow = {
  _id: Id;
  groupId: Id;
  userId: Id;
  role: string;
  relationLabel: string | null;
  version: number;
  removedAt?: Date | null;
  joinedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
};
export type StoredContact = {
  id: Id;
  name: string;
  category: string;
  phone: string;
  otherPhones?: string[];
  priority: number;
  notes?: string;
  verifiedAt?: Date | null;
  verifiedBy?: Id | null;
};
export type GroupRow = {
  _id: Id;
  name: string;
  timezone: string;
  recipient: Record<string, unknown>;
  preferredHospital?: string | null;
  /** Where the preferred hospital is: an address, a place id and a pin (place-rules.mts). */
  preferredHospitalPlace?: unknown;
  emergencyContacts: StoredContact[];
  authFence?: number;
  activeMemberCount?: number;
  activeAdminCount?: number;
  membershipVersion: number;
  consentId: Id;
  status: string;
  synthetic: boolean;
  version: number;
};
export type Scope = (
  actor: Authenticated,
  groupId: Id,
  session: Session,
  write?: boolean,
) => Promise<{ group: GroupRow; member: MemberRow }>;
export type RequestContext = {
  a: Authenticated;
  g: Id;
  s: Session;
  group?: GroupRow;
  member: MemberRow;
  req: Request;
};

declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
  }
}
