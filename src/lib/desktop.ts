export interface DesktopInfo {
  version: string;
  platform: string;
  productionOrigin: string;
  autostartEnabled: boolean;
}

export interface PickedAttachmentPayload {
  name: string;
  mimeType: string;
  size: number;
  base64: string;
}

export interface DesktopUpdateHandle {
  version: string;
  currentVersion: string;
  body?: string | null;
  date?: string | null;
  downloadAndInstall: (
    onProgress?: (downloadedBytes: number, totalBytes: number | null) => void
  ) => Promise<void>;
}

/**
 * Returns true only when running inside the Tauri 2 desktop WebView.
 */
export function isTauriDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window;
}

/**
 * Validates that an internal navigation route is a safe single-slash path.
 */
export function isSafeInternalRoute(route: string): boolean {
  const trimmed = route.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return false;
  if (trimmed.includes('\\') || /[\x00-\x1f\x7f]/.test(trimmed)) return false;
  return true;
}

/**
 * Validates that an external link uses http: or https: before invoking the system browser.
 */
export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Escapes a single CSV field per RFC 4180 and neutralizes spreadsheet formula injection.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Builds a complete RFC-4180 CSV document string from headers and rows.
 */
export function buildCsvDocument(
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\r\n');
}

function decodeBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function getDesktopInfo(): Promise<DesktopInfo | null> {
  if (!isTauriDesktop()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<DesktopInfo>('get_desktop_info');
  } catch {
    return null;
  }
}

export async function showDesktopWindow(): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('show_main_window');
    return true;
  } catch {
    return false;
  }
}

export async function setDesktopAutostart(enabled: boolean): Promise<boolean | null> {
  if (!isTauriDesktop()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<boolean>('set_autostart_enabled', { enabled });
  } catch {
    return null;
  }
}

export async function setDesktopCloseBehavior(
  minimizeToTray: boolean
): Promise<boolean | null> {
  if (!isTauriDesktop()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<boolean>('set_close_behavior', { minimizeToTray });
  } catch {
    return null;
  }
}

export async function setDesktopGlobalShortcut(
  shortcut: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isTauriDesktop()) return { ok: false, error: 'Desktop app only.' };
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke<string>('set_global_shortcut', { shortcut });
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to update shortcut.',
    };
  }
}

export async function setDesktopTrayBadge(
  count: number,
  summary?: string
): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_tray_badge', {
      count: Math.max(0, Math.floor(count)),
      summary: summary || '',
    });
    return true;
  } catch {
    return false;
  }
}

let pendingNotificationRoute: string | null = null;

export function setPendingNotificationRoute(route: string | null): void {
  pendingNotificationRoute =
    route && isSafeInternalRoute(route) ? route : null;
}

export function consumePendingNotificationRoute(): string | null {
  const route = pendingNotificationRoute;
  pendingNotificationRoute = null;
  return route;
}

/**
 * Sends a native Windows notification through Tauri's official notification plugin.
 */
export async function sendNativeDesktopNotification(
  title: string,
  body: string,
  route?: string
): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  try {
    if (route) setPendingNotificationRoute(route);
    const notif = await import('@tauri-apps/plugin-notification');
    let granted = await notif.isPermissionGranted();
    if (!granted) {
      const permission = await notif.requestPermission();
      granted = permission === 'granted';
    }
    if (!granted) return false;
    notif.sendNotification({ title, body });
    return true;
  } catch {
    return false;
  }
}

/**
 * Opens an external http(s) URL in the default OS browser when running in Tauri.
 */
export async function openExternalUrl(url: string): Promise<boolean> {
  if (!isSafeExternalUrl(url)) return false;
  if (isTauriDesktop()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_external_url', { url });
      return true;
    } catch {
      return false;
    }
  }
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
  }
  return false;
}

/**
 * Opens the native Windows file dialog and converts chosen files into standard File objects
 * so all existing client validation and server magic-byte checks stay identical.
 */
export async function pickNativeAttachmentFiles(
  multiple: boolean
): Promise<File[] | null> {
  if (!isTauriDesktop()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  const picked = await invoke<PickedAttachmentPayload[]>(
    'pick_and_read_attachments',
    { multiple }
  );
  return picked.map((item) => {
    const bytes = decodeBase64ToBytes(item.base64);
    return new File([bytes], item.name, { type: item.mimeType });
  });
}

/**
 * Saves CSV content via the native Windows Save dialog on desktop,
 * or triggers a standard browser download on the web.
 */
export async function saveCsvExport(
  defaultFilename: string,
  csvContent: string
): Promise<{ saved: boolean; cancelled?: boolean; error?: string }> {
  if (isTauriDesktop()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const saved = await invoke<boolean>('save_csv_dialog', {
        defaultFilename,
        content: csvContent,
      });
      return { saved, cancelled: !saved };
    } catch (err: unknown) {
      return {
        saved: false,
        error: err instanceof Error ? err.message : 'Failed to save CSV file.',
      };
    }
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { saved: false, error: 'Download is only available in the browser.' };
  }

  try {
    const safeName = defaultFilename.toLowerCase().endsWith('.csv')
      ? defaultFilename
      : `${defaultFilename}.csv`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', safeName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { saved: true };
  } catch (err: unknown) {
    return {
      saved: false,
      error: err instanceof Error ? err.message : 'Failed to download CSV file.',
    };
  }
}

/**
 * Checks for signed Tauri desktop updates via @tauri-apps/plugin-updater.
 */
export async function checkForDesktopUpdates(): Promise<{
  update: DesktopUpdateHandle | null;
  error?: string;
}> {
  if (!isTauriDesktop()) return { update: null };
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const result = await check();
    if (!result) return { update: null };

    return {
      update: {
        version: result.version,
        currentVersion: result.currentVersion,
        body: result.body,
        date: result.date,
        downloadAndInstall: async (onProgress) => {
          let downloaded = 0;
          let total: number | null = null;
          await result.downloadAndInstall((event) => {
            if (event.event === 'Started') {
              total = event.data.contentLength ?? null;
              downloaded = 0;
              onProgress?.(downloaded, total);
            } else if (event.event === 'Progress') {
              downloaded += event.data.chunkLength;
              onProgress?.(downloaded, total);
            } else if (event.event === 'Finished') {
              onProgress?.(total ?? downloaded, total ?? downloaded);
            }
          });
        },
      },
    };
  } catch (err: unknown) {
    return {
      update: null,
      error:
        err instanceof Error
          ? err.message
          : 'Unable to check for updates right now.',
    };
  }
}

/**
 * Restarts the desktop application to apply an installed update.
 */
export async function relaunchDesktopApp(): Promise<void> {
  if (!isTauriDesktop()) return;
  const { relaunch } = await import('@tauri-apps/plugin-process');
  await relaunch();
}
