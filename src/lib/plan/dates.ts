import {
  addDays,
  addMonths,
  addYears,
  differenceInMonths,
  format,
  isAfter,
  isBefore,
  isEqual,
  parseISO,
  startOfMonth,
  endOfMonth,
} from "date-fns";

/** Two-digit / leading-zero years (0029) map into a century.
 *  00–49 → 2000s (paycheck “year 29”, kids). 50–99 → 1900s (adult birthdays).
 *  Four-digit years (1979, 2026) are left alone. */
export function coerceIsoDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const s = iso.trim();
  const m = s.match(/^(\d{1,4})-(\d{1,2})(?:-(\d{1,2}))?/);
  if (!m) return s;
  let y = Number(m[1]);
  if (y < 100) y += y <= 49 ? 2000 : 1900;
  const mo = String(Number(m[2])).padStart(2, "0");
  const day = String(Number(m[3] ?? 1)).padStart(2, "0");
  return `${String(y).padStart(4, "0")}-${mo}-${day}`;
}

export function parseDate(iso: string): Date {
  const s = coerceIsoDate(iso) || iso.trim();
  const m = s.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (!m) return parseISO(s.slice(0, 10));
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3] ?? 1));
}

/** Calendar year-month, timezone-safe. */
export function yearMonth(iso: string): string {
  const s = coerceIsoDate(iso);
  if (/^\d{4}-\d{2}/.test(s)) return s.slice(0, 7);
  return "";
}

/** User-facing month then year, e.g. Aug 2026. */
export function formatMonthYear(isoDate: string | null | undefined): string {
  if (!isoDate) return "";
  const d = parseDate(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate.trim();
  return format(d, "MMM yyyy");
}

export function iso(d: Date): string {
  return format(d, "yyyy-MM-dd");
}

/** The calendar day after a stored date. Empty if the date is not usable. */
export function dayAfter(isoDate: string | null | undefined): string {
  if (!isoDate || !validIso(isoDate)) return "";
  return iso(addDays(parseDate(isoDate), 1));
}

/**
 * First day of the month after `endIso`.
 * Paychecks are modeled by month, so the next one must start the next month
 * or both pay in the handoff month.
 */
export function monthAfter(endIso: string | null | undefined): string {
  if (!endIso || !validIso(endIso)) return "";
  return iso(addMonths(monthStart(endIso), 1));
}

/** Last day of that month. The paycheck still pays the whole month. */
export function monthEnd(isoDate: string | null | undefined): string {
  if (!isoDate || !validIso(isoDate)) return "";
  return iso(endOfMonth(parseDate(isoDate)));
}

/** Last month before `startIso`. Empty if the date is not usable. */
export function monthBefore(startIso: string | null | undefined): string {
  if (!startIso || !validIso(startIso)) return "";
  return iso(addMonths(monthStart(startIso), -1));
}

/** Local calendar date. A new MACH RUN starts here. */
export function todayIso(): string {
  return iso(new Date());
}

export function longDate(isoDate: string): string {
  const d = parseDate(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return format(d, "MMMM d, yyyy");
}

export function monthStart(isoDate: string): Date {
  return startOfMonth(parseDate(isoDate));
}

export function validIso(isoDate: string | null | undefined): boolean {
  if (!isoDate || isoDate.length < 8) return false;
  const d = parseDate(isoDate);
  return !Number.isNaN(d.getTime());
}

export function ageYears(birthIso: string, at: Date): number {
  if (!validIso(birthIso)) return 0;
  const birth = parseDate(birthIso);
  let age = at.getFullYear() - birth.getFullYear();
  const m = at.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && at.getDate() < birth.getDate())) age -= 1;
  return age;
}

export function ageYearsDecimal(birthIso: string, at: Date): number {
  if (!validIso(birthIso)) return 0;
  const birth = parseDate(birthIso);
  return differenceInMonths(at, birth) / 12;
}

export function dateAtAge(birthIso: string, age: number): Date {
  return addYears(parseDate(birthIso), age);
}

/** Month a blank end runs through: primary birthday plus the Family age. */
export function projectionEndMonth(birthIso: string | null | undefined, age: number): string {
  if (birthIso && validIso(birthIso) && Number.isFinite(age)) {
    return formatMonthYear(iso(dateAtAge(birthIso, age)));
  }
  if (Number.isFinite(age) && age > 0) return `age ${age}`;
  return "plan age";
}

export function blankEndLabel(birthIso: string | null | undefined, age: number): string {
  return `End (blank = ${projectionEndMonth(birthIso, age)})`;
}

/** Earlier month-end. A blank side stays open, so the dated side wins. */
export function earlierEnd(
  a: string | null | undefined,
  b: string | null | undefined,
): string | null {
  const left = a && validIso(a) ? a : null;
  const right = b && validIso(b) ? b : null;
  if (!left) return right;
  if (!right) return left;
  return left.slice(0, 7) <= right.slice(0, 7) ? left : right;
}

export function inRange(
  at: Date,
  startIso: string,
  endIso: string | null,
): boolean {
  const start = monthStart(startIso);
  if (isBefore(at, start)) return false;
  if (!endIso) return true;
  const end = monthStart(endIso);
  return isBefore(at, end) || isEqual(at, end);
}

export function monthsBetween(a: Date, b: Date): number {
  return differenceInMonths(b, a);
}

export function addMonth(d: Date): Date {
  return addMonths(d, 1);
}

export function isSameOrAfter(a: Date, b: Date): boolean {
  return isAfter(a, b) || isEqual(a, b);
}

export function yearlyRateToMonthly(annual: number): number {
  if (annual <= -1) return 0;
  return (1 + annual) ** (1 / 12) - 1;
}

/** January steps since the as-of year. The as-of year itself is 0. */
export function calendarColaYears(asOf: Date, at: Date): number {
  return Math.max(0, at.getFullYear() - asOf.getFullYear());
}
