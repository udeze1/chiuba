import { Header } from "./components/Header";
import { Hero } from "./components/Hero";
import {
  Closing,
  Community,
  HowItWorks,
  Journey,
  LocalRoots,
  MissionVision,
  Principle,
} from "./components/Sections";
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
        <Principle />
        <HowItWorks />
        <Community />
        <MissionVision />
        <LocalRoots />
        <Journey />
        <Closing />
      </main>
      <Footer />
    </>
  );
}
