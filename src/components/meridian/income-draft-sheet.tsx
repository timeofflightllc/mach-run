import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Field,
  MonthInput,
  MonthYearMoney,
  NumberInput,
  PaycheckMoney,
  SelectInput,
  TextInput,
} from "@/components/ui/field";
import {
  addDraftRaise,
  answerRaise,
  applyMilitaryCheck,
  backDraft,
  draftSteps,
  nextDraft,
  patchDraft,
  removeDraftRaise,
  setDraftFollow,
  setDraftKind,
  type IncomeDraft,
  type IncomeDraftStep,
} from "@/lib/plan/income-draft";
import { RetiredPayQuiz } from "@/components/meridian/retired-pay-quiz";
import { blankEndLabel, monthAfter, monthEnd } from "@/lib/plan/dates";
import { usd } from "@/lib/plan/format";
import { sharedMonthLines } from "@/lib/plan/pay-step-lines";
import { usablePaySteps } from "@/lib/plan/pay-steps";
import { paycheckToFollow } from "@/lib/plan/prior-paycheck";
import { newId } from "@/lib/plan/store";
import type { IncomeKind, PayStep, Plan, TaxTreatment } from "@/lib/plan/types";

const KINDS: { value: IncomeKind; label: string }[] = [
  { value: "salary", label: "Salary / wages" },
  { value: "bonus", label: "Bonus" },
  { value: "allowance", label: "Allowance / stipend" },
  { value: "pension", label: "Pension (FRS, civilian, etc.)" },
  { value: "military", label: "Military retired pay" },
  { value: "va", label: "VA disability" },
  { value: "ss", label: "Social Security" },
  { value: "other_retirement", label: "Other retirement income" },
  { value: "other", label: "Other income" },
];

const TAX: { value: TaxTreatment; label: string }[] = [
  { value: "ordinary", label: "Ordinary income" },
  { value: "tax_free", label: "Tax-free" },
  { value: "ss", label: "Social Security" },
];

const ask = "w-full items-center text-center [&>span]:w-full";
const control = "max-w-none text-center text-base";

function stepKey(step: IncomeDraftStep): string {
  return step.id === "raise-item" ? `raise-item:${step.raiseId}` : step.id;
}

function kindLabel(kind: IncomeKind): string {
  return KINDS.find((row) => row.value === kind)?.label ?? "Income";
}

function replaceRaise(draft: IncomeDraft, raiseId: string, patch: Partial<PayStep>): IncomeDraft {
  const paySteps = (draft.income.paySteps ?? []).map((row) =>
    row.id === raiseId ? { ...row, ...patch } : row,
  );
  return { ...draft, income: { ...draft.income, paySteps } };
}

/**
 * The income sheet. Add income does not open it yet.
 * Nothing in this component writes the plan. Save and cancel only call the parent.
 */
export function IncomeDraftSheet({
  draft,
  plan,
  onDraft,
  onSave,
  onCancel,
  onChooseVaOrSs,
}: {
  draft: IncomeDraft;
  plan: Plan;
  onDraft: (next: IncomeDraft) => void;
  onSave: (next: IncomeDraft) => void;
  onCancel: () => void;
  onChooseVaOrSs: (kind: "va" | "ss") => void;
}) {
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const closeRef = useRef<HTMLButtonElement>(null);
  const [militaryUi, setMilitaryUi] = useState<{ open: boolean; view: "choice" | "known" | "quiz" }>({
    open: false,
    view: "choice",
  });

  useEffect(() => {
    closeRef.current?.focus();
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overflow;
    const prevBody = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onCancelRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      html.style.overflow = prevHtml;
      body.style.overflow = prevBody;
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    if (draft.step.id !== "military") setMilitaryUi({ open: false, view: "choice" });
  }, [draft.step.id]);

  if (typeof document === "undefined") return null;

  const steps = draftSteps(draft);
  const index = Math.max(0, steps.findIndex((step) => stepKey(step) === stepKey(draft.step)));
  const step = steps[index] ?? steps[0];
  const last = index >= steps.length - 1;
  const income = draft.income;
  const raise =
    step?.id === "raise-item"
      ? (income.paySteps ?? []).find((row) => row.id === step.raiseId)
      : undefined;
  const shared = sharedMonthLines(usablePaySteps(income));
  const others = plan.incomes.filter((row) => row.id !== income.id);
  const follow = paycheckToFollow([...others, income], income.id);
  const monthAfterFollow = follow?.endDate ? monthAfter(follow.endDate) : "";
  const followLabel = follow?.name.trim() || "that paycheck";
  const militaryView = step?.id === "military" && militaryUi.open ? militaryUi.view : "choice";
  const militaryQuiz = step?.id === "military" && militaryView === "quiz";

  function setMilitaryView(view: "choice" | "known" | "quiz") {
    setMilitaryUi({ open: true, view });
  }

  function chooseKind(kind: IncomeKind) {
    if (kind === "va" || kind === "ss") {
      onChooseVaOrSs(kind);
      return;
    }
    onDraft(setDraftKind(draft, kind));
  }

  return createPortal(
    <div className="fixed inset-0 z-[100] bg-[#f3f0e8] sm:grid sm:place-items-center sm:bg-black/55 sm:p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="income-draft-step"
        className="flex h-full w-full flex-col bg-[#f3f0e8] sm:h-auto sm:max-h-[min(44rem,calc(100dvh-3rem))] sm:w-[40rem] sm:rounded-2xl sm:bg-[#fbfaf7] sm:shadow-[0_24px_60px_-28px_rgba(26,35,48,0.45),0_0_0_1px_#e6e1d6]"
      >
        <div className="flex items-start justify-between gap-3 px-4 pt-4">
          <div className="min-w-0 flex-1">
            <p id="income-draft-step" className="text-sm font-medium text-[#1a2330]">
              Step {index + 1} of {steps.length}.
            </p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#d5d0c6]" aria-hidden="true">
              <div
                className="h-full rounded-full bg-[#3a8a58]"
                style={{ width: `${((index + 1) / steps.length) * 100}%` }}
              />
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close"
            className="grid size-11 shrink-0 place-items-center rounded-xl text-xl leading-none text-[#1a2330] hover:bg-[#e7e2d8]"
            onClick={onCancel}
          >
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
          <div className="mx-auto flex w-full max-w-lg flex-col gap-4">
            {step?.id === "name" ? (
              <>
                <Field label="Name" className={ask}>
                  <TextInput
                    value={income.name}
                    placeholder="Name this income"
                    className={control}
                    onChange={(e) => onDraft(patchDraft(draft, { name: e.target.value }))}
                  />
                </Field>
                <Field label="Kind" className={ask}>
                  <SelectInput
                    value={income.kind}
                    className={control}
                    onChange={(e) => chooseKind(e.target.value as IncomeKind)}
                  >
                    {KINDS.map((row) => (
                      <option key={row.value} value={row.value}>
                        {row.label}
                      </option>
                    ))}
                  </SelectInput>
                </Field>
              </>
            ) : null}
            {step?.id === "who" ? (
              <Field label="Who earns this?" className={ask}>
                <SelectInput
                  value={income.person === "spouse" ? "spouse" : "primary"}
                  className={control}
                  onChange={(e) =>
                    onDraft(patchDraft(draft, { person: e.target.value === "spouse" ? "spouse" : "primary" }))
                  }
                >
                  <option value="primary">{plan.primary.name.trim() || "Primary"}</option>
                  <option value="spouse">{plan.spouse.name.trim() || "Spouse"}</option>
                </SelectInput>
              </Field>
            ) : null}
            {step?.id === "paycheck" ? (
              <>
                <div className="flex justify-center">
                  <PaycheckMoney
                    monthly={income.monthlyAmount}
                    payAmount={income.payAmount}
                    cadence={income.payCadence}
                    onChange={(next) => onDraft(patchDraft(draft, next))}
                  />
                </div>
                {draft.raiseAnswer === "yes" ? (
                  <p className="text-center text-sm leading-relaxed text-subtle">
                    This is the starting pay. It runs until the first raise. A raise replaces it on the date you set, until the next raise or the end of this paycheck.
                  </p>
                ) : null}
              </>
            ) : null}
            {step?.id === "amount" ? (
              <div className="flex justify-center">
                <MonthYearMoney
                  fieldClassName={ask}
                  monthLabel="$ / month"
                  yearLabel="$ / year"
                  monthly={income.monthlyAmount}
                  onMonthly={(n) => onDraft(patchDraft(draft, { monthlyAmount: n }))}
                />
              </div>
            ) : null}
            {step?.id === "military" ? (
              militaryView === "quiz" ? (
                <RetiredPayQuiz
                  embedded
                  onUse={(handoff) =>
                    onDraft(applyMilitaryCheck(draft, { monthly: handoff.monthly, startDate: handoff.startDate }))
                  }
                  onKnown={() => setMilitaryView("known")}
                />
              ) : militaryView === "known" ? (
                <div className="flex justify-center">
                  <MonthYearMoney
                    fieldClassName={ask}
                    monthLabel="$ / month"
                    yearLabel="$ / year"
                    monthly={income.monthlyAmount}
                    onMonthly={(n) => onDraft(patchDraft(draft, { monthlyAmount: n }))}
                  />
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    className="min-h-14 rounded-xl bg-[#3a8a58] px-3 text-base font-medium text-white"
                    onClick={() => setMilitaryView("quiz")}
                  >
                    Calculate my retired pay
                  </button>
                  <button
                    type="button"
                    className="min-h-14 rounded-xl bg-[#1a2330] px-3 text-base font-medium text-white"
                    onClick={() => setMilitaryView("known")}
                  >
                    I already know the monthly amount
                  </button>
                </div>
              )
            ) : null}
            {step?.id === "dates" ? (
              <>
                <Field label="Start" className={ask}>
                  <MonthInput
                    className="justify-center"
                    value={income.startDate}
                    onValue={(v) =>
                      onDraft(
                        patchDraft(draft, {
                          startDate: v,
                          startDayAfterPrevious: false,
                          startAfterIncomeId: undefined,
                        }),
                      )
                    }
                  />
                </Field>
                <Field
                  label={blankEndLabel(plan.primary.birthDate, plan.assumptions.projectionEndAge)}
                  className={ask}
                >
                  <MonthInput
                    className="justify-center"
                    value={income.endDate}
                    clearable
                    onValue={(v) => onDraft(patchDraft(draft, { endDate: v === "" ? null : v }))}
                  />
                </Field>
                <Field label="Tax" className={ask}>
                  <SelectInput
                    value={income.taxTreatment}
                    className={control}
                    onChange={(e) => onDraft(patchDraft(draft, { taxTreatment: e.target.value as TaxTreatment }))}
                  >
                    {TAX.map((row) => (
                      <option key={row.value} value={row.value}>
                        {row.label}
                      </option>
                    ))}
                  </SelectInput>
                </Field>
                <Field label="COLA % / yr" className={ask}>
                  <NumberInput
                    step={0.1}
                    value={income.colaPct ?? plan.assumptions.defaultColaPct ?? 2.5}
                    className={control}
                    onValue={(n) => onDraft(patchDraft(draft, { colaPct: n }))}
                  />
                </Field>
                <p className="text-center text-sm leading-relaxed text-subtle">
                  COLA starts at the Family default. Type over it for this income only.
                </p>
                {monthAfterFollow && follow ? (
                  <label className="flex items-center justify-center gap-2 text-center text-sm text-[#1a2330]">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0"
                      checked={Boolean(income.startDayAfterPrevious)}
                      onChange={(e) => onDraft(setDraftFollow(draft, plan.incomes, e.target.checked))}
                    />
                    Start the month after {followLabel} ends
                  </label>
                ) : null}
              </>
            ) : null}
            {step?.id === "raise" ? (
              <>
                <p className="text-center text-sm leading-relaxed text-[#1a2330]">
                  Does this paycheck have multiple stages or are you expecting specific raises over the life of this paycheck/employment? For example, military promotions with guaranteed raises, airline pilot yearly raises, etc. Select "NO" below if you are only expecting standard cost of living adjustments (COLA) pay bumps. Select "YES" if you are expecting specific, staged pay raises.
                </p>
              </>
            ) : null}
            {step?.id === "raise-item" && raise ? (
              <>
                <Field label="Start" className={ask}>
                  <MonthInput
                    className="justify-center"
                    value={raise.startDate}
                    onValue={(v) => {
                      if (!v) return;
                      onDraft(replaceRaise(draft, raise.id, { startDate: v }));
                    }}
                  />
                </Field>
                <Field label="End" className={ask}>
                  <MonthInput
                    className="justify-center"
                    value={raise.endDate}
                    clearable
                    onValue={(v) =>
                      onDraft(replaceRaise(draft, raise.id, { endDate: v === "" ? null : monthEnd(v) || null }))
                    }
                  />
                </Field>
                <div className="flex justify-center">
                  <PaycheckMoney
                    monthly={raise.monthlyAmount}
                    payAmount={raise.payAmount}
                    cadence={raise.payCadence}
                    onChange={(next) => onDraft(replaceRaise(draft, raise.id, next))}
                  />
                </div>
                <Field label="Step COLA % / yr" className={ask}>
                  <TextInput
                    type="number"
                    step={0.1}
                    value={raise.colaPct == null ? "" : String(raise.colaPct)}
                    placeholder="Income COLA"
                    className={control}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const colaPct = raw === "" ? null : Number(raw);
                      if (colaPct != null && !Number.isFinite(colaPct)) return;
                      onDraft(replaceRaise(draft, raise.id, { colaPct }));
                    }}
                  />
                </Field>
                {raise.colaPct != null ? (
                  <button
                    type="button"
                    className="text-sm font-medium text-muted"
                    onClick={() => onDraft(replaceRaise(draft, raise.id, { colaPct: null }))}
                  >
                    Clear step COLA
                  </button>
                ) : null}
                <p className="text-center text-sm leading-relaxed text-subtle">
                  This paycheck can change. Amounts are today's dollars. A blank COLA uses the COLA on this paycheck.
                </p>
                {shared.map((line) => (
                  <p key={line} className="text-center text-sm leading-relaxed text-[#5c4a18]">
                    {line}
                  </p>
                ))}
              </>
            ) : null}
            {step?.id === "save" ? (
              <div className="text-center text-sm leading-relaxed text-[#1a2330]">
                <p className="text-base font-medium">{income.name.trim() || "Income"}</p>
                <p className="mt-1 text-[#3d4a54]">
                  {kindLabel(income.kind)} · {usd(income.monthlyAmount)}/mo
                </p>
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex flex-col gap-2 px-4 pb-4 pt-2">
          {militaryQuiz ? null : index > 0 ? (
            <button
              type="button"
              className="min-h-12 rounded-xl border border-[#1a2330]/15 bg-white px-3 text-base font-medium text-[#1a2330]"
              onClick={() => {
                if (step?.id === "military" && militaryView === "known") {
                  setMilitaryView("choice");
                  return;
                }
                onDraft(backDraft(draft));
              }}
            >
              Back
            </button>
          ) : null}
          {militaryQuiz ? null : step?.id === "raise" ? (
            <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-[#1a2330]/20">
              <button
                type="button"
                className="min-h-12 bg-[#1a2330] px-3 text-base font-medium text-white"
                onClick={() => onSave(answerRaise(draft, "no"))}
              >
                No
              </button>
              <button
                type="button"
                className="min-h-12 border-l border-[#1a2330]/20 bg-[#3a8a58] px-3 text-base font-medium text-white"
                onClick={() => onDraft(answerRaise(draft, "yes", newId("pay")))}
              >
                Yes
              </button>
            </div>
          ) : step?.id === "raise-item" && raise ? (
            <>
              <button
                type="button"
                className="min-h-12 rounded-xl border border-negative/35 bg-negative/10 px-3 text-base font-medium text-negative hover:bg-negative/15"
                onClick={() => onDraft(removeDraftRaise(draft, raise.id))}
              >
                Remove this raise
              </button>
              <button
                type="button"
                className="min-h-12 rounded-xl border border-[#1a2330]/15 bg-white px-3 text-base font-medium text-[#1a2330]"
                onClick={() => onDraft(addDraftRaise(draft, newId("pay")))}
              >
                Add another raise
              </button>
              {last ? null : (
                <button
                  type="button"
                  className="min-h-12 rounded-xl border border-[#1a2330]/15 bg-white px-3 text-base font-medium text-[#1a2330]"
                  onClick={() => onDraft(nextDraft(draft))}
                >
                  Next
                </button>
              )}
              <button
                type="button"
                className="min-h-12 rounded-xl bg-[#3a8a58] px-3 text-base font-medium text-white"
                onClick={() => onSave(draft)}
              >
                Done
              </button>
            </>
          ) : last ? (
            <button
              type="button"
              className="min-h-12 rounded-xl bg-[#3a8a58] px-3 text-base font-medium text-white"
              onClick={() => onSave(draft)}
            >
              Save
            </button>
          ) : step?.id === "military" && militaryView !== "known" ? null : (
            <button
              type="button"
              className="min-h-12 rounded-xl bg-[#1a2330] px-3 text-base font-medium text-white"
              onClick={() => onDraft(nextDraft(draft))}
            >
              Next
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
