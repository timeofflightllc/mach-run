import assert from "node:assert/strict";
import { test } from "node:test";
import { createDefaultPlan } from "./defaults.ts";
import { openAdvisories } from "./advisories.ts";
import { simulate, streamBenefitToday } from "./engine.ts";
import { remainingLiability } from "./liability.ts";
import { remainingMortgage } from "./mortgage.ts";
import { monthlyFromPay } from "./pay-cadence.ts";
import { monthStart } from "./dates.ts";
import { ssBenefitFromPia, ssScheduleDates } from "./social-security.ts";
import { CASH_ON_HAND_ID, type IncomeStream } from "./types.ts";

test("SS claiming: FRA is 100%, 62 is 70%, 70 is 124%", () => {
  assert.equal(ssBenefitFromPia(1000, 67, 67), 1000);
  assert.ok(Math.abs(ssBenefitFromPia(1000, 62, 67) - 700) < 1);
  assert.ok(Math.abs(ssBenefitFromPia(1000, 70, 67) - 1240) < 1);
});

test("SS dates: start at claiming age, end at projection age", () => {
  const window = ssScheduleDates("1979-06-15", 67, 95);
  assert.ok(window);
  assert.equal(window.startDate, "2046-06-15");
  assert.equal(window.endDate, "2074-06-15");
});

test("default plan runs with blank income", () => {
  const plan = createDefaultPlan();
  const result = simulate(plan);
  assert.ok(result.months.length > 400);
  assert.ok(plan.incomes.every((i) => i.monthlyAmount === 0));
  assert.equal(plan.portfolios.length, 0);
  assert.ok(result.years.length > 40);
});

test("named income stages drive the run", () => {
  const plan = createDefaultPlan();
  const salary: IncomeStream = {
    id: "inc-job",
    name: "W-2",
    kind: "salary",
    monthlyAmount: 20000,
    startDate: "2026-08-01",
    endDate: "2036-09-01",
    colaPct: 0,
    taxTreatment: "ordinary",
    person: "primary",
  };
  const pension: IncomeStream = {
    id: "inc-pen",
    name: "Pension",
    kind: "military",
    monthlyAmount: 8000,
    startDate: "2026-09-01",
    endDate: null,
    colaPct: null,
    taxTreatment: "ordinary",
    person: "primary",
  };
  plan.incomes = [salary, pension];
  plan.assumptions.asOfDate = "2026-08-01";
  plan.portfolios = [
    {
      id: "port-test",
      name: "Brokerage",
      kind: "taxable",
      owner: "Joint",
      currentValue: 500000,
      returnPct: null,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.assumptions.sweepPortfolioId = "port-test";
  const result = simulate(plan);
  const sep = result.months.find((m) => m.date.startsWith("2026-09"));
  assert.ok(sep);
  assert.ok((sep?.incomeByKind.salary ?? 0) > 15000);
  assert.ok((sep?.incomeByKind.military ?? 0) > 7000);
  assert.equal(result.depletedAge, null);
  assert.equal(result.stageMarks[0]?.label, "W-2");
});

test("cash flow identity: income + drawn = tax + spend + saved", () => {
  const plan = createDefaultPlan();
  plan.incomes = [
    {
      id: "inc-job",
      name: "W-2",
      kind: "salary",
      monthlyAmount: 20000,
      startDate: "2026-08-01",
      endDate: "2036-09-01",
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.portfolios = [
    {
      id: "port-test",
      name: "Brokerage",
      kind: "taxable",
      owner: "Joint",
      currentValue: 10000,
      returnPct: null,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.assumptions.sweepPortfolioId = "port-test";
  plan.contributions = [
    {
      id: "c-fat",
      label: "Too much",
      portfolioId: "port-test",
      monthlyAmount: 50000,
      startDate: "2026-08-01",
      endDate: "2028-08-01",
    },
  ];
  const result = simulate(plan);
  for (const y of result.years.slice(0, 12)) {
    const left = y.income + y.withdrawals;
    const right = y.tax + y.spending + y.contributions;
    assert.ok(
      Math.abs(left - right) < 2,
      `${y.year}: ${left.toFixed(2)} vs ${right.toFixed(2)}`,
    );
  }
  assert.ok(result.fundingGaps.length > 0);
});

test("retirement goal date snapshots spendable and income", () => {
  const plan = createDefaultPlan();
  plan.assumptions.retirementGoalDate = "2036-09-01";
  plan.incomes = [
    {
      id: "inc-job",
      name: "W-2",
      kind: "salary",
      monthlyAmount: 10000,
      startDate: "2026-08-01",
      endDate: "2036-09-01",
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
    {
      id: "inc-pen",
      name: "Pension",
      kind: "military",
      monthlyAmount: 6000,
      startDate: "2036-09-01",
      endDate: null,
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  const result = simulate(plan);
  assert.ok(result.retirement);
  assert.equal(result.retirement?.date.slice(0, 7), "2036-09");
  assert.ok((result.retirement?.annualIncome ?? 0) > 60_000);
  const monthly = result.retirement?.monthlyIncome ?? 0;
  const annual = result.retirement?.annualIncome ?? 0;
  assert.ok(Math.abs(monthly * 12 - annual) < 1);
});

test("retirement as-of matches current spendable and monthly = annual/12", () => {
  const plan = createDefaultPlan();
  plan.assumptions.retirementGoalDate = plan.assumptions.asOfDate;
  plan.incomes = [
    {
      id: "inc-job",
      name: "W-2",
      kind: "salary",
      monthlyAmount: 20000,
      startDate: "2026-09-01",
      endDate: null,
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.portfolios = [
    {
      id: "port-test",
      name: "Brokerage",
      kind: "taxable",
      owner: "Joint",
      currentValue: 847700,
      returnPct: null,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  const result = simulate(plan);
  assert.equal(result.retirement?.now, true);
  assert.equal(result.retirement?.spendable, 847700);
  const a = result.retirement?.annualIncome ?? 0;
  const m = result.retirement?.monthlyIncome ?? 0;
  assert.equal(a, 0);
  assert.ok(Math.abs(m * 12 - a) < 1);
});

test("non-qualified annuity withdrawals tax earnings before basis", () => {
  const plan = createDefaultPlan();
  plan.primary.birthDate = "1970-01-01";
  plan.assumptions.ordinaryTaxRatePct = 20;
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.incomes = [];
  plan.spending = [
    {
      id: "sp-1",
      label: "Spend",
      monthlyAmount: 4000,
      startDate: "2026-08-01",
      endDate: null,
    },
  ];
  plan.portfolios = [
    {
      id: "ann",
      name: "Annuity",
      kind: "annuity",
      owner: "Primary",
      currentValue: 100_000,
      costBasis: 80_000,
      returnPct: 0,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  const result = simulate(plan);
  const m0 = result.months[0];
  assert.ok(m0);
  assert.ok(Math.abs(m0.withdrawals - 5000) < 2);
  assert.ok(Math.abs(m0.spendableEnd - 95_000) < 2);
  const drawn = result.years[0]?.drawnLines ?? [];
  assert.equal(drawn[0]?.id, "ann");
  assert.ok((drawn[0]?.amount ?? 0) > 4000);
});

test("pension and other retirement count as guaranteed cash flow", () => {
  const plan = createDefaultPlan();
  plan.primary.birthDate = "1970-01-01";
  plan.incomes = [
    {
      id: "frs",
      name: "Susan FRS",
      kind: "pension",
      monthlyAmount: 3000,
      startDate: "2026-08-01",
      endDate: null,
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "spouse",
    },
    {
      id: "job",
      name: "W-2",
      kind: "salary",
      monthlyAmount: 5000,
      startDate: "2026-08-01",
      endDate: null,
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [];
  const result = simulate(plan);
  const m0 = result.months[0];
  assert.ok(m0);
  assert.ok(Math.abs(m0.income - 8000) < 1);
  assert.ok(Math.abs(m0.guaranteed - 3000) < 1);
});

test("percent-of-income contribution plus employer match", () => {
  const plan = createDefaultPlan();
  plan.primary.birthDate = "1970-01-01";
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.incomes = [
    {
      id: "job",
      name: "Boeing",
      kind: "salary",
      monthlyAmount: 10000,
      startDate: "2026-08-01",
      endDate: null,
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [
    {
      id: "sp-1",
      label: "Spend",
      monthlyAmount: 0,
      startDate: "2026-08-01",
      endDate: null,
    },
  ];
  plan.portfolios = [
    {
      id: "k",
      name: "401k",
      kind: "401k",
      owner: "Primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "pre_tax",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.contributions = [
    {
      id: "c1",
      label: "Deferral",
      portfolioId: "k",
      monthlyAmount: 0,
      startDate: "2026-08-01",
      endDate: null,
      amountMode: "percent",
      percentOfIncome: 10,
      percentOfIncomeId: "job",
      employerMatch: true,
      employerMatchPct: 50,
    },
  ];
  const result = simulate(plan);
  const m0 = result.months[0];
  assert.ok(m0);
  // 10% of 10k = 1000 employee + 500 match. The other 9k is cash on hand.
  assert.ok(Math.abs(m0.contributions - 1500) < 2);
  assert.ok(Math.abs((m0.detail?.cashOnHand ?? 0) - 9000) < 2);
  assert.ok(Math.abs(m0.spendableEnd - 10500) < 2);
});

test("percent contribution and match end when the income ends", () => {
  const plan = createDefaultPlan();
  plan.primary.birthDate = "1970-01-01";
  plan.assumptions.asOfDate = "2026-08-01";
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.incomes = [
    {
      id: "job",
      name: "Boeing",
      kind: "salary",
      monthlyAmount: 10000,
      startDate: "2026-08-01",
      endDate: "2027-08-01",
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [
    {
      id: "sp-1",
      label: "Spend",
      monthlyAmount: 0,
      startDate: "2026-08-01",
      endDate: null,
    },
  ];
  plan.portfolios = [
    {
      id: "k",
      name: "401k",
      kind: "401k",
      owner: "Primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "pre_tax",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.contributions = [
    {
      id: "c1",
      label: "Deferral",
      portfolioId: "k",
      monthlyAmount: 99999,
      startDate: "2020-01-01",
      endDate: null,
      amountMode: "percent",
      percentOfIncome: 10,
      percentOfIncomeId: "job",
      employerMatch: true,
      employerMatchPct: 100,
    },
  ];
  const result = simulate(plan);
  const during = result.months.find((m) => m.date.startsWith("2026-08"));
  const after = result.months.find((m) => m.date.startsWith("2027-09"));
  assert.ok(during && after);
  assert.ok(during.contributions > 1000);
  assert.ok(after.contributions < 1);
});

test("a percent contribution can stop before the paycheck ends", () => {
  const plan = createDefaultPlan();
  plan.primary.birthDate = "1970-01-01";
  plan.assumptions.asOfDate = "2026-08-01";
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.incomes = [
    {
      id: "job",
      name: "Post BGS",
      kind: "salary",
      monthlyAmount: 10000,
      startDate: "2026-08-01",
      endDate: "2027-08-01",
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [];
  plan.portfolios = [
    {
      id: "k",
      name: "401k",
      kind: "401k",
      owner: "Primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "pre_tax",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.contributions = [
    {
      id: "c1",
      label: "Post BGS Match",
      portfolioId: "k",
      monthlyAmount: 0,
      startDate: "2026-08-01",
      endDate: null,
      stopDate: "2026-12-01",
      amountMode: "percent",
      percentOfIncome: 10,
      percentOfIncomeId: "job",
      employerMatch: true,
      employerMatchPct: 100,
    },
  ];
  const result = simulate(plan);
  const dec = result.months.find((m) => m.date.startsWith("2026-12"));
  const jan = result.months.find((m) => m.date.startsWith("2027-01"));
  assert.ok(dec && jan);
  assert.ok(dec.income > 5000);
  assert.ok(dec.contributions > 1000);
  assert.ok(jan.income > 5000);
  assert.ok(jan.contributions < 1);
  const y2026 = result.years.find((y) => y.year === 2026);
  assert.ok(y2026);
  const saved = y2026.savedLines ?? [];
  assert.match(saved.map((line) => line.label).join(" "), /Post BGS Match into 401k/);
  assert.match(saved.map((line) => line.label).join(" "), /401k employer match/);
  const savedTotal = saved.reduce((sum, line) => sum + line.amount, 0);
  assert.ok(Math.abs(savedTotal - y2026.contributions) < 1);
  const balances = y2026.spendableBalances ?? [];
  assert.equal(balances.length, 2);
  const account = balances.find((line) => line.id === "k");
  const cash = balances.find((line) => line.id === CASH_ON_HAND_ID);
  assert.ok(account && cash);
  assert.ok(Math.abs(account.amount + cash.amount - y2026.endSpendable) < 1);
});

test("IRS cap: $3000/mo 401k stops when $24,500 is full; match follows", () => {
  const plan = createDefaultPlan();
  plan.primary.birthDate = "1985-06-01";
  plan.assumptions.asOfDate = "2026-01-01";
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.incomes = [
    {
      id: "job",
      name: "Boeing",
      kind: "salary",
      monthlyAmount: 20000,
      startDate: "2026-01-01",
      endDate: null,
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [
    {
      id: "sp-1",
      label: "Spend",
      monthlyAmount: 0,
      startDate: "2026-01-01",
      endDate: null,
    },
  ];
  plan.portfolios = [
    {
      id: "k",
      name: "401k Roth",
      kind: "401k_roth",
      owner: "primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "roth",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.contributions = [
    {
      id: "c1",
      label: "Boeing",
      portfolioId: "k",
      monthlyAmount: 3000,
      startDate: "2026-01-01",
      endDate: null,
      amountMode: "fixed",
      employerMatch: true,
      employerMatchPct: 100,
      capToIrsLimit: true,
    },
  ];
  const result = simulate(plan);
  const jan = result.months.find((m) => m.date.startsWith("2026-01"));
  const sep = result.months.find((m) => m.date.startsWith("2026-09"));
  const oct = result.months.find((m) => m.date.startsWith("2026-10"));
  assert.ok(jan && sep && oct);
  assert.ok(Math.abs(jan.contributions - 6000) < 2);
  assert.ok(Math.abs(sep.contributions - 1000) < 2);
  assert.ok(oct.contributions < 1);
  const y2026 = result.years.find((y) => y.year === 2026);
  assert.ok(y2026);
  assert.ok(y2026.irsCut > 1);
  assert.ok(y2026.employerMatch > 1);
  const kinds = new Set(result.yearCaps.filter((c) => c.year === 2026).map((c) => c.kind));
  assert.ok(kinds.has("irs"));
  assert.ok(kinds.has("match"));
});

test("year caps: cash when planned exceeds leftover", () => {
  const plan = createDefaultPlan();
  plan.assumptions.asOfDate = "2026-01-01";
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.primary.birthDate = "1979-01-01";
  plan.incomes = [
    {
      id: "job",
      name: "Job",
      kind: "salary",
      monthlyAmount: 2000,
      startDate: "2026-01-01",
      endDate: null,
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [
    {
      id: "sp",
      label: "Spend",
      monthlyAmount: 1500,
      startDate: "2026-01-01",
      endDate: null,
    },
  ];
  plan.portfolios = [
    {
      id: "t",
      name: "Taxable",
      kind: "taxable",
      owner: "primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.contributions = [
    {
      id: "c",
      label: "Too much",
      portfolioId: "t",
      monthlyAmount: 2000,
      startDate: "2026-01-01",
      endDate: null,
    },
  ];
  const result = simulate(plan);
  const cash = result.yearCaps.find((c) => c.year === 2026 && c.kind === "cash");
  assert.ok(cash);
  assert.ok(cash.planned > cash.leftover + 1);
  const asked = cash.planned - cash.employerMatch;
  assert.ok(asked - cash.funded > 1);
});

test("employer money that fits in take-home is not a cash cap", () => {
  const plan = createDefaultPlan();
  plan.assumptions.asOfDate = "2026-01-01";
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.primary.birthDate = "1980-06-15";
  plan.incomes = [
    {
      id: "job",
      name: "Airline",
      kind: "salary",
      monthlyAmount: 10_000,
      startDate: "2026-01-01",
      endDate: null,
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [
    {
      id: "sp",
      label: "Spend",
      monthlyAmount: 8_500,
      startDate: "2026-01-01",
      endDate: null,
    },
  ];
  plan.portfolios = [
    {
      id: "k",
      name: "401k",
      kind: "401k",
      owner: "Primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "pre_tax",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.contributions = [
    {
      id: "c1",
      label: "Retirement",
      portfolioId: "k",
      monthlyAmount: 1_000,
      startDate: "2026-01-01",
      endDate: null,
      employerMatch: true,
      employerMatchPct: 100,
      employerDirect: true,
      employerDirectPct: 18,
      employerDirectIncomeId: "job",
    },
  ];
  const result = simulate(plan);
  const y2026 = result.years.find((y) => y.year === 2026);
  assert.ok(y2026);
  assert.ok(y2026.plannedContributions > Math.max(0, y2026.surplus) + 1);
  assert.ok(Math.abs(y2026.contributions - y2026.employerMatch - 12_000) < 2);
  assert.equal(
    result.yearCaps.some((c) => c.year === 2026 && c.kind === "cash"),
    false,
  );
  assert.equal(
    result.fundingGaps.some((gap) => gap.year === 2026),
    false,
  );
});

test("a retirement year reports only the months that were not deposited", () => {
  const plan = createDefaultPlan();
  plan.assumptions.asOfDate = "2026-01-01";
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.assumptions.retirementGoalDate = null;
  plan.primary.birthDate = "1960-01-01";
  plan.incomes = [
    {
      id: "job",
      name: "Job",
      kind: "salary",
      monthlyAmount: 2_000,
      startDate: "2026-01-01",
      endDate: "2026-06-01",
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [
    {
      id: "sp",
      label: "Spend",
      monthlyAmount: 2_000,
      startDate: "2026-07-01",
      endDate: null,
    },
  ];
  plan.portfolios = [
    {
      id: "t",
      name: "Taxable",
      kind: "taxable",
      owner: "primary",
      currentValue: 50_000,
      returnPct: 0,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.contributions = [
    {
      id: "c",
      label: "IRA",
      portfolioId: "t",
      monthlyAmount: 1_000,
      startDate: "2026-01-01",
      endDate: null,
    },
  ];
  const result = simulate(plan);
  const y2026 = result.years.find((y) => y.year === 2026);
  const cash = result.yearCaps.find((c) => c.year === 2026 && c.kind === "cash");
  assert.ok(y2026 && cash);
  assert.ok(Math.abs(y2026.surplus) < 2);
  assert.ok(Math.abs(cash.planned - 12_000) < 2);
  assert.ok(Math.abs(cash.funded - 6_000) < 2);
  assert.ok(Math.abs(y2026.contributions - 6_000) < 2);
});

test("sweep does not hide a later month that was not deposited", () => {
  const plan = createDefaultPlan();
  plan.assumptions.asOfDate = "2026-01-01";
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.assumptions.retirementGoalDate = null;
  plan.assumptions.sweepPortfolioId = "t";
  plan.primary.birthDate = "1980-01-01";
  plan.incomes = [
    {
      id: "job",
      name: "Job",
      kind: "salary",
      monthlyAmount: 3_000,
      startDate: "2026-01-01",
      endDate: "2026-06-01",
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [];
  plan.portfolios = [
    {
      id: "t",
      name: "Taxable",
      kind: "taxable",
      owner: "primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.contributions = [
    {
      id: "c",
      label: "IRA",
      portfolioId: "t",
      monthlyAmount: 1_000,
      startDate: "2026-01-01",
      endDate: null,
    },
  ];
  const result = simulate(plan);
  const cash = result.yearCaps.find((c) => c.year === 2026 && c.kind === "cash");
  assert.ok(cash);
  assert.ok(Math.abs(cash.planned - 12_000) < 2);
  assert.ok(Math.abs(cash.funded - 6_000) < 2);
});

test("a year that funded the ask and swept the rest is not capped", () => {
  const plan = createDefaultPlan();
  plan.assumptions.asOfDate = "2026-01-01";
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.assumptions.retirementGoalDate = "2026-12-01";
  plan.assumptions.sweepPortfolioId = "t";
  plan.primary.birthDate = "1980-01-01";
  plan.incomes = [
    {
      id: "job",
      name: "Job",
      kind: "salary",
      monthlyAmount: 3_000,
      startDate: "2026-01-01",
      endDate: null,
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [];
  plan.portfolios = [
    {
      id: "t",
      name: "Taxable",
      kind: "taxable",
      owner: "primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.contributions = [
    {
      id: "c",
      label: "IRA",
      portfolioId: "t",
      monthlyAmount: 1_000,
      startDate: "2026-01-01",
      endDate: null,
    },
  ];
  const result = simulate(plan);
  assert.equal(
    result.yearCaps.some((c) => c.kind === "cash"),
    false,
  );
  assert.equal(result.fundingGaps.length, 0);
});

test("house mortgage plus car loan: net worth is assets minus both remaining principals", () => {
  const plan = createDefaultPlan();
  plan.assumptions.asOfDate = "2026-08-01";
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.spending = [];
  plan.incomes = [];
  const mortgage = {
    originationDate: "2020-08-01",
    aprPct: 4,
    monthlyPi: 1500,
    termYears: 30,
    includeInSpending: true,
    associated: true,
  };
  plan.portfolios = [
    {
      id: "house",
      name: "House",
      kind: "real_estate",
      owner: "joint",
      currentValue: 400_000,
      returnPct: 0,
      taxBucket: "none",
      spendable: false,
      includeInNetWorth: true,
      mortgage,
    },
  ];
  const car = {
    id: "lia-car",
    name: "Car",
    kind: "car" as const,
    balance: 20_000,
    originationDate: "2023-08-01",
    aprPct: 6,
    monthlyPi: 400,
    termYears: 6,
    includeInSpending: true,
    owner: "primary",
  };
  plan.liabilities = [car];
  const result = simulate(plan);
  const first = result.months[0];
  const houseDebt = remainingMortgage(mortgage, "2026-08-01");
  const carDebt = remainingLiability(car, "2026-08-01");
  const expected = 400_000 - houseDebt - carDebt;
  assert.ok(houseDebt > 0 && carDebt > 0);
  assert.ok(Math.abs(first.netWorthEnd - expected) < 2);
  assert.ok(Math.abs(first.assetsEnd - 400_000) < 2);
  assert.ok(Math.abs(first.liabilitiesEnd - (houseDebt + carDebt)) < 2);
  const lines = first.detail?.netWorthLines ?? [];
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.id, "house");
  assert.ok(Math.abs((lines[0]?.amount ?? 0) - 400_000) < 2);
  const year = result.years[0];
  assert.equal(year?.netWorthBalances?.length, 1);
  assert.equal(year?.netWorthBalances?.[0]?.id, "house");
  assert.equal(year?.spendableBalances?.length ?? 0, 0);
});

test("audit trail does not change the run and account months balance", () => {
  const plan = createDefaultPlan();
  plan.assumptions.defaultReturnPct = 6;
  plan.assumptions.asOfDate = "2026-09-01";
  plan.portfolios = [
    {
      id: "port-audit",
      name: "Brokerage",
      kind: "taxable",
      owner: "Joint",
      currentValue: 10000,
      returnPct: 6,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  const quiet = simulate(plan);
  const full = simulate(plan, { audit: true });
  assert.equal(quiet.audit, undefined);
  assert.ok(full.audit);
  assert.equal(quiet.months.length, full.months.length);
  assert.equal(quiet.months[0].spendableEnd, full.months[0].spendableEnd);
  assert.equal(quiet.months.at(-1)?.netWorthEnd, full.months.at(-1)?.netWorthEnd);
  const row = full.audit?.accounts[0];
  assert.ok(row);
  const expected =
    row.start + row.growth + row.contribution + row.match + row.sweep - row.withdrawal;
  assert.ok(Math.abs(row.end - expected) < 0.02);
  assert.ok(Math.abs(row.residual) < 0.02);
  assert.ok(full.audit?.accounts.every((item) => Math.abs(item.residual) < 0.02));
});

test("COLA steps each January and stays flat the rest of the year", () => {
  const plan = createDefaultPlan();
  plan.assumptions.asOfDate = "2026-09-01";
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultColaPct = 0;
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.primary.birthDate = "1979-01-01";
  plan.assumptions.projectionEndAge = 52;
  plan.incomes = [
    {
      id: "job",
      name: "Boeing",
      kind: "salary",
      monthlyAmount: 10000,
      startDate: "2026-09-01",
      endDate: "2028-12-01",
      colaPct: 10,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [];
  plan.portfolios = [
    {
      id: "t",
      name: "Taxable",
      kind: "taxable",
      owner: "primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.contributions = [
    {
      id: "c",
      label: "Ten percent",
      portfolioId: "t",
      monthlyAmount: 0,
      amountMode: "percent",
      percentOfIncome: 10,
      percentOfIncomeId: "job",
      startDate: "2026-09-01",
      endDate: "2028-12-01",
    },
  ];
  const sim = simulate(plan, { audit: true });
  const income = (ym: string) => sim.months.find((m) => m.date.startsWith(ym))?.income ?? -1;
  const asked = (ym: string) =>
    sim.audit?.contributions.find((row) => row.date.startsWith(ym))?.planned ?? -1;
  assert.equal(Math.round(income("2026-09")), 10000);
  assert.equal(Math.round(income("2026-12")), 10000);
  assert.equal(Math.round(income("2027-01")), 11000);
  assert.equal(Math.round(income("2027-06")), 11000);
  assert.equal(Math.round(income("2027-12")), 11000);
  assert.equal(Math.round(income("2028-01")), 12100);
  assert.equal(Math.round(asked("2027-01")), 1100);
  assert.equal(Math.round(asked("2027-10")), 1100);
  assert.equal(Math.round(asked("2027-12")), 1100);
  assert.equal(Math.round(asked("2028-01")), 1210);
});

test("October shortfall funds Roths before the taxable contribution listed first", () => {
  const plan = createDefaultPlan();
  plan.primary = { name: "Matt", birthDate: "1979-10-01" };
  plan.spouse = { name: "Sarah", birthDate: "1986-07-22" };
  plan.assumptions.asOfDate = "2029-10-01";
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultColaPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.assumptions.projectionEndAge = 51;
  plan.assumptions.sweepPortfolioId = null;
  plan.incomes = [
    {
      id: "pay",
      name: "Post BGS",
      kind: "salary",
      monthlyAmount: 11363.74,
      startDate: "2029-10-01",
      endDate: "2029-11-01",
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [];
  plan.portfolios = [
    {
      id: "nq",
      name: "Fidelity Non Qualified",
      kind: "taxable",
      owner: "joint",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
    {
      id: "matt",
      name: "Matt Roth IRA - AMS",
      kind: "roth_ira",
      owner: "primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "roth",
      spendable: false,
      includeInNetWorth: true,
    },
    {
      id: "k401",
      name: "Boeing 401k Roth",
      kind: "401k_roth",
      owner: "primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "roth",
      spendable: false,
      includeInNetWorth: true,
    },
    {
      id: "sarah",
      name: "Sarah Roth IRA - AMS",
      kind: "roth_ira",
      owner: "spouse",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "roth",
      spendable: false,
      includeInNetWorth: true,
    },
  ];
  plan.contributions = [
    {
      id: "nq",
      label: "Non Qualified",
      portfolioId: "nq",
      monthlyAmount: 16000,
      startDate: "2026-10-01",
      endDate: "2029-10-01",
    },
    {
      id: "post",
      label: "Non Qualified post BGS",
      portfolioId: "nq",
      monthlyAmount: 5000,
      startDate: "2029-11-01",
      endDate: "2029-11-01",
    },
    {
      id: "matt",
      label: "Matt Roth AMS",
      portfolioId: "matt",
      monthlyAmount: 625,
      startDate: "2026-08-26",
      endDate: "2029-11-01",
    },
    {
      id: "k401",
      label: "Matt 401k Roth",
      portfolioId: "k401",
      monthlyAmount: 2731.82,
      startDate: "2026-09-01",
      endDate: "2029-09-01",
      employerMatch: true,
      employerMatchPct: 100,
    },
    {
      id: "sarah",
      label: "Sarah Roth AMS",
      portfolioId: "sarah",
      monthlyAmount: 625,
      startDate: "2026-08-26",
      endDate: "2029-11-01",
    },
  ];
  const listed = plan.contributions.map((rule) => rule.id).join(",");
  const sim = simulate(plan, { audit: true });
  assert.equal(plan.contributions.map((rule) => rule.id).join(","), listed);
  const got = (id: string, date: string) =>
    sim.audit?.contributions.find((row) => row.ruleId === id && row.date === date);
  const octNq = got("nq", "2029-10-01");
  const octMatt = got("matt", "2029-10-01");
  const octSarah = got("sarah", "2029-10-01");
  const oct401 = got("k401", "2029-10-01");
  assert.ok(octNq && octMatt && octSarah);
  assert.equal(oct401, undefined);
  assert.ok(Math.abs((octMatt?.invested ?? 0) - 625) < 0.02);
  assert.ok(Math.abs((octSarah?.invested ?? 0) - 625) < 0.02);
  assert.ok(Math.abs((octNq?.invested ?? 0) - 10113.74) < 0.02);
  assert.equal(octNq?.match ?? 0, 0);
  const novPost = got("post", "2029-11-01");
  const novMatt = got("matt", "2029-11-01");
  const novSarah = got("sarah", "2029-11-01");
  assert.ok(novPost && novMatt && novSarah);
  assert.ok(Math.abs((novPost?.invested ?? 0) - 5000) < 0.02);
  assert.ok(Math.abs((novMatt?.invested ?? 0) - 625) < 0.02);
  assert.ok(Math.abs((novSarah?.invested ?? 0) - 625) < 0.02);
  const cash = openAdvisories(plan).find((row) => row.kind === "cash" && row.name === "Non Qualified");
  assert.ok(cash);
  assert.match(cash.body, /Tax-qualified contributions are funded first/);
  assert.match(cash.body, /Paid before this one: Matt Roth AMS and Sarah Roth AMS/);
  assert.doesNotMatch(cash.body, /above this one/);
  if (cash.detail.kind === "cash") {
    const matt = cash.detail.ahead.find((item) => item.name === "Matt Roth AMS");
    const sarah = cash.detail.ahead.find((item) => item.name === "Sarah Roth AMS");
    assert.equal(matt?.monthly, 625);
    assert.equal(sarah?.monthly, 625);
    assert.ok((matt?.period ?? 0) >= 625);
    assert.ok((sarah?.period ?? 0) >= 625);
  }
});

test("529 leaves the plan the month the child owner turns 23", () => {
  const plan = createDefaultPlan();
  plan.assumptions.asOfDate = "2026-01-01";
  plan.children = [{ id: "kid", name: "Sybil", birthDate: "2014-06-15" }];
  plan.incomes = [
    {
      id: "pay",
      name: "Pay",
      kind: "salary",
      monthlyAmount: 1000,
      startDate: "2026-01-01",
      endDate: null,
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.portfolios = [
    {
      id: "p529",
      name: "529",
      kind: "529",
      owner: "child:kid",
      currentValue: 12_000,
      returnPct: 0,
      taxBucket: "none",
      spendable: false,
      includeInNetWorth: true,
      sunsetAge: 23,
    },
  ];
  plan.contributions = [
    {
      id: "c529",
      label: "529",
      portfolioId: "p529",
      monthlyAmount: 100,
      startDate: "2026-01-01",
      endDate: null,
    },
  ];
  const sim = simulate(plan, { audit: true });
  const may = sim.months.find((m) => m.date.startsWith("2037-05"));
  const jun = sim.months.find((m) => m.date.startsWith("2037-06"));
  assert.ok(may && jun);
  const mayLine = may.detail?.netWorthLines.find((line) => line.id === "p529");
  assert.ok(Math.abs((mayLine?.amount ?? 0) - 25_700) < 0.02);
  assert.equal(may.contributions, 100);
  assert.equal(jun.detail?.netWorthLines.some((line) => line.id === "p529"), false);
  assert.equal(jun.contributions, 0);
  assert.equal(jun.withdrawals, 0);
  assert.ok(jun.income < 5_000);
  assert.ok((jun.detail?.cashOnHand ?? 0) > 1);
  assert.ok(Math.abs(jun.netWorthEnd - (jun.detail?.cashOnHand ?? 0)) < 1);
  assert.ok(Math.abs(jun.spendableEnd - (jun.detail?.cashOnHand ?? 0)) < 1);
  const dropped = sim.audit?.accounts.find(
    (row) => row.accountId === "p529" && row.date.startsWith("2037-06"),
  );
  assert.ok(dropped);
  assert.ok(Math.abs((dropped?.withdrawal ?? 0) - 25_700) < 0.02);
  assert.ok(Math.abs(dropped?.residual ?? 1) < 0.02);
  assert.ok((dropped?.end ?? 1) < 1);

  plan.portfolios[0]!.sunsetAge = 22;
  const earlier = simulate(plan).months.find((m) => m.date.startsWith("2036-06"));
  assert.equal(earlier?.detail?.netWorthLines.some((line) => line.id === "p529"), false);
  assert.ok(Math.abs((earlier?.netWorthEnd ?? 0) - (earlier?.detail?.cashOnHand ?? 0)) < 1);

  plan.portfolios[0]!.sunsetAge = null;
  const kept = simulate(plan).months.find((m) => m.date.startsWith("2037-06"));
  const keptLine = kept?.detail?.netWorthLines.find((line) => line.id === "p529");
  assert.ok((keptLine?.amount ?? 0) > 25_700);
});

test("a yearly bonus is deposited in the anniversary month only", () => {
  const plan = createDefaultPlan();
  plan.primary.birthDate = "1976-01-01";
  plan.assumptions.asOfDate = "2026-10-01";
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.spending = [];
  const bonus: IncomeStream = {
    id: "bonus",
    name: "BGS Bonus",
    kind: "bonus",
    monthlyAmount: monthlyFromPay(80_000, "year"),
    payCadence: "year",
    payAmount: 80_000,
    startDate: "2027-09-01",
    endDate: "2029-09-01",
    colaPct: 0,
    taxTreatment: "ordinary",
    person: "primary",
  };
  const weekly: IncomeStream = {
    id: "week",
    name: "Weekly",
    kind: "salary",
    monthlyAmount: monthlyFromPay(1_000, "week"),
    payCadence: "week",
    payAmount: 1_000,
    startDate: "2026-10-01",
    endDate: "2026-12-01",
    colaPct: 0,
    taxTreatment: "ordinary",
    person: "primary",
  };
  plan.incomes = [bonus, weekly];
  plan.portfolios = [
    {
      id: "k",
      name: "401k",
      kind: "401k",
      owner: "Primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "pre_tax",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.contributions = [
    {
      id: "c1",
      label: "Percent of bonus",
      portfolioId: "k",
      monthlyAmount: 0,
      startDate: "2027-09-01",
      endDate: null,
      amountMode: "percent",
      percentOfIncome: 10,
      percentOfIncomeId: "bonus",
      employerMatch: false,
    },
  ];
  const result = simulate(plan);
  const month = (key: string) => result.months.find((row) => row.date.startsWith(key));
  for (const key of ["2027-09", "2028-09", "2029-09"]) {
    assert.equal(month(key)?.incomeByKind.bonus, 80_000, key);
  }
  assert.equal(month("2027-10")?.incomeByKind.bonus ?? 0, 0);
  assert.equal(month("2028-01")?.incomeByKind.bonus ?? 0, 0);
  const year2028 = result.months
    .filter((row) => row.date.startsWith("2028-"))
    .reduce((sum, row) => sum + (row.incomeByKind.bonus ?? 0), 0);
  assert.equal(year2028, 80_000);
  assert.notEqual(year2028, monthlyFromPay(80_000, "year") * 12);
  const weeklyMonth = monthlyFromPay(1_000, "week");
  for (const key of ["2026-10", "2026-11", "2026-12"]) {
    assert.equal(month(key)?.incomeByKind.salary, weeklyMonth, key);
  }
  assert.equal(streamBenefitToday(plan, bonus, monthStart("2027-09-01")), monthlyFromPay(80_000, "year"));
  assert.notEqual(streamBenefitToday(plan, bonus, monthStart("2027-09-01")), 80_000);
  assert.equal(month("2027-09")?.contributions, 8_000);
  assert.equal(month("2027-10")?.contributions ?? 0, 0);
});

test("yearly and weekly contributions follow the check, and a monthly row stays monthly", () => {
  const plan = createDefaultPlan();
  plan.primary.birthDate = "1976-01-01";
  plan.assumptions.asOfDate = "2026-10-01";
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultColaPct = 0;
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.assumptions.projectionEndAge = 55;
  plan.spending = [];
  plan.portfolios = [
    {
      id: "k",
      name: "Brokerage",
      kind: "taxable",
      owner: "primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.incomes = [
    {
      id: "pay",
      name: "Salary",
      kind: "salary",
      monthlyAmount: 20_000,
      payCadence: "month",
      payAmount: 20_000,
      startDate: "2026-10-01",
      endDate: null,
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
    {
      id: "bonus",
      name: "BGS Bonus",
      kind: "bonus",
      monthlyAmount: monthlyFromPay(80_000, "year"),
      payCadence: "year",
      payAmount: 80_000,
      startDate: "2027-09-01",
      endDate: "2030-09-01",
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.contributions = [
    {
      id: "half",
      label: "Half the bonus",
      portfolioId: "k",
      monthlyAmount: 0,
      startDate: "2027-09-01",
      endDate: null,
      amountMode: "percent",
      percentOfIncome: 50,
      percentOfIncomeId: "bonus",
    },
    {
      id: "year",
      label: "Once a year",
      portfolioId: "k",
      monthlyAmount: 0,
      payCadence: "year",
      payAmount: 6_000,
      startDate: "2027-09-01",
      endDate: null,
      amountMode: "fixed",
    },
    {
      id: "week",
      label: "Weekly",
      portfolioId: "k",
      monthlyAmount: monthlyFromPay(100, "week"),
      payCadence: "week",
      payAmount: 100,
      startDate: "2026-10-01",
      endDate: null,
      amountMode: "fixed",
    },
    {
      id: "month",
      label: "Monthly",
      portfolioId: "k",
      monthlyAmount: 250,
      startDate: "2026-10-01",
      endDate: null,
      amountMode: "fixed",
    },
  ];
  const result = simulate(plan);
  const paid = (key: string) =>
    result.months.find((row) => row.date.startsWith(key))?.contributions ?? 0;
  const steady = monthlyFromPay(100, "week") + 250;
  const september = 40_000 + 6_000 + steady;
  assert.ok(Math.abs(paid("2027-08") - steady) < 0.02);
  assert.ok(Math.abs(paid("2027-09") - september) < 0.02);
  assert.ok(Math.abs(paid("2027-10") - steady) < 0.02);
  assert.ok(Math.abs(paid("2028-09") - september) < 0.02);
  for (const month of ["01", "02", "03", "04", "05", "06", "07", "08", "10", "11", "12"]) {
    assert.ok(Math.abs(paid(`2028-${month}`) - steady) < 0.02, month);
  }
  assert.notEqual(paid("2028-09"), steady + 6_000 / 12 + 40_000 / 12);
});


test("blank sweep holds leftover cash and spends it before any account", () => {
  const plan = createDefaultPlan();
  plan.primary = { name: "Cash", birthDate: "1980-01-01" };
  plan.assumptions.asOfDate = "2026-01-01";
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultColaPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.assumptions.projectionEndAge = 48;
  plan.assumptions.sweepPortfolioId = null;
  plan.portfolios = [
    {
      id: "brokerage",
      name: "Brokerage",
      kind: "taxable",
      owner: "primary",
      currentValue: 50_000,
      returnPct: 0,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.incomes = [
    {
      id: "pay",
      name: "Pay",
      kind: "salary",
      monthlyAmount: 10_000,
      startDate: "2026-01-01",
      endDate: "2026-01-01",
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [
    {
      id: "life",
      label: "Life",
      monthlyAmount: 4_000,
      startDate: "2026-02-01",
      endDate: null,
    },
  ];
  plan.contributions = [];
  const sim = simulate(plan);
  const jan = sim.months.find((row) => row.date.startsWith("2026-01"));
  const feb = sim.months.find((row) => row.date.startsWith("2026-02"));
  const apr = sim.months.find((row) => row.date.startsWith("2026-04"));
  assert.ok(jan && feb && apr);
  assert.equal(jan.spending, 0);
  assert.equal(jan.detail?.cashParked, 10_000);
  assert.equal(jan.spendableEnd, 60_000);
  assert.equal(feb.spending, 4_000);
  assert.equal(feb.withdrawals, 0);
  assert.equal(feb.detail?.cashDrawn, 4_000);
  assert.equal(feb.detail?.cashOnHand, 6_000);
  assert.equal(feb.spendableEnd, 56_000);
  assert.equal(apr.withdrawals, 2_000);
  assert.equal(apr.detail?.cashOnHand ?? 0, 0);
  assert.equal(apr.spendableEnd, 48_000);
});

test("a lump purchase is spent once, in its start month", () => {
  const plan = createDefaultPlan();
  plan.assumptions.inflationPct = 0;
  plan.assumptions.asOfDate = "2026-01-01";
  plan.spending = [
    {
      id: "truck",
      label: "Truck",
      monthlyAmount: 9_999,
      spendKind: "lump",
      lumpAmount: 40_000,
      lumpPurchase: "car",
      startDate: "2027-06-01",
      endDate: "2030-01-01",
    },
  ];
  const sim = simulate(plan);
  const may = sim.months.find((row) => row.date.startsWith("2027-05"));
  const jun = sim.months.find((row) => row.date.startsWith("2027-06"));
  const jul = sim.months.find((row) => row.date.startsWith("2027-07"));
  assert.equal(may?.spending, 0);
  assert.equal(jun?.spending, 40_000);
  assert.equal(jul?.spending, 0);
});

function airlinePlan(kind: "401k" | "ira" | "tsp" = "401k") {
  const plan = createDefaultPlan();
  plan.primary = { name: "Alex", birthDate: "1980-06-15" };
  plan.assumptions.asOfDate = "2026-01-01";
  plan.assumptions.ordinaryTaxRatePct = 0;
  plan.assumptions.inflationPct = 0;
  plan.assumptions.defaultReturnPct = 0;
  plan.assumptions.retirementGoalDate = null;
  plan.incomes = [
    {
      id: "job",
      name: "Airline",
      kind: "salary",
      monthlyAmount: 10_000,
      startDate: "2026-01-01",
      endDate: null,
      colaPct: 0,
      taxTreatment: "ordinary",
      person: "primary",
    },
  ];
  plan.spending = [];
  plan.portfolios = [
    {
      id: "k",
      name: kind === "ira" ? "IRA" : "401k",
      kind,
      owner: "Primary",
      currentValue: 0,
      returnPct: 0,
      taxBucket: "pre_tax",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  plan.contributions = [
    {
      id: "c1",
      label: "Retirement",
      portfolioId: "k",
      monthlyAmount: 0,
      startDate: "2026-01-01",
      endDate: null,
      employerMatch: false,
      employerMatchPct: 0,
    },
  ];
  return plan;
}

test("employer direct is off when the fields are absent, and the paycheck is unchanged", () => {
  const off = airlinePlan();
  const explicit = airlinePlan();
  explicit.contributions[0].employerDirect = false;
  explicit.contributions[0].employerDirectPct = null;
  explicit.contributions[0].employerDirectIncomeId = null;
  const a = simulate(off);
  const b = simulate(explicit);
  const lastA = a.months[a.months.length - 1];
  const lastB = b.months[b.months.length - 1];
  assert.ok(lastA && lastB);
  assert.equal(lastA.spendableEnd, lastB.spendableEnd);
  const jan = a.months[0];
  assert.ok(jan);
  assert.equal(jan.detail?.cashOnHand, 10_000);
  assert.equal(jan.employerMatch, 0);
  assert.equal(jan.contributions, 0);
});

test("18% employer direct on a $10,000 paycheck lands with no employee dollars and no match", () => {
  const off = simulate(airlinePlan());
  const plan = airlinePlan();
  plan.contributions[0].employerDirect = true;
  plan.contributions[0].employerDirectPct = 18;
  plan.contributions[0].employerDirectIncomeId = "job";
  const on = simulate(plan);
  const janOff = off.months[0];
  const jan = on.months[0];
  assert.ok(janOff && jan);
  assert.equal(jan.detail?.cashOnHand, janOff.detail?.cashOnHand);
  assert.equal(jan.surplus, janOff.surplus);
  assert.equal(jan.employerMatch, 1_800);
  assert.equal(jan.contributions, 1_800);
  assert.equal(jan.income - jan.employerMatch, janOff.income);
  const lines = jan.detail?.matchLines ?? [];
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.label, "401k employer contribution");
  assert.equal(lines[0]?.amount, 1_800);
  assert.equal(jan.detail?.spendableLines.find((row) => row.id === "k")?.amount, 1_800);
});

test("employee dollars, match, and employer direct are three separate deposits", () => {
  const off = simulate(airlinePlan());
  const plan = airlinePlan();
  plan.contributions[0].monthlyAmount = 1_000;
  plan.contributions[0].employerMatch = true;
  plan.contributions[0].employerMatchPct = 100;
  plan.contributions[0].employerDirect = true;
  plan.contributions[0].employerDirectPct = 18;
  plan.contributions[0].employerDirectIncomeId = "job";
  const jan = simulate(plan).months[0];
  const janOff = off.months[0];
  assert.ok(jan && janOff);
  assert.equal(jan.detail?.cashOnHand, 9_000);
  assert.equal((janOff.detail?.cashOnHand ?? 0) - (jan.detail?.cashOnHand ?? 0), 1_000);
  assert.equal(jan.employerMatch, 2_800);
  assert.equal(jan.contributions, 3_800);
  const lines = jan.detail?.matchLines ?? [];
  const match = lines.find((row) => row.label === "401k employer match");
  const direct = lines.find((row) => row.label === "401k employer contribution");
  assert.equal(match?.amount, 1_000);
  assert.equal(direct?.amount, 1_800);
  assert.equal(jan.detail?.spendableLines.find((row) => row.id === "k")?.amount, 3_800);
});

test("the employee IRS cap does not cut the employer direct deposit", () => {
  const plan = airlinePlan();
  plan.contributions[0].monthlyAmount = 3_000;
  plan.contributions[0].capToIrsLimit = true;
  plan.contributions[0].capPerson = "primary";
  plan.contributions[0].employerDirect = true;
  plan.contributions[0].employerDirectPct = 18;
  plan.contributions[0].employerDirectIncomeId = "job";
  const sim = simulate(plan);
  const sep = sim.months.find((row) => row.date.startsWith("2026-09"));
  const oct = sim.months.find((row) => row.date.startsWith("2026-10"));
  assert.ok(sep && oct);
  assert.equal(sep.contributions - sep.employerMatch, 500);
  assert.equal(sep.employerMatch, 1_800);
  assert.equal(oct.contributions - oct.employerMatch, 0);
  assert.equal(oct.employerMatch, 1_800);
  assert.equal(oct.detail?.matchLines.find((row) => row.id.endsWith(":direct"))?.amount, 1_800);
});

test("an IRA does not receive an employer direct contribution", () => {
  const plan = airlinePlan("ira");
  plan.contributions[0].employerDirect = true;
  plan.contributions[0].employerDirectPct = 18;
  plan.contributions[0].employerDirectIncomeId = "job";
  const jan = simulate(plan).months[0];
  assert.ok(jan);
  assert.equal(jan.contributions, 0);
  assert.equal(jan.employerMatch, 0);
  assert.equal(jan.detail?.matchLines.length, 0);
  assert.equal(jan.detail?.spendableLines.find((row) => row.id === "k")?.amount, 0);
  assert.equal(jan.detail?.cashOnHand, 10_000);
});




