import React from 'react';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Reveal } from './Reveal';
import { ThemeToggle } from './ThemeToggle';

const FEATURES = [
  {
    index: '01',
    title: 'Dynamic Collections',
    desc: 'Design flexible schemas with drag-and-drop field reordering, templates, and blueprints — no migrations required.'
  },
  {
    index: '02',
    title: 'AI Content Studio',
    desc: 'Generate, refine, and optimize content with AI-powered SEO suggestions, SERP previews, and structured data.'
  },
  {
    index: '03',
    title: 'REST API Explorer',
    desc: 'Query your content instantly with per-key rate limits, API key environments, and live request sandboxing.'
  },
  {
    index: '04',
    title: 'Media Library',
    desc: 'Organize assets with folders, tags, WebP conversion, and AI-generated alt text out of the box.'
  },
  {
    index: '05',
    title: 'Webhooks & Events',
    desc: 'React to content changes in real time with signed webhook deliveries, retries, and delivery logs.'
  },
  {
    index: '06',
    title: 'Role-Based Access',
    desc: 'Granular Admin / Editor / Viewer permissions enforced across the UI and the API layer.'
  }
];

const STATS = [
  { value: '<50ms', label: 'API response, p95' },
  { value: '100', label: 'Core Web Vitals, ready' },
  { value: '3', label: 'Roles, granular RBAC' },
  { value: '∞', label: 'Collections & fields' }
];

const SHOWCASE_POINTS = [
  {
    index: '01',
    title: 'Write & publish in one view',
    desc: 'Draft content, tweak SEO metadata, and hit publish without ever leaving the editor.'
  },
  {
    index: '02',
    title: 'Instant REST endpoints',
    desc: 'Every collection is immediately queryable — no deploys, no cache warmup, no glue code.'
  },
  {
    index: '03',
    title: 'SEO scoring built in',
    desc: 'Live audits grade every entry against Core Web Vitals and Google rich-result criteria.'
  }
];

/** Editorial-styled mockup: paper card, hairline grid, mono details. */
const StudioMockup: React.FC = () => (
  <div className="border border-ink bg-paper shadow-editorial-lg">
    {/* Window bar */}
    <div className="flex items-center justify-between px-4 py-2.5 border-b border-ink bg-paper">
      <div className="flex items-center gap-1.5">
        <span className="w-2.5 h-2.5 border border-ink bg-accent" />
        <span className="w-2.5 h-2.5 border border-ink bg-paper" />
        <span className="w-2.5 h-2.5 border border-ink bg-paper" />
      </div>
      <div className="font-mono text-[10px] text-ink-soft tracking-wide">
        studio.apexcms.io/content/articles
      </div>
      <div className="font-mono text-[10px] text-ink-soft">— □ ×</div>
    </div>

    <div className="grid grid-cols-[1fr_180px] sm:grid-cols-[200px_1fr_200px] min-h-[340px] sm:min-h-[380px] text-left">
      {/* Sidebar */}
      <div className="border-r border-ink hidden sm:block">
        <div className="px-4 py-2 border-b border-rule font-mono text-[9px] uppercase tracking-[0.18em] text-ink-soft">
          Collections
        </div>
        <div className="py-2">
          <div className="px-4 py-1.5 bg-ink text-paper font-mono text-[11px] flex justify-between">
            <span>articles</span><span>30</span>
          </div>
          {[
            ['products', '12'],
            ['pages', '8'],
            ['authors', '4'],
            ['tags', '—']
          ].map(([name, count]) => (
            <div key={name} className="px-4 py-1.5 font-mono text-[11px] text-ink-soft flex justify-between hover:bg-paper">
              <span>{name}</span><span>{count}</span>
            </div>
          ))}
        </div>
        <div className="px-4 py-2 border-t border-rule mt-8">
          <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-soft">Status</div>
          <div className="mt-2 font-mono text-[10px] flex items-center gap-2">
            <span className="w-1.5 h-1.5 bg-ink" /> 24 published
          </div>
          <div className="mt-1 font-mono text-[10px] flex items-center gap-2 text-accent">
            <span className="w-1.5 h-1.5 bg-accent" /> 6 drafts
          </div>
        </div>
      </div>

      {/* Entry list */}
      <div>
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-rule">
          <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-soft">Entries — 30</span>
          <span className="font-mono text-[10px] bg-accent text-paper px-2 py-0.5">+ new</span>
        </div>
        {[
          { t: 'Panduan Headless CMS', s: 'published', d: '2026-09-12' },
          { t: 'Core Web Vitals 2026', s: 'published', d: '2026-09-08' },
          { t: 'Schema Design Tips', s: 'draft', d: '2026-09-14' },
          { t: 'API Rate Limiting', s: 'published', d: '2026-08-30' },
          { t: 'Media Pipeline Notes', s: 'draft', d: '2026-09-15' }
        ].map((row, i) => (
          <div
            key={row.t}
            className={`flex items-center justify-between gap-3 px-4 py-3 hover:bg-paper ${i < 4 ? 'border-b border-rule' : ''
              }`}
          >
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-ink truncate">{row.t}</div>
              <div className="font-mono text-[9px] text-ink-soft mt-0.5">{row.d}</div>
            </div>
            <span
              className={`shrink-0 font-mono text-[9px] uppercase tracking-wider px-1.5 py-0.5 border ${row.s === 'published'
                  ? 'border-ink text-ink'
                  : 'border-accent text-accent'
                }`}
            >
              {row.s}
            </span>
          </div>
        ))}
      </div>

      {/* Right panel */}
      <div className="border-l border-ink hidden sm:block">
        <div className="px-4 py-2 border-b border-rule font-mono text-[9px] uppercase tracking-[0.18em] text-ink-soft">
          SEO Audit
        </div>
        <div className="px-4 py-4 border-b border-rule">
          <div className="font-serif text-5xl text-ink">96</div>
          <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-soft mt-1">score / 100</div>
          <div className="mt-3 h-1 bg-wash">
            <div className="h-full w-[96%] bg-ink" />
          </div>
        </div>
        <div className="px-4 py-2 border-b border-rule font-mono text-[9px] uppercase tracking-[0.18em] text-ink-soft">
          Endpoint
        </div>
        <div className="px-4 py-3 font-mono text-[10px] leading-relaxed text-ink-soft">
          <div><span className="text-accent">GET</span> /api/content/articles</div>
          <div className="text-ink">200 OK · 38ms</div>
          <div className="mt-2">{'{'}</div>
          <div className="pl-3">"total": 30,</div>
          <div className="pl-3">"status": "published"</div>
          <div>{'}'}</div>
        </div>
      </div>
    </div>
  </div>
);

export const LandingPage: React.FC = () => {
  const { setAuthScreen, isAuthenticated, currentUser, demoUsersEnabled } = useAuth();

  return (<div className="min-h-screen bg-paper text-ink font-sans antialiased overflow-x-hidden transition-colors page-enter">
    {/* Header */}
    <header className="max-w-6xl mx-auto px-5 sm:px-8">
      <nav className="flex items-center justify-between py-5 border-b border-ink">
        <button
          type="button"
          onClick={() => setAuthScreen('landing')}
          className="flex items-baseline gap-3 cursor-pointer"
        >
          <span className="font-serif text-2xl tracking-tight">Apex</span>
          <span className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft">CMS</span>
        </button>          <div className="flex items-center gap-5">
          <ThemeToggle />
          {isAuthenticated ? (
            <>
              <span className="hidden sm:inline font-mono text-[10px] uppercase tracking-[0.18em] text-ink-soft">
                {currentUser?.name}
              </span>
              <button
                type="button"
                onClick={() => setAuthScreen('studio')}
                className="group flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.18em] bg-ink text-paper px-4 py-2 hover:bg-accent transition-colors cursor-pointer"
              >
                Open Studio
                <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setAuthScreen('login')}
                className="font-mono text-[11px] uppercase tracking-[0.18em] text-ink hover:text-accent transition-colors cursor-pointer"
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => setAuthScreen('register')}
                className="font-mono text-[11px] uppercase tracking-[0.18em] bg-ink text-paper px-4 py-2 hover:bg-accent transition-colors cursor-pointer"
              >
                Get started
              </button>
            </>
          )}
        </div>
      </nav>
    </header>

    {/* Hero */}
    <section className="max-w-6xl mx-auto px-5 sm:px-8 pt-16 sm:pt-24 pb-16">
      <Reveal direction="none" duration={600}>          <div className="flex items-center justify-between border-b border-rule pb-4 mb-10 rule-draw">
        <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-ink-soft">
          Headless content infrastructure
        </span>
        <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-accent hidden sm:inline">
          Est. 2026
        </span>
      </div>

        <h1 className="font-serif text-[13vw] sm:text-7xl lg:text-8xl leading-[0.98] tracking-tight max-w-4xl">
          Ship content at the speed of{' '}
          <em className="italic text-accent">thought</em>.
        </h1>

        <div className="mt-10 grid grid-cols-1 md:grid-cols-[1fr_auto] gap-8 md:gap-16 items-end">
          <p className="text-base sm:text-lg text-ink-soft leading-relaxed max-w-xl">
            A lightweight headless CMS with dynamic collections, an AI content studio, a REST API explorer,
            media management, and granular RBAC. Everything your team needs — nothing it doesn't.
          </p>
          <div className="flex flex-col sm:flex-row md:flex-col gap-3">
            {isAuthenticated ? (
              <button
                type="button"
                onClick={() => setAuthScreen('studio')}
                className="group flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] bg-ink text-paper px-8 py-4 hover:bg-accent transition-colors cursor-pointer"
              >
                Open Studio
                <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthScreen('register')}
                className="group flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] bg-ink text-paper px-8 py-4 hover:bg-accent transition-colors cursor-pointer"
              >
                Create free account
                <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
              </button>
            )}
            <a
              href="#showcase"
              className="flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] border border-ink px-8 py-4 hover:bg-ink hover:text-paper transition-colors"
            >
              See it in action
            </a>
          </div>
        </div>

        {/* Only advertised where the server actually seeds those accounts. */}
        <div className="mt-8 font-mono text-[10px] uppercase tracking-[0.18em] text-ink-soft">
          {demoUsersEnabled ? (
            <>
              Demo accounts included — <span className="text-accent">alex.rivera@cms-studio.io</span> (Admin)
            </>
          ) : (
            <>Role-based access control — Admin, Editor, and Viewer</>
          )}
        </div>
      </Reveal>
    </section>

    {/* Showcase */}
    <section id="showcase" className="max-w-6xl mx-auto px-5 sm:px-8 pb-24 scroll-mt-8">
      <Reveal>
        <div className="flex items-baseline justify-between border-b border-ink pb-3 mb-10">
          <h2 className="font-serif text-3xl sm:text-5xl tracking-tight">The studio, in one glance</h2>
          <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-ink-soft hidden sm:inline">
            Fig. 01
          </span>
        </div>
      </Reveal>

      <Reveal direction="up" duration={800} delay={80}>
        <StudioMockup />
        <div className="mt-3 font-mono text-[10px] uppercase tracking-[0.18em] text-ink-soft">
          Fig. 01 — Content workspace with live SEO audit & API response
        </div>
      </Reveal>

      <div className="mt-12 grid grid-cols-1 md:grid-cols-3 border-t border-l border-ink">
        {SHOWCASE_POINTS.map((p, i) => (
          <Reveal key={p.index} delay={i * 100} direction="none">
            <div className="h-full border-r border-b border-ink p-6 group hover:bg-paper transition-colors">
              <div className="flex items-center justify-between mb-4">
                <span className="font-mono text-[10px] text-accent">{p.index}</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-ink-faint group-hover:text-accent transition-colors" />
              </div>
              <h3 className="font-serif text-xl tracking-tight">{p.title}</h3>
              <p className="mt-2 text-[13px] text-ink-soft leading-relaxed">{p.desc}</p>
            </div>
          </Reveal>
        ))}
      </div>
    </section>

    {/* Stats */}
    <section className="border-y border-ink bg-paper">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 grid grid-cols-2 lg:grid-cols-4">
        {STATS.map((s, i) => (
          <Reveal key={s.label} delay={i * 80} direction="none">
            <div className={`py-10 ${i < STATS.length - 1 ? 'lg:border-r border-ink lg:pr-8' : ''} ${i % 2 === 0 ? 'border-r lg:border-r pr-6 lg:pr-8' : ''} ${i === 1 ? 'lg:border-r' : ''}`}>
              <div className="font-serif text-4xl sm:text-5xl tracking-tight">{s.value}</div>
              <div className="mt-2 font-mono text-[10px] uppercase tracking-[0.18em] text-ink-soft">{s.label}</div>
            </div>
          </Reveal>
        ))}
      </div>
    </section>

    {/* Features */}
    <section className="max-w-6xl mx-auto px-5 sm:px-8 py-24">
      <Reveal>
        <div className="flex items-baseline justify-between border-b border-ink pb-3 mb-4">
          <h2 className="font-serif text-3xl sm:text-5xl tracking-tight">Everything you need</h2>
          <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-ink-soft hidden sm:inline">
            Index
          </span>
        </div>
      </Reveal>

      <div className="border-t border-ink">
        {FEATURES.map((f, i) => (
          <Reveal key={f.index} delay={Math.min(i * 60, 240)} direction="none">
            <div className="group grid grid-cols-[3rem_1fr] sm:grid-cols-[5rem_16rem_1fr_auto] gap-4 sm:gap-8 items-baseline py-6 border-b border-rule hover:bg-paper transition-colors px-2 -mx-2">
              <span className="font-mono text-[11px] text-accent">{f.index}</span>
              <h3 className="font-serif text-xl sm:text-2xl tracking-tight">{f.title}</h3>
              <p className="text-[13px] text-ink-soft leading-relaxed col-span-2 sm:col-span-1 sm:pl-8">{f.desc}</p>
              <ArrowUpRight className="hidden sm:block w-4 h-4 text-ink-faint group-hover:text-accent transition-colors" />
            </div>
          </Reveal>
        ))}
      </div>
    </section>

    {/* CTA */}
    <section className="max-w-6xl mx-auto px-5 sm:px-8 pb-24">
      <Reveal direction="none" duration={700}>
        <div className="bg-ink text-paper p-10 sm:p-16">
          <div className="flex items-center justify-between border-b border-paper/20 pb-4 mb-10">
            <span className="font-mono text-[10px] uppercase tracking-[0.25em]">Start building</span>
            <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-accent">Free</span>
          </div>
          <h2 className="font-serif text-4xl sm:text-6xl tracking-tight leading-[1.02] max-w-2xl">
            Your first collection is <em className="italic text-accent">sixty seconds</em> away.
          </h2>
          <p className="mt-6 text-ink-faint text-sm sm:text-base max-w-lg leading-relaxed">
            Register in seconds and get instant access to the full studio — schemas, content, media, APIs, and more.
            No credit card, no setup wizard.
          </p>
          <div className="mt-10 flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={() => setAuthScreen('register')}
              className="group flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] bg-paper text-ink px-8 py-4 hover:bg-accent hover:text-paper transition-colors cursor-pointer"
            >
              Register now
              <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </button>
            <button
              type="button"
              onClick={() => setAuthScreen('login')}
              className="flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] border border-paper/40 text-paper px-8 py-4 hover:border-paper transition-colors cursor-pointer"
            >
              I have an account
            </button>
          </div>
        </div>
      </Reveal>
    </section>

    {/* Footer */}
    <footer className="border-t border-ink">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-baseline gap-3">
          <span className="font-serif text-lg tracking-tight">Apex</span>
          <span className="font-mono text-[9px] uppercase tracking-[0.25em] text-ink-soft">
            © {new Date().getFullYear()} — React, Tailwind & Go
          </span>
        </div>
        <div className="flex items-center gap-6 font-mono text-[10px] uppercase tracking-[0.18em] text-ink-soft">
          <button type="button" onClick={() => setAuthScreen('login')} className="hover:text-accent transition-colors cursor-pointer">Sign in</button>
          <button type="button" onClick={() => setAuthScreen('register')} className="hover:text-accent transition-colors cursor-pointer">Register</button>
        </div>
      </div>
    </footer>
  </div>
  );
};
