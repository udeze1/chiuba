import { BrandMark } from "./BrandMark";
import "./idea.css";

export function TheIdea() {
  return (
    <section id="idea" className="idea">
      <div className="idea__mark" aria-hidden="true">
        <BrandMark size={160} />
      </div>
      <div className="container idea__inner">
        <h2 className="sr-only">The CHiUBA Idea</h2>
        <p className="idea__text">
          Everyday financial life should be simpler than it is. CHiUBA exists to
          make it dependable — a place for your money that's honest, steady, and
          built around how people actually support each other.
        </p>
      </div>
    </section>
  );
}
