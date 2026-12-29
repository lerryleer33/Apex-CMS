import { useEffect, useState } from 'react';
import {
  Archive, ArrowRight, ArrowUpRight, Braces, CalendarDays, Check, Copy,
  Database, Image, MessageSquare, Plug, SearchCheck, ShieldCheck, Sparkles, Terminal, Webhook,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { REPO_URL } from './PublicHeader';

const examples = {
  REST: {
    file: 'Terminal · cURL',
    code: 'curl "http://localhost:3000/api/content/posts?limit=3"',
    href: '/docs/content-api',
  },
  SDK: {
    file: 'example.ts',
    code: "import { createClient } from '@apex-cms/sdk';\n\nconst cms = createClient({\n  baseUrl: 'http://localhost:3000',\n});\nconst { items } = await cms.content('posts').list({\n  limit: 3,\n});",
    href: '/docs/sdks',
  },
  MCP: {
    file: 'tools/call · JSON-RPC',
    code: JSON.stringify({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'list_content', arguments: { collection: 'posts', limit: 3 } },
    }, null, 2),
    href: '/docs/mcp',
  },
};

type ExampleType = keyof typeof examples;

function IntegrationExample() {
  const [active, setActive] = useState<ExampleType>('SDK');
  const [copyStatus, setCopyStatus] = useState('');
  const example = examples[active];

  async function copyExample() {
    try {
      await navigator.clipboard.writeText(example.code);
      setCopyStatus('Copied');
    } catch {
      setCopyStatus('Select the code to copy it.');
    }
  }

  return (
    <div className="public-example">
      <div className="public-example-heading">
        <span><Terminal size={17} aria-hidden="true" /> Integration example</span>
        <a href={example.href} aria-label={`Open ${active} guide`}>View guide <ArrowUpRight size={16} /></a>
      </div>
      <div className="public-example-schema">
        <div><Database size={18} aria-hidden="true" /><div><p>Collection</p><strong>posts</strong></div></div>
        <dl aria-label="Example collection fields">
          <div><dt>title</dt><dd>text</dd></div>
          <div><dt>body</dt><dd>markdown</dd></div>
        </dl>
      </div>
      <div className="public-example-body">
        <div className="public-example-options" role="group" aria-label="Integration example">
          {(Object.keys(examples) as ExampleType[]).map(type => (
            <button key={type} type="button" aria-pressed={active === type}
              onClick={() => { setActive(type); setCopyStatus(''); }}>{type}</button>
          ))}
        </div>
        <div className="public-code-header">
          <span>{example.file}</span>
          <button type="button" onClick={copyExample} aria-label="Copy example">
            {copyStatus === 'Copied' ? <Check size={15} /> : <Copy size={15} />}
          </button>
        </div>
        <pre tabIndex={0} aria-label={`${active} code example`}><code>{example.code.split('\n').map((line, index) => (
          <span className="public-code-line" key={index}>
            <span aria-hidden="true" className="public-code-number">{index + 1}</span>
            <span className={/['"]/.test(line) ? 'public-code-accent' : undefined}>{line || ' '}</span>
          </span>
        ))}</code></pre>
        <p className="public-example-note" role="status">
          {copyStatus || (active === 'MCP' ? 'Run through a connected MCP client.' : 'Example collection · posts')}
        </p>
      </div>
    </div>
  );
}

const integrations = [
  { title: 'SDKs', icon: Braces, text: 'Read and publish content from TypeScript, Python, PHP, or Go.', href: '/docs/sdks', link: 'Browse SDKs' },
  { title: 'Model Context Protocol', icon: Plug, text: 'Connect AI agents to CMS tools over Streamable HTTP or local stdio. Scope access with API keys.', href: '/docs/mcp', link: 'Configure MCP' },
  { title: 'REST & GraphQL', icon: Terminal, text: 'Query published content, populate relations, and manage entries through the REST API.', href: '/docs/api-reference', link: 'Read the API reference' },
];

const studioFeatures = [
  {
    title: 'Collections & blueprints', icon: Database, href: '/docs/relations',
    text: 'Design schemas with typed fields and relations, or start from a blueprint for blogs, products, docs, or events.',
  },
  {
    title: 'Publishing workflow', icon: CalendarDays, href: '/docs/content-api#get-create-update-delete',
    text: 'Save drafts, schedule posts, update entries in bulk, and restore earlier revisions.',
  },
  {
    title: 'Media library', icon: Image, href: '/docs/media',
    text: 'Upload or import assets, organize them in folders, and resize or crop images on demand.',
  },
  {
    title: 'SEO tools', icon: SearchCheck, href: '/docs/api-reference#media-and-seo',
    text: 'Audit page metadata, preview search results, and generate sitemaps and robots.txt.',
  },
  {
    title: 'AI assistance', icon: Sparkles, href: '/docs/ai',
    text: 'Connect an AI provider to draft content, translate fields, suggest metadata, and generate image alt text.',
  },
  {
    title: 'Forms, comments & analytics', icon: MessageSquare, href: '/docs/engagement',
    text: 'Collect form submissions, moderate comments, and see pageviews and referrers from Studio.',
  },
  {
    title: 'Webhooks & plugin hooks', icon: Webhook, href: '/docs/webhooks-hooks',
    text: 'Notify your apps when content changes and validate or transform entries before they save.',
  },
  {
    title: 'Roles & API keys', icon: ShieldCheck, href: '/docs/permissions',
    text: 'Set collection and field permissions, issue scoped API keys, and configure request quotas.',
  },
  {
    title: 'Backup & restore', icon: Archive, href: '/docs/backup',
    text: 'Export collections, entries, and media metadata as JSON and import them into another workspace.',
  },
];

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
        <section className="public-hero">
          <div className="public-wrap public-hero-grid">
            <div>
              <p className="public-kicker"><span /> Self-hosted headless CMS</p>
              <h1>One place to publish. <em>Everywhere to build.</em></h1>
              <p className="public-intro">
                Model and publish structured content in Apex Studio. Deliver it to your websites, apps, and AI agents through APIs, SDKs, and MCP.
              </p>
              <div className="public-actions">
                <a className="public-button" href={isAuthenticated ? '/studio' : '/docs/getting-started'}>
                  {isAuthenticated ? 'Open Studio' : 'Get started'} <ArrowRight size={18} />
                </a>
                <a className="public-button public-secondary" href={REPO_URL}>View on GitHub <ArrowUpRight size={17} /></a>
              </div>
              {!isAuthenticated && <a className="public-register" href="/register">Create an account <ArrowRight size={14} /></a>}
            </div>
            <IntegrationExample />
          </div>
        </section>

        <section className="public-wrap public-section" aria-labelledby="integrations">
          <div className="public-section-heading">
            <h2 id="integrations">Connect your stack</h2>
            <a className="public-card-link" href="/docs">Browse documentation <ArrowUpRight size={16} /></a>
          </div>
          <div className="public-card-grid">
            {integrations.map(({ title, icon: Icon, text, href, link }) => (
              <a key={title} className="public-card" href={href}>
                <span className="public-card-icon"><Icon size={23} aria-hidden="true" /></span>
                <h3>{title}</h3>
                <p>{text}</p>
                <span className="public-card-link">{link} <ArrowRight size={16} /></span>
              </a>
            ))}
          </div>
        </section>

        <section id="features" className="public-studio" aria-labelledby="features-title">
          <div className="public-wrap public-section">
            <h2 id="features-title">Inside Apex Studio</h2>
            <ul className="public-feature-grid">
              {studioFeatures.map(({ title, icon: Icon, text, href }) => (
                <li key={title}>
                  <a className="public-feature" href={href}>
                    <Icon size={21} aria-hidden="true" />
                    <div><h3>{title}</h3><p>{text}</p></div>
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
            <a className="public-card-link public-feature-quickstart" href="/docs/getting-started">
              Follow the first publishing guide <ArrowRight size={16} />
            </a>
          </div>
        </section>

        <section className="public-wrap public-section public-deploy" aria-labelledby="deploy">
          <div><h2 id="deploy">Run Apex on your infrastructure</h2><p className="public-intro">Deploy the Go API and React Studio together, backed by PostgreSQL.</p></div>
          <a className="public-button" href="/docs/deployment">Deployment guide <ArrowRight size={18} /></a>
        </section>
      </main>
      <footer className="public-footer"><div className="public-wrap"><a className="public-brand" href="/">Apex CMS</a><nav aria-label="Footer"><a href="/docs">Documentation</a><a href={REPO_URL}>Source code <ArrowUpRight size={14} /></a></nav></div></footer>
    </>
  );
}
