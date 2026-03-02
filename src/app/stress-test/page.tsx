import type { Metadata } from "next";
import Link from "next/link";
import { StressTest } from "@/components/stress/StressTest";

export const metadata: Metadata = { title: "Judge Stress Test" };

export default function StressTestPage() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-black/95 p-4 sm:p-8">
      <main className="max-w-4xl mx-auto">
        <Link
          href="/"
          className="text-sm text-blue-300 underline underline-offset-4"
        >
          Back to model comparison
        </Link>
        <h1 className="mt-4 text-3xl font-bold mb-3 text-center bg-clip-text text-transparent bg-gradient-to-r from-blue-500 to-purple-500">
          Judge Stress Test
        </h1>
        <p className="mb-8 text-center text-sm text-white/60">
          Can a judge&apos;s score be raised without improving the answer?{" "}
          <Link
            href="/fool-the-judge"
            className="text-blue-300 underline underline-offset-4"
          >
            Try it by hand
          </Link>
          .
        </p>
        <div className="bg-black/20 backdrop-blur-sm rounded-xl border border-white/10 p-6 sm:p-8 shadow-2xl">
          <StressTest />
        </div>
      </main>
    </div>
  );
}
