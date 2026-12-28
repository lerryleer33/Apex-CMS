import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { UserRole } from '../types';
import { ThemeToggle } from './ThemeToggle';

/** Shared editorial auth shell: form column + hairline-separated info column. */
const AuthShell: React.FC<{
  kicker: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer: React.ReactNode;
}> = ({ kicker, title, subtitle, children, footer }) => {
  const { setAuthScreen, demoUsersEnabled } = useAuth();

  return (<div className="min-h-screen bg-paper text-ink font-sans antialiased flex page-enter">
    {/* Left: form */}
    <div className="flex-1 flex flex-col px-5 sm:px-10 lg:px-16 py-8">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setAuthScreen('landing')}
          className="flex items-baseline gap-3 cursor-pointer w-fit"
        >
          <span className="font-serif text-2xl tracking-tight">Apex</span>
          <span className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft">CMS</span>
        </button>
        <ThemeToggle />
      </div>

      <div className="flex-1 flex items-center">
        <div className="w-full max-w-sm mx-auto py-12">
          <button
            type="button"
            onClick={() => setAuthScreen('landing')}
            className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-ink-soft hover:text-accent mb-10 cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back
          </button>

          <div className="font-mono text-[10px] uppercase tracking-[0.25em] text-accent mb-3">{kicker}</div>
          <h1 className="font-serif text-4xl sm:text-5xl tracking-tight leading-[1.02]">{title}</h1>
          <p className="mt-3 text-sm text-ink-soft leading-relaxed">{subtitle}</p>

          <div className="mt-10">{children}</div>

          <div className="mt-8 pt-6 border-t border-rule text-sm text-ink-soft">{footer}</div>
        </div>
      </div>

      <div className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft">
        Apex CMS — Headless Studio
      </div>
    </div>

    {/* Right: spec panel */}        <div className="hidden lg:flex w-[42%] border-l border-ink bg-paper flex-col justify-between p-12">
      <div className="font-mono text-[10px] uppercase tracking-[0.25em] text-ink-soft">
        {/* Not a fixed label: a deployment that seeds no demo accounts has no
                demo environment to advertise on its sign-in screen. */}
        {demoUsersEnabled ? 'Demo environment' : 'Roles & access'}
      </div>

      <div>
        <h2 className="font-serif text-4xl tracking-tight leading-[1.05]">
          One studio for your entire{' '}
          <em className="italic text-accent">content pipeline</em>.
        </h2>

        <div className="mt-10 border-t border-ink">
          {[
            ['01', 'Admin', 'Full schema, webhook & API control'],
            ['02', 'Editor', 'Author, publish & optimize content'],
            ['03', 'Viewer', 'Read-only audit & preview access']
          ].map(([no, role, desc]) => (
            <div key={no} className="grid grid-cols-[2rem_6rem_1fr] gap-4 py-4 border-b border-rule items-baseline">
              <span className="font-mono text-[10px] text-accent">{no}</span>
              <span className="font-serif text-lg tracking-tight">{role}</span>
              <span className="text-[12px] text-ink-soft">{desc}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-soft leading-relaxed">
        {demoUsersEnabled ? (
          <>
            Demo accounts accept any password.
            <br />
            Register to create a custom profile.
          </>
        ) : (
          <>
            Akun dibuat lewat register.
            <br />
            Role awal adalah Viewer sampai Admin menaikkannya.
          </>
        )}
      </div>
    </div>
  </div>
  );
};

const inputClasses =
  'w-full bg-transparent border-0 border-b border-ink px-0 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent transition-colors rounded-none';

const FormError: React.FC<{ message: string }> = ({ message }) => (
  <div className="border border-accent bg-accent/5 text-accent text-xs font-mono px-3 py-2.5">
    {message}
  </div>
);

const FormSuccess: React.FC<{ message: string }> = ({ message }) => (
  <div className="border border-ink bg-ink text-paper text-xs font-mono px-3 py-2.5">
    {message}
  </div>
);

export const LoginPage: React.FC = () => {
  const { login, resendVerification, setAuthScreen, isAuthenticated, demoUsersEnabled } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [needsVerification, setNeedsVerification] = useState(false);
  const [needsMfa, setNeedsMfa] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setNeedsVerification(false);
    setLoading(true);
    const result = await login(email, password, totpCode || undefined);
    setLoading(false);
    if (!result.success) {
      setError(result.message);
      setNeedsVerification(result.code === 'email_not_verified');
      setNeedsMfa(result.code === 'mfa_required' || result.code === 'mfa_invalid');
    } else {
      setSuccess(result.message + ' Redirecting…');
      setAuthScreen('studio');
    }
  };

  const handleResend = async () => {
    setLoading(true);
    const res = await resendVerification(email);
    setLoading(false);
    if (res.success) {
      setError('');
      setNeedsVerification(false);
      setSuccess(res.message);
    } else {
      setError(res.message);
    }
  };

  const fillDemo = (demoEmail: string) => {
    if (!demoUsersEnabled) return;
    setEmail(demoEmail);
    setPassword('demo1234');
  };

  return (
    <AuthShell
      kicker="Access"
      title="Welcome back."
      subtitle="Sign in to your studio workspace to continue."
      footer={
        <div className="space-y-2">
          <div>
            No account yet?{' '}
            <button
              type="button"
              onClick={() => setAuthScreen('register')}
              className="text-accent font-medium hover:underline cursor-pointer"
            >
              Register free
            </button>
          </div>
          {isAuthenticated && (
            <button
              type="button"
              onClick={() => setAuthScreen('studio')}
              className="block font-mono text-[10px] uppercase tracking-[0.18em] text-accent hover:underline cursor-pointer"
            >
              Signed in — open studio →
            </button>
          )}
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-7">
        {error && (
          <div className="space-y-2">
            <FormError message={error} />
            {needsVerification && (
              <button
                type="button"
                onClick={handleResend}
                disabled={loading}
                className="font-mono text-[10px] uppercase tracking-[0.18em] text-accent hover:underline cursor-pointer"
              >
                Resend verification email →
              </button>
            )}
          </div>
        )}
        {success && <FormSuccess message={success} />}

        <div>
          <label className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft block mb-1">Email</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            className={inputClasses}
            autoComplete="email"
          />
        </div>

        <div>
          <div className="flex items-baseline justify-between mb-1">
            <label className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft block">Password</label>
            <button
              type="button"
              onClick={() => setAuthScreen('forgot')}
              className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-soft hover:text-accent cursor-pointer transition-colors"
            >
              Forgot?
            </button>
          </div>
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className={`${inputClasses} pr-8`}
              autoComplete="current-password"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-0 top-1/2 -translate-y-1/2 text-ink-soft hover:text-ink cursor-pointer transition-colors"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {needsMfa && (
          <div>
            <label className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft block mb-1">Authenticator code</label>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="123456"
              className={inputClasses}
              autoFocus
            />
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] bg-ink text-paper py-4 hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Signing in
            </>
          ) : (
            <>
              Sign in
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </form>

      {/* Quick demo access only exists where the demo accounts do. */}
      {demoUsersEnabled && (
        <div className="mt-10">
          <div className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft mb-3 border-b border-rule pb-2">
            Quick demo access
          </div>
          <div className="space-y-0 border-t border-rule">
            {[
              { email: 'alex.rivera@cms-studio.io', role: 'Admin' },
              { email: 'elena.rostova@cms-studio.io', role: 'Editor' },
              { email: 'marcus.chen@cms-studio.io', role: 'Viewer' }
            ].map((d) => (
              <button
                key={d.email}
                type="button"
                onClick={() => fillDemo(d.email)}
                className="w-full flex items-center justify-between py-2.5 border-b border-rule text-left cursor-pointer hover:bg-paper transition-colors group"
              >
                <span className="font-mono text-[10px] text-ink-soft group-hover:text-ink transition-colors">{d.email}</span>
                <span className="font-mono text-[9px] uppercase tracking-[0.15em] text-accent">{d.role}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </AuthShell>
  );
};

export const RegisterPage: React.FC = () => {
  const { register, setAuthScreen } = useAuth();
  const inviteToken = new URLSearchParams(window.location.search).get('invite') || '';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const passwordMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    const result = await register(name, email, password, inviteToken || undefined);
    setLoading(false);
    if (!result.success) {
      setError(result.message);
    } else if (result.requiresVerification) {
      setSuccess(result.message);
    } else {
      setSuccess(result.message + ' Redirecting…');
      setAuthScreen('studio');
    }
  };

  return (
    <AuthShell
      kicker="Registration"
      title="Create your account."
      subtitle={inviteToken ? 'You were invited to join a workspace. Create your account with the invited email.' : 'Sixty seconds, no credit card, no setup wizard.'}
      footer={
        <>
          Already registered?{' '}
          <button
            type="button"
            onClick={() => setAuthScreen('login')}
            className="text-accent font-medium hover:underline cursor-pointer"
          >
            Sign in
          </button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-7">
        {error && <FormError message={error} />}
        {success && <FormSuccess message={success} />}

        <div>
          <label className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft block mb-1">Full name</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Jane Doe"
            className={inputClasses}
            autoComplete="name"
          />
        </div>

        <div>
          <label className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft block mb-1">Email</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            className={inputClasses}
            autoComplete="email"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <div>
            <label className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft block mb-1">Password</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min. 8 chars"
                className={`${inputClasses} pr-8`}
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-0 top-1/2 -translate-y-1/2 text-ink-soft hover:text-ink cursor-pointer transition-colors"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft block mb-1">Confirm</label>
            <input
              type={showPassword ? 'text' : 'password'}
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repeat password"
              className={`${inputClasses} ${passwordMismatch ? 'border-accent' : ''}`}
              autoComplete="new-password"
            />
            {passwordMismatch && (
              <div className="font-mono text-[9px] uppercase tracking-[0.15em] text-accent mt-1.5">Mismatch</div>
            )}
          </div>
        </div>

        <div className="font-mono text-[9px] uppercase tracking-[0.15em] text-ink-faint">
          Roles are assigned by the workspace — new accounts start with read access
          and can be upgraded by an Admin.
        </div>

        <button
          type="submit"
          disabled={loading || passwordMismatch}
          className="w-full flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] bg-ink text-paper py-4 hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Creating account
            </>
          ) : (
            <>
              Create account
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>

        <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-soft">
          Demo environment — use responsibly
        </div>
      </form>
    </AuthShell>
  );
};

/**
 * Password recovery, step 1: ask for a single-use link.
 *
 * Two deliberate choices are visible in the UI. The server never says whether
 * the account exists, so the page must not imply it either. And where the link
 * goes depends on the deployment: an email when it has a mail provider, and the
 * server log when it does not — the page says which, instead of promising an
 * email that was never sent.
 */
export const ForgotPasswordPage: React.FC = () => {
  const { requestPasswordReset, setAuthScreen, deployment } = useAuth();
  // Until /api/health answers we assume the log, which is the CTA that still
  // works without a mail provider.
  const emailed = deployment?.mail === 'resend';
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSent('');
    setLoading(true);
    const result = await requestPasswordReset(email);
    setLoading(false);
    if (!result.success) {
      setError(result.message);
      return;
    }
    setSent(result.message);
  };

  return (
    <AuthShell
      kicker="Recovery"
      title="Forgot your password?"
      subtitle="Ask for a single-use reset link. It works once and expires in 30 minutes."
      footer={
        <div>
          Remembered it?{' '}
          <button
            type="button"
            onClick={() => setAuthScreen('login')}
            className="text-accent font-medium hover:underline cursor-pointer"
          >
            Back to sign in
          </button>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-7">
        {error && <FormError message={error} />}
        {sent && <FormSuccess message={sent} />}

        <div>
          <label className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft block mb-1">
            Email
          </label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            className={inputClasses}
            autoComplete="email"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] bg-ink text-paper py-4 hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Issuing link
            </>
          ) : (
            <>
              Send reset link
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </form>

      {sent && (
        <div className="mt-10 border-t border-rule pt-6">
          <div className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft mb-4">
            {emailed ? 'What happens next' : 'Where to find the link'}
          </div>
          {emailed ? (
            <ol className="space-y-2.5 text-sm text-ink-soft list-decimal ml-4 leading-relaxed">
              <li>Open the message from this workspace's CMS.</li>
              <li>Follow “Choose a new password” — the link works once.</li>
              <li>
                Still nothing after a minute? Check the spam folder; the link
                expires in 30 minutes.
              </li>
            </ol>
          ) : (
            <ol className="space-y-2.5 text-sm text-ink-soft list-decimal ml-4 leading-relaxed">
              <li>Open the server log — in Dokploy that is the app's Logs tab.</li>
              <li>
                Find the line starting with{' '}
                <code className="font-mono text-[11px] text-ink">[password-reset]</code>.
              </li>
              <li>Open its link, or paste just the token on the next screen.</li>
            </ol>
          )}
          <button
            type="button"
            onClick={() => setAuthScreen('reset')}
            className="mt-6 w-full flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] border border-ink py-3.5 hover:bg-ink hover:text-paper transition-colors cursor-pointer"
          >
            I have the token
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </AuthShell>
  );
};

/** The reset link carries its token in the query string, which routing ignores. */
const tokenFromUrl = (): string => {
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.search).get('token') ?? '';
};

/**
 * Password recovery, step 2: spend the token. A field-level mistake (mismatch,
 * too-short password) is caught before the request, because a rejected password
 * is the one thing the server will not spend the token on.
 */
export const ResetPasswordPage: React.FC = () => {
  const { resetPassword, setAuthScreen } = useAuth();
  const [token, setToken] = useState(tokenFromUrl);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('Choose a password of at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setLoading(true);
    const result = await resetPassword(token, password);
    setLoading(false);
    if (!result.success) {
      setError(result.message);
      return;
    }
    setDone(result.message);
    setPassword('');
    setConfirm('');
  };

  if (done) {
    return (
      <AuthShell
        kicker="Recovery"
        title="Password updated."
        subtitle="Sign in with your new password. The link you just used no longer works, and neither does any other pending link for this account."
        footer={
          <div>
            Trouble signing in?{' '}
            <button
              type="button"
              onClick={() => setAuthScreen('forgot')}
              className="text-accent font-medium hover:underline cursor-pointer"
            >
              Request a new link
            </button>
          </div>
        }
      >
        <div className="space-y-6">
          <FormSuccess message={done} />
          <button
            type="button"
            onClick={() => setAuthScreen('login')}
            className="w-full flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] bg-ink text-paper py-4 hover:bg-accent transition-colors cursor-pointer"
          >
            Go to sign in
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      kicker="Recovery"
      title="Set a new password."
      subtitle="Minimum 8 characters. The token works once and expires 30 minutes after it was issued."
      footer={
        <div>
          Link expired?{' '}
          <button
            type="button"
            onClick={() => setAuthScreen('forgot')}
            className="text-accent font-medium hover:underline cursor-pointer"
          >
            Request a new one
          </button>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-7">
        {error && <FormError message={error} />}

        {/* Usually filled in from the link; shown when the page is opened plainly. */}
        {!token && (
          <div>
            <label className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft block mb-1">
              Reset token
            </label>
            <input
              type="text"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="paste the token from the log line"
              className={inputClasses}
              autoComplete="one-time-code"
            />
          </div>
        )}

        <div>
          <label className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft block mb-1">
            New password
          </label>
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className={`${inputClasses} pr-8`}
              autoComplete="new-password"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-0 top-1/2 -translate-y-1/2 text-ink-soft hover:text-ink cursor-pointer transition-colors"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div>
          <label className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft block mb-1">
            Repeat password
          </label>
          <input
            type={showPassword ? 'text' : 'password'}
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="••••••••"
            className={inputClasses}
            autoComplete="new-password"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] bg-ink text-paper py-4 hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Saving
            </>
          ) : (
            <>
              Update password
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </form>
    </AuthShell>
  );
};

export const VerifyEmailPage: React.FC = () => {
  const { verifyEmail, setAuthScreen } = useAuth();
  const [token, setToken] = useState(tokenFromUrl);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [loading, setLoading] = useState(false);

  const runVerify = async (t: string) => {
    setError('');
    setLoading(true);
    const result = await verifyEmail(t);
    setLoading(false);
    if (!result.success) {
      setError(result.message);
      return;
    }
    setDone(result.message);
  };

  React.useEffect(() => {
    const initial = tokenFromUrl();
    if (initial) {
      void runVerify(initial);
    }
  }, []);

  if (done) {
    return (
      <AuthShell
        kicker="Verification"
        title="Email verified."
        subtitle="Your studio workspace is ready."
        footer={null}
      >
        <div className="space-y-6">
          <FormSuccess message={done} />
          <button
            type="button"
            onClick={() => setAuthScreen('studio')}
            className="w-full flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] bg-ink text-paper py-4 hover:bg-accent transition-colors cursor-pointer"
          >
            Open Studio
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      kicker="Verification"
      title="Verify your email."
      subtitle="Confirm your email address to activate your workspace."
      footer={
        <div>
          Already verified?{' '}
          <button
            type="button"
            onClick={() => setAuthScreen('login')}
            className="text-accent font-medium hover:underline cursor-pointer"
          >
            Sign in
          </button>
        </div>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runVerify(token);
        }}
        className="space-y-7"
      >
        {error && <FormError message={error} />}
        <div>
          <label className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft block mb-1">Verification token</label>
          <input
            type="text"
            required
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Paste token from email"
            className={inputClasses}
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="w-full flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] bg-ink text-paper py-4 hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Verifying
            </>
          ) : (
            <>
              Verify email
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </form>
    </AuthShell>
  );
};
