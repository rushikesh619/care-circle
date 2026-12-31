// Shapes from contracts/openapi.json; validate untrusted authentication responses at runtime.
export interface User {
  id: string;
  name: string;
  timezone: string;
  mfaEnabled?: boolean;
  /** Set while the account has a profile picture; changes with every new picture. */
  pictureVersion?: number;
}

export interface AuthSession {
  accessToken: string;
  user: User;
  expiresIn: 900;
}

export interface MfaEnrollment {
  enrollmentId: string;
  secret: string;
  otpauthUri: string;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function objectId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-fA-F0-9]{24}$/.test(value);
}

export function parseAuthSession(value: unknown): AuthSession {
  if (!record(value) || !nonEmpty(value.accessToken, 8192) || value.expiresIn !== 900) {
    throw new Error('INVALID_AUTH_RESPONSE');
  }
  const user = value.user;
  if (
    !record(user) ||
    !objectId(user.id) ||
    !nonEmpty(user.name, 200) ||
    !nonEmpty(user.timezone, 100) ||
    (user.mfaEnabled !== undefined && typeof user.mfaEnabled !== 'boolean') ||
    (user.pictureVersion !== undefined &&
      !(Number.isInteger(user.pictureVersion) && Number(user.pictureVersion) >= 1))
  ) {
    throw new Error('INVALID_AUTH_RESPONSE');
  }
  return {
    accessToken: value.accessToken,
    expiresIn: 900,
    user: {
      id: user.id,
      name: user.name,
      timezone: user.timezone,
      ...(typeof user.mfaEnabled === 'boolean' ? { mfaEnabled: user.mfaEnabled } : {}),
      ...(typeof user.pictureVersion === 'number' ? { pictureVersion: user.pictureVersion } : {}),
    },
  };
}

export function parseMfaEnrollment(value: unknown): MfaEnrollment {
  if (
    !record(value) ||
    !objectId(value.enrollmentId) ||
    !nonEmpty(value.secret, 128) ||
    value.secret.length < 16 ||
    !nonEmpty(value.otpauthUri, 1000)
  ) {
    throw new Error('INVALID_MFA_RESPONSE');
  }
  return {
    enrollmentId: value.enrollmentId,
    secret: value.secret,
    otpauthUri: value.otpauthUri,
  };
}

export function parseCreatedGroup(value: unknown): { id: string } {
  if (!record(value) || !objectId(value.id)) {
    throw new Error('INVALID_GROUP_RESPONSE');
  }
  return { id: value.id };
}
