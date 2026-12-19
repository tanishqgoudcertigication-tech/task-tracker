'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { AuthGuard } from '@/components/auth-guard';
import { DashboardShell } from '@/components/ui/dashboard-shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/modal';
import { Toast } from '@/components/ui/toast';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { supabase, Profile } from '@/lib/supabase';
import {
  coalesceRequest,
  getCachedValue,
  isCacheFresh,
  setCachedValue,
  invalidateCachePrefixes,
} from '@/lib/client-cache';
import { getAccessTokenCoalesced } from '@/lib/api-client';

interface TeammateItem extends Profile {
  password?: string | null;
}

function TeamManagementContent() {
  const [initialTeamCache] = useState(() => getCachedValue<TeammateItem[]>('team:teammates'));
  const [teammates, setTeammates] = useState<TeammateItem[]>(() => initialTeamCache ?? []);
  const [loading, setLoading] = useState(() => !initialTeamCache);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Search and notifications
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingCount, setPendingCount] = useState(0);

  // Form state
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createSuccess, setCreateSuccess] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);

  // Password visibility state in list
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Set / Change password modal state
  const [passwordModalTeammate, setPasswordModalTeammate] = useState<TeammateItem | null>(null);
  const [newTeammatePassword, setNewTeammatePassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordModalError, setPasswordModalError] = useState<string | null>(null);

  // Remove confirmation modal state
  const [teammateToDelete, setTeammateToDelete] = useState<TeammateItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Refresh trigger
  const [refreshKey, setRefreshKey] = useState(0);

  // Fetch teammates with their recorded passwords via admin endpoint
  useEffect(() => {
    let ignore = false;
    const cacheKey = 'team:teammates';

    async function loadTeammates() {
      if (refreshKey === 0 && isCacheFresh(cacheKey, 20_000)) {
        const fresh = getCachedValue<TeammateItem[]>(cacheKey);
        if (fresh) {
          if (!ignore) {
            setTeammates(fresh);
            setFetchError(null);
            setLoading(false);
          }
          return;
        }
      }

      try {
        const token = await getAccessTokenCoalesced();
        if (token) {
          const loaded = await coalesceRequest(cacheKey, async () => {
            const res = await fetch('/api/admin/teammates', {
              headers: {
                Authorization: `Bearer ${token}`,
              },
            });
            if (!res.ok) return null;
            const json = await res.json();
            if (Array.isArray(json.teammates)) {
              setCachedValue(cacheKey, json.teammates);
              return json.teammates as TeammateItem[];
            }
            return null;
          });
          if (loaded) {
            if (!ignore) {
              setTeammates(loaded);
              setFetchError(null);
              setLoading(false);
            }
            return;
          }
        }

        // Fallback to direct supabase profiles query if API call fails
        const { data, error } = await supabase
          .from('profiles')
          .select('id, name, email, role')
          .eq('role', 'teammate')
          .order('name', { ascending: true });

        if (!ignore) {
          if (error) {
            setFetchError(error.message);
          } else {
            const rows = data || [];
            setCachedValue(cacheKey, rows);
            setTeammates(rows);
            setFetchError(null);
          }
          setLoading(false);
        }
      } catch (err: unknown) {
        if (!ignore) {
          const msg = err instanceof Error ? err.message : 'Failed to fetch teammates.';
          setFetchError(msg);
          setLoading(false);
        }
      }
    }

    loadTeammates();

    return () => {
      ignore = true;
    };
  }, [refreshKey]);

  // Load pending submissions count for shell notification badge
  useEffect(() => {
    async function loadPendingCount() {
      try {
        const { count } = await supabase
          .from('submissions')
          .select('*', { count: 'exact', head: true })
          .eq('status', 'pending');
        if (count !== null) setPendingCount(count);
      } catch {
        // ignore
      }
    }
    loadPendingCount();
  }, [refreshKey]);

  // Client-side search filtering
  const filteredTeammates = useMemo(() => {
    if (!searchQuery.trim()) return teammates;
    const q = searchQuery.toLowerCase().trim();
    return teammates.filter(
      (tm) =>
        (tm.name && tm.name.toLowerCase().includes(q)) ||
        (tm.email && tm.email.toLowerCase().includes(q))
    );
  }, [teammates, searchQuery]);

  // Toggle reveal password for a teammate in the list
  const toggleRevealPassword = (id: string) => {
    setRevealedPasswords((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Copy password to clipboard with temporary feedback
  const handleCopyPassword = async (id: string, pwd: string) => {
    try {
      await navigator.clipboard.writeText(pwd);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // ignore
    }
  };

  // Create teammate form submission
  const handleCreateTeammate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateSuccess(null);
    setCreateError(null);

    if (!email.trim() || !password.trim()) {
      setCreateError('Email and password are required.');
      return;
    }

    if (password.length < 6) {
      setCreateError('Password must be at least 6 characters.');
      return;
    }

    setCreating(true);

    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;

      if (!token) {
        setCreateError('Your session expired. Log in again.');
        return;
      }

      const res = await fetch('/api/admin/create-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          password,
        }),
      });

      const result = await res.json().catch(() => ({}));

      if (!res.ok) {
        const errorMsg = result?.error || 'Failed to create teammate account.';
        setCreateError(errorMsg);
        return;
      }

      setCreateSuccess(`Teammate "${name.trim() || email.trim()}" created successfully!`);
      setName('');
      setEmail('');
      setPassword('');
      setShowPassword(false);

      invalidateCachePrefixes(['team:', 'shared:users', 'admin:', 'reports:']);
      setRefreshKey((k) => k + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error creating teammate.';
      setCreateError(msg);
    } finally {
      setCreating(false);
    }
  };

  // Set / Change teammate password
  const handleSaveTeammatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordModalTeammate) return;

    if (!newTeammatePassword || newTeammatePassword.length < 6) {
      setPasswordModalError('Password must be at least 6 characters.');
      return;
    }

    setSavingPassword(true);
    setPasswordModalError(null);

    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;
      if (!token) {
        setPasswordModalError('Your session expired. Log in again.');
        return;
      }

      const res = await fetch('/api/admin/teammates', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          userId: passwordModalTeammate.id,
          password: newTeammatePassword,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPasswordModalError(data?.error || 'Failed to update password.');
        return;
      }

      const updatedId = passwordModalTeammate.id;
      setRevealedPasswords((prev) => ({ ...prev, [updatedId]: true }));
      setCreateSuccess(`Password for "${passwordModalTeammate.name || passwordModalTeammate.email}" updated successfully!`);
      setPasswordModalTeammate(null);
      invalidateCachePrefixes(['team:']);
      setRefreshKey((k) => k + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update password.';
      setPasswordModalError(msg);
    } finally {
      setSavingPassword(false);
    }
  };

  // Delete teammate submission
  const handleConfirmDelete = async () => {
    if (!teammateToDelete) return;

    setDeleting(true);
    setDeleteError(null);

    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;

      if (!token) {
        setDeleteError('Your session expired. Log in again.');
        return;
      }

      const res = await fetch('/api/admin/delete-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ userId: teammateToDelete.id }),
      });

      const result = await res.json().catch(() => ({}));

      if (!res.ok) {
        const errorMsg = result?.error || 'Failed to remove teammate.';
        setDeleteError(errorMsg);
        return;
      }

      setTeammateToDelete(null);
      invalidateCachePrefixes(['team:', 'shared:users', 'admin:', 'reports:', 'notifications:']);
      setRefreshKey((k) => k + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error removing teammate.';
      setDeleteError(msg);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <DashboardShell
      searchPlaceholder="Search teammates by name or email..."
      searchValue={searchQuery}
      onSearchChange={setSearchQuery}
      pendingCount={pendingCount}
    >
      <div className="space-y-8">
        {/* Create Teammate Form Card */}
        <Card stagger={1} className="space-y-6">
          <div className="border-b border-[var(--tt-border-subtle)] pb-4">
            <span className="text-[10px] tracking-[0.2em] font-medium text-[var(--tt-text-muted)] uppercase block mb-1">
              ACCOUNT PROVISIONING
            </span>
            <h2 className="font-serif text-2xl font-light text-[var(--tt-text)]">
              Add New Teammate
            </h2>
            <p className="text-xs text-[var(--tt-text-muted)] mt-1">
              Securely provisions an authenticated user and creates their profile.
            </p>
          </div>

          {createSuccess && (
            <Toast
              type="success"
              message={createSuccess}
              onDismiss={() => setCreateSuccess(null)}
            />
          )}
          {createError && <Toast type="error" message={createError} />}

          <form onSubmit={handleCreateTeammate} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="tm-name" className="block text-xs font-medium text-[var(--tt-text-muted)] mb-1.5">
                  Full Name
                </label>
                <input
                  id="tm-name"
                  type="text"
                  placeholder="e.g. Rahul Sharma"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3.5 py-2.5 text-xs text-[var(--tt-text)] placeholder-[var(--tt-text-muted)]/50 focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none transition-all"
                />
              </div>

              <div>
                <label htmlFor="tm-email" className="block text-xs font-medium text-[var(--tt-text-muted)] mb-1.5">
                  Email Address *
                </label>
                <input
                  id="tm-email"
                  type="email"
                  required
                  placeholder="rahul@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3.5 py-2.5 text-xs text-[var(--tt-text)] placeholder-[var(--tt-text-muted)]/50 focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none transition-all"
                />
              </div>

              <div>
                <label htmlFor="tm-password" className="block text-xs font-medium text-[var(--tt-text-muted)] mb-1.5">
                  Temporary Password *
                </label>
                <div className="relative">
                  <input
                    id="tm-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    placeholder="Min 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3.5 py-2.5 pr-10 text-xs text-[var(--tt-text)] placeholder-[var(--tt-text-muted)]/50 focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] focus:outline-none transition-colors cursor-pointer z-10"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    title={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? (
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="1.5"
                          d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88"
                        />
                      </svg>
                    ) : (
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="1.5"
                          d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z"
                        />
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="1.5"
                          d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                        />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-3">
              <Button
                type="submit"
                variant="primary"
                loading={creating}
              >
                Create Account
              </Button>
            </div>
          </form>
        </Card>

        {/* Teammates List Card */}
        <Card stagger={2} className="space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-[var(--tt-border-subtle)]">
            <div>
              <span className="text-[10px] tracking-[0.2em] font-medium text-[var(--tt-text-muted)] uppercase block mb-1">
                ROSTER
              </span>
              <h2 className="font-serif text-2xl font-light text-[var(--tt-text)]">
                Active Teammates ({teammates.length})
              </h2>
            </div>
          </div>

          {loading ? (
            <div className="space-y-3 py-4">
              <Skeleton className="h-12 w-full rounded-xl" />
              <Skeleton className="h-12 w-full rounded-xl" />
              <Skeleton className="h-12 w-full rounded-xl" />
            </div>
          ) : fetchError ? (
            <Toast type="error" message={fetchError} />
          ) : filteredTeammates.length === 0 ? (
            <EmptyState
              title={searchQuery ? 'No matching teammates' : 'No teammates found'}
              description={
                searchQuery
                  ? `No teammates matching "${searchQuery}".`
                  : 'Use the form above to add your first teammate to the system.'
              }
            />
          ) : (
            <>
              {/* Desktop Table with Thin Row Dividers */}
              <div className="hidden sm:block overflow-x-auto rounded-[14px] border border-[var(--tt-border-subtle)] bg-[var(--tt-bg)]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[var(--tt-surface)] border-b border-[var(--tt-border-subtle)] text-[11px] font-medium tracking-wide uppercase text-[var(--tt-text-muted)]">
                    <tr>
                      <th className="p-3.5 min-w-[180px]">Name</th>
                      <th className="p-3.5">Email Address</th>
                      <th className="p-3.5 min-w-[170px]">Password</th>
                      <th className="p-3.5 min-w-[90px]">Role</th>
                      <th className="p-3.5 text-right min-w-[90px]">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--tt-border-subtle)]">
                    {filteredTeammates.map((tm) => {
                      const initial = (tm.name || tm.email || '?').charAt(0).toUpperCase();
                      const isRevealed = !!revealedPasswords[tm.id];

                      return (
                        <tr key={tm.id} className="hover:bg-[var(--tt-surface)]/40 transition-colors">
                          <td className="p-3.5">
                            <div className="flex items-center gap-3">
                              <div className="w-8 h-8 rounded-full bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] flex items-center justify-center font-medium text-xs text-[var(--tt-text)]">
                                {initial}
                              </div>
                              <span className="font-medium text-[var(--tt-text)]">
                                {tm.name || <span className="italic text-[var(--tt-text-muted)]">No name set</span>}
                              </span>
                            </div>
                          </td>
                          <td className="p-3.5 font-mono text-[11px] text-[var(--tt-text-muted)]">
                            {tm.email || '—'}
                          </td>
                          <td className="p-3.5">
                            {tm.password ? (
                              <div className="inline-flex items-center gap-1.5 bg-[var(--tt-card)] border border-[var(--tt-border-subtle)] rounded-lg px-2.5 py-1">
                                <span className="font-mono text-xs text-[var(--tt-text)] tracking-wider select-all">
                                  {isRevealed ? tm.password : '••••••••'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => toggleRevealPassword(tm.id)}
                                  className="p-1 rounded text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] transition-colors cursor-pointer"
                                  aria-label={isRevealed ? 'Hide password' : 'Show password'}
                                  title={isRevealed ? 'Hide password' : 'Show password'}
                                >
                                  {isRevealed ? (
                                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
                                    </svg>
                                  ) : (
                                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                    </svg>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleCopyPassword(tm.id, tm.password!)}
                                  className="p-1 rounded text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] transition-colors cursor-pointer"
                                  aria-label="Copy password"
                                  title="Copy password"
                                >
                                  {copiedId === tm.id ? (
                                    <svg className="w-3.5 h-3.5 text-[var(--tt-green)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
                                    </svg>
                                  ) : (
                                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                                    </svg>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPasswordModalTeammate(tm);
                                    setNewTeammatePassword('');
                                    setShowNewPassword(false);
                                    setPasswordModalError(null);
                                  }}
                                  className="p-1 rounded text-[var(--tt-text-muted)] hover:text-[var(--tt-accent)] transition-colors cursor-pointer"
                                  title="Change password"
                                  aria-label="Change password"
                                >
                                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                                  </svg>
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setPasswordModalTeammate(tm);
                                  setNewTeammatePassword('');
                                  setShowNewPassword(false);
                                  setPasswordModalError(null);
                                }}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium text-[var(--tt-accent-text)] bg-[#FF3B30]/10 hover:bg-[#FF3B30]/20 border border-[#FF3B30]/30 transition-all cursor-pointer"
                              >
                                <span>Set Password</span>
                              </button>
                            )}
                          </td>
                          <td className="p-3.5">
                            <Badge status="teammate" />
                          </td>
                          <td className="p-3.5 text-right">
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => setTeammateToDelete(tm)}
                            >
                              Remove
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked Cards */}
              <div className="sm:hidden space-y-3">
                {filteredTeammates.map((tm) => {
                  const initial = (tm.name || tm.email || '?').charAt(0).toUpperCase();
                  const isRevealed = !!revealedPasswords[tm.id];

                  return (
                    <div
                      key={tm.id}
                      className="p-4 rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] space-y-3 shadow-sm"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-full bg-[var(--tt-card)] border border-[var(--tt-border-subtle)] flex items-center justify-center font-medium text-xs text-[var(--tt-text)]">
                            {initial}
                          </div>
                          <span className="font-medium text-sm text-[var(--tt-text)]">
                            {tm.name || 'Unnamed teammate'}
                          </span>
                        </div>
                        <Badge status="teammate" />
                      </div>

                      <p className="font-mono text-xs text-[var(--tt-text-muted)] pl-10.5">{tm.email}</p>

                      {/* Mobile Password Row */}
                      <div className="flex items-center justify-between text-xs py-2 px-3 rounded-lg bg-[var(--tt-card)] border border-[var(--tt-border-subtle)]">
                        <span className="text-[11px] text-[var(--tt-text-muted)]">Password</span>
                        {tm.password ? (
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs text-[var(--tt-text)] tracking-wider select-all">
                              {isRevealed ? tm.password : '••••••••'}
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleRevealPassword(tm.id)}
                              className="p-1 text-[var(--tt-text-muted)] hover:text-[var(--tt-text)]"
                              aria-label={isRevealed ? 'Hide password' : 'Show password'}
                            >
                              {isRevealed ? (
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
                                </svg>
                              ) : (
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                </svg>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyPassword(tm.id, tm.password!)}
                              className="p-1 text-[var(--tt-text-muted)] hover:text-[var(--tt-text)]"
                              aria-label="Copy password"
                            >
                              {copiedId === tm.id ? (
                                <svg className="w-3.5 h-3.5 text-[var(--tt-green)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
                                </svg>
                              ) : (
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                                </svg>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPasswordModalTeammate(tm);
                                setNewTeammatePassword('');
                                setShowNewPassword(false);
                                setPasswordModalError(null);
                              }}
                              className="p-1 text-[var(--tt-text-muted)] hover:text-[var(--tt-accent)]"
                              aria-label="Change password"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                              </svg>
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setPasswordModalTeammate(tm);
                              setNewTeammatePassword('');
                              setShowNewPassword(false);
                              setPasswordModalError(null);
                            }}
                            className="text-[11px] font-medium text-[var(--tt-accent-text)] hover:underline cursor-pointer"
                          >
                            Set Password
                          </button>
                        )}
                      </div>

                      <div className="pt-2 flex justify-end border-t border-[var(--tt-border-subtle)]">
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => setTeammateToDelete(tm)}
                        >
                          Remove Teammate
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </Card>

        {/* Set / Change Password Modal */}
        <Modal
          isOpen={!!passwordModalTeammate}
          onClose={() => setPasswordModalTeammate(null)}
          eyebrow="CREDENTIAL UPDATE"
          title="Teammate Password"
          maxWidth="max-w-md"
        >
          {passwordModalTeammate && (
            <form onSubmit={handleSaveTeammatePassword} className="space-y-4">
              <p className="text-xs text-[var(--tt-text-muted)] leading-relaxed">
                Update or set a new password for <strong className="text-[var(--tt-text)] font-semibold">{passwordModalTeammate.name || passwordModalTeammate.email}</strong>. This updates their login access and stores the password securely for admin visibility.
              </p>

              {passwordModalError && <Toast type="error" message={passwordModalError} />}

              <div>
                <label htmlFor="modal-new-pwd" className="block text-xs font-medium text-[var(--tt-text-muted)] mb-1.5">
                  New Password *
                </label>
                <div className="relative">
                  <input
                    id="modal-new-pwd"
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    placeholder="Min 6 characters"
                    value={newTeammatePassword}
                    onChange={(e) => setNewTeammatePassword(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3.5 py-2.5 pr-10 text-xs text-[var(--tt-text)] placeholder-[var(--tt-text-muted)]/50 focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] focus:outline-none transition-colors cursor-pointer z-10"
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    title={showNewPassword ? 'Hide password' : 'Show password'}
                  >
                    {showNewPassword ? (
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
                      </svg>
                    ) : (
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  onClick={() => setPasswordModalTeammate(null)}
                  disabled={savingPassword}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  type="submit"
                  loading={savingPassword}
                >
                  Save Password
                </Button>
              </div>
            </form>
          )}
        </Modal>

        {/* Delete Confirmation Modal */}
        <Modal
          isOpen={!!teammateToDelete}
          onClose={() => setTeammateToDelete(null)}
          eyebrow="CONFIRM REMOVAL"
          title="Remove Teammate"
          maxWidth="max-w-md"
        >
          {teammateToDelete && (
            <div className="space-y-4">
              <p className="text-xs text-[var(--tt-text-muted)] leading-relaxed">
                Are you sure you want to remove <strong className="text-[var(--tt-text)] font-semibold">{teammateToDelete.name || teammateToDelete.email}</strong>? This action permanently revokes their login access and deletes their profile.
              </p>

              <div className="p-3 rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] text-xs font-mono text-[var(--tt-text-muted)]">
                ID: {teammateToDelete.id}
              </div>

              {deleteError && <Toast type="error" message={deleteError} />}

              <div className="flex justify-end gap-3 pt-2">
                <Button
                  variant="secondary"
                  disabled={deleting}
                  onClick={() => setTeammateToDelete(null)}
                >
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  loading={deleting}
                  onClick={handleConfirmDelete}
                >
                  Delete Account
                </Button>
              </div>
            </div>
          )}
        </Modal>
      </div>
    </DashboardShell>
  );
}

export default function AdminTeamPage() {
  return (
    <AuthGuard allowedRoles={['admin']}>
      <TeamManagementContent />
    </AuthGuard>
  );
}
