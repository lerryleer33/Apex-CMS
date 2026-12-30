import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

/** One-click copy of the agent skill, plus the curl to install it. */
export function SkillCopy() {
  const [copied, setCopied] = useState<'skill' | 'curl' | 'mcp' | 'json' | null>(null);
  const curl = 'mkdir -p ~/.muse/skills/apex-cms-agent && curl -sL https://apexcms.id/skills/apex-cms-agent/SKILL.md -o ~/.muse/skills/apex-cms-agent/SKILL.md';

  const mcpJson = JSON.stringify({ mcpServers: { 'apex-cms': { command: 'npx', args: ['-y', '@apex-cms/mcp'], env: { APEX_BASE_URL: 'https://apexcms.id', APEX_API_KEY: 'cms_...' } } } }, null, 2);
  const claudeCmd = 'claude mcp add apex-cms -e APEX_BASE_URL=https://apexcms.id -e APEX_API_KEY=cms_... -- npx -y @apex-cms/mcp';

  async function copy(kind: 'skill' | 'curl' | 'mcp' | 'json') {
    try {
      const text = kind === 'curl' ? curl
        : kind === 'mcp' ? claudeCmd
        : kind === 'json' ? mcpJson
        : await (await fetch('/skills/apex-cms-agent/SKILL.md')).text();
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
        <h3>Or connect over MCP</h3>
        <p className="lp-lede">
          The <code>@apex-cms/mcp</code> connector works with Claude Code, Cursor, Antigravity,
          VS Code and Claude Desktop. Remote clients (ChatGPT, Claude.ai) point straight at
          <code> https://apexcms.id/api/mcp</code> with an <code>x-api-key</code> header.
        </p>
        <div className="lp-actions">
          <button type="button" className="public-button" onClick={() => void copy('mcp')}>
            {copied === 'mcp' ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
            {copied === 'mcp' ? 'Command copied' : 'Copy Claude Code command'}
          </button>
          <button type="button" className="public-button lp-ghost" onClick={() => void copy('json')}>
            {copied === 'json' ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
            {copied === 'json' ? 'Config copied' : 'Copy MCP JSON config'}
          </button>
        </div>
      </div>
    </section>
  );
}
