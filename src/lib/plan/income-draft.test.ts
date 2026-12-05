import assert from "node:assert/strict";
import test from "node:test";
import {
  addDraftRaise,
  answerRaise,
  backDraft,
  blankIncomeDraft,
  cancelDraft,
  commitDraft,
  draftFromIncome,
  patchDraft,
  removeDraftRaise,
  setDraftEndDate,
  setDraftFollow,
  setDraftKind,
} from "./income-draft.ts";
import type { IncomeDraft } from "./income-draft.ts";
import type { IncomeStream } from "./types.ts";

function pensionWithRaise(): IncomeStream {
  return {
    id: "pen",
    name: "Pension",
    kind: "pension",
    monthlyAmount: 2000,
    payAmount: 24000,
    payCadence: "year",
    startDate: "2040-01-01",
    endDate: "2040-06-01",
    colaPct: null,
    taxTreatment: "ordinary",
    person: "primary",
    startDayAfterPrevious: true,
    startAfterIncomeId: "old",
    paySteps: [
      { id: "x", startDate: "2041-01-01", endDate: null, monthlyAmount: 3000, colaPct: null },
    ],
  };
}

test("a salary with no raise commits the paycheck and no pay steps", () => {
  let draft = blankIncomeDraft("2026-06-01", "job");
  draft = patchDraft(draft, {
    name: "Airline",
    monthlyAmount: 8000,
    payAmount: 8000,
    payCadence: "month",
    colaPct: 2.5,
    person: "spouse",
    startDayAfterPrevious: false,
  });
  draft = answerRaise(draft, "no");
  const saved = commitDraft(draft);
  assert.ok(saved);
  assert.equal(saved.kind, "salary");
  assert.equal(saved.name, "Airline");
  assert.equal(saved.monthlyAmount, 8000);
  assert.equal(saved.payAmount, 8000);
  assert.equal(saved.payCadence, "month");
  assert.equal(saved.colaPct, 2.5);
  assert.equal(saved.person, "spouse");
  assert.equal(saved.startDate, "2026-06-01");
  assert.equal(saved.taxTreatment, "ordinary");
  assert.deepEqual(saved.paySteps, []);
  assert.equal(cancelDraft(), null);
});

test("a salary with yes commits one raise after the paycheck end", () => {
  let draft = blankIncomeDraft("2026-01-01", "job");
  draft = patchDraft(draft, { name: "Airline", monthlyAmount: 8000, payAmount: 96000, payCadence: "year" });
  draft = setDraftEndDate(draft, "2030-06-15");
  draft = answerRaise(draft, "yes", "raise-1");
  assert.equal(draft.step.id, "raise-item");
  assert.equal(draft.income.paySteps?.[0]?.startDate, "2030-07-01");
  const saved = commitDraft(draft);
  assert.ok(saved);
  assert.equal(saved.endDate, "2030-06-30");
  assert.equal(saved.payAmount, 96000);
  assert.equal(saved.payCadence, "year");
  assert.equal(saved.paySteps?.length, 1);
  assert.equal(saved.paySteps?.[0]?.id, "raise-1");
  assert.equal(saved.paySteps?.[0]?.startDate, "2030-07-01");
  assert.equal(saved.paySteps?.[0]?.monthlyAmount, 8000);
});

test("moving the paycheck end moves the raise that follows it", () => {
  let draft = blankIncomeDraft("2026-01-01", "job");
  draft = setDraftEndDate(draft, "2030-06-01");
  draft = answerRaise(draft, "yes", "raise-1");
  draft = setDraftEndDate(draft, "2031-05-01");
  assert.equal(draft.income.endDate, "2031-05-31");
  assert.equal(draft.income.paySteps?.[0]?.startDate, "2031-06-01");
});

test("back returns to the earlier raise and remove drops only that one", () => {
  let draft = blankIncomeDraft("2026-01-01", "job");
  draft = setDraftEndDate(draft, "2030-06-01");
  draft = answerRaise(draft, "yes", "raise-1");
  draft = addDraftRaise(draft, "raise-2");
  assert.equal(draft.step.id, "raise-item");
  assert.equal(draft.step.id === "raise-item" ? draft.step.raiseId : "", "raise-2");
  draft = backDraft(draft);
  assert.equal(draft.step.id === "raise-item" ? draft.step.raiseId : "", "raise-1");
  draft = removeDraftRaise(draft, "raise-1");
  assert.equal(draft.income.paySteps?.length, 1);
  assert.equal(draft.income.paySteps?.[0]?.id, "raise-2");
  const saved = commitDraft(draft);
  assert.equal(saved?.paySteps?.length, 1);
  assert.equal(saved?.paySteps?.[0]?.id, "raise-2");
});

test("a pension commit strips raises and keeps the rest of the income", () => {
  const source = pensionWithRaise();
  const draft = draftFromIncome(source);
  assert.ok(draft);
  assert.equal(draft.step.id, "save");
  assert.equal(draft.income.paySteps?.length, 1);
  assert.equal(draft.income.payAmount, 24000);
  assert.equal(draft.income.startAfterIncomeId, "old");
  draft.income.name = "Changed";
  assert.equal(source.name, "Pension");
  const saved = commitDraft(draftFromIncome(source)!);
  assert.ok(saved);
  assert.equal(saved.kind, "pension");
  assert.deepEqual(saved.paySteps, []);
  assert.equal(saved.endDate, "2040-06-30");
  assert.equal(saved.payAmount, 24000);
  assert.equal(saved.payCadence, "year");
  assert.equal(saved.startDayAfterPrevious, true);
  assert.equal(saved.startAfterIncomeId, "old");
});

test("changing kind drops raises", () => {
  let draft = blankIncomeDraft("2026-01-01", "job");
  draft = answerRaise(draft, "yes", "raise-1");
  draft = setDraftKind(draft, "military");
  assert.equal(draft.income.kind, "military");
  assert.equal(draft.income.paySteps, undefined);
  assert.equal(draft.raiseAnswer, "unset");
  const saved = commitDraft(draft);
  assert.deepEqual(saved?.paySteps, []);
  assert.equal(saved?.kind, "military");
});

test("VA and Social Security are not drafts", () => {
  const blank = blankIncomeDraft("2026-06-01", "job");
  assert.equal(draftFromIncome({ ...blank.income, kind: "va" }), null);
  assert.equal(draftFromIncome({ ...blank.income, kind: "ss" }), null);
  const va: IncomeDraft = { ...blank, income: { ...blank.income, kind: "va" } };
  const ss: IncomeDraft = { ...blank, income: { ...blank.income, kind: "ss" } };
  assert.equal(commitDraft(va), null);
  assert.equal(commitDraft(ss), null);
});

test("start the month after uses a paycheck already on the plan", () => {
  const earlier: IncomeStream = {
    id: "old",
    name: "Old job",
    kind: "salary",
    monthlyAmount: 1000,
    startDate: "2020-01-01",
    endDate: "2028-12-31",
    colaPct: null,
    taxTreatment: "ordinary",
    person: "primary",
  };
  let draft = blankIncomeDraft("2030-01-01", "job");
  draft = setDraftFollow(draft, [earlier], true);
  assert.equal(draft.income.startDate, "2029-01-01");
  assert.equal(draft.income.startDayAfterPrevious, true);
  assert.equal(draft.income.startAfterIncomeId, "old");
  draft = setDraftFollow(draft, [earlier], false);
  assert.equal(draft.income.startDayAfterPrevious, false);
  assert.equal(draft.income.startAfterIncomeId, undefined);
});
