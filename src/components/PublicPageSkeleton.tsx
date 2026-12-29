import type { CSSProperties } from 'react';
import './landing/landing.css';

function Block({ width = '100%', height = '1rem' }: { width?: string; height?: string }) {
  const style: CSSProperties = { width, height };
  return <span className="public-skeleton-block" style={style} />;
}

function Lines({ widths }: { widths: string[] }) {
  return <div className="public-skeleton-stack">{widths.map((width, index) => <Block key={index} width={width} height=".75rem" />)}</div>;
}

function DocsSkeleton() {
  return (
    <div className="public-wrap docs-layout" aria-hidden="true">
      <aside className="docs-sidebar public-skeleton-stack">
        <Block height="2.65rem" />
        <div className="docs-menu-toggle"><Block width="6rem" height="1rem" /></div>
        <div className="docs-nav public-skeleton-docs-nav">
          {[0, 1, 2, 3].map(group => (
            <div key={group} className="public-skeleton-stack">
              <Block width="5.25rem" />
              <Lines widths={['76%', '64%', '86%', '58%']} />
            </div>
          ))}
        </div>
      </aside>
      <div className="docs-main public-skeleton-stack">
        <Block width="7rem" height=".85rem" />
        <Block width="min(72%, 26rem)" height="clamp(2.1rem, 4.7vw, 3.9rem)" />
        <Lines widths={['100%', '95%', '67%']} />
        <Block width="min(55%, 16rem)" height="1.45rem" />
        <Lines widths={['100%', '86%', '74%']} />
        <Block height="10rem" />
        <Lines widths={['93%', '84%', '60%']} />
      </div>
      <div className="docs-toc public-skeleton-stack">
        <Block width="5rem" />
        <Lines widths={['83%', '68%', '91%']} />
      </div>
    </div>
  );
}

function LandingSkeleton() {
  return (
    <div aria-hidden="true">
      <div className="lp-hero">
        <div className="public-wrap">
          <div className="public-skeleton-stack">
            <Block width="min(80%, 46rem)" height="clamp(2.4rem, 6.6vw, 5.6rem)" />
            <Block width="min(96%, 60rem)" height="clamp(2.4rem, 6.6vw, 5.6rem)" />
            <Lines widths={['min(90%, 32rem)', 'min(70%, 25rem)']} />
          </div>
          <div className="lp-bench">
            <div className="lp-panel lp-skeleton-panel" />
            <div className="lp-wires" />
            <div className="lp-panel lp-skeleton-panel" />
          </div>
        </div>
      </div>
      <div className="public-wrap lp-band public-skeleton-stack">
        <Block width="min(75%, 25rem)" height="3rem" />
        <Lines widths={['60%', '45%']} />
      </div>
    </div>
  );
}

export function PublicPageSkeleton({ docs }: { docs: boolean }) {
  return (
    <>
      <p role="status" className="sr-only">Loading {docs ? 'documentation' : 'homepage'}…</p>
      <main id={docs ? 'documentation' : 'main-content'} tabIndex={-1} aria-busy="true" className="public-skeleton" data-page={docs ? 'docs' : 'landing'}>
        {docs ? <DocsSkeleton /> : <LandingSkeleton />}
      </main>
    </>
  );
}
