import type { PayStep } from "./types.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthKey(value: string | null | undefined): string {
  const match = /^(\d{4})-(\d{2})/.exec(value ?? "");
  return match ? `${match[1]}-${match[2]}` : "9999-12";
}

function shortDate(iso: string | null | undefined): string {
  if (!iso) return "ongoing";
  const match = /^(\d{4})-(\d{2})/.exec(iso);
  if (!match) return "ongoing";
  return `${MONTHS[Number(match[2]) - 1] ?? match[2]} ${match[1]}`;
}

function stepRange(step: PayStep): string {
  return `${shortDate(step.startDate)} → ${step.endDate ? shortDate(step.endDate) : "ongoing"}`;
}

function laterStep(a: PayStep, b: PayStep): PayStep {
  const byStart = monthKey(a.startDate).localeCompare(monthKey(b.startDate));
  if (byStart !== 0) return byStart > 0 ? a : b;
  return a.id >= b.id ? a : b;
}

function stepsShareMonth(a: PayStep, b: PayStep): boolean {
  const aEnd = a.endDate ? monthKey(a.endDate) : "9999-12";
  const bEnd = b.endDate ? monthKey(b.endDate) : "9999-12";
  return monthKey(a.startDate) <= bEnd && monthKey(b.startDate) <= aEnd;
}

/** The same shared-month lines the income card already shows. */
export function sharedMonthLines(steps: PayStep[]): string[] {
  const lines: string[] = [];
  for (let i = 0; i < steps.length; i++) {
    for (let j = i + 1; j < steps.length; j++) {
      if (!stepsShareMonth(steps[i], steps[j])) continue;
      const later = laterStep(steps[i], steps[j]);
      const line = `${stepRange(later)} is the step that pays in a shared month.`;
      if (!lines.includes(line)) lines.push(line);
    }
  }
  return lines;
}
