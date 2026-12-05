import { monthAfter, monthBefore, monthEnd, validIso, yearMonth } from "./dates.ts";
import type { IncomeStream, PayStep } from "./types.ts";

function earnedPay(kind: IncomeStream["kind"]): boolean {
  return kind === "salary" || kind === "bonus" || kind === "allowance";
}

function stepUsable(value: unknown): value is PayStep {
  if (!value || typeof value !== "object") return false;
  const step = value as PayStep;
  if (typeof step.id !== "string" || step.id.length === 0) return false;
  if (!validIso(step.startDate)) return false;
  if (typeof step.monthlyAmount !== "number" || !Number.isFinite(step.monthlyAmount)) return false;
  if (step.monthlyAmount < 0) return false;
  if (step.endDate == null) return true;
  if (typeof step.endDate !== "string" || !validIso(step.endDate)) return false;
  const start = yearMonth(step.startDate);
  const end = yearMonth(step.endDate);
  return start.length > 0 && end.length > 0 && end >= start;
}

function byStartThenId(a: PayStep, b: PayStep): number {
  const startMonth = yearMonth(a.startDate);
  const otherMonth = yearMonth(b.startDate);
  if (startMonth !== otherMonth) return startMonth < otherMonth ? -1 : 1;
  if (a.startDate !== b.startDate) return a.startDate < b.startDate ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

/**
 * Steps the paycheck may use. Wrong kind, a missing list, an empty list,
 * and a list of broken rows all return []. The row objects are not copied.
 */
export function usablePaySteps(stream: Pick<IncomeStream, "kind" | "paySteps">): PayStep[] {
  if (!earnedPay(stream.kind)) return [];
  const raw = stream.paySteps;
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const usable: PayStep[] = [];
  for (const step of raw) {
    if (stepUsable(step)) usable.push(step);
  }
  return usable.sort(byStartThenId);
}

/**
 * The raise that follows the paycheck end.
 * A new paycheck end moves that raise's start to the first day of the next month.
 * The end month itself still belongs to the paycheck. A blank end moves nothing.
 * Other raises stay put. Returns the same list when nothing changes.
 */
export function stepsAfterPaycheckEnd(
  steps: PayStep[] | undefined,
  previousEnd: string | null | undefined,
  nextEnd: string | null,
): PayStep[] | undefined {
  if (!nextEnd || !validIso(nextEnd)) return steps;
  if (!Array.isArray(steps) || steps.length === 0) return steps;
  const dated = steps.filter((step) => validIso(step.startDate));
  if (dated.length === 0) return steps;
  const previousMonth = previousEnd && validIso(previousEnd) ? yearMonth(previousEnd) : "";
  const previousFollow = previousMonth ? yearMonth(monthAfter(previousEnd)) : "";
  const sorted = dated.slice().sort(byStartThenId);
  const linked = previousMonth
    ? sorted.find((step) => yearMonth(step.startDate) === previousFollow) ??
      sorted.find((step) => yearMonth(step.startDate) === previousMonth)
    : undefined;
  const target = linked ?? sorted[0];
  const nextStart = monthAfter(nextEnd);
  const nextStartMonth = yearMonth(nextStart);
  const endIsBefore =
    target.endDate != null && validIso(target.endDate) && yearMonth(target.endDate) < nextStartMonth;
  const nextStepEnd = endIsBefore ? null : target.endDate;
  if (target.startDate === nextStart && target.endDate === nextStepEnd) return steps;
  return steps.map((step) =>
    step.id === target.id ? { ...step, startDate: nextStart, endDate: nextStepEnd ?? null } : step,
  );
}

/**
 * Where a newly added raise starts.
 * The first one starts the month after the paycheck end, when that end is already typed.
 * Later raises are placed by nextSequentialRaise. They do not use this date.
 * An end that falls before the paycheck starts is ignored.
 */
export function newRaiseStartDate(
  careerStart: string,
  paycheckEnd: string | null | undefined,
  raiseCount: number,
  fallbackStart: string,
): string {
  if (raiseCount > 0) return fallbackStart;
  if (!paycheckEnd || !validIso(paycheckEnd)) return fallbackStart;
  const follow = monthAfter(paycheckEnd);
  if (!follow) return fallbackStart;
  if (validIso(careerStart) && yearMonth(follow) < yearMonth(careerStart)) return fallbackStart;
  return follow;
}

function monthsAhead(start: string, count: number): string {
  let cursor = start;
  for (let i = 0; i < count; i++) {
    const next = monthAfter(cursor);
    if (!next) return cursor;
    cursor = next;
  }
  return cursor;
}

/**
 * The next raise in line, for as many raises as the job has.
 * It starts the month after the latest raise ends.
 * An open latest raise is closed twelve months after it starts, so the two do not share a month.
 * The first raise still follows the paycheck end.
 */
export function nextSequentialRaise(
  steps: PayStep[] | undefined,
  careerStart: string,
  paycheckEnd: string | null | undefined,
): { steps: PayStep[]; startDate: string } {
  const stored = Array.isArray(steps) ? steps : [];
  const usable = stored.filter(stepUsable).sort(byStartThenId);
  if (usable.length === 0) {
    return {
      steps: stored,
      startDate: newRaiseStartDate(careerStart, paycheckEnd, 0, monthsAhead(careerStart, 12)),
    };
  }
  const last = usable[usable.length - 1];
  if (last.endDate && validIso(last.endDate)) {
    return { steps: stored, startDate: monthAfter(last.endDate) || monthsAhead(last.startDate, 12) };
  }
  const startDate = monthsAhead(last.startDate, 12);
  const closed = monthEnd(monthBefore(startDate));
  return {
    startDate,
    steps: stored.map((row) => (row.id === last.id ? { ...row, endDate: closed || row.endDate } : row)),
  };
}
