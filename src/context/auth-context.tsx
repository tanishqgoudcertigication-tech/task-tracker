'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { User } from '@supabase/supabase-js';
import {
  supabase,
  fetchProfileByUserId,
  getCurrentProfile,
  isTransientNetworkError,
  Profile,
} from '@/lib/supabase';
import { clearClientCache } from '@/lib/client-cache';
import { clearOfflineTodaySnapshots } from '@/lib/offline-cache';
import { useRouter } from 'next/navigation';

interface AuthContextType {
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  isPasswordRecovery: boolean;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  clearPasswordRecovery: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function urlHasRecoveryParams(): boolean {
  if (typeof window === 'undefined') return false;
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const searchParams = new URLSearchParams(window.location.search);
  return (
    hashParams.get('type') === 'recovery' ||
    searchParams.get('type') === 'recovery'
  );
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const router = useRouter();
  const requestSeqRef = useRef(0);
  const activeUserIdRef = useRef<string | null>(null);

  const loadProfileForUser = useCallback(
    async (sessionUser: User, seq: number, isMountedCheck: () => boolean) => {
      try {
        const { profile: initialProfile, error: profileErr } =
          await fetchProfileByUserId(sessionUser.id);
        let currentProfile = initialProfile;
        // Retry once only on transient network failures during hard page reloads
        if (
          !currentProfile &&
          isTransientNetworkError(profileErr) &&
          isMountedCheck() &&
          requestSeqRef.current === seq
        ) {
          await new Promise((resolve) => setTimeout(resolve, 350));
          if (!isMountedCheck() || requestSeqRef.current !== seq) return;
          const retry = await fetchProfileByUserId(sessionUser.id);
          currentProfile = retry.profile;
        }
        if (!isMountedCheck() || requestSeqRef.current !== seq) return;
        setUser((prev) => (prev?.id === sessionUser.id ? prev : sessionUser));
        setProfile(currentProfile);
      } catch (err) {
        console.error('Error fetching auth/profile:', err);
        if (!isMountedCheck() || requestSeqRef.current !== seq) return;
        setUser((prev) => (prev?.id === sessionUser.id ? prev : sessionUser));
        setProfile(null);
      } finally {
        if (isMountedCheck() && requestSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    let isMounted = true;
    const isMountedCheck = () => isMounted;

    // Listen to Supabase auth events (fires INITIAL_SESSION on registration).
    // Keep the callback non-blocking so GoTrueClient releases locks promptly.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!isMounted) return;

      if (
        event === 'PASSWORD_RECOVERY' ||
        (event === 'INITIAL_SESSION' && urlHasRecoveryParams())
      ) {
        setIsPasswordRecovery(true);
        if (
          typeof window !== 'undefined' &&
          window.location.pathname !== '/reset-password'
        ) {
          router.replace(
            `/reset-password${window.location.search}${window.location.hash}`
          );
        }
      } else if (event === 'SIGNED_OUT') {
        activeUserIdRef.current = null;
        clearClientCache();
        clearOfflineTodaySnapshots();
        setIsPasswordRecovery(false);
      }

      const seq = ++requestSeqRef.current;

      if (!session?.user) {
        activeUserIdRef.current = null;
        clearClientCache();
        clearOfflineTodaySnapshots();
        setUser(null);
        setProfile(null);
        setLoading(false);
        return;
      }

      if (activeUserIdRef.current && activeUserIdRef.current !== session.user.id) {
        clearClientCache();
        clearOfflineTodaySnapshots();
      }
      activeUserIdRef.current = session.user.id;

      setUser(session.user);
      void Promise.resolve().then(() =>
        loadProfileForUser(session.user, seq, isMountedCheck)
      );
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [router, loadProfileForUser]);

  const signOut = useCallback(async () => {
    requestSeqRef.current += 1;
    activeUserIdRef.current = null;
    clearClientCache();
    clearOfflineTodaySnapshots();
    try {
      // Sign out locally first so stale/offline tokens never block relogin
      await supabase.auth.signOut({ scope: 'local' });
    } catch (err) {
      console.error('Sign out error:', err);
    } finally {
      setUser(null);
      setProfile(null);
      setIsPasswordRecovery(false);
      setLoading(false);
      router.replace('/login');
    }
  }, [router]);

  const refreshProfile = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    try {
      const { user: currentUser, profile: currentProfile } =
        await getCurrentProfile();
      if (requestSeqRef.current !== seq) return;
      setUser(currentUser);
      setProfile(currentProfile);
    } catch (err) {
      console.error('Error refreshing profile:', err);
      if (requestSeqRef.current !== seq) return;
      setUser(null);
      setProfile(null);
    } finally {
      if (requestSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, []);

  const clearPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
  }, []);

  const contextValue = useMemo<AuthContextType>(
    () => ({
      user,
      profile,
      loading,
      isPasswordRecovery,
      signOut,
      refreshProfile,
      clearPasswordRecovery,
    }),
    [user, profile, loading, isPasswordRecovery, signOut, refreshProfile, clearPasswordRecovery]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
