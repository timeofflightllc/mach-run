import { monthAfter, validIso } from "./dates.ts";
import type { IncomeStream } from "./types.ts";

function monthKey(iso: string | null | undefined): string {
  if (!iso || !validIso(iso)) return "";
  return iso.slice(0, 7);
}

/**
 * The same-earner paycheck this one can start after.
 * Date order, not the order the rows were typed.
 * A start date uses the latest end still before that start.
 * No start date uses the latest end.
 */
export function priorSameEarnerPaycheck(
  incomes: readonly IncomeStream[],
  currentId: string,
): IncomeStream | null {
  const current = incomes.find((row) => row.id === currentId);
  if (!current || current.kind === "ss") return null;
  const start = monthKey(current.startDate);
  const candidates = incomes.filter((row) => {
    if (row.id === current.id) return false;
    if (row.person !== current.person) return false;
    if (row.kind === "ss") return false;
    return Boolean(monthKey(row.endDate));
  });
  const pool = start ? candidates.filter((row) => monthKey(row.endDate) < start) : candidates;
  pool.sort((a, b) => monthKey(b.endDate).localeCompare(monthKey(a.endDate)) || a.id.localeCompare(b.id));
  return pool[0] ?? null;
}

/**
 * The paycheck named on the handoff box.
 * A checked box keeps following that paycheck while it is still the one to offer.
 * Returns null when the check should be cleared.
 */
export function paycheckToFollow(
  incomes: readonly IncomeStream[],
  currentId: string,
): IncomeStream | null {
  const current = incomes.find((row) => row.id === currentId);
  if (!current || current.kind === "ss") return null;
  if (current.startDayAfterPrevious && current.startAfterIncomeId) {
    const tied = incomes.find((row) => row.id === current.startAfterIncomeId);
    const followMonth = tied ? monthAfter(tied.endDate) : "";
    if (tied && tied.person === current.person && tied.kind !== "ss" && followMonth) {
      const offered = priorSameEarnerPaycheck(
        incomes.map((row) => (row.id === currentId ? { ...row, startDate: followMonth } : row)),
        currentId,
      );
      if (offered?.id === tied.id) return tied;
    }
    return null;
  }
  return priorSameEarnerPaycheck(incomes, currentId);
}
