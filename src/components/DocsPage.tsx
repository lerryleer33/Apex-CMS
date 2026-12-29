import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight, Search } from 'lucide-react';
import { Markdown, headingId } from './Markdown';
import { PublicHeader, REPO_URL } from './PublicHeader';
import tsSdk from '../../sdk/README.md?raw';
import pythonSdk from '../../sdk-python/README.md?raw';
import phpSdk from '../../sdk-php/README.md?raw';
import goSdk from '../../sdk-go/README.md?raw';

const files = import.meta.glob<string>('../../docs/*.md', { eager: true, query: '?raw', import: 'default' });
const docsGroups = [
  { title: 'Start here', pages: { '': 'Overview', 'getting-started': 'Getting started', deployment: 'Deployment' } },
  { title: 'Develop', pages: { sdks: 'SDKs', 'typescript-sdk': 'TypeScript SDK', 'python-sdk': 'Python SDK', 'php-sdk': 'PHP SDK', 'go-sdk': 'Go SDK', mcp: 'Model Context Protocol' } },
  { title: 'API', pages: { 'api-reference': 'API reference', 'content-api': 'Content API', graphql: 'GraphQL', relations: 'Relations' } },
  { title: 'Studio & operations', pages: { media: 'Media', permissions: 'Permissions', engagement: 'Forms, comments & analytics', 'webhooks-hooks': 'Webhooks & plugin hooks', ai: 'AI features', backup: 'Backup & restore' } },
];
const sdkPages = {
  'typescript-sdk': { source: '../../sdk/README.md', text: tsSdk },
  'python-sdk': { source: '../../sdk-python/README.md', text: pythonSdk },
  'go-sdk': { source: '../../sdk-go/README.md', text: goSdk },
  'php-sdk': { source: '../../sdk-php/README.md', text: phpSdk },
};

function docsHref(slug: string) {
  return slug ? `/docs/${slug}` : '/docs';
}

const pages = docsGroups.flatMap(group => Object.entries(group.pages).map(([slug, title]) => {
  const sdk = sdkPages[slug as keyof typeof sdkPages];
  const source = sdk?.source ?? `../../docs/${slug || 'README'}.md`;
  const text = sdk?.text ?? files[source];
  return { slug, title, source, text };
}));

const repoPath = (source: string) => source.replace(/^\.\.\/\.\.\//, '');

function resolveLink(source: string, href: string) {
  if (/^(https?:|mailto:|\/|#)/i.test(href)) return href;
  const url = new URL(href, `https://docs.local/${repoPath(source)}`);
  const path = url.pathname.replace(/^\//, '').replace(/\/$/, '/README.md');
  const page = pages.find(candidate => repoPath(candidate.source) === path);
  return page ? `${docsHref(page.slug)}${url.hash}` : `${REPO_URL}/blob/main/${path}${url.hash}`;
}

export default function DocsPage() {
  const [query, setQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const slug = window.location.pathname.replace(/^\/docs\/?|\/$/g, '');
  const page = pages.find(entry => entry.slug === slug);
  const title = page?.title ?? 'Page not found';
  const body = page?.text?.replace(/^# .+\r?\n+/, '');
  const sections = body?.split(/^\x60\x60\x60[^\n]*$/m)
    .filter((_, index) => index % 2 === 0)
    .flatMap(part => Array.from(part.matchAll(/^## (.+)$/gm), match => match[1])) ?? [];
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const results = terms.length ? pages.filter(entry => {
    const searchable = `${entry.title} ${entry.text}`.toLowerCase();
    return terms.every(term => searchable.includes(term));
  }) : [];

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${title} | Apex CMS Docs`;
    const target = window.location.hash.slice(1);
    if (target) {
      try {
        document.getElementById(decodeURIComponent(target))?.scrollIntoView();
      } catch {
        // Ignore malformed fragments.
      }
    }
    return () => { document.title = previousTitle; };
  }, [title]);

  return (
    <div className="public-site">
      <PublicHeader docs />
      <div className="public-wrap docs-layout">
        <aside className="docs-sidebar">
          <div className="docs-search">
            <Search size={17} aria-hidden="true" />
            <input aria-label="Search documentation" type="search" placeholder="Search docs" value={query} onChange={event => setQuery(event.target.value)} />
          </div>
          {terms.length === 0 && (
            <button className="docs-menu-toggle" type="button" aria-expanded={menuOpen} aria-controls="docs-navigation"
              onClick={() => setMenuOpen(open => !open)}>{menuOpen ? 'Hide topics' : 'Browse topics'}</button>
          )}
          {terms.length > 0 ? (
            <nav aria-label="Search results" className="docs-nav docs-nav-open">
              <p role="status">{results.length ? `${results.length} matching pages` : 'No matching pages'}</p>
              {results.map(entry => <a key={entry.slug} href={docsHref(entry.slug)}>{entry.title}</a>)}
            </nav>
          ) : (
            <nav id="docs-navigation" aria-label="Documentation" className={menuOpen ? "docs-nav docs-nav-open" : "docs-nav"}>
              {docsGroups.map(group => (
                <div key={group.title}><p>{group.title}</p>
                  {Object.entries(group.pages).map(([id, label]) => (
                    <a key={id} href={docsHref(id)} aria-current={id === slug ? 'page' : undefined}>{label}</a>
                  ))}
                </div>
              ))}
            </nav>
          )}
        </aside>
        <main className="docs-main" id="documentation">
          <a className="docs-breadcrumb" href="/docs">Documentation</a>
          <h1>{title}</h1>
          {body && page ? (
            <>
              <Markdown text={body} className="docs-markdown" resolveLink={href => resolveLink(page.source, href)} />
              <a className="docs-source" href={`${REPO_URL}/blob/main/${repoPath(page.source)}`}>View this page on GitHub <ArrowUpRight size={15} /></a>
            </>
          ) : (
            <p>This documentation page could not be found. <a className="public-card-link" href="/docs">Browse all documentation <ArrowRight size={16} /></a></p>
          )}
        </main>
        {sections.length > 0 && (
          <nav className="docs-toc" aria-label="On this page"><p>On this page</p>
            {sections.map(section => <a key={section} href={`#${headingId(section)}`}>{section}</a>)}
          </nav>
        )}
      </div>
    </div>
  );
}
