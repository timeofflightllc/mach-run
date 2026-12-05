import { addYears } from "date-fns";
import { dateAtAge, monthStart, validIso } from "./dates.ts";
import { ensurePlan } from "./defaults.ts";
import { simulate, type ReturnShocks } from "./engine.ts";
import {
  DEFAULT_SWING,
  SWING_PRESETS,
  applyShock,
  createStandardNormal,
  type SwingName,
} from "./monte-carlo.ts";
import { isPayCadence } from "./pay-cadence.ts";
import { usablePaySteps } from "./pay-steps.ts";
import type {
  Assumptions,
  ContributionRule,
  IncomeStream,
  Liability,
  Mortgage,
  Plan,
  Portfolio,
  SpendingPhase,
} from "./types.ts";

/** One thousand paths. The screen still says "of 100." */
const PATHS = 1000;
/** Paint the counter about 30 times a second, not after every future. */
const PAINT_MS = 32;
const WORKERS = 4;

type WorkerColumn = { nominal: number[]; real: number[] };
type WorkerMessage = {
  type: "progress" | "done" | "error";
  workerId?: number;
  done?: number;
  total?: number;
  survived?: number;
  runOutAges?: number[];
  downYears?: number | null;
  yearsScored?: number | null;
  columns?: [number, WorkerColumn][];
  message?: string;
};

function columnsFromEntries(entries: [number, WorkerColumn][] | undefined): Map<number, WorkerColumn> {
  const columns = new Map<number, WorkerColumn>();
  if (!entries) return columns;
  for (const [year, col] of entries) columns.set(year, col);
  return columns;
}

function mergeColumns(target: Map<number, WorkerColumn>, source: Map<number, WorkerColumn>): void {
  for (const [year, col] of source) {
    let dest = target.get(year);
    if (!dest) {
      dest = { nominal: [], real: [] };
      target.set(year, dest);
    }
    dest.nominal.push(...col.nominal);
    dest.real.push(...col.real);
  }
}

function scoreFrom(
  swing: SwingName,
  hash: string,
  survived: number,
  runOutAges: number[],
  columns: Map<number, WorkerColumn>,
  tally: YearTally,
): SurvivalScore {
  return {
    score: survivalPercent(survived, PATHS),
    survived,
    paths: PATHS,
    swing,
    hash,
    runOutAge: middleRunOutAge(runOutAges),
    downYears: tally.downYears,
    yearsScored: tally.yearsScored,
    bands: bandsFrom(columns),
    traces: tracesFrom(columns),
  };
}

export function pathRanges(total: number, workers: number): { start: number; count: number }[] {
  const ranges: { start: number; count: number }[] = [];
  const base = Math.floor(total / workers);
  const extra = total % workers;
  let start = 0;
  for (let i = 0; i < workers; i++) {
    const count = base + (i < extra ? 1 : 0);
    ranges.push({ start, count });
    start += count;
  }
  return ranges;
}

export type SurvivalBand = {
  year: number;
  p10: number;
  p50: number;
  p90: number;
  p10Real: number;
  p50Real: number;
  p90Real: number;
};

export type SurvivalTraces = {
  years: number[];
  /** One row per future. Year-end spendable, same order as years. */
  nominal: number[][];
  real: number[][];
};

export type SurvivalScore = {
  score: number;
  survived: number;
  paths: typeof PATHS;
  swing: SwingName;
  hash: string;
  /** Middle age among futures that run out. Null when every future still has money. */
  runOutAge: number | null;
  /** Year-draws below zero, around the Observe return. Null when that return is not above zero. */
  downYears: number | null;
  /** Year-draws scored for that count. Null when the Observe return is not above zero. */
  yearsScored: number | null;
  /** Year-end spendable percentiles. Empty when a path did not report balances. */
  bands: SurvivalBand[];
  /** Every future drawn on the chart. Null when a path did not report balances. */
  traces: SurvivalTraces | null;
};

type YearEnd = { year: number; nominal: number; real: number };

type YearTally = { downYears: number | null; yearsScored: number | null };

type PathResult = {
  depletedAge: number | null;
  yearEnds?: YearEnd[];
  downYears?: number | null;
  yearsScored?: number | null;
};

function addTally(total: YearTally, next: YearTally): YearTally {
  if (total.downYears == null || total.yearsScored == null) return total;
  if (next.downYears == null || next.yearsScored == null) {
    return { downYears: null, yearsScored: null };
  }
  return {
    downYears: total.downYears + next.downYears,
    yearsScored: total.yearsScored + next.yearsScored,
  };
}

function sumTallies(parts: YearTally[]): YearTally {
  return parts.reduce<YearTally>((total, next) => addTally(total, next), { downYears: 0, yearsScored: 0 });
}

function tallyFrom(result: PathResult): YearTally {
  if (result.downYears == null || result.yearsScored == null) {
    return { downYears: null, yearsScored: null };
  }
  return { downYears: result.downYears, yearsScored: result.yearsScored };
}

export type SurvivalOptions = {
  signal?: AbortSignal;
  /** Read once when the run starts. Progress includes the picture only when this is true. */
  paths?: boolean;
  onProgress?: (done: number, paths: number, traces: SurvivalTraces | null) => void;
  /** Test seam. Production callers omit this and the engine runs the path. */
  runOne?: (plan: Plan, shocks: ReturnShocks) => PathResult;
};

export function survivalPercent(survived: number, paths: number): number {
  if (!(paths > 0)) return 0;
  return Math.round((survived / paths) * 100);
}

export function survivalSentence(score: number, longevityAge: number): string {
  return `In ${score} of 100 futures like this one, your money lasts through your longevity age (${longevityAge}).`;
}

/** Count of paths that ran out, and the middle age of that group. Not the mean. */
export function runOutSentence(
  score: Pick<SurvivalScore, "survived" | "paths" | "runOutAge">,
  longevityAge: number,
): string | null {
  if (score.runOutAge == null) return null;
  const failed = score.paths - score.survived;
  if (failed <= 0) return null;
  const total = score.paths.toLocaleString("en-US");
  if (failed === 1) {
    return `In the 1 of ${total} random futures that did run out of money prior to longevity age, it runs out at age ${score.runOutAge}.`;
  }
  const n = failed.toLocaleString("en-US");
  return `In the ${n} of ${total} random futures that did run out of money prior to longevity age, the middle one runs out at age ${score.runOutAge}.`;
}

/** Earlier of the two middle ages when the count is even. Whole years only. */
export function middleRunOutAge(ages: number[]): number | null {
  const usable = ages.filter((age) => Number.isFinite(age));
  if (usable.length === 0) return null;
  const sorted = usable.slice().sort((a, b) => a - b);
  const index = Math.floor((sorted.length - 1) / 2);
  return Math.round(sorted[index]);
}

export function economicHash(plan: Plan, swing: string): string {
  return fnv1a(JSON.stringify(canonical({ ...economicSnapshot(plan), swing })));
}

export function runSurvival(
  plan: Plan,
  swing: string = DEFAULT_SWING,
  opts?: SurvivalOptions,
): Promise<SurvivalScore | null> {
  const picked = resolveSwing(swing);
  if (!picked) return Promise.resolve(null);
  let copy: Plan;
  try {
    copy = structuredClone(plan);
  } catch {
    return Promise.resolve(null);
  }
  const hash = economicHash(copy, picked);
  return execute(copy, picked, hash, opts).catch(() => null);
}

function resolveSwing(swing: string): SwingName | null {
  if (swing === "calm" || swing === "typical" || swing === "rough") return swing;
  return null;
}

async function execute(
  plan: Plan,
  swing: SwingName,
  hash: string,
  opts: SurvivalOptions | undefined,
): Promise<SurvivalScore | null> {
  const ready = ensurePlan(plan);
  if (opts?.signal?.aborted) return null;
  if (typeof Worker !== "undefined" && !opts?.runOne) {
    const fromWorker = await runInWorkers(ready, swing, hash, opts);
    if (fromWorker !== "fallback") return fromWorker;
  }
  return runOnMain(ready, swing, hash, opts);
}

async function runInWorkers(
  plan: Plan,
  swing: SwingName,
  hash: string,
  opts: SurvivalOptions | undefined,
): Promise<SurvivalScore | null | "fallback"> {
  const ranges = pathRanges(PATHS, WORKERS);
  const workers: Worker[] = [];
  try {
    for (let i = 0; i < ranges.length; i++) {
      const worker = new Worker(new URL("./monte-carlo.worker.ts", import.meta.url), { type: "module" });
      workers.push(worker);
    }
  } catch {
    for (const w of workers) w.terminate();
    return "fallback";
  }

  return await new Promise<SurvivalScore | null | "fallback">((resolve) => {
    let settled = false;
    const finish = (value: SurvivalScore | null | "fallback") => {
      if (settled) return;
      settled = true;
      for (const w of workers) w.terminate();
      resolve(value);
    };
    const onAbort = () => finish(null);
    opts?.signal?.addEventListener("abort", onAbort, { once: true });

    const picture = opts?.paths === true;
    const partial = ranges.map(() => ({
      done: 0,
      survived: 0,
      runOutAges: [] as number[],
      columns: new Map<number, WorkerColumn>(),
      downYears: null as number | null,
      yearsScored: null as number | null,
      finished: false,
    }));

    const report = async () => {
      let totalDone = 0;
      let totalSurvived = 0;
      const allAges: number[] = [];
      const finished = partial.every((p) => p.finished);
      for (const p of partial) {
        totalDone += p.done;
        totalSurvived += p.survived;
        allAges.push(...p.runOutAges);
      }
      let merged: Map<number, WorkerColumn> | null = null;
      if (picture || finished) {
        merged = new Map();
        for (const p of partial) mergeColumns(merged, p.columns);
      }
      opts?.onProgress?.(totalDone, PATHS, picture && merged ? tracesFrom(merged) : null);
      await paint();
      if (opts?.signal?.aborted) {
        finish(null);
        return;
      }
      if (finished && merged) {
        finish(scoreFrom(swing, hash, totalSurvived, allAges, merged, sumTallies(partial)));
      }
    };

    for (let i = 0; i < workers.length; i++) {
      const worker = workers[i];
      worker.onerror = () => finish("fallback");
      worker.onmessage = async (event: MessageEvent<WorkerMessage>) => {
        const msg = event.data;
        if (msg.type === "error") {
          finish("fallback");
          return;
        }
        const id = msg.workerId ?? i;
        const slot = partial[id];
        if (!slot) return;
        slot.done = msg.done ?? slot.done;
        slot.survived = msg.survived ?? slot.survived;
        if (msg.runOutAges) slot.runOutAges = msg.runOutAges;
        if (msg.columns) slot.columns = columnsFromEntries(msg.columns);
        if ("downYears" in msg) slot.downYears = msg.downYears ?? null;
        if ("yearsScored" in msg) slot.yearsScored = msg.yearsScored ?? null;
        if (msg.type === "done") slot.finished = true;
        await report();
      };
      worker.postMessage({
        plan,
        swing,
        hash,
        start: ranges[i].start,
        count: ranges[i].count,
        workerId: i,
        paths: picture,
      });
    }
  });
}

async function runOnMain(
  plan: Plan,
  swing: SwingName,
  hash: string,
  opts: SurvivalOptions | undefined,
): Promise<SurvivalScore | null> {
  const ready = plan;
  if (opts?.signal?.aborted) return null;
  const picture = opts?.paths === true;
  const runOne = opts?.runOne ?? defaultRun;
  const years = calendarYears(ready);
  const stdev = SWING_PRESETS[swing];
  let survived = 0;
  const runOutAges: number[] = [];
  const columns = new Map<number, { nominal: number[]; real: number[] }>();
  let tally: YearTally = { downYears: 0, yearsScored: 0 };
  let paintedAt = performance.now();
  for (let path = 0; path < PATHS; path++) {
    if (opts?.signal?.aborted) return null;
    let result: PathResult;
    try {
      if (opts?.runOne) {
        const draw = createStandardNormal(mixSeed(hash, path));
        const zByYear = new Map<number, number>();
        for (const year of years) zByYear.set(year, draw());
        const shocks: ReturnShocks = {
          stdev,
          zForYear: (year) => zByYear.get(year) ?? 0,
        };
        result = runOne(ready, shocks);
      } else {
        result = runOnePath(ready, swing, hash, path);
      }
    } catch {
      return null;
    }
    if (result.depletedAge == null) survived += 1;
    else runOutAges.push(result.depletedAge);
    tally = addTally(tally, tallyFrom(result));
    if (result.yearEnds) {
      for (const row of result.yearEnds) {
        let col = columns.get(row.year);
        if (!col) {
          col = { nominal: [], real: [] };
          columns.set(row.year, col);
        }
        col.nominal.push(row.nominal);
        col.real.push(row.real);
      }
    }
    const done = path + 1;
    if (done === PATHS || performance.now() - paintedAt >= PAINT_MS) {
      opts?.onProgress?.(done, PATHS, picture ? tracesFrom(columns) : null);
      await paint();
      if (opts?.signal?.aborted) return null;
      paintedAt = performance.now();
    }
  }
  return {
    score: survivalPercent(survived, PATHS),
    survived,
    paths: PATHS,
    swing,
    hash,
    runOutAge: middleRunOutAge(runOutAges),
    downYears: tally.downYears,
    yearsScored: tally.yearsScored,
    bands: bandsFrom(columns),
    traces: tracesFrom(columns),
  };
}

export function runOnePath(
  plan: Plan,
  swing: SwingName,
  hash: string,
  pathIndex: number,
): PathResult {
  const years = calendarYears(plan);
  const stdev = SWING_PRESETS[swing];
  const draw = createStandardNormal(mixSeed(hash, pathIndex));
  const zByYear = new Map<number, number>();
  for (const year of years) zByYear.set(year, draw());
  const shocks: ReturnShocks = {
    stdev,
    zForYear: (year) => zByYear.get(year) ?? 0,
  };
  const stated = plan.assumptions.defaultReturnPct / 100;
  let downYears: number | null = null;
  let yearsScored: number | null = null;
  if (stated > 0) {
    let down = 0;
    for (const year of years) {
      if (applyShock(stated, zByYear.get(year) ?? 0, stdev) < 0) down += 1;
    }
    downYears = down;
    yearsScored = years.length;
  }
  const sim = simulate(plan, { shocks, lite: true, normalized: true });
  return {
    depletedAge: sim.depletedAge,
    downYears,
    yearsScored,
    yearEnds: sim.years.map((year) => ({
      year: year.year,
      nominal: year.endSpendable,
      real: year.endSpendableReal,
    })),
  };
}

function defaultRun(plan: Plan, shocks: ReturnShocks): PathResult {
  const sim = simulate(plan, { shocks, lite: true, normalized: true });
  return {
    depletedAge: sim.depletedAge,
    yearEnds: sim.years.map((year) => ({
      year: year.year,
      nominal: year.endSpendable,
      real: year.endSpendableReal,
    })),
  };
}

/** Inclusive percentile. p is 0 to 1. */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const rank = p * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  if (lo === hi) return sorted[lo];
  return sorted[lo] * (hi - rank) + sorted[hi] * (rank - lo);
}

function tracesFrom(columns: Map<number, { nominal: number[]; real: number[] }>): SurvivalTraces | null {
  const years = [...columns.keys()].sort((a, b) => a - b);
  if (years.length === 0) return null;
  const first = columns.get(years[0]);
  const count = first?.nominal.length ?? 0;
  if (count === 0) return null;
  for (const year of years) {
    const col = columns.get(year);
    if (!col || col.nominal.length !== count || col.real.length !== count) return null;
  }
  const nominal: number[][] = Array.from({ length: count }, () => []);
  const real: number[][] = Array.from({ length: count }, () => []);
  for (const year of years) {
    const col = columns.get(year);
    if (!col) continue;
    for (let i = 0; i < count; i++) {
      nominal[i].push(col.nominal[i]);
      real[i].push(col.real[i]);
    }
  }
  return { years, nominal, real };
}

function bandsFrom(columns: Map<number, { nominal: number[]; real: number[] }>): SurvivalBand[] {
  return [...columns.keys()].sort((a, b) => a - b).map((year) => {
    const col = columns.get(year);
    const nominal = (col?.nominal ?? []).slice().sort((a, b) => a - b);
    const real = (col?.real ?? []).slice().sort((a, b) => a - b);
    return {
      year,
      p10: percentile(nominal, 0.1),
      p50: percentile(nominal, 0.5),
      p90: percentile(nominal, 0.9),
      p10Real: percentile(real, 0.1),
      p50Real: percentile(real, 0.5),
      p90Real: percentile(real, 0.9),
    };
  });
}

function calendarYears(plan: Plan): number[] {
  const asOf = monthStart(plan.assumptions.asOfDate);
  const end = validIso(plan.primary.birthDate)
    ? dateAtAge(plan.primary.birthDate, plan.assumptions.projectionEndAge)
    : addYears(asOf, 40);
  const startYear = asOf.getFullYear();
  const endYear = end.getFullYear();
  const years: number[] = [];
  if (!Number.isFinite(startYear) || !Number.isFinite(endYear)) return years;
  for (let year = startYear; year <= endYear; year++) years.push(year);
  return years;
}

function mixSeed(hash: string, pathIndex: number): number {
  let h = Number.parseInt(hash, 16) >>> 0;
  h = Math.imul(h ^ (pathIndex + 0x9e3779b9), 0x85ebca6b);
  h ^= h >>> 13;
  return h >>> 0;
}

function paint(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function economicSnapshot(plan: Plan) {
  const assumptions = plan.assumptions;
  return {
    spouseNamePresent: Boolean(plan.spouse?.name?.trim()),
    primaryBirthDate: plan.primary?.birthDate ?? "",
    spouseBirthDate: plan.spouse?.birthDate ?? "",
    children: (plan.children ?? []).map((child) => ({
      id: child.id,
      birthDate: child.birthDate,
    })),
    assumptions: assumptionFields(assumptions),
    stages: (plan.stages ?? []).map((stage) => ({
      id: stage.id,
      startDate: stage.startDate,
      endDate: stage.endDate,
    })),
    portfolios: (plan.portfolios ?? []).map(portfolioFields),
    liabilities: (plan.liabilities ?? []).map(liabilityFields),
    contributions: (plan.contributions ?? []).map(contributionFields),
    incomes: (plan.incomes ?? []).map(incomeFields),
    spending: (plan.spending ?? []).map(spendingFields),
  };
}

function assumptionFields(assumptions: Assumptions) {
  return {
    asOfDate: assumptions.asOfDate,
    inflationPct: assumptions.inflationPct,
    defaultColaPct: assumptions.defaultColaPct,
    defaultReturnPct: assumptions.defaultReturnPct,
    retirementReturnPct: assumptions.retirementReturnPct,
    ordinaryTaxRatePct: assumptions.ordinaryTaxRatePct,
    ssTaxablePct: assumptions.ssTaxablePct,
    projectionEndAge: assumptions.projectionEndAge,
    careerEndDate: assumptions.careerEndDate,
    sweepPortfolioId: assumptions.sweepPortfolioId,
    retirementGoalDate: assumptions.retirementGoalDate,
    nestEggGoal: assumptions.nestEggGoal,
  };
}

function portfolioFields(portfolio: Portfolio) {
  return {
    id: portfolio.id,
    kind: portfolio.kind,
    owner: portfolio.owner,
    currentValue: portfolio.currentValue,
    returnPct: portfolio.returnPct,
    taxBucket: portfolio.taxBucket,
    spendable: portfolio.spendable,
    includeInNetWorth: portfolio.includeInNetWorth,
    costBasis: portfolio.costBasis ?? null,
    sunsetAge: portfolio.kind === "529" ? portfolio.sunsetAge ?? null : null,
    mortgage: portfolio.mortgage ? mortgageFields(portfolio.mortgage) : null,
  };
}

function mortgageFields(mortgage: Mortgage) {
  return {
    originationDate: mortgage.originationDate,
    aprPct: mortgage.aprPct,
    monthlyPi: mortgage.monthlyPi,
    termYears: mortgage.termYears,
    includeInSpending: mortgage.includeInSpending,
    associated: mortgage.associated ?? false,
  };
}

function liabilityFields(liability: Liability) {
  return {
    id: liability.id,
    kind: liability.kind,
    balance: liability.balance,
    aprPct: liability.aprPct,
    monthlyPi: liability.monthlyPi,
    originationDate: liability.originationDate,
    termYears: liability.termYears,
    includeInSpending: liability.includeInSpending,
    owner: liability.owner,
  };
}

function contributionFields(rule: ContributionRule) {
  return {
    id: rule.id,
    portfolioId: rule.portfolioId,
    monthlyAmount: rule.monthlyAmount,
    payCadence: rule.payCadence ?? null,
    payAmount: rule.payAmount ?? null,
    startDate: rule.startDate,
    endDate: rule.endDate,
    endWithStageId: rule.endWithStageId ?? null,
    amountMode: rule.amountMode ?? "fixed",
    percentOfIncome: rule.percentOfIncome ?? null,
    percentOfIncomeId: rule.percentOfIncomeId ?? null,
    employerMatch: Boolean(rule.employerMatch),
    employerMatchPct: rule.employerMatchPct ?? null,
    ...(rule.employerDirect
      ? {
          employerDirect: true,
          employerDirectPct: rule.employerDirectPct ?? null,
          employerDirectIncomeId: rule.employerDirectIncomeId ?? null,
        }
      : {}),
    capToIrsLimit: Boolean(rule.capToIrsLimit),
    capPerson: rule.capPerson ?? null,
    endAtRetirement: Boolean(rule.endAtRetirement),
    stopDate: rule.stopDate ?? null,
  };
}

function incomeFields(stream: IncomeStream) {
  const steps = usablePaySteps(stream);
  return {
    id: stream.id,
    kind: stream.kind,
    monthlyAmount: stream.monthlyAmount,
    payCadence: stream.payCadence ?? null,
    payAmount: stream.payAmount ?? null,
    startDate: stream.startDate,
    endDate: stream.endDate,
    colaPct: stream.colaPct,
    taxTreatment: stream.taxTreatment,
    person: stream.person,
    tiedToStageId: stream.tiedToStageId ?? null,
    tiedToCareer: Boolean(stream.tiedToCareer),
    endMonthsBeforeStage: stream.endMonthsBeforeStage ?? null,
    endMonthsBeforeCareer: stream.endMonthsBeforeCareer ?? null,
    ssPia: stream.ssPia ?? null,
    ssClaimAge: stream.ssClaimAge ?? null,
    ssFra: stream.ssFra ?? null,
    ssBirthDate: stream.ssBirthDate ?? null,
    vaChildAware: Boolean(stream.vaChildAware),
    vaRatingPct: stream.vaRatingPct ?? null,
    vaSpouseDependent: stream.vaSpouseDependent ?? null,
    startDayAfterPrevious: Boolean(stream.startDayAfterPrevious),
    ...(steps.length > 0
      ? {
          paySteps: steps.map((step) => ({
            startDate: step.startDate,
            endDate: step.endDate ?? null,
            monthlyAmount: step.monthlyAmount,
            payCadence: isPayCadence(step.payCadence) ? step.payCadence : null,
            payAmount: step.payAmount != null && Number.isFinite(step.payAmount) ? step.payAmount : null,
            colaPct: typeof step.colaPct === "number" && Number.isFinite(step.colaPct) ? step.colaPct : null,
          })),
        }
      : {}),
  };
}

function spendingFields(phase: SpendingPhase) {
  return {
    id: phase.id,
    monthlyAmount: phase.monthlyAmount,
    spendKind: phase.spendKind === "lump" ? "lump" : "routine",
    lumpAmount: phase.lumpAmount ?? 0,
    lumpPurchase: phase.lumpPurchase ?? null,
    startDate: phase.startDate,
    endDate: phase.endDate,
    tiedToStageId: phase.tiedToStageId ?? null,
    startDayAfterPrevious: Boolean(phase.startDayAfterPrevious),
    liabilityId: phase.liabilityId ?? null,
  };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonical((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
