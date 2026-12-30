import { supabase } from '../supabaseClient';

export const DISABLED_ACCOUNT_STORAGE_KEY = 'chipng_account_disabled_notice';
export const DISABLED_PROFILE_MARKER = '__chipng_account_disabled__';
export const DISABLED_ACCOUNT_DEFAULT_MSG =
  'Your account has been disabled by an administrator. Please contact support@chipng.com if you believe this is a mistake.';

export function hasDisabledMarker(unlockedThemes: unknown): boolean {
  return Array.isArray(unlockedThemes) && unlockedThemes.includes(DISABLED_PROFILE_MARKER);
}

export function withDisabledMarker(unlockedThemes: unknown): string[] {
  const list = Array.isArray(unlockedThemes)
    ? unlockedThemes.filter((t): t is string => typeof t === 'string' && t !== DISABLED_PROFILE_MARKER)
    : [];
  return [...list, DISABLED_PROFILE_MARKER];
}

export function withoutDisabledMarker(unlockedThemes: unknown): string[] {
  return Array.isArray(unlockedThemes)
    ? unlockedThemes.filter((t): t is string => typeof t === 'string' && t !== DISABLED_PROFILE_MARKER)
    : [];
}

export interface AccountDisabledCheck {
  disabled: boolean;
  reason?: string | null;
}

export async function checkCurrentAccountDisabled(
  accessToken?: string | null
): Promise<AccountDisabledCheck> {
  try {
    let token = accessToken || '';
    if (!token) {
      const { data } = await supabase.auth.getSession();
      token = data?.session?.access_token || '';
    }
    if (!token) return { disabled: false };

    const res = await fetch('/api/auth/account-status', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return { disabled: false };
    const data = await res.json().catch(() => null);
    if (data && data.disabled === true) {
      return {
        disabled: true,
        reason: typeof data.reason === 'string' && data.reason.trim() ? data.reason.trim() : null,
      };
    }
    return { disabled: false };
  } catch {
    return { disabled: false };
  }
}

export function saveDisabledAccountNotice(reason?: string | null): string {
  const msg = reason && reason.trim()
    ? `Your account has been disabled by an administrator (${reason.trim()}). Please contact support@chipng.com if you believe this is a mistake.`
    : DISABLED_ACCOUNT_DEFAULT_MSG;
  try {
    window.sessionStorage.setItem(DISABLED_ACCOUNT_STORAGE_KEY, msg);
  } catch {
    // Ignore storage unavailability
  }
  return msg;
}
