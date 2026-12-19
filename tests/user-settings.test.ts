import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_SETTINGS,
  formatTimeForSettings,
  isWithinQuietHours,
  mergeAndValidateSettings,
  sanitizeHandle,
} from '@/lib/user-settings';

describe('user settings validation & helpers', () => {
  it('sanitizes @mention handles strictly', () => {
    expect(sanitizeHandle('  @@Alice.Dev!!  ')).toBe('alice.dev');
    expect(sanitizeHandle('Bob_Smith-1')).toBe('bob_smith-1');
    expect(sanitizeHandle('a'.repeat(50)).length).toBe(32);
  });

  it('validates and clamps untrusted settings patches safely', () => {
    const merged = mergeAndValidateSettings(
      DEFAULT_USER_SETTINGS,
      {
        profile: {
          displayName: '  Alice  ',
          handle: '@Alice_99',
          statusText: 'x'.repeat(300),
          onboardingCompleted: true,
        },
        preferences: {
          accentColor: 'invalid-color',
          density: 'compact',
          defaultLandingPage: '/evil-url',
          timezone: 'Invalid/Zone',
          clockFormat: '24h',
          weekStartsOn: 'sunday',
          notifications: {
            quietHoursEnabled: true,
            quietHoursStart: '99:99',
            quietHoursEnd: '07:30',
            soundEnabled: true,
          },
          desktop: {
            closeBehavior: 'quit',
            globalHotkey: 'Alt+F4',
          },
        },
      },
      'Fallback'
    );

    expect(merged.profile.displayName).toBe('Alice');
    expect(merged.profile.handle).toBe('alice_99');
    expect(merged.profile.statusText.length).toBe(140);
    expect(merged.profile.onboardingCompleted).toBe(true);

    // Invalid enum values fall back to safe defaults
    expect(merged.preferences.accentColor).toBe('signal-red');
    expect(merged.preferences.defaultLandingPage).toBe('/today');
    expect(merged.preferences.timezone).toBe('Asia/Kolkata');
    expect(merged.preferences.desktop.globalHotkey).toBe('CommandOrControl+Shift+T');
    expect(merged.preferences.notifications.quietHoursStart).toBe('22:00');

    // Valid values apply cleanly
    expect(merged.preferences.density).toBe('compact');
    expect(merged.preferences.clockFormat).toBe('24h');
    expect(merged.preferences.weekStartsOn).toBe('sunday');
    expect(merged.preferences.desktop.closeBehavior).toBe('quit');
    expect(merged.preferences.notifications.quietHoursEnd).toBe('07:30');
    expect(merged.preferences.notifications.soundEnabled).toBe(true);
  });

  it('handles both same-day and overnight quiet-hours windows', () => {
    expect(isWithinQuietHours('23:30', '22:00', '07:00')).toBe(true);
    expect(isWithinQuietHours('06:59', '22:00', '07:00')).toBe(true);
    expect(isWithinQuietHours('12:00', '22:00', '07:00')).toBe(false);
    expect(isWithinQuietHours('13:30', '13:00', '14:00')).toBe(true);
    expect(isWithinQuietHours('14:00', '13:00', '14:00')).toBe(false);
    expect(isWithinQuietHours('12:00', '12:00', '12:00')).toBe(false);
  });

  it('formats timestamps according to preferred timezone and clock format', () => {
    const out24 = formatTimeForSettings('2026-12-19T14:30:00Z', 'UTC', '24h');
    expect(out24).toContain('14:30');
  });
});
