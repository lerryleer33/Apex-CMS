import { useState } from 'react';
import { BookOpen, Check, Copy, Plug } from 'lucide-react';

/** Agent skill + MCP connector, copy-ready. */
export function SkillCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const curl = 'mkdir -p ~/.muse/skills/apex-cms-agent && curl -sL https://apexcms.id/skills/apex-cms-agent/SKILL.md -o ~/.muse/skills/apex-cms-agent/SKILL.md';
  const claudeCmd = 'claude mcp add apex-cms -e APEX_BASE_URL=https://apexcms.id -e APEX_API_KEY=cms_... -- npx -y @apex-cms/mcp';
  const mcpJson = JSON.stringify({ mcpServers: { 'apex-cms': { command: 'npx', args: ['-y', '@apex-cms/mcp'], env: { APEX_BASE_URL: 'https://apexcms.id', APEX_API_KEY: 'cms_...' } } } }, null, 2);

  async function copy(kind: string, text?: string) {
    try {
      const value = text ?? await (await fetch('/skills/apex-cms-agent/SKILL.md')).text();
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      setTimeout(() => setCopied(null), 2000);
    } catch { setCopied(null); }
  }

  const btn = (kind: string, label: string, text?: string, ghost = false) => (
    <button type="button" className={`public-button${ghost ? ' lp-ghost' : ''}`} onClick={() => void copy(kind, text)}>
      {copied === kind ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}
      {copied === kind ? 'Copied' : label}
    </button>
  );

  return (
    <section className="lp-band lp-agent" aria-labelledby="skill-title">
      <div className="public-wrap">
        <p className="lp-eyebrow">For AI agents</p>
        <h2 id="skill-title">Teach your agent Apex</h2>
        <p className="lp-lede">
          Two ways in: a skill file that teaches the playbook, and an MCP connector
          that hands over the tools. Pick one, or take both.
        </p>
        <div className="lp-agent-grid">
          <article className="lp-agent-card">
            <div className="lp-agent-icon"><BookOpen size={22} aria-hidden="true" /></div>
            <h3>Agent skill</h3>
            <p>One file gives Claude, Cursor, Antigravity or any agent the whole playbook:
              MCP tools, content model, i18n, permissions, SDKs and safety rules.</p>
            <ol className="lp-steps">
              <li>Copy the skill, or install it with one command</li>
              <li>Drop it in your agent&apos;s skills folder</li>
              <li>Ask it to publish — it already knows how</li>
            </ol>
            <pre className="lp-cmd"><code>{curl}</code></pre>
            <div className="lp-actions">
              {btn('skill', 'Copy agent skill')}
              {btn('curl', 'Copy install command', curl, true)}
            </div>
          </article>
          <article className="lp-agent-card">
            <div className="lp-agent-icon"><Plug size={22} aria-hidden="true" /></div>
            <h3>MCP connector</h3>
            <p><code>@apex-cms/mcp</code> works with Claude Code, Cursor, Antigravity, VS Code
              and Claude Desktop. Remote clients point straight at <code>/api/mcp</code>.</p>
            <ol className="lp-steps">
              <li>Create an Editor API key in Studio</li>
              <li>Paste the command or JSON config</li>
              <li>12 tools appear in your agent</li>
            </ol>
            <pre className="lp-cmd"><code>{claudeCmd}</code></pre>
            <div className="lp-actions">
              {btn('mcp', 'Copy Claude Code command', claudeCmd)}
              {btn('json', 'Copy MCP JSON config', mcpJson, true)}
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
