import { useState } from 'react';
import { ArrowRight } from 'lucide-react';

const actions = [
  { name: 'Read entries', request: 'GET /api/content/posts', ok: 200 },
  { name: 'Create entries', request: 'POST /api/content/posts', ok: 201 },
  { name: 'Update entries', request: 'PUT /api/content/posts/:id', ok: 200 },
  { name: 'Delete entries', request: 'DELETE /api/content/posts/:id', ok: 200 },
];

export function RulesDemo() {
  const [allowed, setAllowed] = useState([true, false, true, false]);
  return (
    <div>
      <h2 id="rules-title">Say who can touch what</h2>
      <p className="lp-lede">Set rules per role and collection. This one covers Editors on posts. Flip a switch to see what their requests get back.</p>
      <div className="lp-rules">
        {actions.map(({ name, request, ok }, index) => {
          const on = allowed[index];
          return (
            <button key={name} type="button" role="switch" aria-checked={on} className="lp-rule"
              aria-label={`${name}: ${request} returns ${on ? ok : 403}`}
              onClick={() => setAllowed(allowed.map((value, i) => i === index ? !value : value))}>
              <span className="lp-switch" />
              <span><strong>{name}</strong><code>{request}</code></span>
              <span className="lp-verdict"><span key={String(on)}>{on ? ok : 403}</span></span>
            </button>
          );
        })}
      </div>
      <a className="lp-link lp-rules-link" href="/docs/permissions">Permissions guide <ArrowRight size={17} aria-hidden="true" /></a>
    </div>
  );
}
