import { BrandMark } from "./BrandMark";
import { PinIcon } from "./icons";
import "./footer.css";

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="site-footer">
      <div className="container">
        <div className="site-footer__top">
          <div className="site-footer__brand">
            <BrandMark size={26} />
            <span>CHiUBA</span>
          </div>
          <p className="site-footer__tag">
            Community finance — building trust infrastructure for the ecosystem.
          </p>
          <nav className="site-footer__links" aria-label="Footer">
            <a href="/#trust">Trust &amp; Protection</a>
            <a href="/#how">How It Works</a>
            <a href="/#vision">Our Vision</a>
            <a href="mailto:chiuba369@gmail.com">Help</a>
          </nav>
        </div>
        <div className="site-footer__bottom">
          <p>© {year} CHiUBA. All rights reserved.</p>
          <p className="site-footer__place">
            <PinIcon size={16} /> Enugu, Nigeria
          </p>
        </div>
      </div>
    </footer>
  );
}
