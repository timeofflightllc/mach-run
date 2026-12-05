import { monthAfter, monthEnd } from "./dates.ts";
import { nextSequentialRaise, stepsAfterPaycheckEnd, usablePaySteps } from "./pay-steps.ts";
import { paycheckToFollow } from "./prior-paycheck.ts";
import type { IncomeKind, IncomeStream, PayStep } from "./types.ts";

/** One screen in the income sheet. A raise the user already added is its own step. */
export type IncomeDraftStep =
  | { id: "name" }
  | { id: "who" }
  | { id: "paycheck" }
  | { id: "amount" }
  | { id: "military" }
  | { id: "dates" }
  | { id: "raise" }
  | { id: "save" }
  | { id: "raise-item"; raiseId: string };

export type RaiseAnswer = "unset" | "no" | "yes";

/** Not stored on the income. Unset cannot be saved. Known is the typed amount. */
export type MilitaryAnswer = "unset" | "known";

/** A copy of one income plus the step on screen. It is not in plan.incomes. */
export type IncomeDraft = {
  income: IncomeStream;
  step: IncomeDraftStep;
  raiseAnswer: RaiseAnswer;
  militaryAnswer: MilitaryAnswer;
};

const DRAFT_KINDS = new Set<IncomeKind>([
  "salary",
  "bonus",
  "allowance",
  "pension",
  "military",
  "other",
  "other_retirement",
]);

export function isDraftIncomeKind(kind: IncomeKind): boolean {
  return DRAFT_KINDS.has(kind);
}

function earnedKind(kind: IncomeKind): boolean {
  return kind === "salary" || kind === "bonus" || kind === "allowance";
}

function asksWho(kind: IncomeKind): boolean {
  return kind === "salary" || kind === "bonus";
}

function stepKey(step: IncomeDraftStep): string {
  return step.id === "raise-item" ? `raise-item:${step.raiseId}` : step.id;
}

function lastDay(value: string | null | undefined): string | null {
  if (!value) return null;
  return monthEnd(value) || null;
}

/** The screens for this kind. VA and Social Security are not in the list. */
export function draftSteps(draft: IncomeDraft): IncomeDraftStep[] {
  const kind = draft.income.kind;
  const steps: IncomeDraftStep[] = [{ id: "name" }];
  if (!isDraftIncomeKind(kind)) return steps;
  if (asksWho(kind)) steps.push({ id: "who" });
  if (earnedKind(kind)) {
    steps.push({ id: "paycheck" }, { id: "dates" }, { id: "raise" });
    if (draft.raiseAnswer === "yes") {
      const raises = [...(draft.income.paySteps ?? [])].sort((a, b) => {
        if (a.startDate !== b.startDate) return a.startDate < b.startDate ? -1 : 1;
        if (a.id !== b.id) return a.id < b.id ? -1 : 1;
        return 0;
      });
      for (const raise of raises) steps.push({ id: "raise-item", raiseId: raise.id });
    }
    return steps;
  }
  if (kind === "military") {
    steps.push({ id: "military" }, { id: "dates" }, { id: "save" });
    return steps;
  }
  steps.push({ id: "amount" }, { id: "dates" }, { id: "save" });
  return steps;
}

function place(draft: IncomeDraft): IncomeDraft {
  const steps = draftSteps(draft);
  const key = stepKey(draft.step);
  if (steps.some((step) => stepKey(step) === key)) return draft;
  return { ...draft, step: steps[0] ?? { id: "name" } };
}

export function blankIncomeDraft(asOfDate: string, id = "inc-draft"): IncomeDraft {
  return {
    income: {
      id,
      name: "",
      kind: "salary",
      monthlyAmount: 0,
      startDate: asOfDate,
      endDate: null,
      colaPct: null,
      taxTreatment: "ordinary",
      person: "primary",
    },
    step: { id: "name" },
    raiseAnswer: "unset",
    militaryAnswer: "unset",
  };
}

/** A copy. VA and Social Security return nothing. Later edits do not touch the original. */
export function draftFromIncome(income: IncomeStream): IncomeDraft | null {
  if (!isDraftIncomeKind(income.kind)) return null;
  const copy = structuredClone(income);
  const hasRaises = earnedKind(copy.kind) && (copy.paySteps?.length ?? 0) > 0;
  const draft: IncomeDraft = {
    income: copy,
    step: { id: "name" },
    raiseAnswer: hasRaises ? "yes" : earnedKind(copy.kind) ? "no" : "unset",
    militaryAnswer: copy.kind === "military" ? "known" : "unset",
  };
  const steps = draftSteps(draft);
  return { ...draft, step: steps[steps.length - 1] ?? { id: "name" } };
}

export function setDraftKind(draft: IncomeDraft, kind: IncomeKind): IncomeDraft {
  if (!isDraftIncomeKind(kind) || kind === draft.income.kind) return draft;
  const income: IncomeStream = { ...draft.income, kind };
  delete income.paySteps;
  return place({
    ...draft,
    income,
    raiseAnswer: "unset",
    militaryAnswer: kind === "military" ? "unset" : draft.militaryAnswer,
  });
}

/** The paycheck end is the last day of that month. A raise that followed the old end moves with it. */
export function setDraftEndDate(draft: IncomeDraft, endDate: string | null): IncomeDraft {
  const nextEnd = endDate ? lastDay(endDate) : null;
  const paySteps = earnedKind(draft.income.kind)
    ? stepsAfterPaycheckEnd(draft.income.paySteps, draft.income.endDate, nextEnd)
    : draft.income.paySteps;
  const income: IncomeStream = { ...draft.income, endDate: nextEnd };
  if (paySteps) income.paySteps = paySteps;
  else delete income.paySteps;
  return { ...draft, income };
}

export function patchDraft(draft: IncomeDraft, patch: Partial<IncomeStream>): IncomeDraft {
  if (patch.kind === "va" || patch.kind === "ss") return draft;
  let next = draft;
  let rest: Partial<IncomeStream> = patch;
  if (rest.kind !== undefined && rest.kind !== next.income.kind) {
    next = setDraftKind(next, rest.kind);
    const { kind: _kind, ...withoutKind } = rest;
    rest = withoutKind;
  }
  if (rest.endDate !== undefined) {
    next = setDraftEndDate(next, rest.endDate);
    const { endDate: _end, ...withoutEnd } = rest;
    rest = withoutEnd;
  }
  const { paySteps: _steps, ...fields } = rest;
  if (Object.keys(fields).length === 0) return next;
  return { ...next, income: { ...next.income, ...fields } };
}

function appendRaise(income: IncomeStream, raiseId: string): IncomeStream {
  const placed = nextSequentialRaise(income.paySteps, income.startDate, income.endDate);
  const added: PayStep = {
    id: raiseId,
    startDate: placed.startDate,
    endDate: null,
    monthlyAmount: income.monthlyAmount,
    colaPct: null,
    ...(income.payCadence ? { payCadence: income.payCadence } : {}),
    ...(income.payAmount != null ? { payAmount: income.payAmount } : {}),
  };
  return { ...income, paySteps: [...placed.steps, added] };
}

/** No clears every raise. Yes adds the first one when the paycheck does not have one yet. */
export function answerRaise(draft: IncomeDraft, answer: "no" | "yes", raiseId?: string): IncomeDraft {
  if (!earnedKind(draft.income.kind)) return draft;
  if (answer === "no") {
    return {
      ...draft,
      raiseAnswer: "no",
      step: { id: "raise" },
      income: { ...draft.income, paySteps: [] },
    };
  }
  let income = draft.income;
  if ((income.paySteps?.length ?? 0) === 0) {
    if (!raiseId) return draft;
    income = appendRaise(income, raiseId);
  }
  const raises = income.paySteps ?? [];
  const current = raises[raises.length - 1];
  return {
    ...draft,
    income,
    raiseAnswer: "yes",
    step: current ? { id: "raise-item", raiseId: current.id } : { id: "raise" },
  };
}

export function addDraftRaise(draft: IncomeDraft, raiseId: string): IncomeDraft {
  if (!earnedKind(draft.income.kind) || draft.raiseAnswer !== "yes") return draft;
  const income = appendRaise(draft.income, raiseId);
  return { ...draft, income, step: { id: "raise-item", raiseId } };
}

export function removeDraftRaise(draft: IncomeDraft, raiseId: string): IncomeDraft {
  const kept = (draft.income.paySteps ?? []).filter((step) => step.id !== raiseId);
  const income: IncomeStream = { ...draft.income, paySteps: kept };
  const next: IncomeDraft = { ...draft, income };
  if (draft.step.id === "raise-item" && draft.step.raiseId === raiseId) {
    const remaining = draftSteps(next).filter((step) => step.id === "raise-item");
    next.step = remaining[remaining.length - 1] ?? { id: "raise" };
  }
  return place(next);
}

export function backDraft(draft: IncomeDraft): IncomeDraft {
  const steps = draftSteps(draft);
  const index = steps.findIndex((step) => stepKey(step) === stepKey(draft.step));
  if (index <= 0) return index === 0 ? draft : { ...draft, step: steps[0] ?? { id: "name" } };
  return { ...draft, step: steps[index - 1] };
}

export function nextDraft(draft: IncomeDraft): IncomeDraft {
  const steps = draftSteps(draft);
  const index = steps.findIndex((step) => stepKey(step) === stepKey(draft.step));
  if (index < 0) return { ...draft, step: steps[0] ?? { id: "name" } };
  if (index >= steps.length - 1) return draft;
  const next: IncomeDraft = { ...draft, step: steps[index + 1] };
  if (draft.income.kind === "military" && draft.step.id === "military") {
    return { ...next, militaryAnswer: "known" };
  }
  return next;
}

/** The check from the retired-pay quiz. This draft only. It does not save the income. */
export function applyMilitaryCheck(
  draft: IncomeDraft,
  check: { monthly: number; startDate: string },
): IncomeDraft {
  if (draft.income.kind !== "military") return draft;
  if (!Number.isFinite(check.monthly) || check.monthly < 0 || !check.startDate) return draft;
  return {
    ...draft,
    militaryAnswer: "known",
    step: { id: "dates" },
    income: { ...draft.income, monthlyAmount: check.monthly, startDate: check.startDate },
  };
}

/** The checked handoff. The other incomes are the ones already on the plan. */
export function setDraftFollow(
  draft: IncomeDraft,
  planIncomes: readonly IncomeStream[],
  enabled: boolean,
): IncomeDraft {
  if (!enabled) {
    return {
      ...draft,
      income: { ...draft.income, startDayAfterPrevious: false, startAfterIncomeId: undefined },
    };
  }
  const others = planIncomes.filter((row) => row.id !== draft.income.id);
  const follow = paycheckToFollow([...others, draft.income], draft.income.id);
  const startDate = follow?.endDate ? monthAfter(follow.endDate) : "";
  if (!follow || !startDate) return draft;
  return {
    ...draft,
    income: {
      ...draft.income,
      startDate,
      startDayAfterPrevious: true,
      startAfterIncomeId: follow.id,
    },
  };
}

/**
 * The income to save. No, and anything that is not a paycheck, store no raises.
 * Yes stores only the finished raises. VA and Social Security return nothing.
 */
export function commitDraft(draft: IncomeDraft): IncomeStream | null {
  if (!isDraftIncomeKind(draft.income.kind)) return null;
  if (draft.income.kind === "military" && draft.militaryAnswer !== "known") return null;
  const endDate = lastDay(draft.income.endDate);
  if (!earnedKind(draft.income.kind) || draft.raiseAnswer !== "yes") {
    return { ...draft.income, endDate, paySteps: [] };
  }
  const paySteps = usablePaySteps(draft.income).map((step) => ({
    ...step,
    endDate: step.endDate == null ? null : lastDay(step.endDate),
  }));
  return { ...draft.income, endDate, paySteps };
}

/** Save writes one income. An existing row is an update. A new row is an add. */
export function saveDraftResult(
  draft: IncomeDraft,
  existing: boolean,
): { write: "update" | "add"; income: IncomeStream } | null {
  const income = commitDraft(draft);
  if (!income) return null;
  return { write: existing ? "update" : "add", income };
}

/** VA and Social Security leave the sheet and open this card. */
export function cardAfterVaOrSs(
  existing: boolean,
  draftId: string,
  createdId: string,
): { closeSheet: true; openId: string } {
  return { closeSheet: true, openId: existing ? draftId : createdId };
}

export function cancelDraft(): null {
  return null;
}
