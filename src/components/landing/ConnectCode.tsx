import { useRef, useState, type KeyboardEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { CodePanel } from './CodePanel';

const examples = [
  {
    name: 'TypeScript', file: 'latest-posts.ts', note: 'Node.js 18+ or any runtime with Fetch', href: '/docs/typescript-sdk',
    code: `import { createClient } from '@apex-cms/sdk';

const cms = createClient({
  baseUrl: 'http://localhost:3000',
});

const { items, total } = await cms
  .content('posts')
  .list({ limit: 3 });

console.log(items, total);`,
  },
  {
    name: 'Python', file: 'latest_posts.py', note: 'Python 3.9+, no dependencies', href: '/docs/python-sdk',
    code: `from apex_cms import create_client

cms = create_client("http://localhost:3000")

posts = cms.content("posts").list(
    limit=3,
    populate=["author"],
)`,
  },
  {
    name: 'PHP', file: 'latest-posts.php', note: 'PHP 8.0+ with cURL', href: '/docs/php-sdk',
    code: `<?php
require __DIR__ . '/vendor/autoload.php';

$cms = new \\ApexCms\\Client('http://localhost:3000');

$posts = $cms->content('posts')->list([
    'limit' => 3,
    'populate' => ['author'],
]);`,
  },
  {
    name: 'Go', file: 'main.go', note: 'Go 1.22+, no dependencies', href: '/docs/go-sdk',
    code: `cms := apexcms.New("http://localhost:3000", "")

posts, err := cms.Content("posts").List(
	context.Background(),
	apexcms.ListOptions{Limit: 3},
)
if err != nil {
	panic(err)
}

for _, p := range posts.Items {
	fmt.Println(p.Slug, p.Data["title"])
}`,
  },
  {
    name: 'REST', file: 'Terminal', note: 'Published entries need no key', href: '/docs/content-api',
    code: `curl --get "http://localhost:3000/api/content/posts" \\
  -d "limit=3" \\
  -d "sort=createdAt:desc" \\
  -d "populate=author" \\
  -d "fields=title,excerpt"`,
  },
  {
    name: 'GraphQL', file: 'POST /api/graphql', note: 'Read-only queries', href: '/docs/graphql',
    code: `{
  content(collection: "posts", limit: 3) {
    slug
    status
    data { title excerpt }
    seo { metaTitle }
  }
}`,
  },
  {
    name: 'MCP', file: 'tools/call', note: 'Streamable HTTP or local stdio', href: '/docs/mcp',
    code: JSON.stringify({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'list_content', arguments: { collection: 'posts', limit: 3 } },
    }, null, 2),
  },
];

export function ConnectCode() {
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const example = examples[active];

  function move(event: KeyboardEvent) {
    const last = examples.length - 1;
    const next = {
      ArrowDown: active === last ? 0 : active + 1, ArrowRight: active === last ? 0 : active + 1,
      ArrowUp: active === 0 ? last : active - 1, ArrowLeft: active === 0 ? last : active - 1,
      Home: 0, End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
    (listRef.current?.children[next] as HTMLElement | undefined)?.focus();
  }

  return (
    <section className="public-wrap lp-band lp-connect" aria-labelledby="connect-title">
      <div>
        <h2 id="connect-title">Pick your language</h2>
        <p className="lp-lede">Four SDKs wrap the same API. Or skip them and call REST, GraphQL or MCP directly.</p>
        <div className="lp-langs" role="tablist" aria-label="Integration" ref={listRef} onKeyDown={move}>
          {examples.map(({ name }, index) => (
            <button key={name} type="button" role="tab" id={`lp-tab-${index}`} aria-controls="lp-example"
              aria-selected={index === active} tabIndex={index === active ? 0 : -1} onClick={() => setActive(index)}>
              {name}<ArrowRight size={18} aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>
      <div role="tabpanel" id="lp-example" aria-labelledby={`lp-tab-${active}`}>
        <CodePanel file={example.file} code={example.code} label={`${example.name} example`}>
          <div className="lp-code-foot">
            <span>{example.note}</span>
            <a className="lp-link" href={example.href}>{example.name} guide <ArrowRight size={17} aria-hidden="true" /></a>
          </div>
        </CodePanel>
      </div>
    </section>
  );
}
