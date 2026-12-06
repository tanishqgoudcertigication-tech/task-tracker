import { beforeEach, describe, expect, it } from 'vitest';
import {
  _resetRateLimitStoreForTest,
  consumeRateLimit,
  generateSecureId,
  hashAuditValue,
  resolveSafeSiteOrigin,
  verifyImageMagicBytes,
} from '@/lib/security';
import {
  isCommonWeakPassword,
  validateStrongPassword,
} from '@/lib/password-policy';

describe('security algorithms & cryptographic validators', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    _resetRateLimitStoreForTest();
    process.env = { ...originalEnv };
  });

  it('verifyImageMagicBytes validates true binary headers and rejects spoofed MIME types', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
    const htmlScript = new TextEncoder().encode('<script>alert(1)</script>');

    expect(verifyImageMagicBytes(png, 'image/png')).toBe(true);
    expect(verifyImageMagicBytes(jpg, 'image/jpeg')).toBe(true);
    expect(verifyImageMagicBytes(gif, 'image/gif')).toBe(true);
    expect(verifyImageMagicBytes(webp, 'image/webp')).toBe(true);

    expect(verifyImageMagicBytes(htmlScript, 'image/png')).toBe(false);
    expect(verifyImageMagicBytes(png, 'image/jpeg')).toBe(false);
  });

  it('consumeRateLimit enforces sliding windows and unlocks after expiry', () => {
    const t0 = 1_000_000;
    expect(consumeRateLimit('user:1', 2, 60_000, t0)).toEqual({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 0,
    });
    expect(consumeRateLimit('user:1', 2, 60_000, t0 + 5_000)).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
    });

    const blocked = consumeRateLimit('user:1', 2, 60_000, t0 + 10_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(50);

    // Window expires after 61 seconds
    expect(consumeRateLimit('user:1', 2, 60_000, t0 + 61_000).allowed).toBe(true);
  });

  it('resolveSafeSiteOrigin blocks arbitrary Host/Origin header poisoning', () => {
    delete process.env.NEXT_PUBLIC_SITE_URL;
    delete process.env.VERCEL_URL;

    const spoofed = new Request('http://localhost:3199/api/auth/forgot-password', {
      headers: {
        origin: 'https://attacker.com',
        host: 'attacker.com',
      },
    });
    expect(resolveSafeSiteOrigin(spoofed)).toBe('http://localhost:3199');

    process.env.NEXT_PUBLIC_SITE_URL = 'https://tracker.company.com';
    const spoofedProd = new Request('https://tracker.company.com/api/auth/forgot-password', {
      headers: {
        origin: 'https://evil.com',
      },
    });
    expect(resolveSafeSiteOrigin(spoofedProd)).toBe('https://tracker.company.com');
  });

  it('hashAuditValue and generateSecureId use SHA-256 and CSPRNG bytes', () => {
    const d1 = hashAuditValue(' User@Example.com ');
    const d2 = hashAuditValue('user@example.com');
    expect(d1).toMatch(/^[a-f0-9]{64}$/);
    expect(d1).toBe(d2);

    const id1 = generateSecureId(12);
    const id2 = generateSecureId(12);
    expect(id1).toMatch(/^[a-f0-9]{24}$/);
    expect(id1).not.toBe(id2);
  });

  it('password policy enforces length, character classes, and rejects common defaults', () => {
    expect(isCommonWeakPassword('password')).toBe(true);
    expect(isCommonWeakPassword('123456')).toBe(true);
    expect(validateStrongPassword('short1')).toMatch(/at least 8/i);
    expect(validateStrongPassword('onlyletters')).toMatch(/number or symbol/i);
    expect(validateStrongPassword('12345678')).toMatch(/letter/i);
    expect(validateStrongPassword('password1')).toMatch(/less predictable/i);
    expect(validateStrongPassword('TrackTask#2026')).toBeNull();
  });
});
