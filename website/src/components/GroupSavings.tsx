import { CircleMotif } from "./CircleMotif";
import "./group-savings.css";

export function GroupSavings() {
  return (
    <section id="group-savings" className="savings">
      <div className="container savings__inner">
        <div className="savings__visual" aria-hidden="true">
          <CircleMotif size={260} />
        </div>

        <div className="savings__copy">
          <h2 className="savings__heading">
            Save together.
            <br />
            Move forward together.
          </h2>
          <p className="savings__text">
            Join a group, contribute according to the group's plan, and take your
            turn to receive the payout. A modern way to do what people have
            always done together — save with the people they trust.
          </p>
        </div>
      </div>
    </section>
  );
}
