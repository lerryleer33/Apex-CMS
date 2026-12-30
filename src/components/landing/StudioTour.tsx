import { useRef, useState, type KeyboardEvent } from 'react';
import { StudioMock } from './StudioMock';

const screens = [
  {
    id: 'content', name: 'Write', text: 'Every entry in a collection, with its status, schedule and SEO score.',
    alt: 'Studio content screen listing six posts, each with its publish status, URL and SEO score',
  },
  {
    id: 'schema', name: 'Model', text: 'Add typed fields and drag them into order. The API follows the schema.',
    alt: 'Studio schema screen for the Posts collection, showing seven fields with their types and validation',
  },
  {
    id: 'media', name: 'Organize', text: 'Images with alt text, folders and a copyable resize URL on every card.',
    alt: 'Studio media library showing six mountain illustrations with file sizes and alt text',
  },
];

export function StudioTour() {
  const [active, setActive] = useState(0);
  const tabsRef = useRef<HTMLDivElement>(null);

  function move(event: KeyboardEvent) {
    const count = screens.length;
    const next = { ArrowRight: (active + 1) % count, ArrowLeft: (active + count - 1) % count, Home: 0, End: count - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
    (tabsRef.current?.children[next] as HTMLElement | undefined)?.focus();
  }

  return (
    <section className="lp-tour lp-band" id="features" aria-labelledby="tour-title">
      <div className="public-wrap">
        <h2 id="tour-title">This is Studio</h2>
        <div className="lp-tour-tabs" role="tablist" aria-label="Studio screens" ref={tabsRef} onKeyDown={move}>
          {screens.map(({ id, name, text }, index) => (
            <button key={id} type="button" role="tab" id={`lp-tour-${id}`} aria-controls="lp-tour-screen"
              aria-selected={index === active} tabIndex={index === active ? 0 : -1} onClick={() => setActive(index)}>
              <strong>{name}</strong><span>{text}</span>
            </button>
          ))}
        </div>
        <div className="lp-tour-stage" role="tabpanel" id="lp-tour-screen" aria-labelledby={`lp-tour-${screens[active].id}`}
          aria-label={screens[active].alt}>
          {screens.map(({ id }, index) => (
            <div key={id} className="lp-tour-screen" data-active={index === active} aria-hidden={index !== active}>
              <StudioMock screen={id} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
