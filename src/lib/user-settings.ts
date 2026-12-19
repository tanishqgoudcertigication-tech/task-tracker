export type AccentColor = 'signal-red' | 'indigo' | 'emerald' | 'amber';
export type UiDensity = 'comfortable' | 'compact';
export type LandingPage = '/today' | '/progress' | '/chat' | '/calendar' | '/admin';
export type ClockFormat = '12h' | '24h';
export type WeekStartDay = 'monday' | 'sunday';
export type CloseBehavior = 'minimize-to-tray' | 'quit';
export type GlobalHotkeyPreset =
  | 'CommandOrControl+Shift+T'
  | 'CommandOrControl+Shift+K'
  | 'CommandOrControl+Alt+T';

export interface NotificationChannelPrefs {
  inApp: boolean;
  desktop: boolean;
  email: boolean;
}

export interface NotificationPreferences {
  taskAssigned: NotificationChannelPrefs;
  taskReview: NotificationChannelPrefs;
  directMessage: NotificationChannelPrefs;
  mention: NotificationChannelPrefs;
  deadlineReminder: NotificationChannelPrefs;
  soundEnabled: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string; // HH:mm
  quietHoursEnd: string;   // HH:mm
}

export interface DesktopPreferences {
  closeBehavior: CloseBehavior;
  globalHotkey: GlobalHotkeyPreset;
}

export interface UserProfileExtended {
  displayName: string;
  jobTitle: string;
  department: string;
  handle: string;
  statusText: string;
  avatarPath: string | null;
  onboardingCompleted: boolean;
}

export interface UserPreferences {
  accentColor: AccentColor;
  density: UiDensity;
  defaultLandingPage: LandingPage;
  timezone: string;
  clockFormat: ClockFormat;
  weekStartsOn: WeekStartDay;
  notifications: NotificationPreferences;
  desktop: DesktopPreferences;
}

export interface UserSettings {
  profile: UserProfileExtended;
  preferences: UserPreferences;
  updatedAt: string;
}

export const ACCENT_PRESETS: Array<{
  id: AccentColor;
  label: string;
  swatch: string;
}> = [
  { id: 'signal-red', label: 'Signal Red', swatch: '#FF3B30' },
  { id: 'indigo', label: 'Indigo', swatch: '#6366F1' },
  { id: 'emerald', label: 'Emerald', swatch: '#10B981' },
  { id: 'amber', label: 'Amber', swatch: '#F59E0B' },
];

export const TIMEZONE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'Asia/Kolkata', label: 'India Standard Time (IST, UTC+5:30)' },
  { value: 'UTC', label: 'Coordinated Universal Time (UTC)' },
  { value: 'America/New_York', label: 'Eastern Time (US & Canada)' },
  { value: 'America/Chicago', label: 'Central Time (US & Canada)' },
  { value: 'America/Los_Angeles', label: 'Pacific Time (US & Canada)' },
  { value: 'Europe/London', label: 'London (GMT/BST)' },
  { value: 'Europe/Berlin', label: 'Central European Time (CET)' },
  { value: 'Asia/Dubai', label: 'Gulf Standard Time (GST, UTC+4)' },
  { value: 'Asia/Singapore', label: 'Singapore Time (SGT, UTC+8)' },
  { value: 'Asia/Tokyo', label: 'Japan Standard Time (JST, UTC+9)' },
  { value: 'Australia/Sydney', label: 'Sydney (AEST/AEDT)' },
];

export const HOTKEY_OPTIONS: Array<{ value: GlobalHotkeyPreset; label: string }> = [
  { value: 'CommandOrControl+Shift+T', label: 'Ctrl + Shift + T' },
  { value: 'CommandOrControl+Shift+K', label: 'Ctrl + Shift + K' },
  { value: 'CommandOrControl+Alt+T', label: 'Ctrl + Alt + T' },
];

export const DEFAULT_USER_SETTINGS: UserSettings = {
  profile: {
    displayName: '',
    jobTitle: '',
    department: '',
    handle: '',
    statusText: '',
    avatarPath: null,
    onboardingCompleted: false,
  },
  preferences: {
    accentColor: 'signal-red',
    density: 'comfortable',
    defaultLandingPage: '/today',
    timezone: 'Asia/Kolkata',
    clockFormat: '12h',
    weekStartsOn: 'monday',
    notifications: {
      taskAssigned: { inApp: true, desktop: true, email: true },
      taskReview: { inApp: true, desktop: true, email: true },
      directMessage: { inApp: true, desktop: true, email: false },
      mention: { inApp: true, desktop: true, email: true },
      deadlineReminder: { inApp: true, desktop: true, email: true },
      soundEnabled: false,
      quietHoursEnabled: false,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
    },
    desktop: {
      closeBehavior: 'minimize-to-tray',
      globalHotkey: 'CommandOrControl+Shift+T',
    },
  },
  updatedAt: new Date(0).toISOString(),
};

const VALID_ACCENTS = new Set<AccentColor>(['signal-red', 'indigo', 'emerald', 'amber']);
const VALID_DENSITIES = new Set<UiDensity>(['comfortable', 'compact']);
const VALID_LANDING_PAGES = new Set<LandingPage>([
  '/today',
  '/progress',
  '/chat',
  '/calendar',
  '/admin',
]);
const VALID_TIMEZONES = new Set<string>(TIMEZONE_OPTIONS.map((t) => t.value));
const VALID_CLOCKS = new Set<ClockFormat>(['12h', '24h']);
const VALID_WEEK_STARTS = new Set<WeekStartDay>(['monday', 'sunday']);
const VALID_CLOSE_BEHAVIORS = new Set<CloseBehavior>(['minimize-to-tray', 'quit']);
const VALID_HOTKEYS = new Set<GlobalHotkeyPreset>(HOTKEY_OPTIONS.map((h) => h.value));
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Sanitizes a user @mention handle into lowercase alphanumeric/underscore/dot characters.
 */
export function sanitizeHandle(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 32);
}

function sanitizeChannelPrefs(
  input: unknown,
  fallback: NotificationChannelPrefs
): NotificationChannelPrefs {
  if (!input || typeof input !== 'object') return { ...fallback };
  const obj = input as Partial<NotificationChannelPrefs>;
  return {
    inApp: typeof obj.inApp === 'boolean' ? obj.inApp : fallback.inApp,
    desktop: typeof obj.desktop === 'boolean' ? obj.desktop : fallback.desktop,
    email: typeof obj.email === 'boolean' ? obj.email : fallback.email,
  };
}

function cleanStr(val: unknown, maxLen: number, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, maxLen);
}

/**
 * Safely merges partial untrusted user settings into a validated UserSettings object.
 */
export function mergeAndValidateSettings(
  base: UserSettings,
  patch: unknown,
  fallbackName: string = ''
): UserSettings {
  const obj = patch && typeof patch === 'object' ? (patch as Record<string, unknown>) : {};
  const p =
    obj.profile && typeof obj.profile === 'object'
      ? (obj.profile as Record<string, unknown>)
      : {};
  const pref =
    obj.preferences && typeof obj.preferences === 'object'
      ? (obj.preferences as Record<string, unknown>)
      : {};
  const notif =
    pref.notifications && typeof pref.notifications === 'object'
      ? (pref.notifications as Record<string, unknown>)
      : {};
  const desk =
    pref.desktop && typeof pref.desktop === 'object'
      ? (pref.desktop as Record<string, unknown>)
      : {};

  const accent = VALID_ACCENTS.has(pref.accentColor as AccentColor)
    ? (pref.accentColor as AccentColor)
    : base.preferences.accentColor;
  const density = VALID_DENSITIES.has(pref.density as UiDensity)
    ? (pref.density as UiDensity)
    : base.preferences.density;
  const defaultLandingPage = VALID_LANDING_PAGES.has(pref.defaultLandingPage as LandingPage)
    ? (pref.defaultLandingPage as LandingPage)
    : base.preferences.defaultLandingPage;
  const timezone = VALID_TIMEZONES.has(pref.timezone as string)
    ? (pref.timezone as string)
    : base.preferences.timezone;
  const clockFormat = VALID_CLOCKS.has(pref.clockFormat as ClockFormat)
    ? (pref.clockFormat as ClockFormat)
    : base.preferences.clockFormat;
  const weekStartsOn = VALID_WEEK_STARTS.has(pref.weekStartsOn as WeekStartDay)
    ? (pref.weekStartsOn as WeekStartDay)
    : base.preferences.weekStartsOn;

  const quietStart =
    typeof notif.quietHoursStart === 'string' && TIME_RE.test(notif.quietHoursStart)
      ? notif.quietHoursStart
      : base.preferences.notifications.quietHoursStart;
  const quietEnd =
    typeof notif.quietHoursEnd === 'string' && TIME_RE.test(notif.quietHoursEnd)
      ? notif.quietHoursEnd
      : base.preferences.notifications.quietHoursEnd;

  const closeBehavior = VALID_CLOSE_BEHAVIORS.has(desk.closeBehavior as CloseBehavior)
    ? (desk.closeBehavior as CloseBehavior)
    : base.preferences.desktop.closeBehavior;
  const globalHotkey = VALID_HOTKEYS.has(desk.globalHotkey as GlobalHotkeyPreset)
    ? (desk.globalHotkey as GlobalHotkeyPreset)
    : base.preferences.desktop.globalHotkey;

  const rawDisplayName = cleanStr(p.displayName, 80, base.profile.displayName || fallbackName);
  const rawHandle =
    typeof p.handle === 'string' ? sanitizeHandle(p.handle) : base.profile.handle;

  return {
    profile: {
      displayName: rawDisplayName,
      jobTitle: cleanStr(p.jobTitle, 80, base.profile.jobTitle),
      department: cleanStr(p.department, 80, base.profile.department),
      handle: rawHandle,
      statusText: cleanStr(p.statusText, 140, base.profile.statusText),
      avatarPath:
        p.avatarPath === null
          ? null
          : typeof p.avatarPath === 'string'
            ? p.avatarPath
            : base.profile.avatarPath,
      onboardingCompleted:
        typeof p.onboardingCompleted === 'boolean'
          ? p.onboardingCompleted
          : base.profile.onboardingCompleted,
    },
    preferences: {
      accentColor: accent,
      density,
      defaultLandingPage,
      timezone,
      clockFormat,
      weekStartsOn,
      notifications: {
        taskAssigned: sanitizeChannelPrefs(
          notif.taskAssigned,
          base.preferences.notifications.taskAssigned
        ),
        taskReview: sanitizeChannelPrefs(
          notif.taskReview,
          base.preferences.notifications.taskReview
        ),
        directMessage: sanitizeChannelPrefs(
          notif.directMessage,
          base.preferences.notifications.directMessage
        ),
        mention: sanitizeChannelPrefs(
          notif.mention,
          base.preferences.notifications.mention
        ),
        deadlineReminder: sanitizeChannelPrefs(
          notif.deadlineReminder,
          base.preferences.notifications.deadlineReminder
        ),
        soundEnabled:
          typeof notif.soundEnabled === 'boolean'
            ? notif.soundEnabled
            : base.preferences.notifications.soundEnabled,
        quietHoursEnabled:
          typeof notif.quietHoursEnabled === 'boolean'
            ? notif.quietHoursEnabled
            : base.preferences.notifications.quietHoursEnabled,
        quietHoursStart: quietStart,
        quietHoursEnd: quietEnd,
      },
      desktop: {
        closeBehavior,
        globalHotkey,
      },
    },
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Checks if a given HH:mm time falls inside the quiet-hours window (supports overnight ranges).
 */
export function isWithinQuietHours(
  currentHHMM: string,
  startHHMM: string,
  endHHMM: string
): boolean {
  if (!TIME_RE.test(currentHHMM) || !TIME_RE.test(startHHMM) || !TIME_RE.test(endHHMM)) {
    return false;
  }
  if (startHHMM === endHHMM) return false;
  if (startHHMM < endHHMM) {
    return currentHHMM >= startHHMM && currentHHMM < endHHMM;
  }
  return currentHHMM >= startHHMM || currentHHMM < endHHMM;
}

/**
 * Formats a timestamp using the user's preferred timezone and clock format.
 */
export function formatTimeForSettings(
  isoString: string,
  timezone: string = 'Asia/Kolkata',
  clockFormat: ClockFormat = '12h'
): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: VALID_TIMEZONES.has(timezone) ? timezone : 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: clockFormat === '12h',
    }).format(new Date(isoString));
  } catch {
    return '';
  }
}

/**
 * Applies accent color and density preferences to the document root cleanly.
 */
export function applyVisualPreferences(prefs: Pick<UserPreferences, 'accentColor' | 'density'>): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.accent = prefs.accentColor;
  document.documentElement.dataset.density = prefs.density;
}
