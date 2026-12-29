import { useState } from 'react';
import { ArrowRight, ArrowUpRight, Braces, Check, Copy, Database, Layers, Plug, Terminal, Webhook } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { PublicHeader, REPO_URL } from './PublicHeader';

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
        <span><Terminal size={17} aria-hidden="true" /> Read your first collection</span>
        <a href={example.href} aria-label={`Open ${active} guide`}><ArrowUpRight size={18} /></a>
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
          <span className={/^.*(['"]|https?:)/.test(line) ? 'public-code-accent' : undefined} key={index}>
            {line}{'\n'}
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

const studio = [
  { title: 'Model your content', icon: Database, text: 'Define collections with typed fields, reusable templates, and relations.', href: '/docs/relations' },
  { title: 'Manage publishing', icon: Layers, text: 'Edit drafts, schedule publishing, and restore prior revisions.', href: '/docs/content-api' },
  { title: 'Connect your workflow', icon: Webhook, text: 'Trigger builds with webhooks and validate content with plugin hooks.', href: '/docs/webhooks-hooks' },
];

export function LandingPage() {
  const { isAuthenticated } = useAuth();

  return (
    <div className="public-site">
      <PublicHeader />
      <main>
        <section className="public-hero">
          <div className="public-wrap public-hero-grid">
            <div>
              <p className="public-kicker"><span /> Self-hosted headless CMS</p>
              <h1>One place to publish<span>.</span><br />Everywhere<br className="public-hero-break" /> to build<span>.</span></h1>
              <p className="public-intro">
                Model, edit, and publish content in Apex Studio. Deliver it to websites, apps, and AI agents through REST, GraphQL, SDKs, and MCP.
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
          <h2 id="integrations">Connect your stack.</h2>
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

        <section className="public-studio" aria-labelledby="studio">
          <div className="public-wrap public-section public-studio-grid">
            <div>
              <h2 id="studio">Inside Apex Studio.</h2>
              <p className="public-intro">Manage your schema, media, and editorial workflow from a single workspace.</p>
              <a className="public-card-link" href="/docs/getting-started">Follow the first publishing guide <ArrowRight size={16} /></a>
            </div>
            <div className="public-studio-list">
              {studio.map(({ title, icon: Icon, text, href }) => (
                <a key={title} href={href}><Icon size={22} aria-hidden="true" /><div><h3>{title}</h3><p>{text}</p></div><ArrowUpRight size={16} aria-hidden="true" /></a>
              ))}
            </div>
          </div>
        </section>

        <section className="public-wrap public-section public-deploy" aria-labelledby="deploy">
          <div><h2 id="deploy">Run Apex on your infrastructure.</h2><p className="public-intro">Deploy the Go API and React Studio together, backed by PostgreSQL.</p></div>
          <a className="public-button" href="/docs/deployment">Deployment guide <ArrowRight size={18} /></a>
        </section>
      </main>
      <footer className="public-footer"><div className="public-wrap"><a className="public-brand" href="/">Apex CMS</a><nav aria-label="Footer"><a href="/docs">Documentation</a><a href={REPO_URL}>Source code <ArrowUpRight size={14} /></a></nav></div></footer>
    </div>
  );
}
