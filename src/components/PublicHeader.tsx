import { ArrowUpRight, Triangle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ThemeToggle } from './ThemeToggle';
import './public.css';

export const REPO_URL = 'https://github.com/lerryleer33/Modern-headless-CMS';

export function PublicHeader({ docs = false }: { docs?: boolean }) {
  const { isAuthenticated } = useAuth();

  return (
    <header className="public-header">
      <a className="public-skip" href={docs ? '#documentation' : '#main-content'}>Skip to content</a>
      <div className="public-wrap public-header-inner">
        <a className="public-brand" href="/" aria-label="Apex CMS home">
          <ApexMark />
          Apex CMS
        </a>
        <nav className="public-nav" aria-label="Main navigation">
          <a href={docs ? '/#features' : '#features'}>Features</a>
          <a href="/docs" aria-current={docs ? 'true' : undefined}>Docs</a>
          <a href="/docs/sdks">SDKs</a>
          <a href="/docs/mcp">MCP</a>
          <a className="public-github" href={REPO_URL}>GitHub <ArrowUpRight size={14} /></a>
        </nav>
        <div className="public-account">
          <ThemeToggle />
          <a className="public-button public-small" href={isAuthenticated ? '/studio' : '/login'}>
            {isAuthenticated ? 'Studio' : 'Sign in'} <ArrowUpRight size={15} />
          </a>
        </div>
      </div>
    </header>
  );
}

export function ApexMark() {
  return <span className="public-mark" aria-hidden="true"><Triangle size={17} fill="currentColor" /></span>;
}
