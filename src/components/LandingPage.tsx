import { useEffect, type PointerEvent } from 'react';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { CodePanel } from './landing/CodePanel';
import { ConnectCode } from './landing/ConnectCode';
import { HeroBench } from './landing/HeroBench';
import { MediaCrop } from './landing/MediaCrop';
import { RevisionScrubber } from './landing/RevisionScrubber';
import { RulesDemo } from './landing/RulesDemo';
import { SkillCopy } from './landing/SkillCopy';
import { StudioTour } from './landing/StudioTour';
import { REPO_URL } from './PublicHeader';

const studioFeatures = [
  { title: 'Collections & blueprints', href: '/docs/relations', text: 'Typed fields and relations, or a ready-made schema for blogs, products, docs and events.' },
  { title: 'Scheduling & bulk edits', href: '/docs/content-api#get-create-update-delete', text: 'Set a publish time on a draft, or change the status of many entries at once.' },
  { title: 'SEO tools', href: '/docs/api-reference#media-and-seo', text: 'Audit metadata, preview the search result, generate sitemaps and robots.txt.' },
  { title: 'AI assistance', href: '/docs/ai', text: 'Connect a provider to draft, translate, and write metadata or alt text.' },
  { title: 'Forms, comments & analytics', href: '/docs/engagement', text: 'Collect submissions, moderate comments, see pageviews and referrers.' },
  { title: 'Webhooks & plugin hooks', href: '/docs/webhooks-hooks', text: 'Notify your apps on change. Validate or transform entries before they save.' },
  { title: 'Backup & restore', href: '/docs/backup', text: 'Export collections, entries and media metadata as JSON, then import them into another workspace.' },
  { title: 'Content i18n', href: '/docs/i18n', text: 'Locale variants per entry with automatic fallback — read ?locale=en from REST, GraphQL, or any SDK.' },
  { title: 'Approval workflow & audit log', href: '/docs/workflow-audit', text: 'Hold Editor publishes for Admin approval per collection, with every change recorded.' },
  { title: 'Granular permissions', href: '/docs/permissions', text: 'Per-role, per-collection, per-field access enforced on REST, GraphQL, batch and populate.' },
];

const installCommands = `git clone ${REPO_URL}.git
cd Modern-headless-CMS

export JWT_SECRET="$(openssl rand -hex 32)"
export ADMIN_EMAIL="you@example.com"
export ADMIN_PASSWORD="replace-with-a-strong-password"

docker compose -f docker-compose.dokploy.yml \\
  -f docker-compose.local.yml up --build -d`;

/** The row fill enters and leaves through the edge the pointer crossed. */
function trackEdge(event: PointerEvent<HTMLAnchorElement>) {
  const row = event.currentTarget;
  const box = row.getBoundingClientRect();
  row.style.setProperty('--from', event.clientY < box.top + box.height / 2 ? 'top' : 'bottom');
}

export function LandingPage() {
  const { isAuthenticated } = useAuth();

  useEffect(() => {
    if (window.location.hash === '#features') {
      document.getElementById('features')?.scrollIntoView();
    }
  }, []);

  return (
    <>
      <main id="main-content" tabIndex={-1}>
        <section className="lp-hero">
          <div className="public-wrap">
            <div className="lp-hero-top">
              <h1><span>Write it in Studio.</span> <span>Read it from anywhere.</span></h1>
              <div>
                <p className="lp-lede">Apex is a self-hosted headless CMS. Publish an entry once and your website, apps and AI agents read the same record.</p>
                <div className="lp-actions">
                  <a className="public-button" href={isAuthenticated ? '/studio' : '/docs/getting-started'}>
                    {isAuthenticated ? 'Open Studio' : 'Get started'} <ArrowRight size={18} aria-hidden="true" />
                  </a>
                  {isAuthenticated
                    ? <a className="public-button lp-ghost" href={REPO_URL}>View on GitHub</a>
                    : <a className="public-button lp-ghost" href="/register">Create an account</a>}
                </div>
              </div>
            </div>
            <HeroBench />
          </div>
        </section>

        <StudioTour />
        <ConnectCode />
        <RevisionScrubber />

        <section className="public-wrap lp-band" aria-label="Media and permissions">
          <div className="lp-pair"><MediaCrop /><RulesDemo /></div>
        </section>

        <section className="lp-index-band lp-band" aria-labelledby="index-title">
          <div className="public-wrap">
            <h2 id="index-title">Also in Studio</h2>
            <ul className="lp-index">
              {studioFeatures.map(({ title, text, href }) => (
                <li key={title}>
                  <a href={href} onPointerEnter={trackEdge} onPointerLeave={trackEdge}>
                    <h3>{title}</h3><p>{text}</p><ArrowRight size={20} aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <SkillCopy />

        <section className="lp-deploy lp-band" aria-labelledby="deploy">
          <div className="public-wrap">
            <div>
              <h2 id="deploy">Run it on your own server</h2>
              <p className="lp-lede">The Go API and React Studio ship together, backed by PostgreSQL. You need Git and Docker with Compose.</p>
              <p className="lp-lede">Official SDKs: <code>npm install @apex-cms/sdk</code> · <code>pip install apex-cms</code> · <code>composer require apex-cms/sdk</code> · Go module in the repo.</p>
              <div className="lp-actions">
                <a className="public-button" href="/docs/deployment">Deployment guide <ArrowRight size={18} aria-hidden="true" /></a>
              </div>
            </div>
            <CodePanel file="Terminal" code={installCommands} label="Local install commands" />
          </div>
          <img className="lp-night" src="/assets/landing/night-wide.webp" width={2400} height={1350} alt="" loading="lazy" decoding="async" />
        </section>
      </main>
      <footer className="public-footer"><div className="public-wrap"><a className="public-brand" href="/">Apex CMS</a><nav aria-label="Footer"><a href="/docs">Documentation</a><a href={REPO_URL}>Source code <ArrowUpRight size={14} aria-hidden="true" /></a></nav></div></footer>
    </>
  );
}
