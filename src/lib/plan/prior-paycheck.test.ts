import assert from "node:assert/strict";
import test from "node:test";
import { monthAfter } from "./dates.ts";
import { paycheckToFollow, priorSameEarnerPaycheck } from "./prior-paycheck.ts";
import type { IncomeStream } from "./types.ts";

function row(partial: Pick<IncomeStream, "id" | "person" | "startDate" | "endDate"> & Partial<IncomeStream>): IncomeStream {
  return {
    name: partial.name ?? partial.id,
    kind: partial.kind ?? "salary",
    monthlyAmount: 1000,
    colaPct: null,
    taxTreatment: "ordinary",
    ...partial,
  };
}

test("a spouse paycheck above a primary paycheck is not the primary handoff", () => {
  const incomes = [
    row({ id: "spouse-job", person: "spouse", startDate: "2026-01-01", endDate: "2030-06-01" }),
    row({ id: "primary-job", person: "primary", startDate: "2030-07-01", endDate: null }),
  ];
  assert.equal(priorSameEarnerPaycheck(incomes, "primary-job"), null);
});

test("the later job typed first, with no start, still follows the earlier job", () => {
  const incomes = [
    row({ id: "civilian", name: "Civilian", person: "primary", startDate: "", endDate: null }),
    row({ id: "military", name: "Military", person: "primary", startDate: "2018-06-01", endDate: "2038-06-01" }),
  ];
  const prior = priorSameEarnerPaycheck(incomes, "civilian");
  assert.equal(prior?.id, "military");
  assert.equal(monthAfter(prior?.endDate), "2038-07-01");
});

test("the earlier job does not offer the later job", () => {
  const incomes = [
    row({ id: "civilian", person: "primary", startDate: "2038-07-01", endDate: "2057-06-01" }),
    row({ id: "military", person: "primary", startDate: "2018-06-01", endDate: "2038-06-01" }),
  ];
  assert.equal(priorSameEarnerPaycheck(incomes, "military")?.id, undefined);
  assert.equal(priorSameEarnerPaycheck(incomes, "civilian")?.id, "military");
});

test("a checked handoff follows that end when it moves, and clears when it is no longer the one to offer", () => {
  const military = row({ id: "military", person: "primary", startDate: "2018-06-01", endDate: "2038-12-01" });
  const civilian = row({
    id: "civilian",
    person: "primary",
    startDate: "2038-07-01",
    endDate: null,
    startDayAfterPrevious: true,
    startAfterIncomeId: "military",
  });
  assert.equal(paycheckToFollow([civilian, military], "civilian")?.id, "military");
  assert.equal(monthAfter(military.endDate), "2039-01-01");

  const spouse = { ...civilian, person: "spouse" as const };
  assert.equal(paycheckToFollow([spouse, military], "civilian"), null);
});
