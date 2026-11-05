import { BrandMark } from "./BrandMark";
import "./header.css";

export function Header() {
  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <a href="/" className="site-header__brand" aria-label="CHiUBA — home">
          <BrandMark size={26} />
          <span>CHiUBA</span>
        </a>
        <nav className="site-header__nav" aria-label="Page sections">
          <a href="/#trust">Trust &amp; Protection</a>
          <a href="/#how">How It Works</a>
          <a href="/#vision">Our Vision</a>
          <a href="/#journey">Our Journey</a>
        </nav>
        <a className="btn btn--outline site-header__help" href="mailto:chiuba369@gmail.com">
          Help
        </a>
      </div>
    </header>
  );
}
