import { validIso, yearMonth } from "./dates.ts";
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
