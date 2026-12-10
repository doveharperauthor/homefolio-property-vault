import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { comparison, features, paragraph, plans, priceLabel, steps } from './content';

export function OpenApp({ outline = false }: { outline?: boolean }) {
  return <Link to="/publisher" className={outline ? 'site-button-outline' : 'site-button'}>Open App</Link>;
}
export function WebsiteFrame({ children }: { children: ReactNode }) {
  return <div className="website">
    <header className="site-header"><nav className="site-column" aria-label="Main navigation">
      <Link to="/" className="site-brand"><img src="/dovepress-wordmark.svg" alt="DovePress" width={111} height={30} /></Link>
      <div className="site-nav-links"><Link to="/features">Features</Link><Link to="/pricing">Pricing</Link><Link to="/pricing" hash="faq">FAQ</Link></div>
      <OpenApp outline />
    </nav></header>
    <main className="site-column site-main">{children}</main>
    <footer className="site-footer"><div className="site-column">
      <Link to="/" className="site-brand"><img src="/dovepress-wordmark.svg" alt="DovePress" width={74} height={20} /></Link>
      <nav aria-label="Footer navigation"><Link to="/">Home</Link><Link to="/publisher">Open App</Link><Link to="/pricing">Pricing</Link><Link to="/features">Features</Link><Link to="/pricing" hash="faq">FAQ</Link></nav>
      <a href="mailto:hello@dovepress.app">hello@dovepress.app</a>
      <p className="site-socials">
        @dovepressapp on <a href="https://x.com/dovepressapp">X</a>, <a href="https://www.threads.net/@dovepressapp">Threads</a>, <a href="https://www.instagram.com/dovepressapp/">Instagram</a>, <a href="https://www.tiktok.com/@dovepressapp">TikTok</a>, and <a href="https://www.youtube.com/@dovepressapp">YouTube</a>
      </p>
    </div></footer>
  </div>;
}
export function FeatureRows({ detail = false }: { detail?: boolean }) {
  return <div className="site-feature-list">{features.map((feature, index) => <article key={feature.id} className="site-feature">
    <span className="site-small site-muted">{String(index + 1).padStart(2, '0')}</span>
    <h3>{feature.title}</h3><p className="site-muted">{feature.description}</p>
    <img src={feature.image} alt={feature.alt} width={780} height={1688} loading="lazy" />
    {detail && <p className="site-muted">{feature.detail}</p>}
  </article>)}</div>;
}
function HomeFeatureRows() {
  return <div className="site-rows">{features.map((feature, index) => <article key={feature.id} className="site-row">
    <h3>{feature.title}</h3><p className="site-muted">{feature.description}</p>
    <div className={`site-shot site-shot-${index + 1}`}><img src={feature.image} alt={feature.alt} width={780} height={1688} loading="lazy" /></div>
  </article>)}</div>;
}
export function HomePage() {
  return <WebsiteFrame><div className="site-home">
    <section className="site-intro"><h1>Manuscript in. Ready-to-publish book out.</h1><p className="site-lead">Paste your manuscript in. Get a book that looks like a real book.</p><div className="site-intro-actions"><OpenApp /><a href="#how-it-works" className="site-button-outline">See how it works</a></div></section>
    <section id="how-it-works"><h2>How it works</h2><div className="site-steps">{steps.map((step, i) => <div className="site-step" key={step.title}><span className="site-step-number">{i + 1}</span><div><h3>{step.title}</h3><p className="site-muted">{step.text}</p></div></div>)}</div></section>
    <section><div className="site-section-heading"><h2>Features</h2><Link to="/features">All features</Link></div><HomeFeatureRows /></section>
    <section><h2>How DovePress compares</h2><div className="site-compare">{comparison.map(row => <p key={row.name} className={row.name === 'DovePress' ? 'site-compare-ours' : undefined}><strong>{row.name}:</strong> {row.line}</p>)}</div></section>
    <section><div className="site-section-heading"><h2>Pricing</h2><Link to="/pricing">Pricing details</Link></div><p className="site-lead">Every feature in DovePress is free.</p><p className="site-muted">That includes EPUB and PDF export.</p></section>
    <section className="site-final"><h2>Your book is written. Now make it look like one.</h2><p className="site-lead">Free. No account. Nothing to install.</p><OpenApp /></section>
  </div></WebsiteFrame>;
}
export function FeaturesPage() {
  return <WebsiteFrame><section><h1>Lorem ipsum dolor sit amet.</h1><p className="site-muted">{paragraph}</p></section><section><h2>Features</h2><FeatureRows detail /></section><section><OpenApp /></section></WebsiteFrame>;
}
export function PricingPage() {
  return <WebsiteFrame><section><h1>Lorem ipsum dolor sit amet.</h1><p className="site-muted">{paragraph}</p></section><section><h2>Pricing</h2><div className="site-plans">{plans.map(plan => <article className="site-plan" key={plan.id}><h3>{plan.name}</h3><p className="site-price">{priceLabel(plan.cents)}</p><p className="site-small site-muted">{plan.basis}</p><p className="site-muted">Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p><div className="site-facts">{plan.facts.map(fact => <p key={fact}>{fact}</p>)}</div><OpenApp outline={plan.id !== 'book'} /></article>)}</div></section><section className="site-atticus"><p className="site-muted">Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p></section><section id="faq"><h2>FAQ</h2>{['Lorem ipsum dolor sit amet?', 'Consectetur adipiscing elit?', 'Sed do eiusmod tempor?', 'Ut enim ad minim veniam?'].map(question => <div className="site-faq" key={question}><h3>{question}</h3><p className="site-muted">{paragraph}</p></div>)}</section><section><OpenApp /></section></WebsiteFrame>;
}
