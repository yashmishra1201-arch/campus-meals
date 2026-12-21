import crypto from 'node:crypto';
import { addDaysToDateStr } from './portal-data.js';

export type QrPassStatus = 'active' | 'redeemed' | 'expired' | 'revoked';
export type DeliveryEventResult = 'success' | 'rejected' | 'override' | 'issued' | 'revoked';

export interface QrPassRecord {
  passId: string;
  orderId: string;
  studentId: string;
  tokenHash: string;
  tokenCiphertext?: string | null;
  tokenPrefix: string;
  mealDate: string;
  slotId: string;
  batchId?: string | null;
  pickupPointId: string;
  status: QrPassStatus;
  validFrom: string;
  validUntil: string;
  createdAt: string;
  revokedAt?: string | null;
  revokedReason?: string | null;
  redeemedAt?: string | null;
  redeemedByRiderId?: string | null;
}

export interface DeliveryEventRecord {
  eventId: string;
  orderId?: string | null;
  passId?: string | null;
  studentId?: string | null;
  riderId?: string | null;
  actorId?: string | null;
  actorRole?: string | null;
  batchId?: string | null;
  pickupPointId?: string | null;
  mealDate?: string | null;
  slotId?: string | null;
  result: DeliveryEventResult;
  errorCode?: string | null;
  failureReason?: string | null;
  correlationId: string;
  createdAt: string;
}

function getCipherKey(): Buffer {
  const secret =
    process.env.QR_TOKEN_SECRET ||
    process.env.PORTAL_AUTH_SECRET ||
    process.env.SESSION_SECRET ||
    'campus-meals-qr-cipher-dev-key-v1';
  return crypto.createHash('sha256').update(`cmk-qr-aes:${secret}`).digest();
}

/**
 * Generates a cryptographically secure 256-bit random QR token and its SHA-256 hash.
 * Never embeds student PII, credentials, or subscription metadata.
 */
export function generateQrCredential(): { token: string; tokenHash: string; tokenPrefix: string } {
  const raw = crypto.randomBytes(32).toString('base64url');
  const token = `CMK1.${raw}`;
  const tokenHash = hashQrToken(token);
  const tokenPrefix = `CMK1…${tokenHash.slice(-6).toUpperCase()}`;
  return { token, tokenHash, tokenPrefix };
}

export function hashQrToken(token: string): string {
  return crypto.createHash('sha256').update(token.trim()).digest('hex');
}

export function encryptQrTokenForStudent(token: string, orderId: string, studentId: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getCipherKey(), iv);
  cipher.setAAD(Buffer.from(`${orderId}:${studentId}`, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptQrTokenForStudent(ciphertext: string | null | undefined, orderId: string, studentId: string): string | null {
  if (!ciphertext) return null;
  const parts = ciphertext.split('.');
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const data = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getCipherKey(), iv);
    decipher.setAAD(Buffer.from(`${orderId}:${studentId}`, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function computeQrValidityWindow(mealDate: string): { validFrom: Date; validUntil: Date } {
  const validFrom = new Date(`${mealDate}T00:00:00+05:30`);
  const nextDay = addDaysToDateStr(mealDate, 1);
  const validUntil = new Date(`${nextDay}T04:00:00+05:30`);
  return { validFrom, validUntil };
}

export function resolveEffectiveQrStatus(
  status: QrPassStatus,
  validUntil: Date | string,
  now: Date = new Date()
): QrPassStatus {
  if (status === 'redeemed' || status === 'revoked') return status;
  const untilMs = validUntil instanceof Date ? validUntil.getTime() : new Date(validUntil).getTime();
  if (status === 'expired' || (Number.isFinite(untilMs) && now.getTime() > untilMs)) {
    return 'expired';
  }
  return 'active';
}

export function makeCorrelationId(headerValue?: string | string[]): string {
  if (typeof headerValue === 'string' && headerValue.trim()) {
    return headerValue.trim().slice(0, 64);
  }
  if (Array.isArray(headerValue) && headerValue[0]?.trim()) {
    return headerValue[0].trim().slice(0, 64);
  }
  return `CORR-${crypto.randomUUID()}`;
}
