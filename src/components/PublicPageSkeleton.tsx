import type { CSSProperties } from 'react';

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
      <div className="public-hero">
        <div className="public-wrap public-hero-grid">
          <div className="public-skeleton-stack">
            <Block width="11rem" height=".8rem" />
            <div className="public-skeleton-title">
              <Block width="100%" height="100%" />
              <Block width="73%" height="100%" />
              <Block width="45%" height="100%" />
            </div>
            <Lines widths={['83%', '77%', '54%']} />
            <div className="public-actions">
              <Block width="8.4rem" height="2.875rem" />
              <Block width="9.75rem" height="2.875rem" />
            </div>
          </div>
          <div className="public-example">
            <div className="public-example-heading">
              <Block width="min(65%, 14rem)" height="1.4rem" />
              <Block width="5rem" height="1rem" />
            </div>
            <div className="public-example-schema">
              <Block width="7rem" height="1.6rem" />
              <Block width="min(45%, 10rem)" height="1.1rem" />
            </div>
            <div className="public-example-body public-skeleton-stack">
              <Block width="8.5rem" height="1.65rem" />
              <Block width="8rem" height=".8rem" />
              <Lines widths={['90%', '64%', '80%', '57%', '43%', '67%', '37%', '56%']} />
              <Block width="10rem" height=".75rem" />
            </div>
          </div>
        </div>
      </div>
      <div className="public-wrap public-section">
        <Block width="min(75%, 25rem)" height="2.5rem" />
        <div className="public-card-grid">
          {[0, 1, 2].map(card => (
            <div className="public-card" key={card}>
              <Block width="44px" height="44px" />
              <Block width="68%" height="1.1rem" />
              <Lines widths={['100%', '78%']} />
              <Block width="54%" height=".85rem" />
            </div>
          ))}
        </div>
      </div>
      <div className="public-studio">
        <div className="public-wrap public-section">
          <Block width="min(75%, 24rem)" height="2.5rem" />
          <div className="public-feature-grid">
            {Array.from({ length: 9 }, (_, index) => (
              <div className="public-feature" key={index}>
                <Block width="21px" height="21px" />
                <div className="public-skeleton-stack">
                  <Block width="75%" height="1.1rem" />
                  <Lines widths={['100%', '89%', '66%']} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="public-wrap public-section public-deploy">
        <div className="public-skeleton-stack">
          <Block width="min(100%, 34rem)" height="2.5rem" />
          <Lines widths={['80%', '60%']} />
        </div>
        <Block width="10rem" height="2.875rem" />
      </div>
      <div className="public-footer">
        <div className="public-wrap">
          <Block width="6rem" height="1.2rem" />
          <Block width="10rem" height=".85rem" />
        </div>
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
