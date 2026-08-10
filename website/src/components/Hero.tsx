import { BrandMark } from "./BrandMark";
import "./hero.css";

export function Hero() {
  return (
    <section id="top" className="hero">
      <div className="hero__glow hero__glow--green" aria-hidden="true" />
      <div className="hero__glow hero__glow--gold" aria-hidden="true" />

      <div className="container hero__inner">
        <div className="hero__mark">
          <BrandMark size={56} />
        </div>

        <h1 className="hero__title">CHiUBA</h1>
        <p className="hero__tagline">Your money, all in one place.</p>
        <p className="hero__support">
          Everyday money utilities, payments, groceries, money storage, and group
          savings — brought together into one simple, dependable financial
          experience.
        </p>
      </div>

      <div className="hero__stage" aria-hidden="true">
        <div className="hero__ascend">
          <span className="hero__step hero__step--1" />
          <span className="hero__step hero__step--2" />
          <span className="hero__step hero__step--3" />
          <span className="hero__step hero__step--4" />
        </div>
      </div>
    </section>
  );
}
