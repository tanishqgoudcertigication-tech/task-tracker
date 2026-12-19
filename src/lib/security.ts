import crypto from 'node:crypto';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

const RATE_LIMIT_MAX_KEYS = 2000;
const rateLimitStore = new Map<string, number[]>();

/**
 * Sliding-window rate limiter backed by bounded in-memory timestamp queues.
 */
export function consumeRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  nowMs: number = Date.now()
): RateLimitResult {
  const cutoff = nowMs - windowMs;
  const existing = rateLimitStore.get(key) || [];
  const active = existing.filter((ts) => ts > cutoff);

  if (active.length >= maxRequests) {
    const oldest = active[0] ?? nowMs;
    const retryAfterMs = Math.max(1000, oldest + windowMs - nowMs);
    rateLimitStore.set(key, active);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  active.push(nowMs);
  rateLimitStore.set(key, active);

  // Evict stale buckets if map grows past bound
  if (rateLimitStore.size > RATE_LIMIT_MAX_KEYS) {
    for (const [k, timestamps] of rateLimitStore.entries()) {
      const stillValid = timestamps.filter((ts) => ts > cutoff);
      if (stillValid.length === 0) {
        rateLimitStore.delete(k);
      } else {
        rateLimitStore.set(k, stillValid);
      }
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - active.length),
    retryAfterSeconds: 0,
  };
}

/**
 * Clears rate-limit state in isolated test runs.
 */
export function _resetRateLimitStoreForTest(): void {
  rateLimitStore.clear();
}

/**
 * Computes a one-way SHA-256 hex digest for privacy-safe rate-limit keys and audit logs.
 */
export function hashAuditValue(value: string): string {
  return crypto.createHash('sha256').update(value.trim().toLowerCase()).digest('hex');
}

/**
 * Generates a cryptographically strong random identifier.
 */
export function generateSecureId(byteLength: number = 16): string {
  return crypto.randomBytes(byteLength).toString('hex');
}

/**
 * Safely extracts the requesting client IP from standard proxy headers.
 */
export function getClientIp(request: Request): string {
  const vercelIp = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  if (vercelIp) return vercelIp;
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const lastIp = forwarded.split(',').pop()?.trim();
    if (lastIp) return lastIp;
  }
  return '127.0.0.1';
}

/**
 * Verifies binary magic-byte file signatures against the declared image MIME type
 * to block spoofed Content-Type headers or disguised script/HTML uploads.
 */
export function verifyImageMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (!bytes || bytes.length < 4) return false;

  switch (mimeType) {
    case 'image/jpeg':
      // SOI marker FF D8 FF
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

    case 'image/png':
      // 89 50 4E 47 0D 0A 1A 0A
      return (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );

    case 'image/gif':
      // GIF87a or GIF89a
      return (
        bytes.length >= 6 &&
        bytes[0] === 0x47 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x38 &&
        (bytes[4] === 0x37 || bytes[4] === 0x39) &&
        bytes[5] === 0x61
      );

    case 'image/webp':
      // RIFF....WEBP
      return (
        bytes.length >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      );

    case 'application/pdf': {
      // PDF spec allows %PDF- header anywhere within the first 1024 bytes
      const scanLimit = Math.min(bytes.length - 5, 1024);
      for (let i = 0; i <= scanLimit; i++) {
        if (
          bytes[i] === 0x25 && // %
          bytes[i + 1] === 0x50 && // P
          bytes[i + 2] === 0x44 && // D
          bytes[i + 3] === 0x46 && // F
          bytes[i + 4] === 0x2d // -
        ) {
          return true;
        }
      }
      return false;
    }

    default:
      return false;
  }
}

const LOCAL_HOST_REGEX = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;

/**
 * Validates whether a candidate origin is explicitly configured or a safe local loopback host,
 * preventing Host / Origin header poisoning attacks on password reset links.
 */
export function resolveSafeSiteOrigin(request: Request): string {
  const configuredSiteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const allowedOrigins = new Set<string>();

  if (configuredSiteUrl) {
    try {
      const parsed = new URL(configuredSiteUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        allowedOrigins.add(parsed.origin);
      }
    } catch {
      // Ignore malformed NEXT_PUBLIC_SITE_URL
    }
  }

  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl) {
    allowedOrigins.add(`https://${vercelUrl.replace(/^https?:\/\//i, '')}`);
  }

  if (allowedOrigins.size > 0) {
    const reqOrigin = request.headers.get('origin')?.trim();
    if (reqOrigin && allowedOrigins.has(reqOrigin.replace(/\/+$/, ''))) {
      return reqOrigin.replace(/\/+$/, '');
    }
    return Array.from(allowedOrigins)[0];
  }

  // Fallback for local dev without NEXT_PUBLIC_SITE_URL: allow strictly validated local origins only
  const originHeader = request.headers.get('origin')?.trim();
  if (originHeader) {
    try {
      const parsed = new URL(originHeader);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        LOCAL_HOST_REGEX.test(parsed.host)
      ) {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed origin header
    }
  }

  const hostHeader = request.headers.get('host')?.trim();
  if (hostHeader && LOCAL_HOST_REGEX.test(hostHeader)) {
    return `http://${hostHeader}`;
  }

  try {
    const reqUrl = new URL(request.url);
    if (LOCAL_HOST_REGEX.test(reqUrl.host)) {
      return reqUrl.origin;
    }
  } catch {
    // Ignore malformed request URL
  }

  return 'http://localhost:3000';
}

/**
 * Pads response latency to a consistent minimum floor to prevent timing side channels.
 */
export async function enforceMinimumResponseTime(
  startMs: number,
  minDurationMs: number = 250
): Promise<void> {
  const elapsed = Date.now() - startMs;
  if (elapsed < minDurationMs) {
    await new Promise((resolve) => setTimeout(resolve, minDurationMs - elapsed));
  }
}
