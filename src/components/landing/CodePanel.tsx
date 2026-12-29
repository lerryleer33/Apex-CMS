import { Fragment, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';

/** Marks string values (not JSON keys) so they stand out. Output is plain React text. */
export function highlight(line: string): ReactNode {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of line.matchAll(/"(?:[^"\\]|\\.)*"(:?)|'[^']*'/g)) {
    if (match[1]) continue;
    parts.push(line.slice(last, match.index), <mark key={match.index}>{match[0]}</mark>);
    last = match.index + match[0].length;
  }
  parts.push(line.slice(last));
  return parts.map((part, index) => <Fragment key={index}>{part}</Fragment>);
}

export function CodePanel({ file, code, label, children }: { file: string; code: string; label: string; children?: ReactNode }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => setCopy('idle'), [code]);
  useEffect(() => {
    if (copy === 'idle') return;
    const timer = setTimeout(() => setCopy('idle'), 2500);
    return () => clearTimeout(timer);
  }, [copy]);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  }

  return (
    <div className="lp-code">
      <div className="lp-bar">
        <code>{file}</code>
        <button type="button" onClick={copyCode}>
          {copy === 'copied' ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          <span role="status">{copy === 'copied' ? 'Copied' : copy === 'failed' ? 'Select the code to copy it' : 'Copy'}</span>
        </button>
      </div>
      {/* Keyed so the lines type in again when the example changes. */}
      <pre key={code} tabIndex={0} aria-label={label}>
        <code>{code.split('\n').map((line, index) => (
          <span key={index} style={{ '--i': index } as CSSProperties}>{highlight(line)}</span>
        ))}</code>
      </pre>
      {children}
    </div>
  );
}
