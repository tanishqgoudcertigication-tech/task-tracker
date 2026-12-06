'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/auth-context';
import { Role } from '@/lib/supabase';

interface AuthGuardProps {
  children: React.ReactNode;
  allowedRoles?: Role[];
}

export function AuthGuard({ children, allowedRoles }: AuthGuardProps) {
  const { user, profile, loading, isPasswordRecovery } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;

    if (isPasswordRecovery) {
      router.replace('/reset-password');
      return;
    }

    // Logged-out users go to /login
    if (!user) {
      router.replace('/login');
      return;
    }

    // Role-based restrictions
    if (allowedRoles && allowedRoles.length > 0) {
      // If user has no profile or role is not allowed
      if (!profile || !allowedRoles.includes(profile.role)) {
        // Teammates can never open /admin -> redirect to /today
        if (profile?.role === 'teammate') {
          router.replace('/today');
        } else {
          router.replace('/login');
        }
      }
    }
  }, [user, profile, loading, isPasswordRecovery, allowedRoles, router]);

  // Show clean minimal loader while resolving auth or if unauthorized on protected pages
  if (loading || !user || isPasswordRecovery) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--tt-bg)] p-4">
        <div className="w-6 h-6 border-2 border-[var(--tt-border-subtle)] border-t-[var(--tt-accent)] rounded-full animate-spin" />
      </div>
    );
  }

  // If role restriction is present and role doesn't match yet, keep showing spinner during redirect
  if (allowedRoles && (!profile || !allowedRoles.includes(profile.role))) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--tt-bg)] p-4">
        <div className="w-6 h-6 border-2 border-[var(--tt-border-subtle)] border-t-[var(--tt-accent)] rounded-full animate-spin" />
      </div>
    );
  }

  return <>{children}</>;
}
