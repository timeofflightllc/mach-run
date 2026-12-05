import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultPlan } from "./defaults.ts";
import { incomeKindPatch } from "./income-kind.ts";
import type { IncomeStream } from "./types.ts";

function blank(id = "job"): IncomeStream {
  return {
    id,
    name: "",
    kind: "salary",
    monthlyAmount: 0,
    startDate: "2026-06-01",
    endDate: null,
    colaPct: null,
    taxTreatment: "ordinary",
    person: "household",
  };
}

test("VA and a pension use the card's kind patch", () => {
  const plan = createDefaultPlan();
  assert.deepEqual(incomeKindPatch(plan, blank(), "va"), { kind: "va", taxTreatment: "tax_free" });
  assert.deepEqual(incomeKindPatch(plan, blank(), "pension"), { kind: "pension" });
});

test("Social Security picks the open earner and does not invent a date", () => {
  const plan = createDefaultPlan();
  plan.primary.birthDate = "1980-01-01";
  plan.spouse.birthDate = "1982-04-01";
  const first = incomeKindPatch(plan, blank("a"), "ss");
  assert.equal(first.person, "primary");
  assert.equal(first.taxTreatment, "ss");
  assert.equal(first.ssClaimAge, 67);
  assert.equal(first.startDayAfterPrevious, false);
  assert.equal(first.startAfterIncomeId, undefined);
  assert.equal(first.startDate, "2047-01-01");

  plan.incomes = [{ ...blank("a"), kind: "ss", person: "primary" }];
  const second = incomeKindPatch(plan, blank("b"), "ss");
  assert.equal(second.person, "spouse");
  assert.equal(second.startDate, "2049-04-01");

  plan.incomes = [
    { ...blank("a"), kind: "ss", person: "primary" },
    { ...blank("b"), kind: "ss", person: "spouse" },
  ];
  const third = incomeKindPatch(plan, blank("c"), "ss");
  assert.equal(third.person, "other");
  assert.equal(third.startDate, undefined);
});
