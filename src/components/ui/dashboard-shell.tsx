'use client';

import React, { ReactNode, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/context/auth-context';
import { useSettings } from '@/context/settings-context';
import { NotificationBellDropdown } from '@/components/ui/notifications-dropdown';
import { QuickChatHeaderButton, QuickChatDrawer } from '@/components/ui/quick-chat-widget';
import { ThemeSelector, ThemeToggle } from '@/components/ui/theme-toggle';
import { SecuredLine } from '@/components/ui/secured-line';
import { DesktopSettingsSection } from '@/components/desktop/desktop-settings-section';
import { SecurityMenuButton } from '@/components/security/mfa-settings-modal';
import { ProfileOnboardingCard } from '@/components/settings/profile-onboarding-card';

interface DashboardShellProps {
  children: ReactNode;
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  pendingCount?: number;
  onNotificationClick?: () => void;
}

const ADMIN_NAV = [
  { label: 'Dashboard', href: '/admin' },
  { label: 'Tasks', href: '/admin/tasks' },
  { label: 'Progress', href: '/progress' },
  { label: 'Team', href: '/admin/team' },
  { label: 'Chat', href: '/chat' },
  { label: 'Reports', href: '/admin/reports' },
];

const TEAMMATE_NAV = [
  { label: 'Today', href: '/today' },
  { label: 'Assign', href: '/assign' },
  { label: 'Progress', href: '/progress' },
  { label: 'Chat', href: '/chat' },
  { label: 'Calendar', href: '/calendar' },
];

export function DashboardShell({
  children,
  searchPlaceholder = 'Search...',
  searchValue,
  onSearchChange,
  pendingCount = 0,
  onNotificationClick,
}: DashboardShellProps) {
  void pendingCount;
  void onNotificationClick;
  const pathname = usePathname();
  const { profile, user, signOut } = useAuth();
  const { avatarUrl } = useSettings();
  const [loggingOut, setLoggingOut] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);

  const isAdmin = profile?.role === 'admin';
  const navItems = isAdmin ? ADMIN_NAV : TEAMMATE_NAV;

  const displayName = profile?.name || profile?.email || user?.email || 'User';
  const initial = displayName.charAt(0).toUpperCase();

  const handleLogout = async () => {
    setLoggingOut(true);
    await signOut();
  };

  return (
    <div className="min-h-screen bg-[var(--tt-bg)] bg-[radial-gradient(ellipse_90%_50%_at_50%_-15%,var(--tt-bg-glow),var(--tt-bg))] text-[var(--tt-text)] flex flex-col p-3 sm:p-5 lg:p-7 selection:bg-[#FF3B30]/30 selection:text-[var(--tt-text-strong)] transition-colors duration-200">
      {/* Top bar inside a sleek rounded container */}
      <header className="w-full max-w-7xl mx-auto bg-[var(--tt-card)] border border-[var(--tt-border-subtle)] rounded-2xl sm:rounded-full px-4 sm:px-6 py-2.5 shadow-[var(--tt-shadow-card)] flex flex-col md:flex-row items-center justify-between gap-3 sticky top-3 sm:top-5 z-40 backdrop-blur-md">
        {/* Left: Logo mark with app name */}
        <div className="flex items-center justify-between w-full md:w-auto gap-4">
          <Link
            href={isAdmin ? '/admin' : '/today'}
            className="flex items-center gap-2.5 group"
          >
            <div className="w-8 h-8 rounded-full bg-[var(--tt-surface)] border border-[var(--tt-border)] flex items-center justify-center font-bold text-xs text-[var(--tt-text)] group-hover:border-[var(--tt-accent)] transition-colors relative">
              <span className="text-[var(--tt-accent)]">T</span>
              <span>T</span>
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] absolute -top-0.5 -right-0.5 shadow-[0_0_6px_var(--tt-accent)]" />
            </div>
            <span className="font-medium text-sm tracking-tight text-[var(--tt-text)] group-hover:text-[var(--tt-text-strong)] transition-colors">
              Task Tracker
            </span>
          </Link>

          {/* Mobile theme toggle, quick chat, bell & avatar on right of logo row */}
          <div className="flex items-center gap-2 md:hidden">
            <ThemeToggle />
            <QuickChatHeaderButton />
            <NotificationBellDropdown enableLiveMonitor={false} />
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="w-8 h-8 rounded-full bg-[var(--tt-surface)] border border-[var(--tt-border)] text-xs font-semibold text-[var(--tt-text)]"
            >
              {loggingOut ? '...' : initial}
            </button>
          </div>
        </div>

        {/* Center: Pill-shaped nav tabs */}
        <nav
          className="flex items-center gap-1.5 overflow-x-auto max-w-full no-scrollbar"
          aria-label="Dashboard Navigation"
        >
          {navItems.map((item) => {
            const isActive =
              item.href === '/admin'
                ? pathname === '/admin'
                : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-medium transition-all duration-150 whitespace-nowrap select-none ${
                  isActive
                    ? 'bg-[var(--tt-pill-active-bg)] text-[var(--tt-pill-active-text)] shadow-xs'
                    : 'text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] hover:bg-[var(--tt-surface)]'
                }`}
              >
                {isActive && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] shadow-[0_0_6px_var(--tt-accent)]" />
                )}
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Right: Rounded search input, theme toggle, notification bell, and circular avatar */}
        <div className="hidden md:flex items-center gap-3">
          {/* Search Input */}
          <div className="relative">
            <svg
              className="w-3.5 h-3.5 text-[var(--tt-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
              />
            </svg>
            <input
              type="text"
              placeholder={searchPlaceholder}
              value={searchValue || ''}
              onChange={(e) => onSearchChange?.(e.target.value)}
              className="bg-[var(--tt-surface)] border border-[var(--tt-border)] rounded-full pl-8 pr-3 py-1.5 text-xs text-[var(--tt-text)] placeholder-[var(--tt-text-muted)]/60 w-44 lg:w-56 focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none transition-all"
            />
          </div>

          {/* Theme Switcher Button */}
          <ThemeToggle />

          {/* Immediate Team & Direct Chat Button */}
          <QuickChatHeaderButton />

          {/* Notification Bell with red badge & dropdown */}
          <NotificationBellDropdown enableLiveMonitor />

          {/* Circular avatar menu with theme selector & logout */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowUserMenu(!showUserMenu)}
              aria-label="Open user menu"
              className="flex items-center gap-2 pl-1 pr-2.5 py-1 rounded-full bg-[var(--tt-surface)] border border-[var(--tt-border)] hover:border-[var(--tt-border-hover)] transition-all cursor-pointer"
            >
              <div className="w-6 h-6 rounded-full bg-[var(--tt-card)] border border-[var(--tt-border)] flex items-center justify-center text-[10px] font-bold text-[var(--tt-text)] overflow-hidden">
                {avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={avatarUrl} alt={displayName} className="w-full h-full object-cover" />
                ) : (
                  initial
                )}
              </div>
              <span className="text-xs font-medium text-[var(--tt-text)] max-w-[100px] truncate">
                {displayName}
              </span>
            </button>

            {/* Dropdown Menu */}
            {showUserMenu && (
              <div className="absolute right-0 mt-2 w-56 bg-[var(--tt-card)] border border-[var(--tt-border)] rounded-xl shadow-[var(--tt-shadow-modal)] p-2 z-50 animate-in fade-in zoom-in-95">
                <div className="px-3 py-2 border-b border-[var(--tt-border-subtle)] mb-1">
                  <p className="text-xs font-semibold text-[var(--tt-text)] truncate">{displayName}</p>
                  <p className="text-[10px] text-[var(--tt-text-muted)] capitalize">{profile?.role || 'User'}</p>
                </div>
                <ThemeSelector />
                <DesktopSettingsSection />
                <div className="px-1 py-1 border-b border-[var(--tt-border-subtle)] mb-1 space-y-0.5">
                  <Link
                    href="/settings"
                    onClick={() => setShowUserMenu(false)}
                    className="w-full text-left px-3 py-1.5 text-xs text-[var(--tt-text)] hover:bg-[var(--tt-surface)] rounded-lg flex items-center justify-between transition-colors"
                  >
                    <span>Profile &amp; Settings</span>
                    <svg className="w-3.5 h-3.5 text-[var(--tt-text-muted)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                  </Link>
                  <SecurityMenuButton />
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={loggingOut}
                  className="w-full text-left px-3 py-1.5 text-xs text-[var(--tt-accent)] hover:bg-[#FF3B30]/10 rounded-lg flex items-center justify-between transition-colors cursor-pointer"
                >
                  <span>{loggingOut ? 'Signing out...' : 'Log out'}</span>
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l3 3m0 0l-3 3m3-3H3" />
                  </svg>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Single shared Quick Chat Drawer for both mobile & desktop */}
      <QuickChatDrawer />

      {/* 12-Column Content Layout (stacks to 1 column on mobile) */}
      <div className={`w-full max-w-7xl mx-auto flex-1 mt-6 ${!isAdmin ? 'pb-20 sm:pb-0' : ''}`}>
        {pathname !== '/settings' && <ProfileOnboardingCard />}
        {children}
      </div>

      {/* Subtle Secured Footer Line */}
      <footer className={`w-full max-w-7xl mx-auto mt-8 pt-4 border-t border-[var(--tt-border-subtle)] ${!isAdmin ? 'pb-20 sm:pb-0' : ''}`}>
        <SecuredLine label="Task Tracker · Secured HTTPS & Private Workspace Access" />
      </footer>

      {/* Teammates Mobile Frosted Bottom Nav */}
      {!isAdmin && (
        <nav
          aria-label="Mobile Navigation"
          className="sm:hidden fixed bottom-0 left-0 right-0 z-40 bg-[var(--tt-nav-frost)] backdrop-blur-md border-t border-[var(--tt-border-subtle)] px-6 py-2.5 flex items-center justify-around shadow-2xl"
        >
          <Link
            href="/today"
            className={`flex flex-col items-center gap-1 min-w-[56px] py-1 transition-colors ${
              pathname === '/today' ? 'text-[var(--tt-text-strong)] font-semibold' : 'text-[var(--tt-text-muted)]'
            }`}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span className="text-[11px] flex items-center gap-1">
              Today
              {pathname === '/today' && (
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] shadow-[0_0_6px_var(--tt-accent)]" />
              )}
            </span>
          </Link>

          <Link
            href="/assign"
            className={`flex flex-col items-center gap-1 min-w-[56px] py-1 transition-colors ${
              pathname === '/assign' ? 'text-[var(--tt-text-strong)] font-semibold' : 'text-[var(--tt-text-muted)]'
            }`}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            <span className="text-[11px] flex items-center gap-1">
              Assign
              {pathname === '/assign' && (
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] shadow-[0_0_6px_var(--tt-accent)]" />
              )}
            </span>
          </Link>

          <Link
            href="/progress"
            className={`flex flex-col items-center gap-1 min-w-[56px] py-1 transition-colors ${
              pathname === '/progress' ? 'text-[var(--tt-text-strong)] font-semibold' : 'text-[var(--tt-text-muted)]'
            }`}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
            </svg>
            <span className="text-[11px] flex items-center gap-1">
              Progress
              {pathname === '/progress' && (
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] shadow-[0_0_6px_var(--tt-accent)]" />
              )}
            </span>
          </Link>

          <Link
            href="/calendar"
            className={`flex flex-col items-center gap-1 min-w-[56px] py-1 transition-colors ${
              pathname === '/calendar' ? 'text-[var(--tt-text-strong)] font-semibold' : 'text-[var(--tt-text-muted)]'
            }`}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            <span className="text-[11px] flex items-center gap-1">
              Calendar
              {pathname === '/calendar' && (
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] shadow-[0_0_6px_var(--tt-accent)]" />
              )}
            </span>
          </Link>

          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="flex flex-col items-center gap-1 min-w-[56px] py-1 text-[var(--tt-text-muted)] hover:text-[var(--tt-accent)]"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l3 3m0 0l-3 3m3-3H3" />
            </svg>
            <span className="text-[11px]">{loggingOut ? '...' : 'Log out'}</span>
          </button>
        </nav>
      )}
    </div>
  );
}
