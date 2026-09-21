import React from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ThemeToggle } from './ThemeToggle';

export const NotFoundPage: React.FC = () => {
  const { setAuthScreen, isAuthenticated } = useAuth();

  return (<div className="min-h-screen bg-paper text-ink font-sans antialiased flex flex-col page-enter">
    {/* Header */}
    <header className="max-w-6xl mx-auto w-full px-5 sm:px-8">
      <nav className="flex items-center justify-between py-5 border-b border-ink">
        <button type="button" onClick={() => setAuthScreen('landing')} className="flex items-baseline gap-3 cursor-pointer">
          <span className="font-serif text-2xl tracking-tight">Apex</span>
          <span className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft">CMS</span>
        </button>          <div className="flex items-center gap-3">
          <ThemeToggle />
          <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-accent">Error 404</span>
        </div>
      </nav>
    </header>

    <main className="flex-1 flex items-center">
      <div className="max-w-6xl mx-auto w-full px-5 sm:px-8 py-16 grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">
        <div>
          <div className="font-serif text-[38vw] sm:text-[16rem] lg:text-[12rem] leading-[0.85] tracking-tighter text-ink">
            404
          </div>
          <div className="mt-4 font-mono text-[10px] uppercase tracking-[0.25em] text-ink-soft">
            Page not found
          </div>
        </div>

        <div>
          <h1 className="font-serif text-4xl sm:text-5xl tracking-tight leading-[1.02]">
            This page <em className="italic text-accent">wandered off</em>.
          </h1>
          <p className="mt-5 text-sm sm:text-base text-ink-soft leading-relaxed max-w-md">
            The page you're looking for doesn't exist or has moved. It may have been part of an older version of
            the site — here's where everything lives now.
          </p>

          <div className="mt-10 border-t border-ink">
            {[
              { label: 'Landing page & product overview', screen: 'landing' as const },
              { label: 'Sign in to your workspace', screen: 'login' as const },
              { label: 'Create a free account', screen: 'register' as const }
            ].map((l, i) => (
              <button
                key={l.screen}
                type="button"
                onClick={() => setAuthScreen(l.screen)}
                className="w-full grid grid-cols-[2.5rem_1fr_auto] items-baseline gap-4 py-4 border-b border-rule text-left cursor-pointer hover:bg-paper transition-colors group"
              >
                <span className="font-mono text-[10px] text-accent">{String(i + 1).padStart(2, '0')}</span>
                <span className="font-serif text-lg tracking-tight">{l.label}</span>
                <ArrowRight className="w-4 h-4 text-ink-faint group-hover:text-accent group-hover:translate-x-0.5 transition-all" />
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setAuthScreen('landing')}
            className="mt-8 inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] bg-ink text-paper px-6 py-3 hover:bg-accent transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to home
          </button>

          {!isAuthenticated && (
            <div className="mt-4 font-mono text-[10px] uppercase tracking-[0.18em] text-ink-soft">
              Or press <span className="text-accent">Sign in</span> above
            </div>
          )}
        </div>
      </div>
    </main>

    <footer className="border-t border-ink">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 py-6 font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft">
        Error 404 — Apex CMS
      </div>
    </footer>
  </div>
  );
};
