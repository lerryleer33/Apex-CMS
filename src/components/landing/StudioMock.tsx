import { FileText, Image as ImageIcon, LayoutGrid, Plus, Search, Trash2 } from 'lucide-react';
import { Ridge } from './Ridge';

/** Studio screens rebuilt in code — responsive at any width, no screenshot. */
export function StudioMock({ screen }: { screen: string }) {
  return (
    <div className="lp-mock" aria-hidden="true">
      <aside className="lp-mock-side">
        <div className="lp-mock-brand"><span className="lp-mock-mark">▲</span><div><strong>Apex CMS</strong><small>STUDIO</small></div></div>
        <div className="lp-mock-search"><Search size={14} /> Search content…</div>
        <div className="lp-mock-new"><Plus size={14} /> NEW CONTENT</div>
        <nav>
          <span className="lp-mock-group">KONTEN</span>
          <a data-active={screen === 'content'}><FileText size={15} /> Content <em>8</em></a>
          <a data-active={screen === 'media'}><ImageIcon size={15} /> Media <em>6</em></a>
          <a><Trash2 size={15} /> Trash</a>
          <span className="lp-mock-group">STRUKTUR</span>
          <a data-active={screen === 'schema'}><LayoutGrid size={15} /> Schema <em>2</em></a>
        </nav>
        <div className="lp-mock-user"><span>S</span><div><strong>Site Admin</strong><small>studio@apexcms.id</small></div><em>ADMIN</em></div>
      </aside>
      <div className="lp-mock-main">
        {screen === 'content' && <ContentMock />}
        {screen === 'schema' && <SchemaMock />}
        {screen === 'media' && <MediaMock />}
      </div>
    </div>
  );
}

const posts = [
  { status: 'DRAFT', slug: '/posts/a-night-at-north-hut', title: 'A night at North Hut', excerpt: 'Eighteen beds, one stove, and a very clear sky.', seo: '42 / Needs Work' },
  { status: 'PUBLISHED', slug: '/posts/dawn-on-the-north-ridge', title: 'Dawn on the north ridge', excerpt: 'A pre-dawn start from North Hut and an empty summit.', seo: '72 / Good' },
  { status: 'PUBLISHED', slug: '/posts/three-days-at-the-mirror-lake', title: 'Three days at the mirror lake', excerpt: 'A slow loop with camps on both shores.', seo: '42 / Needs Work' },
  { status: 'PUBLISHED', slug: '/posts/walking-in-the-fog', title: 'Walking in the fog', excerpt: 'Finding the trail when the markers disappear.', seo: '42 / Needs Work' },
];

function ContentMock() {
  return (
    <>
      <div className="lp-mock-head">
        <div><h3>Posts</h3><small>6 items&nbsp;&nbsp;/api/content/posts</small></div>
        <div className="lp-mock-actions"><span className="lp-mock-pill" data-on>All</span><span className="lp-mock-pill">Published</span><span className="lp-mock-pill">Draft</span><span className="lp-mock-create">+ CREATE DOCUMENT</span></div>
      </div>
      {posts.map((p) => (
        <div className="lp-mock-row" key={p.slug}>
          <input type="checkbox" tabIndex={-1} />
          <div className="lp-mock-row-body">
            <div className="lp-mock-meta"><span className="lp-mock-status" data-draft={p.status === 'DRAFT'}>{p.status}</span><code>{p.slug}</code></div>
            <strong>{p.title}</strong><p>{p.excerpt}</p>
          </div>
          <span className="lp-mock-seo">{p.seo}</span>
        </div>
      ))}
    </>
  );
}

const fields = [
  ['Title', 'title', 'text', 'required'], ['Slug', 'slug', 'slug', 'required'],
  ['Cover', 'cover', 'image', ''], ['Category', 'category', 'select', ''],
  ['Body', 'body', 'markdown', ''], ['Author', 'author', 'relation → authors', ''],
  ['Published at', 'publishedAt', 'date', ''],
];

function SchemaMock() {
  return (
    <>
      <div className="lp-mock-head">
        <div><h3>Posts schema</h3><small>7 fields&nbsp;&nbsp;drag to reorder</small></div>
        <span className="lp-mock-create">+ ADD FIELD</span>
      </div>
      {fields.map(([name, key, type, req]) => (
        <div className="lp-mock-row" key={key}>
          <span className="lp-mock-grip">⠿</span>
          <div className="lp-mock-row-body"><strong>{name}</strong><p><code>{key}</code></p></div>
          <span className="lp-mock-type">{type}</span>
          {req && <span className="lp-mock-status" data-draft>{req}</span>}
        </div>
      ))}
    </>
  );
}

function MediaMock() {
  return (
    <>
      <div className="lp-mock-head">
        <div><h3>Media</h3><small>6 assets&nbsp;&nbsp;alt text on every card</small></div>
        <span className="lp-mock-create">+ UPLOAD</span>
      </div>
      <div className="lp-mock-media">
        {(['Dawn', 'Noon', 'Night', 'Dawn', 'Night', 'Noon'] as const).map((light, i) => (
          <figure key={i}><Ridge light={light} /><figcaption>ridge-{light.toLowerCase()}.webp<small>1280×720 · alt ready · ?w=800</small></figcaption></figure>
        ))}
      </div>
    </>
  );
}
