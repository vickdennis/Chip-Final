import React, { useState } from 'react';
import { ViewState } from '../App';
import { supabase } from '../supabaseClient';
import { ArrowRight, Check, Sparkles, Moon, Sun, ArrowLeft, Loader2, ExternalLink, Copy } from 'lucide-react';
import BrandLogo from '../components/BrandLogo';
import { toast } from '../components/Toast';
import { extractAuthErrorMessage, getInAppBrowserName } from '../utils/authError';
import { checkCurrentAccountDisabled, DISABLED_ACCOUNT_STORAGE_KEY, DISABLED_ACCOUNT_DEFAULT_MSG } from '../utils/accountStatus';
import { SeoHead } from '../components/seo/SeoHead';

interface LoginViewProps {
  onNavigate: (view: ViewState) => void;
  isDarkMode: boolean;
  toggleDarkMode: () => void;
}

export default function LoginView({ onNavigate, isDarkMode, toggleDarkMode }: LoginViewProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const inAppBrowser = React.useMemo(() => getInAppBrowserName(), []);

  // Check URL hash, search params, and preserved OAuth errors on mount
  React.useEffect(() => {
    try {
      const hash = window.location.hash.startsWith('#') ? window.location.hash.substring(1) : window.location.hash;
      const search = window.location.search.startsWith('?') ? window.location.search.substring(1) : window.location.search;
      const hashParams = new URLSearchParams(hash);
      const searchParams = new URLSearchParams(search);
      let errDesc =
        hashParams.get('error_description') ||
        hashParams.get('error') ||
        searchParams.get('error_description') ||
        searchParams.get('error');

      if (!errDesc) {
        try {
          const savedErr = window.sessionStorage.getItem('chipng_oauth_error');
          if (savedErr) {
            errDesc = savedErr;
            window.sessionStorage.removeItem('chipng_oauth_error');
          }
        } catch (_e) {}
      } else {
        try {
          window.sessionStorage.removeItem('chipng_oauth_error');
        } catch (_e) {}
      }

      if (errDesc) {
        const decoded = decodeURIComponent(errDesc.replace(/\+/g, ' '));
        setErrorMsg(extractAuthErrorMessage(decoded, 'oauth'));
        window.history.replaceState({}, '', window.location.pathname);
      } else {
        try {
          const disabledNotice = window.sessionStorage.getItem(DISABLED_ACCOUNT_STORAGE_KEY);
          if (disabledNotice) {
            setErrorMsg(disabledNotice);
            window.sessionStorage.removeItem(DISABLED_ACCOUNT_STORAGE_KEY);
          }
        } catch (_e) {}
      }
    } catch (e) {
      // Ignore URL parsing errors
    }
  }, []);

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      if (mode === 'signup') {
        const cleanEmail = email.trim().toLowerCase();
        const cleanFullName = fullName.trim();
        const initialUsername = cleanEmail.split('@')[0].replace(/[^a-z0-9_.-]/g, '').toLowerCase() || `user${Math.floor(Math.random() * 1000)}`;

        if (password.length < 6) {
          throw new Error('Password must be at least 6 characters long.');
        }

        let { error, data } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: { full_name: cleanFullName },
          },
        });

        // If @supabase/auth-js swallowed an HTTP 500 (e.g. AuthRetryableFetchError with "{}"),
        // call our backend /api/auth/signup endpoint which decodes GoTrue's real error and
        // completes registration via server-side provisioning if available.
        if (error && (error.name === 'AuthRetryableFetchError' || Number((error as any).status) >= 500 || !error.message || error.message.trim() === '{}')) {
          try {
            const fallbackRes = await fetch('/api/auth/signup', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                email: cleanEmail,
                password,
                full_name: cleanFullName,
                username: initialUsername
              })
            });
            const fallbackData = await fallbackRes.json().catch(() => null);
            if (fallbackRes.ok && fallbackData?.success) {
              error = null as any;
              data = { user: fallbackData.user || null, session: fallbackData.session || null } as any;
              if (fallbackData.session?.access_token && fallbackData.session?.refresh_token) {
                await supabase.auth.setSession({
                  access_token: fallbackData.session.access_token,
                  refresh_token: fallbackData.session.refresh_token
                }).catch(() => {});
              }
            } else if (fallbackData?.error) {
              throw {
                message: fallbackData.error,
                error_code: fallbackData.code,
                status: fallbackRes.status
              };
            }
          } catch (fbErr: any) {
            if (fbErr && fbErr.message) {
              throw fbErr;
            }
          }
        }

        if (error) throw error;

        // Persist profile row immediately
        if (data?.user?.id) {
          try {
            await supabase.from('profiles').upsert({
              id: data.user.id,
              full_name: cleanFullName || initialUsername,
              contact_email: cleanEmail,
              email: cleanEmail,
              username: initialUsername,
              theme: 'default'
            }, { onConflict: 'id' });
          } catch (_e) {}
        }

        if (data?.session) {
          toast.success(`Welcome to CHIP NG, ${cleanFullName || 'Executive'}!`);
          onNavigate('user-dashboard');
        } else {
          // If session wasn't returned directly, attempt instant sign in
          try {
            const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
              email: cleanEmail,
              password,
            });
            if (!signInErr && signInData?.session) {
              toast.success(`Welcome to CHIP NG, ${cleanFullName || 'Executive'}!`);
              onNavigate('user-dashboard');
              return;
            }
          } catch (_e) {}

          setSuccessMsg('Account created! Please check your inbox to verify your email, or sign in.');
          toast.success('Account created successfully!');
        }
      } else {
        const { data: signInData, error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;

        const statusCheck = await checkCurrentAccountDisabled(signInData?.session?.access_token);
        if (statusCheck.disabled) {
          await supabase.auth.signOut().catch(() => {});
          const msg = statusCheck.reason
            ? `Your account has been disabled by an administrator (${statusCheck.reason}). Please contact support@chipng.com if you believe this is a mistake.`
            : DISABLED_ACCOUNT_DEFAULT_MSG;
          throw new Error(msg);
        }

        onNavigate('user-dashboard');
      }
    } catch (err: any) {
      console.error('Authentication error:', err);
      const msg = extractAuthErrorMessage(err, mode);
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    if (inAppBrowser) {
      const browserWarn = `Google blocks sign-in inside ${inAppBrowser}'s built-in browser. Tap "Copy" above and open this link in Chrome or Safari to continue with Google.`;
      setErrorMsg(browserWarn);
      toast.error(browserWarn);
      return;
    }
    setLoading(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/dashboard`,
          queryParams: {
            access_type: 'offline',
            prompt: 'select_account',
          },
        },
      });
      if (error) throw error;
      if (data?.url && typeof window !== 'undefined') {
        window.location.assign(data.url);
      }
    } catch (err: any) {
      console.error('Google login error:', err);
      const msg = extractAuthErrorMessage(err, 'oauth');
      setErrorMsg(msg);
      toast.error(msg);
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email || !email.includes('@')) {
      setErrorMsg('Please enter your valid email address in the field below first.');
      toast.error('Please enter your email address first.');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/dashboard?reset=true`,
      });
      if (error) throw error;
      setSuccessMsg(`Password reset instructions sent to ${email.trim()}. Please check your inbox.`);
      toast.success('Password reset link sent to your email.');
    } catch (err: any) {
      console.error('Password reset error:', err);
      const msg = extractAuthErrorMessage(err, 'reset');
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#0A0B0E] text-neutral-900 dark:text-white flex flex-col justify-between selection:bg-[#16a34a] selection:text-neutral-950 transition-colors">
      <SeoHead
        title="Sign In or Create Account | CHIP NG"
        description="Sign in to manage your CHIP NG digital business card, links, leads, and NFC hardware."
        canonicalPath="/login"
        noindex={true}
      />
      
      {/* Top Bar */}
      <header className="px-6 sm:px-8 py-6 flex items-center justify-between">
        <button
          onClick={() => onNavigate('landing')}
          className="flex items-center group focus:outline-none cursor-pointer"
        >
          <BrandLogo size="md" />
        </button>

        <div className="flex items-center gap-3">
          <button
            onClick={toggleDarkMode}
            className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/60 dark:hover:bg-neutral-800 transition-colors"
            aria-label="Toggle theme"
          >
            {isDarkMode ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4 text-neutral-700" />}
          </button>
          <button
            onClick={() => onNavigate('landing')}
            className="text-xs font-semibold text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white transition-colors flex items-center gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to home
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex items-center justify-center p-6 sm:p-8">
        <div className="w-full max-w-md bg-white dark:bg-[#12141B] rounded-3xl p-8 sm:p-10 border border-neutral-200/80 dark:border-neutral-800 shadow-xl transition-all">
          
          {/* Header & Mode Switcher */}
          <div className="text-center space-y-2 mb-8">
            <div className="flex justify-center mb-3">
              <BrandLogo size="lg" iconOnly />
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-950 dark:text-white">
              {mode === 'login' ? 'Welcome back' : 'Create your account'}
            </h1>
            <p className="text-xs sm:text-sm text-neutral-500 dark:text-neutral-400">
              {mode === 'login'
                ? 'Sign in to access your financial forecast & NFC profile'
                : 'Join over 25,000 founders and solopreneurs on CHIPNG'}
            </p>

            <div className="pt-4 flex justify-center">
              <div className="inline-flex p-1 bg-neutral-100 dark:bg-neutral-800 rounded-full">
                <button
                  type="button"
                  onClick={() => { setMode('login'); setErrorMsg(''); setSuccessMsg(''); }}
                  className={`px-5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                    mode === 'login'
                      ? 'bg-white dark:bg-neutral-700 text-neutral-950 dark:text-white shadow-xs'
                      : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => { setMode('signup'); setErrorMsg(''); setSuccessMsg(''); }}
                  className={`px-5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                    mode === 'signup'
                      ? 'bg-white dark:bg-neutral-700 text-neutral-950 dark:text-white shadow-xs'
                      : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                  }`}
                >
                  Register
                </button>
              </div>
            </div>
          </div>

          {/* Feedback messages */}
          {errorMsg && (
            <div className="mb-6 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 text-xs font-medium leading-relaxed">
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div className="mb-6 p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-emerald-600 dark:text-emerald-400 text-xs font-medium leading-relaxed">
              {successMsg}
            </div>
          )}

          {inAppBrowser && (
            <div className="mb-5 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200 text-[11px] flex items-center justify-between gap-2">
              <span className="leading-snug">
                Opened in <strong>{inAppBrowser}</strong>. For fastest Google Sign-In, open in Chrome/Safari.
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(window.location.href).then(() => {
                    setCopiedUrl(true);
                    toast.success('Link copied! Paste in Chrome or Safari.');
                    setTimeout(() => setCopiedUrl(false), 2500);
                  }).catch(() => {});
                }}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-200/80 dark:bg-amber-800/60 text-amber-950 dark:text-amber-100 font-bold cursor-pointer"
              >
                {copiedUrl ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedUrl ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          )}

          {/* Google Sign In */}
          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={loading}
            className="w-full flex items-center justify-center gap-3 py-3 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800/60 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs font-bold text-neutral-800 dark:text-neutral-200 transition-colors mb-6 cursor-pointer"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
              />
            </svg>
            <span>Continue with Google</span>
          </button>

          {/* Divider */}
          <div className="relative flex py-2 items-center mb-6">
            <div className="flex-grow border-t border-neutral-200 dark:border-neutral-800"></div>
            <span className="flex-shrink mx-4 text-[11px] font-semibold text-neutral-400 uppercase tracking-wider">
              Or with email
            </span>
            <div className="flex-grow border-t border-neutral-200 dark:border-neutral-800"></div>
          </div>

          {/* Auth Form */}
          <form onSubmit={handleAuth} className="space-y-4">
            {mode === 'signup' && (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="Amara Vance"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#181B24] text-neutral-900 dark:text-white border border-neutral-200 dark:border-neutral-700 text-sm focus:outline-none focus:border-neutral-950 dark:focus:border-white transition-colors"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Work Email
              </label>
              <input
                type="email"
                required
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#181B24] text-neutral-900 dark:text-white border border-neutral-200 dark:border-neutral-700 text-sm focus:outline-none focus:border-neutral-950 dark:focus:border-white transition-colors"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Password
                </label>
                {mode === 'login' && (
                  <button
                    type="button"
                    onClick={handleForgotPassword}
                    disabled={loading}
                    className="text-[11px] font-medium text-neutral-500 hover:text-neutral-950 dark:hover:text-white transition-colors cursor-pointer"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                type="password"
                required
                minLength={mode === 'signup' ? 6 : undefined}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#181B24] text-neutral-900 dark:text-white border border-neutral-200 dark:border-neutral-700 text-sm focus:outline-none focus:border-neutral-950 dark:focus:border-white transition-colors"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full mt-2 group flex items-center justify-center gap-2 py-3 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-neutral-950 font-bold text-sm hover:opacity-90 active:scale-98 transition-all cursor-pointer shadow-md disabled:opacity-50"
            >
              <span>{loading ? 'Authenticating...' : mode === 'login' ? 'Sign In' : 'Create Account'}</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </button>
          </form>

          {/* Legal disclaimer */}
          <div className="mt-6 text-center text-[11px] text-neutral-400">
            By continuing, you agree to CHIPNG's{' '}
            <button
              onClick={() => onNavigate('terms-of-service')}
              className="underline hover:text-neutral-950 dark:hover:text-white"
            >
              Terms of Service
            </button>{' '}
            and{' '}
            <button
              onClick={() => onNavigate('privacy-policy')}
              className="underline hover:text-neutral-950 dark:hover:text-white"
            >
              Privacy Policy
            </button>.
          </div>

        </div>
      </main>

      <footer className="py-6 text-center text-xs text-neutral-400">
        © {new Date().getFullYear()} CHIPNG Inc. High-security SSL 256-bit encryption.
      </footer>
    </div>
  );
}
