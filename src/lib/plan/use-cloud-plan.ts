import { useEffect, useRef, useState } from "react";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useEntitlement } from "@/lib/billing/use-entitlement";
import {
  FREE_ACCOUNT_LIMIT,
  FREE_CONTRIBUTION_LIMIT,
  FREE_INCOME_LIMIT,
  clampPlan,
} from "@/lib/billing/limits";
import { planForSignedInUser } from "./cloud-hydrate";
import { claimWorkspaceForUser, clearLocalMachRunWorkspace } from "./clear-local";
import { appendMilitaryIncome, appendQuizAccount, consumeHeldQuizPlan, quizPlanHeld } from "./quiz-plan";
import { ensurePlan } from "./defaults";
import { loadMachPlan, saveMachPlan } from "./plan-api";
import { usePlanStore } from "./store";
import { useProfileStore } from "./profile-store";
import type { Plan } from "./types";

function payloadToSave(plan: Plan, profileId?: string) {
  const lib = useProfileStore.getState();
  if (lib.profiles.length > 1) {
    return lib.asLibraryFor(plan, profileId ?? lib.activeId);
  }
  return plan;
}

/** Always pair the live household with the profile on screen. Never mix. */
function payloadFromLiveStores() {
  const live = usePlanStore.getState().plan;
  const { activeId } = useProfileStore.getState();
  return payloadToSave(live, activeId);
}

/** The saved household, read without putting it on screen. */
function readPersistedPlan(): Plan | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem("mach-plan-v4");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { state?: { plan?: Plan } };
    if (!parsed?.state?.plan) return null;
    return ensurePlan(parsed.state.plan);
  } catch {
    return null;
  }
}

export function useCloudPlan() {
  const { user, isPending } = useCurrentUserState();
  const ent = useEntitlement();
  const plan = usePlanStore((s) => s.plan);
  const setPlan = usePlanStore((s) => s.setPlan);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "guest">("guest");
  const [cloudReady, setCloudReady] = useState(false);
  const userId = user?.id ?? null;
  const heldQuiz = useRef<ReturnType<typeof consumeHeldQuizPlan> | undefined>(undefined);
  const appliedHold = useRef(false);
  function takeHeld() {
    if (heldQuiz.current === undefined) {
      heldQuiz.current = quizPlanHeld() ? consumeHeldQuizPlan() : null;
    }
    return heldQuiz.current;
  }

  useEffect(() => {
    if (!ent.signedIn || ent.paid) return;
    const current = usePlanStore.getState().plan;
    const view = clampPlan(current, FREE_ACCOUNT_LIMIT, FREE_CONTRIBUTION_LIMIT, FREE_INCOME_LIMIT);
    if (
      view.portfolios.length === current.portfolios.length &&
      view.contributions.length === current.contributions.length &&
      (view.incomes?.length ?? 0) === (current.incomes?.length ?? 0)
    ) {
      return;
    }
    setPlan(view);
  }, [ent.signedIn, ent.paid, plan, setPlan]);

  useEffect(() => {
    if (isPending) return;
    if (!userId) {
      const held = takeHeld();
      if (held && !held.add) {
        setPlan(held.plan);
        useProfileStore.getState().hydrateFromPlan(held.plan);
      } else if (!held) {
        clearLocalMachRunWorkspace();
      }
      setCloudReady(false);
      setStatus("guest");
      return;
    }
    let cancelled = false;
    setCloudReady(false);
    const switchedAccount = claimWorkspaceForUser(userId);
    const local = readPersistedPlan() ?? usePlanStore.getState().plan;
    void loadMachPlan()
      .then(async (saved) => {
        if (cancelled || appliedHold.current) {
          if (!cancelled) {
            setCloudReady(true);
            setStatus("saved");
          }
          return;
        }
        const held = takeHeld();
        const cloudPlan =
          saved && typeof saved === "object" && "plan" in saved ? saved.plan : saved;
        const library =
          saved && typeof saved === "object" && "library" in saved ? saved.library : null;
        if (library) useProfileStore.getState().hydrateLibrary(library);
        else useProfileStore.getState().resetLibrary();
        const base = planForSignedInUser({
          local,
          cloudPlan: cloudPlan ?? null,
          library,
          switchedAccount,
        });
        if (!library) useProfileStore.getState().hydrateFromPlan(base);
        const next = held?.add
          ? appendQuizAccount(base, held.plan)
          : held?.income
            ? appendMilitaryIncome(base, held.plan)
            : held
              ? held.plan
              : base;
        if (held) {
          appliedHold.current = true;
          useProfileStore.getState().hydrateFromPlan(next);
        }
        setPlan(next);
        await Promise.all([
          Promise.resolve(usePlanStore.persist.rehydrate()),
          Promise.resolve(useProfileStore.persist.rehydrate()),
        ]);
        if (cancelled) return;
        setCloudReady(true);
        setStatus("saved");
      })
      .catch(async () => {
        if (cancelled) return;
        try {
          await Promise.all([
            Promise.resolve(usePlanStore.persist.rehydrate()),
            Promise.resolve(useProfileStore.persist.rehydrate()),
          ]);
        } catch {
          /* the account still opens if this browser copy cannot be read */
        }
        if (cancelled) return;
        setCloudReady(true);
        setStatus("idle");
      });
    return () => {
      cancelled = true;
    };
  }, [userId, isPending, setPlan]);

  useEffect(() => {
    if (!userId || !cloudReady) return;
    setStatus("saving");
    const t = window.setTimeout(() => {
      void saveMachPlan({ data: payloadFromLiveStores() })
        .then(() => setStatus("saved"))
        .catch(() => setStatus("idle"));
    }, 700);
    return () => window.clearTimeout(t);
  }, [plan, userId, cloudReady]);

  async function saveNow(next?: Plan) {
    if (!userId) return;
    setStatus("saving");
    try {
      const live = next ?? usePlanStore.getState().plan;
      await saveMachPlan({ data: payloadToSave(live) });
      setStatus("saved");
    } catch {
      setStatus("idle");
    }
  }

  return { status, saveNow, signedIn: Boolean(userId), cloudReady };
}
