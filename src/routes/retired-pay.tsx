import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { pageHead } from "@/lib/seo";
import { CalculatorDesktopFooter, RetiredPayPhoneFooter } from "@/components/meridian/mach-mark";
import { RetiredPayQuiz, type RetiredPayHandoff } from "@/components/meridian/retired-pay-quiz";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { isRealUser } from "@/lib/auth/gates";
import { writeActPlace } from "@/lib/act-place";
import { clearAllStoredRuns } from "@/lib/plan/last-run";
import { armQuizOpen, holdQuizPlan, militaryIncomePlan } from "@/lib/plan/quiz-plan";
import { usePlanStore } from "@/lib/plan/store";
import { useProfileStore } from "@/lib/plan/profile-store";

export const Route = createFileRoute("/retired-pay")({
  head: () =>
    pageHead({
      title: "Military Retirement Pay Calculator | MACH RUN",
      description:
        "Free military retirement pay calculator for High-3, BRS, REDUX, and Final Pay. The pre-tax retired paycheck DFAS would start, from official basic-pay tables.",
      path: "/retired-pay",
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@type": "WebApplication",
          name: "Military Retirement Pay Calculator",
          applicationCategory: "FinanceApplication",
          operatingSystem: "Web",
          url: "https://machrun.com/retired-pay",
          description:
            "Free military retirement pay calculator for High-3, BRS, REDUX, and Final Pay. The pre-tax retired paycheck DFAS would start, from official basic-pay tables.",
          offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
          provider: { "@type": "Organization", name: "MACH RUN", url: "https://machrun.com" },
        },
      ],
    }),
  component: RetiredPayPage,
});

function RetiredPayPage() {
  const navigate = useNavigate();
  const { user } = useCurrentUserState();
  const signedIn = isRealUser(user);

  function openFull(handoff: RetiredPayHandoff | null) {
    if (!handoff) {
      void navigate({ to: "/", replace: true });
      return;
    }
    const plan = militaryIncomePlan({
      monthly: handoff.monthly,
      startDate: handoff.startDate,
      firstName: handoff.firstName,
    });
    if (signedIn) {
      holdQuizPlan(plan, "income");
    } else {
      holdQuizPlan(plan);
      clearAllStoredRuns();
      usePlanStore.getState().setPlan(plan);
      useProfileStore.getState().hydrateFromPlan(plan);
    }
    armQuizOpen("income");
    writeActPlace(null);
    void navigate({ to: "/", replace: true });
  }

  return (
    <main className="flex min-h-svh flex-col overflow-x-hidden bg-[#f3f0e8] text-[#1a2330]">
      <header className="canopy-bar flex flex-col items-center pb-3">
        <div className="flex w-full justify-center bg-white px-4 pt-3">
          <img src="/brand/mach-run-logo-quiz.png" alt="MACH RUN" className="h-16 w-auto sm:h-[4.5rem]" />
        </div>
        <h1 className="mt-2 text-center text-sm font-bold leading-snug tracking-[0.12em] text-white">
          Free Military Retirement Pay Calculator
        </h1>
        <p className="mt-1 px-4 text-center text-xs leading-snug text-white/80">Current DOW pay tables: 2026</p>
      </header>
      <RetiredPayQuiz onOpen={openFull} />
      <RetiredPayPhoneFooter />
      <CalculatorDesktopFooter />
    </main>
  );
}
