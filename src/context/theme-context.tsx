'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useSyncExternalStore,
} from 'react';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'color-scheme';

let themeListeners: Array<() => void> = [];

function notifyThemeListeners() {
  themeListeners.forEach((listener) => listener());
}

function readStoredPreference(): ThemePreference {
  if (typeof window === 'undefined') return 'system';
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === 'light' || val === 'dark') {
      return val;
    }
  } catch {
    // ignore storage access errors
  }
  return 'system';
}

function applyColorSchemeMeta(preference: ThemePreference) {
  if (typeof document === 'undefined') return;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute(
      'content',
      preference === 'system' ? 'light dark' : preference
    );
  }
}

function subscribePreference(callback: () => void) {
  themeListeners.push(callback);
  const handleStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === STORAGE_KEY) {
      applyColorSchemeMeta(readStoredPreference());
      callback();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorage);
  }
  return () => {
    themeListeners = themeListeners.filter((l) => l !== callback);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorage);
    }
  };
}

function subscribeSystemScheme(callback: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return () => {};
  }
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
}

function getSystemScheme(): ResolvedTheme {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return 'dark';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

interface ThemeContextValue {
  preference: ThemePreference;
  systemScheme: ResolvedTheme;
  resolvedTheme: ResolvedTheme;
  setTheme: (next: ThemePreference) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const preference = useSyncExternalStore<ThemePreference>(
    subscribePreference,
    readStoredPreference,
    () => 'system'
  );

  const systemScheme = useSyncExternalStore<ResolvedTheme>(
    subscribeSystemScheme,
    getSystemScheme,
    () => 'dark'
  );

  const resolvedTheme: ResolvedTheme =
    preference === 'system' ? systemScheme : preference;

  useEffect(() => {
    applyColorSchemeMeta(preference);
  }, [preference]);

  const setTheme = useCallback((next: ThemePreference) => {
    try {
      if (next === 'system') {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, next);
      }
    } catch {
      // ignore storage errors while still applying to current page
    }
    applyColorSchemeMeta(next);
    notifyThemeListeners();
  }, []);

  // Two-state toggle: switches to the opposite of currently rendered scheme,
  // and clears stored override when returning to match current system preference.
  const toggleTheme = useCallback(() => {
    const currentSystem = getSystemScheme();
    const currentResolved =
      readStoredPreference() === 'system'
        ? currentSystem
        : readStoredPreference();
    const target: ResolvedTheme =
      currentResolved === 'dark' ? 'light' : 'dark';

    if (target === currentSystem) {
      setTheme('system');
    } else {
      setTheme(target);
    }
  }, [setTheme]);

  return (
    <ThemeContext.Provider
      value={{
        preference,
        systemScheme,
        resolvedTheme,
        setTheme,
        toggleTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return ctx;
}
