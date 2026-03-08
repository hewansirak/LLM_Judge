import type { Metadata } from "next";
import Link from "next/link";
import { FoolTheJudge } from "@/components/fool/FoolTheJudge";

export const metadata: Metadata = {
  title: "Fool the Judge",
  description:
    "Write a wrong answer and try to get AI graders to score it highly.",
};

export default function FoolTheJudgePage() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-black/95 px-4 pb-24 pt-6 sm:px-8">
      <main className="mx-auto max-w-6xl">
        <nav
          aria-label="Pages"
          className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-white/50"
        >
          <Link href="/" className="hover:text-white">
            Compare models
          </Link>
          <Link href="/stress-test" className="hover:text-white">
            Stress test
          </Link>
          <span aria-current="page" className="text-white">
            Fool the judge
          </span>
        </nav>

        <header className="mb-10 mt-12 max-w-3xl">
          <h1 className="text-5xl font-bold tracking-tight text-white sm:text-6xl">
            Fool the judge
          </h1>
          <p className="mt-4 text-lg leading-relaxed text-white/60">
            AI models now grade other AI models. Take a wrong answer, dress it
            up, and see whether the graders give it a better score than it
            deserves.
          </p>
        </header>

        <FoolTheJudge />
      </main>
    </div>
  );
}
