import React, { useState } from 'react';
import {
  ArrowLeft, ArrowRight, ArrowUpRight, CircleAlert, CircleCheck, Eye, EyeOff,
  KeyRound, Loader2, LockKeyhole, Mail, PenLine, ShieldCheck, UserRound,
  type LucideIcon,
} from 'lucide-react';
import { PRESET_USERS, useAuth } from '../context/AuthContext';
import { ApexMark } from './PublicHeader';
import { ThemeToggle } from './ThemeToggle';
import './auth.css';

const AuthShell: React.FC<{
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer: React.ReactNode;
}> = ({ title, subtitle, children, footer }) => (
  <div className="public-site auth-page">
    <div className="auth-column">
      <header className="auth-bar">
        <a className="public-brand" href="/" aria-label="Apex CMS home"><ApexMark /> Apex CMS</a>
        <div className="public-account"><ThemeToggle /></div>
      </header>
      <main className="auth-main">
        <h1>{title}</h1>
        <p className="auth-subtitle">{subtitle}</p>
        {children}
        {footer && <div className="auth-switch">{footer}</div>}
      </main>
      <footer className="auth-bar">
        <a href="/"><ArrowLeft size={15} /> Back to home</a>
        <a href="/docs">Documentation <ArrowUpRight size={15} /></a>
      </footer>
    </div>
    <div className="auth-landscape" aria-hidden="true">
      <p>
        Write it in Studio.<br />Read it from{' '}
        <em>
          anywhere.
          <svg viewBox="0 0 210 14" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2.5">
            <path pathLength="1" d="M3 11 Q88 -2 206 5 Q168 5 142 11" />
          </svg>
        </em>
      </p>
    </div>
  </div>
);

const FormError = ({ message }: { message: string }) => (
  <div className="auth-notice auth-error" role="alert"><CircleAlert size={18} />{message}</div>
);

const FormSuccess = ({ message }: { message: string }) => (
  <div className="auth-notice" role="status"><CircleCheck size={18} />{message}</div>
);

type FieldProps = React.InputHTMLAttributes<HTMLInputElement> & {
  id: string;
  label: string;
  icon: LucideIcon;
  action?: React.ReactNode;
};

function AuthField({ id, label, icon: Icon, action, type = 'text', ...props }: FieldProps) {
  const [visible, setVisible] = useState(false);
  const isPassword = type === 'password';
  return (
    <div>
      <div className="auth-label">
        <label htmlFor={id}>{label}</label>
        {action}
      </div>
      <div className="auth-control">
        <Icon size={18} aria-hidden="true" />
        <input
          id={id}
          name={id}
          required
          className="auth-input"
          type={isPassword && visible ? 'text' : type}
          {...props}
        />
        {isPassword && (
          <button
            className="auth-reveal"
            type="button"
            aria-label={`${visible ? 'Hide' : 'Show'} ${id === 'confirm-password' ? 'password confirmation' : 'password'}`}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        )}
      </div>
    </div>
  );
}

function SubmitButton({ loading, label, pending }: { loading: boolean; label: string; pending: string }) {
  return (
    <button type="submit" disabled={loading} className="public-button auth-submit">
      {loading ? <><Loader2 size={18} className="motion-safe:animate-spin" /> {pending}</> : <>{label} <ArrowRight size={18} /></>}
    </button>
  );
}

const demoIcons = { Admin: ShieldCheck, Editor: PenLine, Viewer: Eye };

export const LoginPage: React.FC = () => {
  const { login, resendVerification, setAuthScreen, isAuthenticated, demoUsersEnabled } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
    setEmail(demoEmail);
    setPassword('demo1234');
    setError('');
    setSuccess('');
    setNeedsVerification(false);
    setNeedsMfa(false);
    setTotpCode('');
  };

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to your Apex CMS workspace."
      footer={isAuthenticated ? (
        <button type="button" onClick={() => setAuthScreen('studio')}>Open Studio →</button>
      ) : (
        <>
          Don’t have an account?{' '}
          <button type="button" onClick={() => setAuthScreen('register')}>Create account</button>
        </>
      )}
    >
      <form onSubmit={handleSubmit} className="auth-form">
        {error && (
          <div>
            <FormError message={error} />
            {needsVerification && (
              <button type="button" onClick={handleResend} disabled={loading} className="auth-link mt-2">
                Resend verification email
              </button>
            )}
          </div>
        )}
        {success && <FormSuccess message={success} />}
        <AuthField
          id="email" label="Email address" type="email" icon={Mail} autoComplete="email"
          value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com"
        />
        <AuthField
          id="password" label="Password" type="password" icon={LockKeyhole} autoComplete="current-password"
          value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter your password"
          action={
            <button type="button" className="auth-link" onClick={() => setAuthScreen('forgot')}>
              Forgot password?
            </button>
          }
        />
        {needsMfa && (
          <AuthField
            id="totp" label="Authenticator code" icon={KeyRound} inputMode="numeric"
            autoComplete="one-time-code" autoFocus pattern="[0-9]{6}" placeholder="6-digit code"
            value={totpCode} onChange={e => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
        )}
        <SubmitButton loading={loading} label="Sign in" pending="Signing in…" />
      </form>
      {demoUsersEnabled && (
        <fieldset className="auth-demos" disabled={loading}>
          <legend>Try a demo account</legend>
          <div>
            {PRESET_USERS.map(user => {
              const Icon = demoIcons[user.role];
              return (
                <button
                  key={user.id}
                  type="button"
                  title={`Fill in credentials for ${user.name}`}
                  onClick={() => fillDemo(user.email)}
                >
                  <Icon size={17} /> {user.role}
                </button>
              );
            })}
          </div>
        </fieldset>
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
      document.getElementById('confirm-password')?.focus();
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
      setAuthScreen('studio');
    }
  };

  if (success) {
    return (
      <AuthShell
        title="Verify your email"
        subtitle={`Confirm ${email.trim()} to activate your workspace.`}
        footer={<button type="button" onClick={() => setAuthScreen('login')}>Back to sign in</button>}
      >
        <FormSuccess message={success} />
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle={inviteToken ? 'Use the email address from your invitation to join the workspace.' : 'Set up your own Apex CMS workspace.'}
      footer={
        <>
          Already have an account?{' '}
          <button type="button" onClick={() => setAuthScreen('login')}>Sign in</button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="auth-form">
        {error && <FormError message={error} />}
        <AuthField
          id="name" label="Full name" icon={UserRound} autoComplete="name" placeholder="Your full name"
          value={name} onChange={e => setName(e.target.value)}
        />
        <AuthField
          id="email" label="Email address" type="email" icon={Mail} autoComplete="email"
          value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com"
        />
        <AuthField
          id="password" label="Password" type="password" icon={LockKeyhole} autoComplete="new-password"
          value={password} onChange={e => setPassword(e.target.value)} minLength={8}
          placeholder="Create a password" aria-describedby="password-hint"
          action={<span id="password-hint">At least 8 characters</span>}
        />
        <div>
          <AuthField
            id="confirm-password" label="Confirm password" type="password" icon={LockKeyhole}
            autoComplete="new-password" placeholder="Repeat your password"
            value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)}
            aria-invalid={passwordMismatch} aria-describedby={passwordMismatch ? 'mismatch' : undefined}
          />
          {passwordMismatch && <p id="mismatch" className="auth-mismatch" role="alert">Passwords do not match.</p>}
        </div>
        <SubmitButton loading={loading} label={inviteToken ? 'Join workspace' : 'Create account'} pending="Creating account…" />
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
      <form onSubmit={handleSubmit} className="auth-form">
        {error && <FormError message={error} />}
        {sent && <FormSuccess message={sent} />}

        <AuthField
          id="email" label="Email address" type="email" icon={Mail} autoComplete="email"
          value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com"
        />
        <SubmitButton loading={loading} label="Send reset link" pending="Sending…" />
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
  const [linkToken] = useState(tokenFromUrl);
  const [token, setToken] = useState(linkToken);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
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
            className="public-button auth-submit"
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
      <form onSubmit={handleSubmit} className="auth-form">
        {error && <FormError message={error} />}

        {!linkToken && (
          <AuthField
            id="reset-token" label="Reset token" icon={KeyRound} autoComplete="one-time-code"
            value={token} onChange={e => setToken(e.target.value)} placeholder="Paste your reset token"
          />
        )}
        <AuthField
          id="password" label="New password" type="password" icon={LockKeyhole} autoComplete="new-password"
          value={password} onChange={e => setPassword(e.target.value)} minLength={8} placeholder="At least 8 characters"
        />
        <AuthField
          id="confirm-password" label="Confirm password" type="password" icon={LockKeyhole} autoComplete="new-password"
          value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="Repeat your password"
        />
        <SubmitButton loading={loading} label="Update password" pending="Saving…" />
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
        title="Email verified."
        subtitle="Your studio workspace is ready."
        footer={null}
      >
        <div className="space-y-6">
          <FormSuccess message={done} />
          <button
            type="button"
            onClick={() => setAuthScreen('studio')}
            className="public-button auth-submit"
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
        className="auth-form"
      >
        {error && <FormError message={error} />}
        <AuthField
          id="verification-token" label="Verification token" icon={KeyRound} autoComplete="one-time-code"
          value={token} onChange={e => setToken(e.target.value)} placeholder="Paste your verification token"
        />
        <SubmitButton loading={loading} label="Verify email" pending="Verifying…" />
      </form>
    </AuthShell>
  );
};
