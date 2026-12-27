import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isDbConfigured, supabase } from '@/lib/supabase';

export type AppRole = 'STUDENT' | 'ADMIN';

export function homePathForRole(role?: string | null) {
  return role === 'ADMIN' ? '/admin' : '/dashboard';
}

export interface ProfileData {
  id: string;
  email: string | null;
  full_name: string | null;
  role: AppRole;
  birth_year: number | null;
  guardian_email: string | null;
  guardian_consent_at: string | null;
  guardian_declined_at: string | null;
  consent_version: string | null;
  entry_source: string | null;
  referral_code: string | null;
  avatar_url: string | null;
  status: string | null;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: ProfileData | null;
  profileError: boolean;
  loading: boolean;
  needsOnboarding: boolean;
  mfaPending: boolean;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshMfaStatus: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const PROFILE_SELECT_PREFERRED =
  'id, email, full_name, role, birth_year, guardian_email, guardian_consent_at, guardian_declined_at, consent_version, entry_source, referral_code, avatar_url, status';
const PROFILE_SELECT_WITH_STATUS =
  'id, email, full_name, role, birth_year, guardian_email, guardian_consent_at, guardian_declined_at, consent_version, entry_source, referral_code, avatar_url, status';
const PROFILE_SELECT_LEGACY =
  'id, email, full_name, role, birth_year, guardian_email, guardian_consent_at, consent_version, entry_source, referral_code, avatar_url';

function isMissingProfileColumnError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = error.code || '';
  const message = error.message || '';
  return (
    code === '42703'
    || code === 'PGRST204'
    || /column .* does not exist/i.test(message)
    || /Could not find the '[^']+' column of 'profiles'/i.test(message)
  );
}

function asNullableString(value: unknown) {
  return typeof value === 'string' ? value : value == null ? null : String(value);
}

function normalizeProfile(row: Record<string, unknown>): ProfileData {
  const birthYear = row.birth_year;
  return {
    id: String(row.id),
    email: asNullableString(row.email),
    full_name: asNullableString(row.full_name),
    role: row.role === 'ADMIN' ? 'ADMIN' : 'STUDENT',
    birth_year: birthYear == null || birthYear === '' || Number.isNaN(Number(birthYear)) ? null : Number(birthYear),
    guardian_email: asNullableString(row.guardian_email),
    guardian_consent_at: asNullableString(row.guardian_consent_at),
    guardian_declined_at: asNullableString(row.guardian_declined_at),
    consent_version: asNullableString(row.consent_version),
    entry_source: asNullableString(row.entry_source),
    referral_code: asNullableString(row.referral_code),
    avatar_url: asNullableString(row.avatar_url),
    status: asNullableString(row.status),
  };
}

async function loadProfileRow(userId: string) {
  const selects = [PROFILE_SELECT_PREFERRED, PROFILE_SELECT_WITH_STATUS, PROFILE_SELECT_LEGACY];
  let lastError: { code?: string; message?: string } | null = null;

  for (const columns of selects) {
    const { data, error } = await supabase
      .from('profiles')
      .select(columns)
      .eq('id', userId)
      .maybeSingle();

    if (!error) {
      return { data: data as Record<string, unknown> | null, error: null };
    }

    lastError = error;
    if (!isMissingProfileColumnError(error)) {
      return { data: null, error };
    }
  }

  return { data: null, error: lastError };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [profileError, setProfileError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [mfaPending, setMfaPending] = useState(false);

  const refreshMfaStatus = async () => {
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    setMfaPending(data?.currentLevel === 'aal1' && data?.nextLevel === 'aal2');
  };

  const fetchProfile = async (userId: string) => {
    const { data, error } = await loadProfileRow(userId);

    if (error || !data) {
      console.error('Failed to load profile:', error?.message || 'Profile row missing');
      setProfile(null);
      setProfileError(true);
      return;
    }
    setProfileError(false);
    setProfile(normalizeProfile(data));
  };

  const refreshProfile = async () => {
    if (session?.user?.id) {
      await fetchProfile(session.user.id);
    }
  };

  useEffect(() => {
    let mounted = true;

    if (!isDbConfigured) {
      setLoading(false);
      return () => {
        mounted = false;
      };
    }

    const stopWaiting = window.setTimeout(() => {
      if (mounted) setLoading(false);
    }, 8000);

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      if (data.session?.user?.id) {
        void supabase.rpc('touch_last_active');
        Promise.all([fetchProfile(data.session.user.id), refreshMfaStatus()]).finally(() => {
          if (mounted) setLoading(false);
        });
      } else {
        setLoading(false);
      }
    }).catch(() => {
      if (mounted) setLoading(false);
    }).finally(() => {
      window.clearTimeout(stopWaiting);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      if (newSession?.user?.id) {
        (async () => {
          void supabase.rpc('touch_last_active');
          await fetchProfile(newSession.user.id);
          await refreshMfaStatus();
          setLoading(false);
        })();
      } else {
        setProfile(null);
        setProfileError(false);
        setMfaPending(false);
        setLoading(false);
      }
    });

    return () => {
      mounted = false;
      window.clearTimeout(stopWaiting);
      listener.subscription.unsubscribe();
    };
  }, []);

  const signOut = async () => {
    await supabase.auth.signOut();
    setProfile(null);
    setProfileError(false);
    setMfaPending(false);
    setSession(null);
  };

  const needsOnboarding = !!session?.user && !!profile && profile.role !== 'ADMIN' && profile.birth_year === null;

  return (
    <AuthContext.Provider value={{ session, user: session?.user ?? null, profile, profileError, loading, needsOnboarding, mfaPending, signOut, refreshProfile, refreshMfaStatus }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
