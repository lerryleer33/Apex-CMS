import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';

/** Consent screen for MCP OAuth clients (Claude, Antigravity, Cursor). */
export default function OAuthConsent() {
  const { isAuthenticated, authFetch, setAuthScreen, currentUser } = useAuth();
  const params = new URLSearchParams(window.location.search);
  const clientId = params.get('client_id') ?? '';
  const redirectUri = params.get('redirect_uri') ?? '';
  const challenge = params.get('code_challenge') ?? '';
  const state = params.get('state') ?? '';
  const [clientName, setClientName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(`/api/oauth/authorize-info?client_id=${encodeURIComponent(clientId)}`)
      .then((r) => r.json())
      .then((b) => setClientName(b?.data?.clientName ?? ''))
      .catch(() => setError('Unknown client.'));
  }, [clientId]);

  async function approve() {
    setBusy(true);
    try {
      const res = await authFetch('/api/oauth/authorize', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ clientId, redirectUri, codeChallenge: challenge, state }),
      });
      const body = await res.json();
      if (!res.ok || !body?.data?.redirect) throw new Error(body?.error ?? 'Authorization failed');
      window.location.href = body.data.redirect;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Authorization failed');
      setBusy(false);
    }
  }

  return (
    <main className="public-site" style={{ display: 'grid', placeItems: 'center', padding: '2rem 1rem' }}>
      <section style={{ maxWidth: 440, width: '100%', border: '1px solid var(--public-line)', borderRadius: 16, padding: '2rem', background: 'var(--public-panel)' }}>
        <h1 style={{ fontSize: '1.6rem', letterSpacing: '-.02em' }}>Connect {clientName || 'this agent'}?</h1>
        <p style={{ color: 'var(--public-muted)', lineHeight: 1.6, marginTop: '.75rem' }}>
          {clientName || 'An MCP client'} is asking to read and write content in your Apex CMS
          workspace as an Editor. You can revoke access anytime in Studio → API &amp; Keys.
        </p>
        {error && <p role="alert" style={{ color: '#ff9d7a', marginTop: '1rem' }}>{error}</p>}
        {!isAuthenticated ? (
          <button type="button" className="public-button" style={{ marginTop: '1.5rem', width: '100%' }}
            onClick={() => setAuthScreen('login')}>
            Sign in to continue
          </button>
        ) : (
          <>
            <p style={{ color: 'var(--public-muted)', marginTop: '1rem' }}>Signed in as {currentUser.email}</p>
            <div style={{ display: 'flex', gap: '.75rem', marginTop: '1.5rem' }}>
              <button type="button" className="public-button" disabled={busy || !clientName} onClick={() => void approve()}>
                {busy ? 'Connecting…' : 'Allow access'}
              </button>
              <button type="button" className="public-button" style={{ background: 'transparent', color: 'var(--public-muted)' }}
                onClick={() => { window.location.href = redirectUri + (redirectUri.includes('?') ? '&' : '?') + 'error=access_denied' + (state ? `&state=${state}` : ''); }}>
                Deny
              </button>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
