'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AuthGuard } from '@/components/auth-guard';
import { DashboardShell } from '@/components/ui/dashboard-shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Toast } from '@/components/ui/toast';
import { ThemeSelector } from '@/components/ui/theme-toggle';
import { SecurityMenuButton } from '@/components/security/mfa-settings-modal';
import { useAuth } from '@/context/auth-context';
import { useSettings } from '@/context/settings-context';
import { supabase } from '@/lib/supabase';
import { getAccessTokenCoalesced } from '@/lib/api-client';
import { validateStrongPassword } from '@/lib/password-policy';
import { clearOfflineTodaySnapshots } from '@/lib/offline-cache';
import { normalizeAttachmentMimeType, validatePhotoFile } from '@/lib/photos';
import {
  buildCsvDocument,
  getDesktopInfo,
  isTauriDesktop,
  pickNativeAttachmentFiles,
  saveCsvExport,
  setDesktopAutostart,
  setDesktopCloseBehavior,
  setDesktopGlobalShortcut,
} from '@/lib/desktop';
import {
  ACCENT_PRESETS,
  HOTKEY_OPTIONS,
  TIMEZONE_OPTIONS,
  type AccentColor,
  type ClockFormat,
  type CloseBehavior,
  type GlobalHotkeyPreset,
  type LandingPage,
  type NotificationPreferences,
  type UiDensity,
  type WeekStartDay,
} from '@/lib/user-settings';

type SettingsTab = 'profile' | 'preferences' | 'notifications' | 'desktop' | 'security';

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'profile', label: 'Profile' },
  { id: 'preferences', label: 'Preferences' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'desktop', label: 'Desktop' },
  { id: 'security', label: 'Security & Data' },
];

const NOTIF_ROWS: Array<{
  key: 'taskAssigned' | 'taskReview' | 'directMessage' | 'mention' | 'deadlineReminder';
  label: string;
  desc: string;
}> = [
  { key: 'taskAssigned', label: 'Task assignments', desc: 'When a new task is assigned to you or Everyone.' },
  { key: 'taskReview', label: 'Approvals & rejections', desc: 'When an admin approves or rejects your daily submission.' },
  { key: 'directMessage', label: 'Direct messages', desc: 'When a teammate sends you a 1-on-1 message.' },
  { key: 'mention', label: '@mentions in chat', desc: 'When someone mentions your name or @handle.' },
  { key: 'deadlineReminder', label: 'Daily deadline reminders', desc: 'Scheduled reminder if today is not yet submitted.' },
];

function SettingsContent() {
  const { user, profile } = useAuth();
  const { settings, avatarUrl, updateSettings } = useSettings();
  const [activeTab, setActiveTab] = useState<SettingsTab>('profile');
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Profile form state (tracks user edits against loaded settings cleanly)
  const [profileDraft, setProfileDraft] = useState<{
    source: string;
    displayName: string;
    handle: string;
    jobTitle: string;
    department: string;
    statusText: string;
  }>(() => ({
    source: settings.updatedAt,
    displayName: settings.profile.displayName || profile?.name || '',
    handle: settings.profile.handle,
    jobTitle: settings.profile.jobTitle,
    department: settings.profile.department,
    statusText: settings.profile.statusText,
  }));
  const isFreshDraft = profileDraft.source === settings.updatedAt;
  const displayName = isFreshDraft
    ? profileDraft.displayName
    : settings.profile.displayName || profile?.name || '';
  const handle = isFreshDraft ? profileDraft.handle : settings.profile.handle;
  const jobTitle = isFreshDraft ? profileDraft.jobTitle : settings.profile.jobTitle;
  const department = isFreshDraft ? profileDraft.department : settings.profile.department;
  const statusText = isFreshDraft ? profileDraft.statusText : settings.profile.statusText;
  const updateProfileField = (
    field: 'displayName' | 'handle' | 'jobTitle' | 'department' | 'statusText',
    val: string
  ) => {
    setProfileDraft({
      source: settings.updatedAt,
      displayName,
      handle,
      jobTitle,
      department,
      statusText,
      [field]: val,
    });
  };
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  // Password change state
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  // Desktop runtime state
  const [isDesktop, setIsDesktop] = useState(false);
  const [desktopVersion, setDesktopVersion] = useState<string | null>(null);
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [cacheClearedMsg, setCacheClearedMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const desktop = isTauriDesktop();
      setIsDesktop(desktop);
      if (!desktop) return;
      void getDesktopInfo().then((info) => {
        if (!active || !info) return;
        setDesktopVersion(info.version);
        setAutostartEnabled(info.autostartEnabled);
      });
    });
    return () => {
      active = false;
    };
  }, []);

  const showSuccess = (message: string) => setToast({ type: 'success', message });
  const showError = (message: string) => setToast({ type: 'error', message });

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setToast(null);
    const res = await updateSettings({
      profile: {
        displayName,
        handle,
        jobTitle,
        department,
        statusText,
        onboardingCompleted: true,
      },
    });
    setSaving(false);
    if (res.ok) showSuccess('Profile updated.');
    else showError(res.error || 'Failed to update profile.');
  };

  const uploadAvatarFile = async (file: File) => {
    const mimeType = normalizeAttachmentMimeType(file);
    const validationErr = validatePhotoFile({ type: mimeType, size: file.size, name: file.name });
    if (validationErr) {
      showError(validationErr);
      return;
    }
    if (!mimeType.startsWith('image/')) {
      showError('Please choose a JPG, PNG, WebP, or GIF image for your avatar.');
      return;
    }
    setUploadingAvatar(true);
    setToast(null);
    try {
      const token = await getAccessTokenCoalesced();
      if (!token) throw new Error('Session expired.');
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', 'assigned');
      const res = await fetch('/api/photos/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.path) throw new Error(data.error || 'Avatar upload failed.');
      const saved = await updateSettings({ profile: { avatarPath: data.path as string } });
      if (saved.ok) showSuccess('Avatar updated.');
      else showError(saved.error || 'Failed to save avatar.');
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Avatar upload failed.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handlePickAvatar = async () => {
    if (isDesktop) {
      try {
        const files = await pickNativeAttachmentFiles(false);
        if (files?.[0]) await uploadAvatarFile(files[0]);
        return;
      } catch {
        // Fall back to WebView2's native <input type="file"> dialog if Tauri command is unavailable
      }
    }
    avatarInputRef.current?.click();
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setToast(null);
    const validationErr = validateStrongPassword(newPassword);
    if (validationErr) {
      showError(validationErr);
      return;
    }
    if (newPassword !== confirmPassword) {
      showError('Passwords do not match.');
      return;
    }
    setChangingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setNewPassword('');
      setConfirmPassword('');
      showSuccess('Password updated successfully.');
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setChangingPassword(false);
    }
  };

  const patchPreferences = async (patch: Partial<typeof settings.preferences>) => {
    setToast(null);
    const res = await updateSettings({
      preferences: { ...settings.preferences, ...patch },
    });
    if (res.ok) showSuccess('Preferences saved.');
    else showError(res.error || 'Could not save preferences.');
  };

  const patchNotifications = async (patch: Partial<NotificationPreferences>) => {
    await patchPreferences({
      notifications: { ...settings.preferences.notifications, ...patch },
    });
  };

  const handleToggleAutostart = async () => {
    const next = await setDesktopAutostart(!autostartEnabled);
    if (next !== null) {
      setAutostartEnabled(next);
      showSuccess(`Launch at startup turned ${next ? 'on' : 'off'}.`);
    } else {
      showError('Could not update Windows startup setting.');
    }
  };

  const handleCloseBehaviorChange = async (behavior: CloseBehavior) => {
    if (isDesktop) {
      await setDesktopCloseBehavior(behavior === 'minimize-to-tray');
    }
    await patchPreferences({
      desktop: { ...settings.preferences.desktop, closeBehavior: behavior },
    });
  };

  const handleHotkeyChange = async (hotkey: GlobalHotkeyPreset) => {
    if (isDesktop) {
      const res = await setDesktopGlobalShortcut(hotkey);
      if (!res.ok) {
        showError(res.error || 'Could not register hotkey.');
        return;
      }
    }
    await patchPreferences({
      desktop: { ...settings.preferences.desktop, globalHotkey: hotkey },
    });
  };

  const handleExportData = async (format: 'json' | 'csv') => {
    setToast(null);
    try {
      const token = await getAccessTokenCoalesced();
      if (!token) throw new Error('Session expired.');
      const res = await fetch('/api/settings?export=1', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Export request failed.');
      const payload = await res.json();

      if (format === 'json') {
        const content = JSON.stringify(payload, null, 2);
        const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `task-tracker-my-data.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showSuccess('Personal data exported as JSON.');
      } else {
        const rows = (payload.tasks || []).map(
          (t: { id: string; date: string; title: string; assigned_to: string | null }) => [
            t.id,
            t.date,
            t.title,
            t.assigned_to ? 'Direct' : 'Everyone',
          ]
        );
        const csv = buildCsvDocument(['Task ID', 'Date', 'Title', 'Scope'], rows);
        const result = await saveCsvExport('task-tracker-my-tasks.csv', csv);
        if (result.saved) showSuccess('Personal tasks exported as CSV.');
        else if (result.error) showError(result.error);
      }
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const displayInitial = (displayName || user?.email || 'U').charAt(0).toUpperCase();
  const isAdmin = profile?.role === 'admin';

  return (
    <DashboardShell searchPlaceholder="Search settings...">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="space-y-1">
          <span className="text-[10px] tracking-[0.25em] font-medium text-[var(--tt-text-muted)] uppercase block">
            WORKSPACE &amp; ACCOUNT
          </span>
          <h1 className="font-serif text-3xl sm:text-4xl font-light text-[var(--tt-text)] tracking-tight">
            Profile &amp; Settings
          </h1>
        </div>

        {toast && <Toast type={toast.type} message={toast.message} />}

        {/* Tab Bar */}
        <div
          role="tablist"
          aria-label="Settings sections"
          className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-[var(--tt-border-subtle)]"
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-t-xl text-xs font-medium whitespace-nowrap transition-colors cursor-pointer border-b-2 ${
                  active
                    ? 'border-[var(--tt-accent)] text-[var(--tt-text-strong)] bg-[var(--tt-surface)]/60'
                    : 'border-transparent text-[var(--tt-text-muted)] hover:text-[var(--tt-text)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* PROFILE TAB */}
        {activeTab === 'profile' && (
          <div className="space-y-5">
            <Card className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-4 border-b border-[var(--tt-border-subtle)]">
                <div className="w-16 h-16 rounded-full bg-[var(--tt-surface)] border border-[var(--tt-border)] flex items-center justify-center text-xl font-semibold text-[var(--tt-text-strong)] overflow-hidden shrink-0">
                  {avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={avatarUrl} alt={displayName || 'Avatar'} className="w-full h-full object-cover" />
                  ) : (
                    displayInitial
                  )}
                </div>
                <div className="space-y-1.5 min-w-0 flex-1">
                  <p className="text-sm font-medium text-[var(--tt-text-strong)]">Profile photo</p>
                  <p className="text-xs text-[var(--tt-text-muted)]">
                    JPG, PNG, WebP, or GIF up to 5 MB. Falls back to your initials when unset.
                  </p>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadAvatarFile(f);
                      e.target.value = '';
                    }}
                  />
                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={uploadingAvatar}
                      onClick={() => void handlePickAvatar()}
                    >
                      {uploadingAvatar ? 'Uploading...' : 'Upload photo'}
                    </Button>
                    {settings.profile.avatarPath && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={uploadingAvatar}
                        onClick={() => void updateSettings({ profile: { avatarPath: null } }).then(() => showSuccess('Avatar removed.'))}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <form onSubmit={handleSaveProfile} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-medium text-[var(--tt-text-muted)] mb-1">Display name</label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => updateProfileField('displayName', e.target.value)}
                    className="w-full rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[var(--tt-text-muted)] mb-1">Mention @handle</label>
                  <input
                    type="text"
                    value={handle}
                    onChange={(e) => updateProfileField('handle', e.target.value)}
                    placeholder="e.g. alex.dev"
                    className="w-full rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[var(--tt-text-muted)] mb-1">Job title</label>
                  <input
                    type="text"
                    value={jobTitle}
                    onChange={(e) => updateProfileField('jobTitle', e.target.value)}
                    placeholder="e.g. Frontend Engineer"
                    className="w-full rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[var(--tt-text-muted)] mb-1">Department</label>
                  <input
                    type="text"
                    value={department}
                    onChange={(e) => updateProfileField('department', e.target.value)}
                    placeholder="e.g. Engineering"
                    className="w-full rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-[var(--tt-text-muted)] mb-1">Status / Bio</label>
                  <input
                    type="text"
                    value={statusText}
                    onChange={(e) => updateProfileField('statusText', e.target.value)}
                    placeholder="e.g. Working remotely · Available 9 AM – 6 PM"
                    maxLength={140}
                    className="w-full rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2 flex justify-end">
                  <Button type="submit" variant="primary" size="sm" disabled={saving}>
                    {saving ? 'Saving...' : 'Save profile'}
                  </Button>
                </div>
              </form>
            </Card>

            <Card className="space-y-4">
              <h2 className="text-sm font-medium text-[var(--tt-text-strong)]">Change password</h2>
              <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password (8+ chars, letter + number/symbol)"
                  className="rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:outline-none"
                />
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm new password"
                  className="rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:outline-none"
                />
                <div className="sm:col-span-2 flex justify-end">
                  <Button type="submit" variant="secondary" size="sm" disabled={changingPassword}>
                    {changingPassword ? 'Updating...' : 'Update password'}
                  </Button>
                </div>
              </form>
            </Card>
          </div>
        )}

        {/* PREFERENCES TAB */}
        {activeTab === 'preferences' && (
          <Card className="space-y-6 text-xs">
            <div className="max-w-xs">
              <ThemeSelector />
            </div>

            <div className="space-y-2">
              <p className="font-medium text-[var(--tt-text-strong)]">Accent color</p>
              <div className="flex flex-wrap gap-2">
                {ACCENT_PRESETS.map((preset) => {
                  const selected = settings.preferences.accentColor === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => void patchPreferences({ accentColor: preset.id as AccentColor })}
                      className={`px-3 py-1.5 rounded-full border flex items-center gap-2 cursor-pointer transition-colors ${
                        selected
                          ? 'border-[var(--tt-accent)] bg-[var(--tt-surface)] text-[var(--tt-text-strong)]'
                          : 'border-[var(--tt-border-subtle)] text-[var(--tt-text-muted)] hover:border-[var(--tt-border-hover)]'
                      }`}
                    >
                      <span className="w-3 h-3 rounded-full" style={{ backgroundColor: preset.swatch }} />
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-[var(--tt-text-strong)] mb-1">Density</label>
                <select
                  value={settings.preferences.density}
                  onChange={(e) => void patchPreferences({ density: e.target.value as UiDensity })}
                  className="w-full rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-[var(--tt-text)]"
                >
                  <option value="comfortable">Comfortable</option>
                  <option value="compact">Compact</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-[var(--tt-text-strong)] mb-1">Default landing page</label>
                <select
                  value={settings.preferences.defaultLandingPage}
                  onChange={(e) => void patchPreferences({ defaultLandingPage: e.target.value as LandingPage })}
                  className="w-full rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-[var(--tt-text)]"
                >
                  {isAdmin && <option value="/admin">Admin Dashboard</option>}
                  <option value="/today">Today</option>
                  <option value="/progress">Progress</option>
                  <option value="/chat">Team Chat</option>
                  <option value="/calendar">Calendar</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-[var(--tt-text-strong)] mb-1">Timezone</label>
                <select
                  value={settings.preferences.timezone}
                  onChange={(e) => void patchPreferences({ timezone: e.target.value })}
                  className="w-full rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-[var(--tt-text)]"
                >
                  {TIMEZONE_OPTIONS.map((tz) => (
                    <option key={tz.value} value={tz.value}>
                      {tz.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-[var(--tt-text-strong)] mb-1">Clock format</label>
                <select
                  value={settings.preferences.clockFormat}
                  onChange={(e) => void patchPreferences({ clockFormat: e.target.value as ClockFormat })}
                  className="w-full rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-[var(--tt-text)]"
                >
                  <option value="12h">12-hour (e.g. 2:30 PM)</option>
                  <option value="24h">24-hour (e.g. 14:30)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-[var(--tt-text-strong)] mb-1">Calendar week starts on</label>
                <select
                  value={settings.preferences.weekStartsOn}
                  onChange={(e) => void patchPreferences({ weekStartsOn: e.target.value as WeekStartDay })}
                  className="w-full rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-[var(--tt-text)]"
                >
                  <option value="monday">Monday</option>
                  <option value="sunday">Sunday</option>
                </select>
              </div>
            </div>
          </Card>
        )}

        {/* NOTIFICATIONS TAB */}
        {activeTab === 'notifications' && (
          <Card className="space-y-5 text-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--tt-border-subtle)] text-[var(--tt-text-muted)]">
                    <th className="py-2 pr-4 font-medium">Event</th>
                    <th className="py-2 px-3 font-medium text-center">In-app</th>
                    <th className="py-2 px-3 font-medium text-center">Desktop</th>
                    <th className="py-2 px-3 font-medium text-center">Email</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--tt-border-subtle)]">
                  {NOTIF_ROWS.map((row) => {
                    const current = settings.preferences.notifications[row.key];
                    return (
                      <tr key={row.key}>
                        <td className="py-3 pr-4">
                          <p className="font-medium text-[var(--tt-text)]">{row.label}</p>
                          <p className="text-[11px] text-[var(--tt-text-muted)]">{row.desc}</p>
                        </td>
                        {(['inApp', 'desktop', 'email'] as const).map((channel) => (
                          <td key={channel} className="py-3 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={current[channel]}
                              aria-label={`${row.label} ${channel}`}
                              onChange={(e) =>
                                void patchNotifications({
                                  [row.key]: { ...current, [channel]: e.target.checked },
                                })
                              }
                              className="accent-[var(--tt-accent)] w-4 h-4 cursor-pointer"
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="pt-3 border-t border-[var(--tt-border-subtle)] grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="flex items-center justify-between gap-2 p-3 rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] cursor-pointer">
                <span>
                  <span className="font-medium text-[var(--tt-text)] block">Notification sound</span>
                  <span className="text-[11px] text-[var(--tt-text-muted)]">Play a subtle alert chime on desktop popups</span>
                </span>
                <input
                  type="checkbox"
                  checked={settings.preferences.notifications.soundEnabled}
                  onChange={(e) => void patchNotifications({ soundEnabled: e.target.checked })}
                  className="accent-[var(--tt-accent)] w-4 h-4"
                />
              </label>

              <div className="p-3 rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] space-y-2">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="font-medium text-[var(--tt-text)]">Quiet hours (Do Not Disturb)</span>
                  <input
                    type="checkbox"
                    checked={settings.preferences.notifications.quietHoursEnabled}
                    onChange={(e) => void patchNotifications({ quietHoursEnabled: e.target.checked })}
                    className="accent-[var(--tt-accent)] w-4 h-4"
                  />
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="time"
                    value={settings.preferences.notifications.quietHoursStart}
                    onChange={(e) => void patchNotifications({ quietHoursStart: e.target.value })}
                    className="rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] px-2 py-1 text-[var(--tt-text)]"
                  />
                  <span className="text-[var(--tt-text-muted)]">to</span>
                  <input
                    type="time"
                    value={settings.preferences.notifications.quietHoursEnd}
                    onChange={(e) => void patchNotifications({ quietHoursEnd: e.target.value })}
                    className="rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] px-2 py-1 text-[var(--tt-text)]"
                  />
                </div>
              </div>
            </div>
          </Card>
        )}

        {/* DESKTOP TAB */}
        {activeTab === 'desktop' && (
          <Card className="space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--tt-border-subtle)]">
              <div>
                <p className="font-medium text-[var(--tt-text-strong)]">Task Tracker Windows App (Tauri 2)</p>
                <p className="text-[11px] text-[var(--tt-text-muted)]">
                  {isDesktop
                    ? `Connected · Version ${desktopVersion || '0.1.0'}`
                    : 'Open this page inside the Windows desktop app to apply native OS settings.'}
                </p>
              </div>
              {isDesktop && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => window.dispatchEvent(new Event('tt-desktop-check-updates'))}
                >
                  Check for updates
                </Button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-3 rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] flex items-center justify-between">
                <div>
                  <p className="font-medium text-[var(--tt-text)]">Launch at Windows startup</p>
                  <p className="text-[11px] text-[var(--tt-text-muted)]">Starts minimized to system tray</p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!isDesktop}
                  onClick={() => void handleToggleAutostart()}
                >
                  {autostartEnabled ? 'On' : 'Off'}
                </Button>
              </div>

              <div className="p-3 rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] space-y-1.5">
                <p className="font-medium text-[var(--tt-text)]">Close button behavior</p>
                <select
                  value={settings.preferences.desktop.closeBehavior}
                  onChange={(e) => void handleCloseBehaviorChange(e.target.value as CloseBehavior)}
                  className="w-full rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] px-2.5 py-1.5 text-[var(--tt-text)]"
                >
                  <option value="minimize-to-tray">Minimize to system tray (keep Realtime active)</option>
                  <option value="quit">Quit application completely</option>
                </select>
              </div>

              <div className="p-3 rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] space-y-1.5">
                <p className="font-medium text-[var(--tt-text)]">Global quick-open hotkey</p>
                <select
                  value={settings.preferences.desktop.globalHotkey}
                  onChange={(e) => void handleHotkeyChange(e.target.value as GlobalHotkeyPreset)}
                  className="w-full rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] px-2.5 py-1.5 text-[var(--tt-text)]"
                >
                  {HOTKEY_OPTIONS.map((hk) => (
                    <option key={hk.value} value={hk.value}>
                      {hk.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="p-3 rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] flex items-center justify-between gap-2">
                <div>
                  <p className="font-medium text-[var(--tt-text)]">Offline task cache</p>
                  <p className="text-[11px] text-[var(--tt-text-muted)]">
                    {cacheClearedMsg || 'Read-only snapshot for today'}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    clearOfflineTodaySnapshots();
                    setCacheClearedMsg('Offline cache cleared.');
                  }}
                >
                  Clear cache
                </Button>
              </div>
            </div>
          </Card>
        )}

        {/* SECURITY & DATA TAB */}
        {activeTab === 'security' && (
          <div className="space-y-4">
            <Card className="space-y-3 text-xs">
              <p className="font-medium text-[var(--tt-text-strong)]">2FA, Active Sessions &amp; Idle Auto-Lock</p>
              <p className="text-[var(--tt-text-muted)]">
                Open the security dialog to configure TOTP two-factor authentication, inspect active session expiry, sign out other devices, or enable idle auto-lock.
              </p>
              <div className="max-w-xs border border-[var(--tt-border-subtle)] rounded-xl bg-[var(--tt-surface)]">
                <SecurityMenuButton />
              </div>
            </Card>

            <Card className="space-y-3 text-xs">
              <p className="font-medium text-[var(--tt-text-strong)]">Export My Data</p>
              <p className="text-[var(--tt-text-muted)]">
                Download a copy of your personal tasks, submission history, and saved settings.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" size="sm" onClick={() => void handleExportData('csv')}>
                  Export Tasks (CSV)
                </Button>
                <Button type="button" variant="secondary" size="sm" onClick={() => void handleExportData('json')}>
                  Export Full Data (JSON)
                </Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    </DashboardShell>
  );
}

export default function SettingsPage() {
  return (
    <AuthGuard allowedRoles={['admin', 'teammate']}>
      <SettingsContent />
    </AuthGuard>
  );
}
