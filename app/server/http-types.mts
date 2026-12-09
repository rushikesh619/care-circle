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
  emailVerifiedAt?: Date | null;
  phoneVerifiedAt?: Date | null;
  disabledAt?: Date | null;
  authFence?: number;
  challengeFence?: number;
  createdAt: Date;
  updatedAt: Date;
  version: number;
};

declare global {
  namespace Express {
    interface Request {
      requestId: string;
    }
  }
}
