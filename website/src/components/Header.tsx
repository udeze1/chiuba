import { BrandMark } from "./BrandMark";
import "./header.css";

export function Header() {
  return (
    <header className="site-header">
      <div className="container site-header__inner">
        {/* Absolute-with-anchor (/#section) rather than bare #section — on
            the homepage itself the browser still treats it as a same-
            document scroll, no reload, but this form stays correct if a
            second page is ever added later. */}
        <a href="/" className="site-header__brand" aria-label="CHiUBA — home">
          <BrandMark size={24} />
          <span>CHiUBA</span>
        </a>
        <nav className="site-header__nav" aria-label="Page sections">
          <a href="/#everyday-money">Everyday Money</a>
          <a href="/#group-savings">Group Savings</a>
          <a href="/#idea">About</a>
        </nav>
      </div>
    </header>
  );
}
