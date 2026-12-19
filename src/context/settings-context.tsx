'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useAuth } from './auth-context';
import { getAccessTokenCoalesced } from '@/lib/api-client';
import {
  applyVisualPreferences,
  DEFAULT_USER_SETTINGS,
  isWithinQuietHours,
  type UserSettings,
} from '@/lib/user-settings';

interface SettingsContextValue {
  settings: UserSettings;
  avatarUrl: string | null;
  loading: boolean;
  needsOnboarding: boolean;
  isQuietHoursNow: () => boolean;
  updateSettings: (
    patch: Partial<{
      profile: Partial<UserSettings['profile']>;
      preferences: Partial<UserSettings['preferences']>;
    }>
  ) => Promise<{ ok: boolean; error?: string }>;
  reloadSettings: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | undefined>(undefined);

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const { user, profile, refreshProfile } = useAuth();
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadForUser = useCallback(async () => {
    if (!user?.id) {
      setSettings(DEFAULT_USER_SETTINGS);
      setAvatarUrl(null);
      applyVisualPreferences(DEFAULT_USER_SETTINGS.preferences);
      return;
    }

    setLoading(true);
    try {
      const token = await getAccessTokenCoalesced();
      if (!token) return;
      const res = await fetch('/api/settings', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.settings) {
        setSettings(data.settings as UserSettings);
        applyVisualPreferences(data.settings.preferences);
      }
      setAvatarUrl(typeof data?.avatarUrl === 'string' ? data.avatarUrl : null);
    } catch {
      // Fall back cleanly to defaults if network is temporarily unavailable
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    let active = true;
    const uid = user?.id;
    if (!uid) {
      applyVisualPreferences(DEFAULT_USER_SETTINGS.preferences);
      return;
    }

    async function fetchSettings() {
      try {
        const token = await getAccessTokenCoalesced();
        if (!token || !active) return;
        const res = await fetch('/api/settings', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || !active) return;
        const data = await res.json();
        if (!active) return;
        if (data?.settings) {
          setSettings(data.settings as UserSettings);
          applyVisualPreferences(data.settings.preferences);
        }
        setAvatarUrl(typeof data?.avatarUrl === 'string' ? data.avatarUrl : null);
      } catch {
        // Fall back cleanly to defaults if network is temporarily unavailable
      } finally {
        if (active) setLoading(false);
      }
    }

    void fetchSettings();
    return () => {
      active = false;
    };
  }, [user?.id]);

  const updateSettings = useCallback<SettingsContextValue['updateSettings']>(
    async (patch) => {
      if (!user?.id) {
        return { ok: false, error: 'You must be signed in to update settings.' };
      }
      try {
        const token = await getAccessTokenCoalesced();
        if (!token) {
          return { ok: false, error: 'Session expired. Please sign in again.' };
        }
        const res = await fetch('/api/settings', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(patch),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.settings) {
          return { ok: false, error: data?.error || 'Failed to save settings.' };
        }

        const nextSettings = data.settings as UserSettings;
        setSettings(nextSettings);
        setAvatarUrl(typeof data?.avatarUrl === 'string' ? data.avatarUrl : null);
        applyVisualPreferences(nextSettings.preferences);

        if (patch.profile?.displayName) {
          await refreshProfile();
        }
        return { ok: true };
      } catch (err: unknown) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Network error saving settings.',
        };
      }
    },
    [user?.id, refreshProfile]
  );

  const isQuietHoursNow = useCallback(() => {
    const n = settings.preferences.notifications;
    if (!n.quietHoursEnabled) return false;
    try {
      const hhmm = new Intl.DateTimeFormat('en-GB', {
        timeZone: settings.preferences.timezone || 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date());
      return isWithinQuietHours(hhmm, n.quietHoursStart, n.quietHoursEnd);
    } catch {
      return false;
    }
  }, [settings.preferences.notifications, settings.preferences.timezone]);

  const needsOnboarding = useMemo(() => {
    if (!user?.id || loading) return false;
    if (settings.profile.onboardingCompleted) return false;
    const effectiveName = (
      settings.profile.displayName ||
      profile?.name ||
      ''
    ).trim();
    const email = (user.email || '').trim().toLowerCase();
    return !effectiveName || effectiveName.toLowerCase() === email;
  }, [user, profile?.name, loading, settings.profile.displayName, settings.profile.onboardingCompleted]);

  const value = useMemo<SettingsContextValue>(
    () => ({
      settings,
      avatarUrl,
      loading,
      needsOnboarding,
      isQuietHoursNow,
      updateSettings,
      reloadSettings: loadForUser,
    }),
    [settings, avatarUrl, loading, needsOnboarding, isQuietHoursNow, updateSettings, loadForUser]
  );

  return (
    <SettingsContext.Provider value={value}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) {
    throw new Error('useSettings must be used within a SettingsProvider');
  }
  return ctx;
}
