import {
  BillsIcon,
  GroceriesIcon,
  HoldMoneyIcon,
  ManagePaymentsIcon,
  SendReceiveIcon,
} from "./icons";
import "./everyday-money.css";

const ITEMS = [
  {
    icon: SendReceiveIcon,
    title: "Send and receive money",
    text: "Move money to and from the people you deal with every day, without friction.",
  },
  {
    icon: BillsIcon,
    title: "Pay bills",
    text: "Electricity, airtime, data, and the everyday bills that keep life running.",
  },
  {
    icon: GroceriesIcon,
    title: "Buy groceries",
    text: "Everyday spending, covered — from the market to the mall.",
  },
  {
    icon: HoldMoneyIcon,
    title: "Hold money",
    text: "A safe place for your money to sit, ready whenever you need it.",
  },
  {
    icon: ManagePaymentsIcon,
    title: "Manage everyday payments",
    text: "One clear view of your money, instead of scattered across many places.",
  },
];

export function EverydayMoney() {
  return (
    <section id="everyday-money" className="money">
      <div className="container">
        <h2 className="money__heading">Everyday Money</h2>
        <p className="money__lead">
          The financial parts of daily life, brought into one place.
        </p>

        <ul className="money__list">
          {ITEMS.map(({ icon: Icon, title, text }) => (
            <li key={title} className="money__item">
              <span className="money__icon">
                <Icon size={26} />
              </span>
              <h3 className="money__item-title">{title}</h3>
              <p className="money__item-text">{text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
