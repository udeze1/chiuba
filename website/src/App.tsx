import { Header } from "./components/Header";
import { Hero } from "./components/Hero";
import { EverydayMoney } from "./components/EverydayMoney";
import { GroupSavings } from "./components/GroupSavings";
import { TheIdea } from "./components/TheIdea";
import { Closing } from "./components/Closing";
import { Footer } from "./components/Footer";

export default function App() {
  return (
    <>
      <a href="#main-content" className="sr-only">
        Skip to main content
      </a>
      <Header />
      <main id="main-content">
        <Hero />
        <EverydayMoney />
        <GroupSavings />
        <TheIdea />
        <Closing />
      </main>
      <Footer />
    </>
  );
}
