import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultPlan, ensurePlan } from "./defaults.ts";
import { simulate, streamNominalAt, streamWindow } from "./engine.ts";
import { monthStart } from "./dates.ts";
import { economicHash } from "./monte-carlo-run.ts";
import { usablePaySteps, stepsAfterPaycheckEnd, newRaiseStartDate, nextSequentialRaise } from "./pay-steps.ts";
import type { IncomeStream, PayStep, Plan, SimResult } from "./types.ts";

function salary(steps?: IncomeStream["paySteps"]): IncomeStream {
  return {
    id: "job",
    name: "Airline",
    kind: "salary",
    monthlyAmount: 8000,
    startDate: "2026-01-01",
    endDate: null,
    colaPct: 2.5,
    taxTreatment: "ordinary",
    person: "primary",
    ...(steps ? { paySteps: steps } : {}),
  };
}

function step(partial: Partial<PayStep> & Pick<PayStep, "id" | "monthlyAmount">): PayStep {
  return {
    startDate: "2026-01-01",
    endDate: null,
    colaPct: null,
    ...partial,
  };
}

function planWith(income: IncomeStream) {
  const plan = createDefaultPlan();
  plan.incomes = [income];
  return plan;
}

test("a paycheck end moves the raise that follows it, and no other raise", () => {
  const first = step({ id: "first", monthlyAmount: 1000, startDate: "2027-12-01", endDate: null });
  const later = step({ id: "later", monthlyAmount: 2000, startDate: "2030-06-01", endDate: "2034-01-01" });
  const moved = stepsAfterPaycheckEnd([first, later], null, "2031-01-01");
  assert.equal(moved?.[0].startDate, "2031-02-01");
  assert.equal(moved?.[1].startDate, "2030-06-01");
  assert.equal(moved?.[1].endDate, "2034-01-01");

  const again = stepsAfterPaycheckEnd(moved, "2031-01-01", "2033-06-01");
  assert.equal(again?.[0].id, "first");
  assert.equal(again?.[0].startDate, "2033-07-01");
  assert.equal(again?.[1].startDate, "2030-06-01");
});

test("the first raise starts the month after a paycheck end that is already set", () => {
  assert.equal(newRaiseStartDate("2026-12-01", "2031-01-01", 0, "2027-12-01"), "2031-02-01");
  assert.equal(newRaiseStartDate("2026-12-01", "2029-03-01", 0, "2027-12-01"), "2029-04-01");
  assert.equal(newRaiseStartDate("2026-12-01", null, 0, "2027-12-01"), "2027-12-01");
  assert.equal(newRaiseStartDate("2026-12-01", "2031-01-01", 1, "2032-01-01"), "2032-01-01");
  assert.equal(newRaiseStartDate("2032-01-01", "2027-01-01", 0, "2033-01-01"), "2033-01-01");
});

test("a raise that still starts in the old end month moves to the month after the new end", () => {
  const raise = step({ id: "first", monthlyAmount: 1000, startDate: "2029-03-01", endDate: null });
  const moved = stepsAfterPaycheckEnd([raise], "2029-03-01", "2029-03-31");
  assert.equal(moved?.[0].startDate, "2029-04-01");
});

test("each added raise starts the month after the previous raise ends", () => {
  const first = step({ id: "o3", monthlyAmount: 8000, startDate: "2029-04-01", endDate: "2035-01-01" });
  const second = nextSequentialRaise([first], "2026-12-01", "2029-03-31");
  assert.equal(second.startDate, "2035-02-01");
  assert.equal(second.steps[0].endDate, "2035-01-01");

  const placed = step({ id: "o4", monthlyAmount: 10000, startDate: second.startDate, endDate: "2038-06-01" });
  const third = nextSequentialRaise([first, placed], "2026-12-01", "2029-03-31");
  assert.equal(third.startDate, "2038-07-01");

  const open = step({ id: "open", monthlyAmount: 8000, startDate: "2029-04-01", endDate: null });
  const closed = nextSequentialRaise([open], "2026-12-01", "2029-03-31");
  assert.equal(closed.startDate, "2030-04-01");
  assert.equal(closed.steps[0].endDate, "2030-03-31");
});

test("clearing the paycheck end leaves raise starts alone", () => {
  const raise = step({ id: "first", monthlyAmount: 1000, startDate: "2027-12-01", endDate: null });
  const same = stepsAfterPaycheckEnd([raise], "2031-01-01", null);
  assert.equal(same?.[0].startDate, "2027-12-01");
});

test("a raise end that would fall before the new start is cleared so the raise still pays", () => {
  const raise = step({ id: "first", monthlyAmount: 1000, startDate: "2027-12-01", endDate: "2029-01-01" });
  const moved = stepsAfterPaycheckEnd([raise], "2028-01-01", "2031-01-01");
  assert.equal(moved?.[0].startDate, "2031-02-01");
  assert.equal(moved?.[0].endDate, null);
  assert.equal(usablePaySteps({ kind: "salary", paySteps: moved }).length, 1);
});

test("missing, empty, and unusable pay steps hash the same", () => {
  const bare = planWith(salary());
  const empty = planWith(salary([]));
  const broken = planWith(
    salary([
      step({ id: "bad-date", monthlyAmount: 1000, startDate: "not-a-date" }),
      step({ id: "negative", monthlyAmount: -1 }),
      step({ id: "ends-early", monthlyAmount: 1000, startDate: "2027-06-01", endDate: "2027-05-01" }),
    ]),
  );
  const hash = economicHash(bare, "typical");
  assert.equal(economicHash(empty, "typical"), hash);
  assert.equal(economicHash(broken, "typical"), hash);
  assert.deepEqual(usablePaySteps(salary()), []);
  assert.deepEqual(usablePaySteps(empty.incomes[0]), []);
  assert.deepEqual(usablePaySteps(broken.incomes[0]), []);
  const sameMonth = salary([
    step({ id: "june", monthlyAmount: 1000, startDate: "2026-06-15", endDate: "2026-06-01" }),
  ]);
  assert.equal(usablePaySteps(sameMonth).length, 1);
});

function cents(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 0.01, `${actual} vs ${expected}`);
}

function sameRun(left: SimResult, right: SimResult) {
  assert.equal(left.months.length, right.months.length);
  for (let i = 0; i < left.months.length; i++) cents(left.months[i].income, right.months[i].income);
  cents(left.spendableAtEndReal, right.spendableAtEndReal);
  assert.equal(left.years.length, right.years.length);
  for (let i = 0; i < left.years.length; i++) cents(left.years[i].endSpendableReal, right.years[i].endSpendableReal);
}

function household(): Plan {
  const plan = createDefaultPlan();
  plan.assumptions.asOfDate = "2026-01-01";
  plan.assumptions.projectionEndAge = 50;
  plan.assumptions.inflationPct = 2.5;
  plan.assumptions.defaultColaPct = 2.5;
  plan.assumptions.defaultReturnPct = 0;
  plan.primary = { name: "Pat", birthDate: "1980-01-01" };
  plan.spouse = { name: "", birthDate: "" };
  plan.children = [];
  plan.stages = [];
  plan.spending = [];
  plan.contributions = [];
  plan.liabilities = [];
  plan.portfolios = [
    {
      id: "port",
      name: "Brokerage",
      kind: "taxable",
      owner: "primary",
      currentValue: 100_000,
      returnPct: 0,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  return plan;
}

function pay(plan: Plan, stream: IncomeStream, iso: string, inflationIndex?: number) {
  return streamNominalAt(plan, stream, monthStart(iso), 0, plan.assumptions.inflationPct / 100, inflationIndex);
}

test("no pay steps and an empty list run the same plan to the cent", () => {
  const plan = household();
  plan.incomes = [salary()];
  const bare = simulate(structuredClone(plan));
  plan.incomes[0].paySteps = [];
  const emptied = simulate(structuredClone(plan));
  delete plan.incomes[0].paySteps;
  const removed = simulate(structuredClone(plan));
  sameRun(bare, emptied);
  sameRun(bare, removed);
});

test("one step copied from the income window matches the unstaged run", () => {
  const monthly = household();
  monthly.incomes = [salary()];
  const monthlyBare = simulate(structuredClone(monthly));
  const win = streamWindow(monthly, monthly.incomes[0]);
  monthly.incomes[0].paySteps = [
    step({
      id: "only",
      monthlyAmount: monthly.incomes[0].monthlyAmount,
      startDate: win.start,
      endDate: win.end,
      colaPct: null,
    }),
  ];
  sameRun(monthlyBare, simulate(structuredClone(monthly)));

  const yearly = household();
  yearly.incomes = [salary()];
  yearly.incomes[0].payCadence = "year";
  yearly.incomes[0].payAmount = 96_000;
  const yearlyBare = simulate(structuredClone(yearly));
  const yearWin = streamWindow(yearly, yearly.incomes[0]);
  yearly.incomes[0].paySteps = [
    step({
      id: "only",
      monthlyAmount: yearly.incomes[0].monthlyAmount,
      startDate: yearWin.start,
      endDate: yearWin.end,
      payCadence: "year",
      payAmount: 96_000,
      colaPct: null,
    }),
  ];
  sameRun(yearlyBare, simulate(structuredClone(yearly)));

  const career = household();
  career.stages = [{ id: "active", label: "Active", startDate: "2028-06-01", endDate: "2030-05-01" }];
  career.incomes = [salary()];
  career.incomes[0].startDate = "2020-01-01";
  career.incomes[0].tiedToStageId = "active";
  const careerBare = simulate(structuredClone(career));
  const stageWin = streamWindow(career, career.incomes[0]);
  career.incomes[0].paySteps = [
    step({
      id: "only",
      monthlyAmount: career.incomes[0].monthlyAmount,
      startDate: stageWin.start,
      endDate: stageWin.end,
      colaPct: null,
    }),
  ];
  sameRun(careerBare, simulate(structuredClone(career)));
  cents(pay(career, career.incomes[0], "2028-01-01"), 0);
});

test("pay steps replace the paycheck month by month", () => {
  const plan = household();
  const stream = salary([
    step({ id: "first", monthlyAmount: 1000, startDate: "2026-01-01", endDate: "2026-06-01", colaPct: 0 }),
    step({ id: "second", monthlyAmount: 2500, startDate: "2026-07-01", endDate: null, colaPct: 0 }),
  ]);
  stream.monthlyAmount = 9999;
  stream.colaPct = 10;
  for (const iso of ["2026-01-01", "2026-06-01"]) cents(pay(plan, stream, iso), 1000);
  for (const iso of ["2026-07-01", "2026-12-01"]) cents(pay(plan, stream, iso), 2500);

  const yearly = salary([
    step({
      id: "spring",
      monthlyAmount: 1000,
      startDate: "2026-03-01",
      endDate: "2026-06-01",
      payCadence: "year",
      payAmount: 12_000,
      colaPct: 0,
    }),
    step({
      id: "fall",
      monthlyAmount: 1500,
      startDate: "2026-07-01",
      endDate: null,
      payCadence: "year",
      payAmount: 18_000,
      colaPct: 0,
    }),
  ]);
  yearly.payCadence = "year";
  yearly.payAmount = 1;
  yearly.startDate = "2026-01-01";
  cents(pay(plan, yearly, "2026-01-01"), 1);
  cents(pay(plan, yearly, "2026-03-01"), 12_000);
  cents(pay(plan, yearly, "2026-04-01"), 0);
  cents(pay(plan, yearly, "2026-07-01"), 18_000);
  cents(pay(plan, yearly, "2026-08-01"), 0);

  const gapped = salary([
    step({ id: "march", monthlyAmount: 4000, startDate: "2026-03-01", endDate: "2026-05-01", colaPct: 0 }),
  ]);
  gapped.monthlyAmount = 8000;
  cents(pay(plan, gapped, "2026-01-01"), 8000);
  cents(pay(plan, gapped, "2026-03-01"), 4000);

  const overlap = salary([
    step({ id: "a", monthlyAmount: 1000, startDate: "2026-01-01", endDate: null, colaPct: 0 }),
    step({ id: "b", monthlyAmount: 4000, startDate: "2026-01-01", endDate: null, colaPct: 0 }),
  ]);
  cents(pay(plan, overlap, "2026-04-01"), 4000);

  const outside = salary([
    step({ id: "later", monthlyAmount: 4000, startDate: "2026-01-01", endDate: null, colaPct: 0 }),
  ]);
  outside.endDate = "2026-06-01";
  cents(pay(plan, outside, "2026-07-01"), 0);
});

test("a step COLA of zero does not grow, and a blank step COLA follows the income", () => {
  const plan = household();
  const frozen = salary([
    step({ id: "flat", monthlyAmount: 1000, startDate: "2026-01-01", endDate: null, colaPct: 0 }),
  ]);
  frozen.colaPct = 10;
  cents(pay(plan, frozen, "2028-01-01"), 1000);
  cents(pay(plan, frozen, "2028-01-01", 1.5), 1000);

  const inherited = salary([
    step({ id: "flat", monthlyAmount: 1000, startDate: "2026-01-01", endDate: null, colaPct: null }),
  ]);
  inherited.colaPct = 10;
  const parent = salary();
  parent.colaPct = 10;
  parent.monthlyAmount = 1000;
  cents(pay(plan, inherited, "2028-01-01"), pay(plan, parent, "2028-01-01"));

  const indexed = salary([
    step({ id: "flat", monthlyAmount: 1000, startDate: "2026-01-01", endDate: null, colaPct: null }),
  ]);
  indexed.colaPct = null;
  const indexedParent = salary();
  indexedParent.colaPct = null;
  indexedParent.monthlyAmount = 1000;
  cents(pay(plan, indexed, "2028-01-01", 1.5), pay(plan, indexedParent, "2028-01-01", 1.5));
  cents(pay(plan, indexed, "2028-01-01", 1.5), 1500);
});

test("VA, Social Security, and military pay ignore pay steps", () => {
  const plan = household();
  const stray = step({ id: "stray", monthlyAmount: 50, startDate: "2026-01-01", endDate: null, colaPct: 0 });
  for (const kind of ["military", "pension", "other", "other_retirement"] as const) {
    const stream = salary([stray]);
    stream.kind = kind;
    stream.monthlyAmount = 8000;
    stream.colaPct = 0;
    const clean = salary();
    clean.kind = kind;
    clean.monthlyAmount = 8000;
    clean.colaPct = 0;
    cents(pay(plan, stream, "2026-06-01"), pay(plan, clean, "2026-06-01"));
    cents(pay(plan, stream, "2026-06-01"), 8000);
  }

  const va = salary([stray]);
  va.kind = "va";
  va.vaRatingPct = 100;
  va.monthlyAmount = 1;
  va.colaPct = 0;
  const vaClean = salary();
  vaClean.kind = "va";
  vaClean.vaRatingPct = 100;
  vaClean.monthlyAmount = 1;
  vaClean.colaPct = 0;
  cents(pay(plan, va, "2026-06-01"), pay(plan, vaClean, "2026-06-01"));
  assert.ok(pay(plan, va, "2026-06-01") > 50);

  const ss = salary([stray]);
  ss.kind = "ss";
  ss.ssPia = 2000;
  ss.ssClaimAge = 67;
  ss.ssFra = 67;
  ss.monthlyAmount = 1;
  ss.colaPct = 0;
  ss.taxTreatment = "ss";
  const ssClean = salary();
  ssClean.kind = "ss";
  ssClean.ssPia = 2000;
  ssClean.ssClaimAge = 67;
  ssClean.ssFra = 67;
  ssClean.monthlyAmount = 1;
  ssClean.colaPct = 0;
  ssClean.taxTreatment = "ss";
  cents(pay(plan, ss, "2047-01-01"), pay(plan, ssClean, "2047-01-01"));
  cents(pay(plan, ss, "2047-01-01"), 2000);
});


test("a usable step changes the hash, and a zero COLA is not a blank COLA", () => {
  const none = economicHash(planWith(salary()), "typical");
  const open = planWith(salary([step({ id: "a", monthlyAmount: 9000, colaPct: null })]));
  const raised = economicHash(open, "typical");
  assert.notEqual(raised, none);
  open.incomes[0].paySteps![0].monthlyAmount = 9500;
  assert.notEqual(economicHash(open, "typical"), raised);
  const frozen = planWith(salary([step({ id: "a", monthlyAmount: 9000, colaPct: 0 })]));
  assert.notEqual(economicHash(frozen, "typical"), raised);
});

test("step order does not change the hash", () => {
  const later = step({ id: "b", monthlyAmount: 12000, startDate: "2028-01-01" });
  const earlier = step({ id: "a", monthlyAmount: 9000, startDate: "2026-01-01", endDate: "2027-12-01" });
  const forward = economicHash(planWith(salary([earlier, later])), "typical");
  const backward = economicHash(planWith(salary([later, earlier])), "typical");
  assert.equal(backward, forward);
  assert.deepEqual(
    usablePaySteps(salary([later, earlier])).map((row) => row.id),
    ["a", "b"],
  );
});

test("ensurePlan drops unusable steps and does not invent any", () => {
  const absent = ensurePlan(planWith(salary()));
  assert.equal(Object.hasOwn(absent.incomes[0], "paySteps"), false);

  const emptied = ensurePlan(planWith(salary([])));
  assert.equal(Object.hasOwn(emptied.incomes[0], "paySteps"), false);

  const kept = step({ id: "keep", monthlyAmount: 9000, colaPct: 0, payCadence: "year", payAmount: 108000 });
  const mixed = ensurePlan(
    planWith(
      salary([
        step({ id: "bad", monthlyAmount: 1, startDate: "nope" }),
        kept,
      ]),
    ),
  );
  assert.equal(mixed.incomes[0].paySteps?.length, 1);
  assert.equal(mixed.incomes[0].paySteps?.[0], kept);
  assert.equal(mixed.incomes[0].paySteps?.[0].colaPct, 0);

  const military = salary([kept]);
  military.kind = "military";
  const stored = ensurePlan(planWith(military));
  assert.equal(stored.incomes[0].paySteps?.[0], kept);
  const militaryBare = salary();
  militaryBare.kind = "military";
  assert.equal(economicHash(planWith(military), "typical"), economicHash(planWith(militaryBare), "typical"));
  assert.deepEqual(usablePaySteps(military), []);
});
