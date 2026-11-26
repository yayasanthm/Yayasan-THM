import crypto from 'node:crypto';

export function hashPasswordWithSalt(password: string, existingSalt?: string): {
  salt: string;
  hash: string;
} {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

export function verifyPasswordWithSalt(
  password: string,
  salt: string,
  storedHash: string
): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuffer = Buffer.from(storedHash, 'hex');
  if (derived.length !== storedBuffer.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, storedBuffer);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function signStatelessToken(
  username: string,
  expiresAt: number,
  secret: string
): string {
  const payload = Buffer.from(
    JSON.stringify({ u: username, e: expiresAt }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyStatelessToken(
  token: string,
  getSecretForUsername: (username: string) => string | null
): { username: string; expiresAt: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  let decoded: { u?: string; e?: number };
  try {
    decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!decoded.u || typeof decoded.e !== 'number' || Date.now() > decoded.e) {
    return null;
  }

  const secret = getSecretForUsername(decoded.u);
  if (!secret) return null;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  return { username: decoded.u, expiresAt: decoded.e };
}
