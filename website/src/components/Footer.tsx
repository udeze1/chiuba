import { BrandMark } from "./BrandMark";
import "./footer.css";

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="site-footer">
      <div className="container site-footer__inner">
        <div className="site-footer__brand">
          <BrandMark size={20} />
          <span>CHiUBA</span>
        </div>

        <nav className="site-footer__links" aria-label="Footer">
          <a href="/#idea">About</a>
          <a href="mailto:chiuba369@gmail.com">Support</a>
        </nav>

        <p className="site-footer__copyright">© {year} CHiUBA. All rights reserved.</p>
      </div>
    </footer>
  );
}
