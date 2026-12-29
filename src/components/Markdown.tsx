import React from 'react';

/**
 * Minimal markdown renderer for previews: headings, paragraphs, lists,
 * blockquotes, rules, code blocks, bold/italic/code/links/images inline.
 *
 * It builds React elements, never innerHTML, so article text cannot inject
 * markup into the studio. The stored content keeps its markdown — a headless
 * consumer renders it their way — this only stops previews from showing the
 * raw ## and ** markers as if they were the article.
 */

const INLINE = /(!\[[^\]]*\]\([^)\s]+\)|\[[^\]]+\]\([^)\s]+\)|\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`\n]+`)/g;

function renderInline(text: string, keyPrefix: string, resolveLink?: (href: string) => string): React.ReactNode[] {
  return text.split(INLINE).filter(Boolean).map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    const image = part.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (image) return <img key={key} src={image[2]} alt={image[1]} className="max-w-full my-2" loading="lazy" />;
    const link = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (link) {
      const href = resolveLink?.(link[2]) ?? link[2];
      const safe = /^(https?:|mailto:|\/|#)/i.test(href);
      return safe
        ? <a key={key} href={href} target={!resolveLink ? "_blank" : undefined} rel={!resolveLink ? "noreferrer" : undefined} className="text-accent underline underline-offset-2">{link[1]}</a>
        : <span key={key}>{link[1]}</span>;
    }
    if (/^(\*\*|__).+(\*\*|__)$/.test(part)) return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (/^(\*|_).+(\*|_)$/.test(part)) return <em key={key}>{part.slice(1, -1)}</em>;
    if (/^`.+`$/.test(part)) return <code key={key} className="font-mono text-[0.9em] bg-wash px-1">{part.slice(1, -1)}</code>;
    return <React.Fragment key={key}>{part}</React.Fragment>;
  });
}

const HEADING_SIZES = ['text-2xl', 'text-xl', 'text-lg', 'text-base', 'text-sm', 'text-sm'];

export const headingId = (title: string) => title.toLowerCase()
  .replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-');

interface MarkdownProps {
  text: string;
  className?: string;
  resolveLink?: (href: string) => string;
}

export const Markdown: React.FC<MarkdownProps> = ({ text, className, resolveLink }) => {
  const inline = (value: string, key: string) => renderInline(value, key, resolveLink);
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let code: string[] | null = null;

  const flushParagraph = () => {
    if (paragraph.length) {
      const joined = paragraph.join(' ');
      blocks.push(<p key={blocks.length} className="my-2 leading-relaxed">{inline(joined, `p${blocks.length}`)}</p>);
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      const items = list.items.map((item, i) => <li key={i} className="my-1">{inline(item, `li${blocks.length}-${i}`)}</li>);
      blocks.push(list.ordered
        ? <ol key={blocks.length} className="list-decimal pl-6 my-2">{items}</ol>
        : <ul key={blocks.length} className="list-disc pl-6 my-2">{items}</ul>);
      list = null;
    }
  };
  const flush = () => { flushParagraph(); flushList(); };

  const tableCells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (code !== null) {
      if (/^```/.test(line)) {
        blocks.push(<pre tabIndex={resolveLink ? 0 : undefined} key={blocks.length} className="my-2 p-3 bg-wash overflow-x-auto font-mono text-xs">{code.join('\n')}</pre>);
        code = null;
      } else code.push(line);
      continue;
    }
    if (/^```/.test(line)) { flush(); code = []; continue; }

    if (resolveLink && line.trim().startsWith('|') && /^\s*\|\s*:?-{3,}/.test(lines[index + 1] ?? '')) {
      flush();
      const headers = tableCells(line);
      const rows: string[][] = [];
      index++;
      while (lines[index + 1]?.trim().startsWith('|')) rows.push(tableCells(lines[++index]));
      blocks.push(
        <div className="docs-table" key={blocks.length} tabIndex={0} role="region" aria-label={headers.join(', ')}>
          <table>
            <thead><tr>{headers.map((cell, i) => <th key={i} scope="col">{inline(cell, `th${i}`)}</th>)}</tr></thead>
            <tbody>{rows.map((row, i) => <tr key={i}>{headers.map((_, j) => <td key={j}>{inline(row[j] ?? '', `td${i}-${j}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flush();
      const level = heading[1].length;
      const Tag = `h${Math.min(level + 1, 6)}` as keyof React.JSX.IntrinsicElements;
      blocks.push(
        <Tag key={blocks.length} id={resolveLink ? headingId(heading[2]) : undefined} className={`${HEADING_SIZES[level - 1]} font-bold text-ink mt-4 mb-2`}>
          {inline(heading[2].replace(/\s+#+\s*$/, ''), `h${blocks.length}`)}
        </Tag>,
      );
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { flush(); blocks.push(<hr key={blocks.length} className="my-4 border-rule" />); continue; }
    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      flush();
      blocks.push(<blockquote key={blocks.length} className="border-l-2 border-accent pl-3 my-2 text-ink-soft italic">{inline(quote[1], `q${blocks.length}`)}</blockquote>);
      continue;
    }
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (bullet || numbered) {
      flushParagraph();
      const ordered = Boolean(numbered);
      if (!list || list.ordered !== ordered) { flushList(); list = { ordered, items: [] }; }
      list.items.push((bullet || numbered)![1]);
      continue;
    }
    if (line.trim() === '') { flush(); continue; }
    flushList();
    paragraph.push(line.trim());
  }
  if (code !== null) {
    blocks.push(<pre tabIndex={resolveLink ? 0 : undefined} key={blocks.length} className="my-2 p-3 bg-wash overflow-x-auto font-mono text-xs">{code.join('\n')}</pre>);
  }
  flush();

  return <div className={className}>{blocks}</div>;
};
