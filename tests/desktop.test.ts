import { describe, expect, it } from 'vitest';
import {
  buildCsvDocument,
  checkForDesktopUpdates,
  escapeCsvCell,
  getDesktopInfo,
  isSafeExternalUrl,
  isSafeInternalRoute,
  isTauriDesktop,
  openExternalUrl,
  pickNativeAttachmentFiles,
  sendNativeDesktopNotification,
  setDesktopAutostart,
} from '@/lib/desktop';

describe('Tauri 2 desktop bridge', () => {
  it('detects non-Tauri web/SSR environments safely', () => {
    expect(isTauriDesktop()).toBe(false);
  });

  it('validates internal desktop navigation routes strictly', () => {
    expect(isSafeInternalRoute('/today')).toBe(true);
    expect(isSafeInternalRoute('/chat')).toBe(true);
    expect(isSafeInternalRoute('/admin/reports?month=2026-12')).toBe(true);

    expect(isSafeInternalRoute('//evil.com')).toBe(false);
    expect(isSafeInternalRoute('https://evil.com')).toBe(false);
    expect(isSafeInternalRoute('javascript:alert(1)')).toBe(false);
    expect(isSafeInternalRoute('/bad\\path')).toBe(false);
    expect(isSafeInternalRoute('/bad\nroute')).toBe(false);
  });

  it('validates external URLs to http/https only', () => {
    expect(isSafeExternalUrl('https://supabase.com/docs')).toBe(true);
    expect(isSafeExternalUrl('http://localhost:3000/today')).toBe(true);

    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('file:///C:/Windows/win.ini')).toBe(false);
    expect(isSafeExternalUrl('data:text/html,<svg onload=alert(1)>')).toBe(false);
    expect(isSafeExternalUrl('not-a-url')).toBe(false);
  });

  it('escapes CSV cells and neutralizes spreadsheet formula injection', () => {
    expect(escapeCsvCell('Alice')).toBe('Alice');
    expect(escapeCsvCell('Alice, Jr.')).toBe('"Alice, Jr."');
    expect(escapeCsvCell('Say "Hi"')).toBe('"Say ""Hi"""');
    expect(escapeCsvCell('=CMD("calc")')).toBe(`"'=CMD(""calc"")"`);
    expect(escapeCsvCell('+1+2')).toBe("'+1+2");
    expect(escapeCsvCell('-10')).toBe("'-10");
    expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeCsvCell(null)).toBe('');

    const doc = buildCsvDocument(
      ['Teammate', 'Completion %'],
      [
        ['Alice', 95],
        ['Bob, Team', 80],
      ]
    );
    expect(doc).toBe('Teammate,Completion %\r\nAlice,95\r\n"Bob, Team",80');
  });

  it('no-ops gracefully outside Tauri WebView', async () => {
    expect(await getDesktopInfo()).toBeNull();
    expect(await setDesktopAutostart(true)).toBeNull();
    expect(await sendNativeDesktopNotification('Test', 'Body')).toBe(false);
    expect(await pickNativeAttachmentFiles(true)).toBeNull();
    expect(await checkForDesktopUpdates()).toEqual({ update: null });
    expect(await openExternalUrl('javascript:alert(1)')).toBe(false);
  });
});
