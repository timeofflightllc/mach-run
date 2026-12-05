import { ssScheduleDates } from "./social-security.ts";
import type { IncomeKind, IncomeStream, Plan, TaxTreatment } from "./types.ts";

/** The same patch the income card writes when the kind changes. */
export function incomeKindPatch(plan: Plan, current: IncomeStream, kind: IncomeKind): Partial<IncomeStream> {
  if (kind === "ss") {
    const endAge = plan.assumptions.projectionEndAge;
    const others = plan.incomes.filter((row) => row.id !== current.id && row.kind === "ss");
    const primaryTaken = others.some((row) => row.person === "primary");
    const spouseTaken = others.some((row) => row.person === "spouse");
    const nextPerson: "primary" | "spouse" | "other" =
      others.length >= 2 ? "other" : primaryTaken && !spouseTaken ? "spouse" : "primary";
    const nextBirth =
      nextPerson === "other"
        ? current.ssBirthDate ?? ""
        : nextPerson === "spouse"
          ? plan.spouse.birthDate
          : plan.primary.birthDate;
    const window = ssScheduleDates(nextBirth, current.ssClaimAge ?? 67, endAge);
    return {
      kind,
      person: nextPerson,
      taxTreatment: "ss",
      ssClaimAge: current.ssClaimAge ?? 67,
      startDayAfterPrevious: false,
      startAfterIncomeId: undefined,
      ...(window ?? {}),
    };
  }
  return {
    kind,
    ...(kind === "va" ? { taxTreatment: "tax_free" as TaxTreatment } : {}),
  };
}
