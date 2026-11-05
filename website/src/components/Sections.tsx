import type { ComponentType } from "react";
import {
  ArrowIcon,
  BinocularsIcon,
  CalendarIcon,
  EyeIcon,
  GrowthIcon,
  PeopleIcon,
  PhoneIcon,
  PinIcon,
  ShieldIcon,
  StoreIcon,
  TargetIcon,
} from "./icons";
import { Photo } from "./Photo";
import "./sections.css";

type IconType = ComponentType<{ size?: number }>;

const PRINCIPLES: { icon: IconType; title: string; text: string }[] = [
  { icon: EyeIcon, title: "Transparency", text: "Every contribution, clearly recorded." },
  { icon: PeopleIcon, title: "Accountability", text: "Clear obligations. Visible progress." },
  { icon: ShieldIcon, title: "Protection", text: "Thoughtful safeguards for group commitments." },
];

export function Principle() {
  return (
    <section id="trust" className="section section--cream">
      <div className="container principle">
        <div className="principle__lead">
          <p className="eyebrow eyebrow--dark">The CHiUBA principle</p>
          <h2 className="h2">
            Trust is not a promise. It is a system.
          </h2>
          <p className="body-muted">
            Real trust comes from consistent actions, clear processes and people
            who are accountable to each other.
          </p>
        </div>
        <ul className="cols cols--3">
          {PRINCIPLES.map(({ icon: Icon, title, text }) => (
            <li key={title} className="col">
              <span className="col__icon"><Icon size={30} /></span>
              <h3 className="h3">{title}</h3>
              <p className="body-muted">{text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const STEPS = [
  { title: "Bring your group together", text: "Friends, family, traders or community members." },
  { title: "Agree on the rules", text: "Set the contribution, cycle and payout terms." },
  { title: "Track contributions and payouts", text: "Everyone sees the progress, all in one place." },
];

export function HowItWorks() {
  return (
    <section id="how" className="split">
      <div className="split__photo split__photo--left">
        <Photo
          className="split__img"
          src="/images/group-circle.jpg"
          alt="A group of women gathered in a circle at a community meeting"
        />
      </div>
      <div className="split__copy">
        <div className="split__copy-inner">
          <p className="eyebrow eyebrow--dark">How it works</p>
          <h2 className="h2">Built for the way people already save.</h2>
          <p className="body-muted">
            CHiUBA brings structure to what already works in our communities —
            group savings. We make it simpler, clearer and more reliable.
          </p>
          <ol className="steps">
            {STEPS.map(({ title, text }, i) => (
              <li key={title} className="steps__item">
                <span className="steps__num">{i + 1}</span>
                <div>
                  <h3 className="h3">{title}</h3>
                  <p className="body-muted">{text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

const RETURNS: { icon: IconType; title: string; text: string }[] = [
  { icon: CalendarIcon, title: "Reliable cycles", text: "Payouts when they should happen." },
  { icon: PhoneIcon, title: "Less stress", text: "Simple to use, easy to manage." },
  { icon: EyeIcon, title: "Shared visibility", text: "Everyone sees the progress." },
  { icon: PeopleIcon, title: "Confidence to save again", text: "Because it works." },
];

export function Community() {
  return (
    <section className="section section--cream section--ruled">
      <div className="container community">
        <h2 className="h2">
          More than a platform. A community.
        </h2>
        <ul className="cols cols--4">
          {RETURNS.map(({ icon: Icon, title, text }) => (
            <li key={title} className="col">
              <span className="col__icon"><Icon size={28} /></span>
              <h3 className="h3">{title}</h3>
              <p className="body-muted">{text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function MissionVision() {
  return (
    <section id="vision" className="section section--forest">
      <div className="container mv">
        <div className="mv__item">
          <span className="mv__icon"><TargetIcon size={36} /></span>
          <p className="eyebrow">Our mission</p>
          <p className="mv__text">
            Make everyday money and group savings simpler, clearer and more
            dependable for the people who rely on them.
          </p>
        </div>
        <div className="mv__item">
          <span className="mv__icon"><BinocularsIcon size={36} /></span>
          <p className="eyebrow">Our vision</p>
          <p className="mv__text">
            Build trusted financial infrastructure that helps communities and
            local economies save, trade and grow.
          </p>
        </div>
      </div>
    </section>
  );
}

export function LocalRoots() {
  return (
    <section className="roots">
      <div className="roots__photo">
        <Photo
          className="roots__img"
          src="/images/enugu-hills.jpg"
          alt="The hills and rooftops of Enugu at dusk"
        />
        <span className="roots__label" aria-hidden="true">ENUGU</span>
      </div>
      <div className="roots__fade" aria-hidden="true" />
      <div className="container roots__inner">
        <div className="roots__copy">
          <p className="eyebrow eyebrow--dark">Local roots. Longer reach.</p>
          <h2 className="h2">Starting close to home. Built for a wider future.</h2>
          <p className="body-muted">
            We are learning from our communities in Enugu and the Southeast. We
            are earning trust through real service, and will only expand when
            the model works.
          </p>
          <p className="roots__place">
            <PinIcon size={20} /> Enugu / Southeast Nigeria
          </p>
        </div>
      </div>
    </section>
  );
}

const JOURNEY: { icon: IconType; title: string; text: string; future?: boolean }[] = [
  { icon: PeopleIcon, title: "Group savings", text: "The foundation of our community." },
  { icon: PhoneIcon, title: "Everyday financial utilities", text: "", future: true },
  { icon: StoreIcon, title: "Trusted merchant relationships", text: "", future: true },
  { icon: GrowthIcon, title: "Community economic infrastructure", text: "", future: true },
];

export function Journey() {
  return (
    <section id="journey" className="section section--cream">
      <div className="container journey">
        <p className="eyebrow eyebrow--dark">Our journey</p>
        <h2 className="h2 journey__title">
          A bigger vision, built one dependable experience at a time.
        </h2>
        <ul className="journey__list">
          {JOURNEY.map(({ icon: Icon, title, text, future }, i) => (
            <li key={title} className="journey__item">
              <span className="col__icon"><Icon size={28} /></span>
              <h3 className="h3">{title}</h3>
              {text && <p className="body-muted">{text}</p>}
              {future && <span className="pill">Future direction</span>}
              {i < JOURNEY.length - 1 && (
                <span className="journey__arrow" aria-hidden="true">
                  <ArrowIcon size={18} />
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function Closing() {
  return (
    <section className="closing">
      <div className="closing__photo" aria-hidden="true">
        <Photo className="closing__img" src="/images/enugu-hills-wide.jpg" alt="" />
      </div>
      <div className="container closing__inner">
        <div>
          <p className="eyebrow">A stronger tomorrow</p>
          <h2 className="closing__title">
            Build a stronger financial future with{" "}
            <span className="hero__accent closing__underline">CHiUBA.</span>
          </h2>
        </div>
        <a className="btn btn--green" href="#top">
          Explore CHiUBA <ArrowIcon size={16} />
        </a>
      </div>
    </section>
  );
}
