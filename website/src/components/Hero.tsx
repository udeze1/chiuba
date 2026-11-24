import { ArrowIcon } from "./icons";
import { Photo } from "./Photo";
import "./hero.css";

export function Hero() {
  return (
    <section id="top" className="hero">
      <div className="hero__photo">
        <Photo
          className="hero__img"
          src="/images/hero-market.jpg"
          alt="A smiling woman at an open-air market, looking at her phone"
          eager
        />
      </div>
      <div className="hero__shade" aria-hidden="true" />

      <div className="container hero__inner">
        <div className="hero__copy">
          <p className="eyebrow">Community finance, built around trust</p>
          <h1 className="hero__title">
            Money works better when people can{" "}
            <span className="hero__accent">trust the system.</span>
          </h1>
          <p className="hero__support">
            CHiUBA helps people manage everyday money and save together through
            clear records, reliable processes, and stronger financial
            relationships.
          </p>
          <div className="hero__actions">
            <a className="btn btn--green" href="#trust">
              Discover CHiUBA <ArrowIcon size={16} />
            </a>
            <a className="btn btn--outline" href="#how">
              How we build trust
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
