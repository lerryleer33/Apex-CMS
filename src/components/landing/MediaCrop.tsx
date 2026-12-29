import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { Ridge } from './Ridge';

const MIN = 160;
const STAGE_HEIGHT = 240;
const presets = [
  { name: '16:9', w: 720, h: 405 },
  { name: '1:1', w: 440, h: 440 },
  { name: '4:5', w: 368, h: 460 },
];
const clamp = (value: number, max: number) => Math.round(Math.min(max, Math.max(MIN, value)));

export function MediaCrop() {
  const stageRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const [room, setRoom] = useState(480);
  const [size, setSize] = useState({ w: 720, h: 405 });
  const [fit, setFit] = useState<'cover' | 'contain'>('cover');
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(([entry]) => setRoom(Math.max(120, entry.contentRect.width - 56)));
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  // Screen pixels per output pixel. Small screens shrink the picture, not the request.
  const scale = Math.min(0.5, room / 800);
  const maxW = room / scale;
  const maxH = STAGE_HEIGHT / scale;
  const resize = (w: number, h: number) => setSize({ w: clamp(w, maxW), h: clamp(h, maxH) });

  function start(event: PointerEvent<HTMLButtonElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, ...size };
    setDragging(true);
  }
  function move(event: PointerEvent) {
    const from = drag.current;
    if (!from) return;
    // The frame is centred, so the corner moves half as far as the size grows.
    resize(from.w + ((event.clientX - from.x) * 2) / scale, from.h + ((event.clientY - from.y) * 2) / scale);
  }
  function stop() {
    drag.current = null;
    setDragging(false);
  }
  function nudge(event: KeyboardEvent) {
    const by = event.shiftKey ? 100 : 20;
    const [dw, dh] = { ArrowRight: [by, 0], ArrowLeft: [-by, 0], ArrowDown: [0, by], ArrowUp: [0, -by] }[event.key] ?? [0, 0];
    if (!dw && !dh) return;
    event.preventDefault();
    resize(size.w + dw, size.h + dh);
  }

  return (
    <div>
      <h2 id="media-title">One upload, any size</h2>
      <p className="lp-lede">Resize and crop images from the URL. Drag the corner to see the request change.</p>
      <div className="lp-crop" ref={stageRef}>
        <div className="lp-frame" data-dragging={dragging} style={{ width: size.w * scale, height: size.h * scale }}>
          <Ridge light="Noon" fit={fit} />
          <button type="button" className="lp-handle" aria-label={`Resize image, now ${size.w} by ${size.h}. Use the arrow keys.`}
            onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} onKeyDown={nudge} />
        </div>
      </div>
      <div className="lp-crop-tools">
        <div className="lp-seg" role="group" aria-label="Size preset">
          {presets.map(({ name, w, h }) => (
            <button key={name} type="button" aria-pressed={size.w === w && size.h === h} onClick={() => resize(w, h)}>{name}</button>
          ))}
        </div>
        <div className="lp-seg" role="group" aria-label="Fit">
          {(['cover', 'contain'] as const).map(mode => (
            <button key={mode} type="button" aria-pressed={fit === mode} onClick={() => setFit(mode)}>{mode === 'cover' ? 'Cover' : 'Contain'}</button>
          ))}
        </div>
      </div>
      <p className="lp-url">/api/media/transform?id=ridge<wbr />&amp;<mark>w={size.w}</mark><wbr />&amp;<mark>h={size.h}</mark><wbr />&amp;<mark>fit={fit}</mark></p>
      <a className="lp-link" href="/docs/media">Media guide <ArrowRight size={17} aria-hidden="true" /></a>
    </div>
  );
}
