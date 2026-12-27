import { isDbConfigured } from '@/lib/supabase';

export interface AuthProviderSettings {
  googleEnabled: boolean;
  mailerAutoconfirm: boolean;
  loaded: boolean;
}

const FALLBACK: AuthProviderSettings = {
  googleEnabled: false,
  mailerAutoconfirm: false,
  loaded: false,
};

let cached: AuthProviderSettings | null = null;
let inflight: Promise<AuthProviderSettings> | null = null;

export async function fetchAuthProviderSettings(): Promise<AuthProviderSettings> {
  if (cached) return cached;
  if (inflight) return inflight;
  inflight = (async () => {
    const url = import.meta.env.VITE_SUPABASE_URL || '';
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
    if (!isDbConfigured || !url || !key) {
      cached = { ...FALLBACK, loaded: true };
      return cached;
    }
    try {
      const response = await fetch(`${url.replace(/\/$/, '')}/auth/v1/settings`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
      });
      if (!response.ok) {
        cached = { ...FALLBACK, loaded: true };
        return cached;
      }
      const payload = await response.json() as {
        external?: { google?: boolean };
        mailer_autoconfirm?: boolean;
      };
      cached = {
        googleEnabled: payload.external?.google === true,
        mailerAutoconfirm: payload.mailer_autoconfirm === true,
        loaded: true,
      };
      return cached;
    } catch {
      cached = { ...FALLBACK, loaded: true };
      return cached;
    }
  })();
  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}
