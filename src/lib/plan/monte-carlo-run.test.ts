import assert from "node:assert/strict";
import test from "node:test";
import { addYears } from "date-fns";
import { createDefaultPlan } from "./defaults.ts";
import { dateAtAge, monthStart } from "./dates.ts";
import { simulate } from "./engine.ts";
import { applyShock, createStandardNormal, SWING_PRESETS } from "./monte-carlo.ts";
import { economicHash, runOnePath, runOutSentence, runSurvival, survivalPercent, survivalSentence } from "./monte-carlo-run.ts";
import type { Plan } from "./types.ts";

function shortPlan(): Plan {
  const plan = createDefaultPlan();
  plan.assumptions.asOfDate = "2026-01-01";
  plan.assumptions.projectionEndAge = 47;
  plan.assumptions.defaultReturnPct = 7;
  plan.primary = { name: "Pat", birthDate: "1980-01-01" };
  plan.spouse = { name: "", birthDate: "" };
  plan.children = [];
  plan.stages = [];
  plan.incomes = [];
  plan.spending = [];
  plan.contributions = [];
  plan.liabilities = [];
  plan.portfolios = [
    {
      id: "port-one",
      name: "Brokerage",
      kind: "taxable",
      owner: "primary",
      currentValue: 100_000,
      returnPct: 7,
      taxBucket: "taxable",
      spendable: true,
      includeInNetWorth: true,
    },
  ];
  return plan;
}

test("lite Monte Carlo depletes in the same month as the full engine", () => {
  const plan = shortPlan();
  plan.assumptions.projectionEndAge = 80;
  plan.assumptions.inflationPct = 3;
  plan.spending = [
    {
      id: "spend-life",
      label: "Life",
      monthlyAmount: 2500,
      startDate: "2026-01-01",
      endDate: null,
    },
  ];
  const draw = createStandardNormal(42);
  const z = new Map<number, number>();
  for (let year = 2026; year <= 2060; year++) z.set(year, draw());
  const shocks = { stdev: SWING_PRESETS.typical, zForYear: (year: number) => z.get(year) ?? 0 };
  const full = simulate(plan, { shocks });
  const lite = simulate(plan, { shocks, lite: true, normalized: true });
  assert.ok(full.depletedAge != null);
  assert.equal(lite.depletedAge, full.depletedAge);
  assert.equal(lite.depletedYear, full.depletedYear);
  assert.equal(lite.years.length, full.years.length);
  for (let i = 0; i < full.years.length; i++) {
    assert.ok(
      Math.abs(lite.years[i].endSpendable - full.years[i].endSpendable) < 0.02,
      `year ${full.years[i].year} spendable diverged`,
    );
  }
});

test("survivalPercent rounds half up to a whole number of 100", () => {
  assert.equal(survivalPercent(847, 1000), 85);
  assert.equal(survivalPercent(844, 1000), 84);
  assert.equal(survivalPercent(845, 1000), 85);
});

test("survivalSentence is a whole number of 100", () => {
  assert.equal(
    survivalSentence(0, 99),
    "In 0 of 100 futures like this one, your money lasts through your longevity age (99).",
  );
  assert.equal(
    survivalSentence(85, 99),
    "In 85 of 100 futures like this one, your money lasts through your longevity age (99).",
  );
  assert.equal(
    survivalSentence(100, 95),
    "In 100 of 100 futures like this one, your money lasts through your longevity age (95).",
  );
});

test("runOutSentence counts the paths that failed, not the rounded rate", () => {
  assert.equal(
    runOutSentence({ survived: 960, paths: 1000, runOutAge: 92 }, 99),
    "In the 40 of 1,000 random futures that did run out of money prior to longevity age, the middle one runs out at age 92.",
  );
  assert.equal(runOutSentence({ survived: 1000, paths: 1000, runOutAge: null }, 99), null);
});

test("year-end bands do not change the survival score", async () => {
  let i = 0;
  const score = await runSurvival(shortPlan(), "typical", {
    runOne: () => {
      const n = i++;
      return {
        depletedAge: null,
        yearEnds: [{ year: 2026, nominal: n, real: n * 2 }],
      };
    },
  });
  assert.ok(score);
  assert.equal(score.score, 100);
  assert.equal(score.survived, 1000);
  assert.equal(score.paths, 1000);
  assert.equal(score.runOutAge, null);
  assert.equal(score.bands.length, 1);
  assert.equal(score.bands[0].year, 2026);
  assert.equal(score.bands[0].p10, 99.9);
  assert.equal(score.bands[0].p50, 499.5);
  assert.equal(score.bands[0].p90, 899.1);
  assert.equal(score.bands[0].p10Real, 199.8);
  assert.equal(score.bands[0].p50Real, 999);
  assert.equal(score.bands[0].p90Real, 1798.2);
  assert.ok(score.traces);
  assert.equal(score.traces.years.length, 1);
  assert.equal(score.traces.nominal.length, 1000);
  assert.equal(score.traces.nominal[0][0], 0);
  assert.equal(score.traces.nominal[999][0], 999);
  assert.equal(score.traces.real[3][0], 6);
});

test("paths off keeps the count moving and the finished picture matches paths on", async () => {
  const plan = shortPlan();
  const makeRun = () => {
    let i = 0;
    return () => {
      const n = i++;
      return {
        depletedAge: n % 5 === 0 ? 80 : null,
        yearEnds: [{ year: 2026, nominal: n, real: n + 1 }],
      };
    };
  };
  const quiet: Array<unknown> = [];
  let drew = false;
  const off = await runSurvival(plan, "typical", {
    paths: false,
    runOne: makeRun(),
    onProgress: (_done, _paths, traces) => quiet.push(traces),
  });
  const on = await runSurvival(plan, "typical", {
    paths: true,
    runOne: makeRun(),
    onProgress: (_done, _paths, traces) => {
      if (traces) drew = true;
    },
  });
  assert.ok(off);
  assert.ok(on);
  assert.ok(quiet.length > 0);
  assert.equal(quiet.every((traces) => traces == null), true);
  assert.equal(drew, true);
  assert.equal(off.hash, on.hash);
  assert.equal(off.survived, on.survived);
  assert.equal(off.score, on.score);
  assert.equal(off.runOutAge, on.runOutAge);
  assert.deepEqual(off.bands, on.bands);
  assert.deepEqual(off.traces, on.traces);
});

function mixSeed(hash: string, pathIndex: number): number {
  let h = Number.parseInt(hash, 16) >>> 0;
  h = Math.imul(h ^ (pathIndex + 0x9e3779b9), 0x85ebca6b);
  h ^= h >>> 13;
  return h >>> 0;
}

function yearsOf(plan: Plan): number[] {
  const asOf = monthStart(plan.assumptions.asOfDate);
  const end = plan.primary.birthDate
    ? dateAtAge(plan.primary.birthDate, plan.assumptions.projectionEndAge)
    : addYears(asOf, 40);
  const years: number[] = [];
  for (let year = asOf.getFullYear(); year <= end.getFullYear(); year++) years.push(year);
  return years;
}

test("a down year is the Observe return swung below zero, from the draw already made", () => {
  const plan = shortPlan();
  const swing = "typical" as const;
  const hash = economicHash(plan, swing);
  const pathIndex = 4;
  const years = yearsOf(plan);
  const draw = createStandardNormal(mixSeed(hash, pathIndex));
  let down = 0;
  const stated = plan.assumptions.defaultReturnPct / 100;
  for (const _year of years) {
    if (applyShock(stated, draw(), SWING_PRESETS[swing]) < 0) down += 1;
  }
  const result = runOnePath(plan, swing, hash, pathIndex);
  assert.equal(result.downYears, down);
  assert.equal(result.yearsScored, years.length);
  assert.equal(economicHash(plan, swing), hash);
});

test("a zero or negative Observe return stores no down-year tally", () => {
  for (const pct of [0, -2]) {
    const plan = shortPlan();
    plan.assumptions.defaultReturnPct = pct;
    const result = runOnePath(plan, "typical", economicHash(plan, "typical"), 1);
    assert.equal(result.downYears, null);
    assert.equal(result.yearsScored, null);
  }
});

test("the score sums the path tallies and leaves the hash alone", async () => {
  const plan = shortPlan();
  const hash = economicHash(plan, "typical");
  let down = 0;
  let scored = 0;
  for (let path = 0; path < 1000; path++) {
    const one = runOnePath(plan, "typical", hash, path);
    assert.equal(one.downYears != null, true);
    assert.equal(one.yearsScored != null, true);
    down += one.downYears ?? 0;
    scored += one.yearsScored ?? 0;
  }
  const score = await runSurvival(plan, "typical");
  assert.ok(score);
  assert.equal(score.hash, hash);
  assert.equal(score.downYears, down);
  assert.equal(score.yearsScored, scored);
});

test("runOutAge is null when every future lasts", async () => {
  const score = await runSurvival(shortPlan(), "typical", {
    runOne: () => ({ depletedAge: null }),
  });
  assert.ok(score);
  assert.equal(score.runOutAge, null);
  assert.equal(score.bands.length, 0);
  assert.equal(score.traces, null);
});

test("an odd count of run-out ages keeps the middle age", async () => {
  const ages = [90, 70, 80];
  let i = 0;
  const score = await runSurvival(shortPlan(), "typical", {
    runOne: () => {
      const n = i++;
      return { depletedAge: n < ages.length ? ages[n] : null };
    },
  });
  assert.ok(score);
  assert.equal(score.runOutAge, 80);
});

test("an even count of run-out ages keeps the earlier of the two middle ages", async () => {
  const ages = [90, 60, 80, 70];
  let i = 0;
  const score = await runSurvival(shortPlan(), "typical", {
    runOne: () => {
      const n = i++;
      return { depletedAge: n < ages.length ? ages[n] : null };
    },
  });
  assert.ok(score);
  assert.equal(score.runOutAge, 70);
});

test("the same plan and swing resolve the same hash and the same score", async () => {
  const plan = shortPlan();
  const first = await runSurvival(plan, "typical");
  const second = await runSurvival(plan, "typical");
  assert.ok(first);
  assert.ok(second);
  assert.equal(first.hash, second.hash);
  assert.equal(first.score, second.score);
  assert.equal(first.survived, second.survived);
  assert.equal(first.paths, 1000);
  assert.equal(economicHash(plan, "typical"), first.hash);
});

test("renaming an account does not change the hash, changing the balance does", () => {
  const plan = shortPlan();
  const before = economicHash(plan, "typical");
  plan.portfolios[0].name = "Rainy day";
  plan.portfolios[0].institutionName = "A different bank";
  assert.equal(economicHash(plan, "typical"), before);
  plan.portfolios[0].currentValue = 100_001;
  assert.notEqual(economicHash(plan, "typical"), before);
});

test("employer direct changes the hash only when it is on", () => {
  const plan = shortPlan();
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
  plan.contributions = [
    {
      id: "c1",
      label: "Retirement",
      portfolioId: "port-one",
      monthlyAmount: 0,
      startDate: "2026-01-01",
      endDate: null,
      employerMatch: false,
      employerMatchPct: 0,
    },
  ];
  const absent = economicHash(plan, "typical");
  plan.contributions[0].employerDirect = false;
  plan.contributions[0].employerDirectPct = null;
  plan.contributions[0].employerDirectIncomeId = null;
  assert.equal(economicHash(plan, "typical"), absent);
  plan.contributions[0].employerDirect = true;
  plan.contributions[0].employerDirectPct = 18;
  plan.contributions[0].employerDirectIncomeId = "job";
  const on = economicHash(plan, "typical");
  assert.notEqual(on, absent);
  plan.contributions[0].employerDirectPct = 17;
  assert.notEqual(economicHash(plan, "typical"), on);
  plan.contributions[0].employerDirectPct = 18;
  plan.contributions[0].employerDirectIncomeId = "other";
  assert.notEqual(economicHash(plan, "typical"), on);
});

test("calm and typical on the same plan do not share a hash", () => {
  const plan = shortPlan();
  assert.notEqual(economicHash(plan, "calm"), economicHash(plan, "typical"));
});

test("no spending and a positive spendable balance scores 100", async () => {
  const score = await runSurvival(shortPlan(), "rough");
  assert.ok(score);
  assert.equal(score.score, 100);
  assert.equal(score.survived, 1000);
  assert.equal(score.swing, "rough");
});

test("spending and no accounts scores 0", async () => {
  const plan = shortPlan();
  plan.portfolios = [];
  plan.spending = [
    {
      id: "spend-life",
      label: "Life",
      monthlyAmount: 1000,
      startDate: "2026-01-01",
      endDate: null,
    },
  ];
  const score = await runSurvival(plan, "calm");
  assert.ok(score);
  assert.equal(score.score, 0);
  assert.equal(score.survived, 0);
});

test("mutating the caller's balance after runSurvival starts does not change the score", async () => {
  const plan = shortPlan();
  plan.portfolios[0].currentValue = 10_000;
  plan.portfolios[0].returnPct = 0;
  plan.spending = [
    {
      id: "spend-life",
      label: "Life",
      monthlyAmount: 5000,
      startDate: "2026-01-01",
      endDate: null,
    },
  ];
  const pending = runSurvival(plan, "calm");
  plan.portfolios[0].currentValue = 5_000_000;
  const score = await pending;
  assert.ok(score);
  assert.equal(score.score, 0);
  assert.notEqual(score.hash, economicHash(plan, "calm"));
  const original = shortPlan();
  original.portfolios[0].currentValue = 10_000;
  original.portfolios[0].returnPct = 0;
  original.spending = plan.spending;
  assert.equal(score.hash, economicHash(original, "calm"));
});

test("a thrown simulate resolves null and does not reject", async () => {
  await assert.doesNotReject(async () => {
    const score = await runSurvival(shortPlan(), "typical", {
      runOne() {
        throw new Error("boom");
      },
    });
    assert.equal(score, null);
  });
});

test("an unknown swing resolves null and does not reject", async () => {
  const score = await runSurvival(shortPlan(), "nope");
  assert.equal(score, null);
});
