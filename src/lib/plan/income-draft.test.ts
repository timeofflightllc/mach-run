import assert from "node:assert/strict";
import test from "node:test";
import {
  addDraftRaise,
  answerRaise,
  applyMilitaryCheck,
  backDraft,
  blankIncomeDraft,
  cancelDraft,
  cardAfterVaOrSs,
  commitDraft,
  draftFromIncome,
  draftSteps,
  nextDraft,
  patchDraft,
  removeDraftRaise,
  saveDraftResult,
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

test("changing kind drops raises and a new military draft waits for the amount", () => {
  let draft = blankIncomeDraft("2026-01-01", "job");
  draft = answerRaise(draft, "yes", "raise-1");
  draft = setDraftKind(draft, "military");
  assert.equal(draft.income.kind, "military");
  assert.equal(draft.income.paySteps, undefined);
  assert.equal(draft.raiseAnswer, "unset");
  assert.equal(draft.militaryAnswer, "unset");
  assert.deepEqual(
    draftSteps(draft).map((step) => step.id),
    ["name", "military", "dates", "save"],
  );
  assert.equal(commitDraft(draft), null);
  draft = nextDraft(draft);
  assert.equal(draft.step.id, "military");
  assert.equal(commitDraft(draft), null);
  draft = patchDraft(draft, { name: "Retired pay", monthlyAmount: 4643, startDate: "2038-06-01" });
  draft = nextDraft(draft);
  assert.equal(draft.militaryAnswer, "known");
  const saved = commitDraft(draft);
  assert.ok(saved);
  assert.equal(saved.kind, "military");
  assert.equal(saved.name, "Retired pay");
  assert.equal(saved.monthlyAmount, 4643);
  assert.equal(saved.startDate, "2038-06-01");
  assert.equal(saved.taxTreatment, "ordinary");
  assert.deepEqual(saved.paySteps, []);
  assert.equal("militaryAnswer" in saved, false);
});

test("a military check writes this draft and does not save a second income", () => {
  let draft = blankIncomeDraft("2026-01-01", "job");
  draft = setDraftKind(draft, "military");
  draft = nextDraft(draft);
  assert.equal(draft.step.id, "military");
  assert.equal(commitDraft(draft), null);
  const next = applyMilitaryCheck(draft, { monthly: 4643, startDate: "2038-06-01" });
  assert.equal(next.step.id, "dates");
  assert.equal(next.militaryAnswer, "known");
  assert.equal(next.income.id, "job");
  assert.equal(next.income.monthlyAmount, 4643);
  assert.equal(next.income.startDate, "2038-06-01");
  assert.equal(commitDraft(draft), null);
  const saved = commitDraft(next);
  assert.equal(saved?.monthlyAmount, 4643);
  assert.equal(saved?.startDate, "2038-06-01");
  assert.equal(saved?.taxTreatment, "ordinary");
  assert.deepEqual(saved?.paySteps, []);
  const salary = blankIncomeDraft("2026-01-01", "job");
  assert.equal(applyMilitaryCheck(salary, { monthly: 1, startDate: "2030-01-01" }), salary);
});

test("back from dates returns to the military step and a second check replaces that draft", () => {
  let draft = blankIncomeDraft("2026-01-01", "mil");
  draft = setDraftKind(draft, "military");
  draft = nextDraft(draft);
  draft = applyMilitaryCheck(draft, { monthly: 4000, startDate: "2038-06-01" });
  assert.equal(draft.step.id, "dates");
  draft = backDraft(draft);
  assert.equal(draft.step.id, "military");
  assert.equal(draft.income.id, "mil");
  assert.equal(draft.income.monthlyAmount, 4000);
  const replaced = applyMilitaryCheck(draft, { monthly: 5100, startDate: "2039-07-01" });
  assert.equal(replaced.income.id, "mil");
  assert.equal(replaced.income.monthlyAmount, 5100);
  assert.equal(replaced.income.startDate, "2039-07-01");
  assert.equal(replaced.step.id, "dates");
  assert.equal(draft.income.monthlyAmount, 4000);
});

test("save writes an existing row once and a new row once", () => {
  let salary = blankIncomeDraft("2026-06-01", "job");
  salary = patchDraft(salary, { name: "Airline", monthlyAmount: 8000 });
  salary = answerRaise(salary, "no");
  const existingSalary = saveDraftResult(salary, true);
  const newSalary = saveDraftResult(salary, false);
  assert.equal(existingSalary?.write, "update");
  assert.equal(newSalary?.write, "add");
  assert.equal(existingSalary?.income.id, "job");
  assert.equal(newSalary?.income.id, "job");
  assert.equal(existingSalary?.income.kind, "salary");
  assert.deepEqual(existingSalary?.income.paySteps, []);

  const pension = saveDraftResult(draftFromIncome(pensionWithRaise())!, true);
  assert.equal(pension?.write, "update");
  assert.equal(pension?.income.kind, "pension");
  assert.equal(pension?.income.monthlyAmount, 2000);
  assert.deepEqual(pension?.income.paySteps, []);

  let military = blankIncomeDraft("2026-01-01", "mil");
  military = setDraftKind(military, "military");
  military = nextDraft(military);
  military = patchDraft(military, { name: "Retired pay", monthlyAmount: 4643, startDate: "2038-06-01" });
  military = nextDraft(military);
  const typed = saveDraftResult(military, false);
  assert.equal(typed?.write, "add");
  assert.equal(typed?.income.kind, "military");
  assert.equal(typed?.income.monthlyAmount, 4643);
  assert.equal(typed?.income.taxTreatment, "ordinary");
  assert.equal(saveDraftResult(setDraftKind(blankIncomeDraft("2026-01-01", "mil"), "military"), false), null);

  const edited = saveDraftResult(draftFromIncome(typed!.income)!, true);
  assert.equal(edited?.write, "update");
  assert.equal(edited?.income.id, "mil");
});

test("VA or Social Security closes the sheet and opens that card", () => {
  assert.deepEqual(cardAfterVaOrSs(true, "inc-1", "inc-new"), { closeSheet: true, openId: "inc-1" });
  assert.deepEqual(cardAfterVaOrSs(false, "inc-1", "inc-new"), { closeSheet: true, openId: "inc-new" });
  const salary = blankIncomeDraft("2026-01-01", "job");
  assert.deepEqual(
    draftSteps(salary).map((step) => step.id),
    ["name", "who", "paycheck", "dates", "raise"],
  );
  const pension = setDraftKind(salary, "pension");
  assert.deepEqual(
    draftSteps(pension).map((step) => step.id),
    ["name", "amount", "dates", "save"],
  );
  assert.equal(backDraft({ ...pension, step: { id: "dates" } }).step.id, "amount");
});

test("an existing military income opens on save with the amount", () => {
  const source: IncomeStream = {
    id: "mil",
    name: "Retired pay",
    kind: "military",
    monthlyAmount: 4643,
    startDate: "2038-06-01",
    endDate: null,
    colaPct: null,
    taxTreatment: "ordinary",
    person: "primary",
  };
  const draft = draftFromIncome(source);
  assert.ok(draft);
  assert.equal(draft.step.id, "save");
  assert.equal(draft.militaryAnswer, "known");
  assert.equal(draft.income.monthlyAmount, 4643);
  const saved = commitDraft(draft);
  assert.equal(saved?.monthlyAmount, 4643);
  assert.deepEqual(saved?.paySteps, []);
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
