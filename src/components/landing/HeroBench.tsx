import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { highlight } from './CodePanel';
import { prefersReducedMotion } from './motion';
import { LIGHTS, Ridge, type Light } from './Ridge';

const TITLE = 'Dawn on the north ridge';
const BODY = 'We left the hut at 04:10 with frost still on the ropes. By the second pitch the whole valley was lit from below.';
const SLUG = 'dawn-on-the-north-ridge';

/** SVG paths from the editor to each output, in pixels of the gap between them. */
function useWires() {
  const gapRef = useRef<HTMLDivElement>(null);
  const outputsRef = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<string[]>([]);

  useLayoutEffect(() => {
    const gap = gapRef.current;
    const outputs = outputsRef.current;
    if (!gap || !outputs) return;

    const measure = () => {
      const box = gap.getBoundingClientRect();
      if (box.width > box.height) {
        // Stacked layout: one straight drop to the outputs below.
        setPaths([`M${box.width / 2} 0V${box.height}`]);
        return;
      }
      const from = box.height / 2;
      setPaths(Array.from(outputs.children, child => {
        const rect = child.getBoundingClientRect();
        const to = rect.top + rect.height / 2 - box.top;
        const mid = box.width / 2;
        return `M0 ${from}C${mid} ${from} ${mid} ${to} ${box.width} ${to}`;
      }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(gap);
    for (const child of outputs.children) observer.observe(child);
    return () => observer.disconnect();
  }, []);

  return { gapRef, outputsRef, paths };
}

function CodeLines({ text }: { text: string }) {
  return <>{text.split('\n').map((line, index) => <span key={index}>{highlight(line)}{'\n'}</span>)}</>;
}

export function HeroBench() {
  const [still] = useState(prefersReducedMotion);
  const [title, setTitle] = useState(still ? TITLE : '');
  const [body, setBody] = useState(BODY);
  const [cover, setCover] = useState<Light>('Dawn');
  const [live, setLive] = useState(still);
  const [autoplay, setAutoplay] = useState(!still);
  const [pulse, setPulse] = useState(0);
  const lastPulse = useRef(0);
  const { gapRef, outputsRef, paths } = useWires();

  function send() {
    const now = performance.now();
    if (now - lastPulse.current < 350) return;
    lastPulse.current = now;
    setPulse(count => count + 1);
  }

  // Plays once: types the title, then publishes.
  useEffect(() => {
    if (!autoplay) return;
    const typing = title.length < TITLE.length;
    const timer = setTimeout(() => {
      if (typing) {
        setTitle(TITLE.slice(0, title.length + 1));
      } else {
        setAutoplay(false);
        setLive(true);
        send();
      }
    }, typing ? (title ? 42 : 700) : 550);
    return () => clearTimeout(timer);
  }, [autoplay, title]);

  // The visitor takes over the moment they touch the editor.
  function takeOver() {
    if (!autoplay) return;
    setAutoplay(false);
    setTitle(TITLE);
  }

  function edit(change: () => void) {
    setAutoplay(false);
    change();
    if (live) send();
  }

  const response = live
    ? { success: true, data: { slug: SLUG, status: 'published', data: { title, cover: cover.toLowerCase(), body } } }
    : { success: false, error: 'Content item not found' };
  const call = `get_content({ "collection": "posts",\n  "id": "${SLUG}" })\n`;

  return (
    <div className="lp-bench" data-live={live}>
      <div className="lp-panel lp-editor" role="group" aria-label="Try it: edit a sample entry" onPointerDownCapture={takeOver} onFocusCapture={takeOver}>
        <div className="lp-bar">
          <span><strong>posts</strong> / sample entry</span>
          <span className="lp-status" data-live={live} role="status">{live ? 'Published' : 'Draft'}</span>
        </div>
        <div className="lp-fields">
          <div className="lp-field">
            <label htmlFor="lp-title">Title</label>
            <input id="lp-title" value={title} maxLength={70} autoComplete="off" onChange={event => edit(() => setTitle(event.target.value))} />
          </div>
          <div className="lp-field">
            <label htmlFor="lp-body">Body</label>
            <textarea id="lp-body" rows={4} value={body} maxLength={240} onChange={event => edit(() => setBody(event.target.value))} />
          </div>
          <div className="lp-field" role="group" aria-labelledby="lp-cover">
            <span className="lp-label" id="lp-cover">Cover</span>
            <div className="lp-covers">
              {LIGHTS.map(light => (
                <button key={light} type="button" aria-pressed={cover === light} onClick={() => edit(() => setCover(light))}>
                  <Ridge light={light} />{light}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="lp-editor-foot">
          <span>{live ? 'Edit anything. The outputs follow.' : 'Drafts stay private until you publish.'}</span>
          <button type="button" className="public-button" onClick={() => { setLive(!live); if (!live) send(); }}>
            {live ? 'Unpublish' : 'Publish'}
          </button>
        </div>
      </div>

      <div className="lp-wires" ref={gapRef} aria-hidden="true">
        <svg>
          {paths.map((path, index) => (
            <g key={index}>
              <path className="lp-wire" d={path} />
              <path className="lp-wire-live" d={path} pathLength={1} />
            </g>
          ))}
        </svg>
        {pulse > 0 && live && paths.map((path, index) => (
          <i key={`${pulse}-${index}`} style={{ offsetPath: `path('${path}')`, '--i': index } as CSSProperties} />
        ))}
      </div>

      <div className="lp-outputs" ref={outputsRef}>
        <div className="lp-panel" role="group" aria-label="Website preview">
          {live ? (
            <div className="lp-site">
              <Ridge light={cover} />
              <div className="lp-site-text">
                <p className="lp-site-title">{title || 'Untitled'}</p>
                <p>{body}</p>
              </div>
            </div>
          ) : (
            <div className="lp-missing">
              <strong>Nothing on the website yet</strong>
              <span>Publish the entry to put it online.</span>
            </div>
          )}
        </div>
        <div className="lp-panel lp-term" role="group" aria-label="REST API response">
          <div className="lp-bar">
            <code>GET /api/content/posts/{SLUG}</code>
            <span className="lp-code-status" data-bad={!live}>{live ? 200 : 404}</span>
          </div>
          <pre tabIndex={0} aria-label="Response body"><CodeLines text={JSON.stringify(response, null, 2)} /></pre>
        </div>
        <div className="lp-panel lp-term" role="group" aria-label="AI agent tool call over MCP">
          <div className="lp-bar">
            <span><strong>AI agent</strong> over MCP</span>
            <span className="lp-code-status" data-bad={!live}>{live ? 'ok' : 'error'}</span>
          </div>
          <pre className="lp-short" tabIndex={0} aria-label="Tool call and result"><CodeLines text={`${call}→ ${live ? JSON.stringify(title) : 'Content item not found'}`} /></pre>
        </div>
      </div>
    </div>
  );
}
