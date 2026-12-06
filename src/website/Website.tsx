import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { features, paragraph, plans, priceLabel } from './content';

export function OpenApp({ outline = false }: { outline?: boolean }) {
  return <Button asChild variant={outline ? 'outline' : 'default'} className="site-button"><Link to="/publisher">Open App</Link></Button>;
}
export function WebsiteFrame({ children, publisher = false }: { children: ReactNode; publisher?: boolean }) {
  return <div className="website">
    <header className="site-header"><nav className="site-column" aria-label="Main navigation">
      <Link to="/" className="site-brand">DovePress</Link>
      <div className="site-nav-links"><Link to="/features">Features</Link><Link to="/pricing">Pricing</Link><Link to="/pricing" hash="faq">FAQ</Link></div>
      <OpenApp />
    </nav></header>
    {publisher ? children : <main className="site-column site-main">{children}</main>}
    <footer className="site-footer"><div className="site-column">
      <Link to="/" className="site-brand">DovePress</Link>
      <nav aria-label="Footer navigation"><Link to="/">Home</Link><Link to="/publisher">Open App</Link><Link to="/pricing">Pricing</Link><Link to="/features">Features</Link><Link to="/pricing" hash="faq">FAQ</Link></nav>
      <a href="mailto:hello@dovepress.app">hello@dovepress.app</a>
      <div className="site-socials">
        <a href="https://x.com/dovepressapp">X: @dovepressapp</a>
        <a href="https://www.threads.net/@dovepressapp">Threads: @dovepressapp</a>
        <a href="https://www.instagram.com/dovepressapp/">Instagram: @dovepressapp</a>
        <a href="https://www.tiktok.com/@dovepressapp">TikTok: @dovepressapp</a>
        <a href="https://www.youtube.com/@dovepressapp">YouTube: @dovepressapp</a>
      </div>
    </div></footer>
  </div>;
}
export function FeatureRows({ detail = false }: { detail?: boolean }) {
  return <div className="site-feature-list">{features.map((feature, index) => <article key={feature.id} className="site-feature">
    <span className="site-small site-muted">{String(index + 1).padStart(2, '0')}</span>
    <h3>{feature.title}</h3><p className="site-muted">{paragraph}</p>
    <img src={feature.image} alt={feature.alt} width={780} height={1688} loading="lazy" />
    {detail && <p className="site-muted">Lorem ipsum dolor sit amet, consectetur adipiscing elit. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.</p>}
  </article>)}</div>;
}
export function HomePage() {
  return <WebsiteFrame>
    <section className="site-intro"><span className="site-small site-muted">DovePress</span><h1>Lorem ipsum dolor sit amet.</h1><p className="site-muted">Consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.</p><OpenApp /><Button asChild variant="outline" className="site-button"><a href="#how-it-works">See how it works</a></Button></section>
    <section id="how-it-works"><h2>Lorem ipsum dolor sit amet.</h2><div className="site-steps">{['Lorem ipsum dolor sit amet.', 'Consectetur adipiscing elit.', 'Sed do eiusmod tempor.'].map((title, i) => <div className="site-step" key={title}><span className="site-step-number">{i + 1}</span><div><h3>{title}</h3><p className="site-muted">{i === 0 ? 'Lorem ipsum dolor sit amet, consectetur adipiscing elit.' : i === 1 ? 'Ut enim ad minim veniam, quis nostrud exercitation.' : 'Duis aute irure dolor in reprehenderit in voluptate.'}</p></div></div>)}</div></section>
    <section><div className="site-section-heading"><h2>Features</h2><Link to="/features">Features</Link></div><FeatureRows /></section>
    <section><h2>Pricing</h2><p className="site-muted">Lorem ipsum dolor sit amet. Consectetur adipiscing elit.</p><div className="site-price-summary">{plans.slice(0, 3).map(plan => <p key={plan.id}>{plan.name}: <strong>{priceLabel(plan.cents)}</strong></p>)}</div><Button asChild variant="outline" className="site-button"><Link to="/pricing">Pricing</Link></Button></section>
    <section className="site-final"><h2>Lorem ipsum dolor sit amet.</h2><p className="site-muted">Ut enim ad minim veniam, quis nostrud exercitation.</p><OpenApp /></section>
  </WebsiteFrame>;
}
export function FeaturesPage() {
  return <WebsiteFrame><section><h1>Lorem ipsum dolor sit amet.</h1><p className="site-muted">{paragraph}</p></section><section><h2>Features</h2><FeatureRows detail /></section><section><OpenApp /></section></WebsiteFrame>;
}
export function PricingPage() {
  return <WebsiteFrame><section><h1>Lorem ipsum dolor sit amet.</h1><p className="site-muted">{paragraph}</p></section><section><h2>Pricing</h2><div className="site-plans">{plans.map(plan => <article className="site-plan" key={plan.id}><h3>{plan.name}</h3><p className="site-price">{priceLabel(plan.cents)}</p><p className="site-small site-muted">{plan.basis}</p><p className="site-muted">Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p><div className="site-facts">{plan.facts.map(fact => <p key={fact}>{fact}</p>)}</div><OpenApp outline={plan.id !== 'book'} /></article>)}</div></section><section className="site-atticus"><p className="site-muted">Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p></section><section id="faq"><h2>FAQ</h2>{['Lorem ipsum dolor sit amet?', 'Consectetur adipiscing elit?', 'Sed do eiusmod tempor?', 'Ut enim ad minim veniam?'].map(question => <div className="site-faq" key={question}><h3>{question}</h3><p className="site-muted">{paragraph}</p></div>)}</section><section><OpenApp /></section></WebsiteFrame>;
}
