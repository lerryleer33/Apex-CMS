import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

/** One-click copy of the agent skill, plus the curl to install it. */
export function SkillCopy() {
  const [copied, setCopied] = useState<'skill' | 'curl' | null>(null);
  const curl = 'mkdir -p ~/.muse/skills/apex-cms-agent && curl -sL https://apexcms.id/skills/apex-cms-agent/SKILL.md -o ~/.muse/skills/apex-cms-agent/SKILL.md';

  async function copy(kind: 'skill' | 'curl') {
    try {
      const text = kind === 'curl' ? curl : await (await fetch('/skills/apex-cms-agent/SKILL.md')).text();
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  }

  return (
    <section className="lp-band" aria-labelledby="skill-title">
      <div className="public-wrap">
        <h2 id="skill-title">Teach your agent Apex</h2>
        <p className="lp-lede">
          One skill file gives Claude, Cursor, Antigravity or any agent the whole playbook:
          MCP tools, content model, i18n, permissions, SDKs and safety rules.
        </p>
        <div className="lp-actions">
          <button type="button" className="public-button" onClick={() => void copy('skill')}>
            {copied === 'skill' ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
            {copied === 'skill' ? 'Skill copied' : 'Copy agent skill'}
          </button>
          <button type="button" className="public-button lp-ghost" onClick={() => void copy('curl')}>
            {copied === 'curl' ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
            {copied === 'curl' ? 'Command copied' : 'Copy install command'}
          </button>
        </div>
        <p className="lp-lede"><code>{curl}</code></p>
      </div>
    </section>
  );
}
