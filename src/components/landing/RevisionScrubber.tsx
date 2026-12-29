import { useState, type CSSProperties, type KeyboardEvent } from 'react';

type Part = string | { del?: string; ins?: string };

const revisions: { name: string; parts: Part[] }[] = [
  { name: 'First draft', parts: ['We left early. The valley looked nice.'] },
  { name: 'New opening', parts: [{ del: 'We left early.', ins: 'We left the hut at dawn.' }, ' The valley looked nice.'] },
  { name: 'Exact time', parts: ['We left the hut at ', { del: 'dawn', ins: '04:10 with frost still on the ropes' }, '. The valley looked nice.'] },
  { name: 'Final edit', parts: ['We left the hut at 04:10 with frost still on the ropes. ', { del: 'The valley looked nice.', ins: 'By the second pitch the whole valley was lit from below.' }] },
];
const last = revisions.length - 1;

export function RevisionScrubber() {
  // Fractional while dragging, so the thumb tracks the pointer; whole at rest.
  const [position, setPosition] = useState(2);
  const index = Math.round(position);

  function step(event: KeyboardEvent) {
    const next = {
      ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1,
      PageUp: index + 1, PageDown: index - 1, Home: 0, End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setPosition(Math.min(last, Math.max(0, next)));
  }

  return (
    <section className="lp-history lp-band" aria-labelledby="history-title">
      <div className="public-wrap">
        <div className="lp-split-head">
          <h2 id="history-title">Every update is a revision you can go back to</h2>
          <p className="lp-lede">Drag through the history of this entry. In Studio, you restore an earlier version from the History tab.</p>
        </div>
        <div className="lp-doc">
          <p key={index}>
            {revisions[index].parts.map((part, i) => typeof part === 'string' ? part : (
              <span key={i}>{part.del && <del>{part.del}</del>} {part.ins && <ins>{part.ins}</ins>}</span>
            ))}
          </p>
        </div>
        <div className="lp-scrub">
          <input type="range" min={0} max={last} step={0.01} value={position} aria-label="Revision"
            aria-valuetext={`${revisions[index].name}, ${index + 1} of ${revisions.length}`}
            style={{ '--p': `${(position / last) * 100}%` } as CSSProperties}
            onChange={event => setPosition(Number(event.target.value))}
            onPointerUp={event => setPosition(Math.round(Number(event.currentTarget.value)))}
            onBlur={() => setPosition(index)} onKeyDown={step} />
        </div>
        <div className="lp-stops">
          {revisions.map(({ name }, i) => (
            <button key={name} type="button" aria-pressed={i === index} onClick={() => setPosition(i)}>{name}</button>
          ))}
        </div>
      </div>
    </section>
  );
}
