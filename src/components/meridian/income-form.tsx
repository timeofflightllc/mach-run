import { useEffect, useRef, useState } from "react";
import {
  DateInput,
  Field,
  NumberInput,
  MonthYearMoney,
  PaycheckMoney,
  MoneyInput,
  SelectInput,
  TextInput,
} from "@/components/ui/field";
import type { IncomeKind, IncomeStream, PayStep, Plan, TaxTreatment } from "@/lib/plan/types";
import { newId, usePlanStore } from "@/lib/plan/store";
import { ssBenefitFromPia, ssBirthFor, ssIncomesToCreate, ssScheduleDates } from "@/lib/plan/social-security";
import { blankEndLabel, dateAtAge, inRange, iso, monthAfter, monthBefore, monthStart, projectionEndMonth, validIso } from "@/lib/plan/dates";
import { usd } from "@/lib/plan/format";
import { vaPayTodayDollars } from "@/lib/plan/va";
import { streamWindow } from "@/lib/plan/engine";
import { usablePaySteps } from "@/lib/plan/pay-steps";
import { VaKids } from "@/components/meridian/va-kids";
import { AdvisoryNote, useOpenAdvisories } from "@/components/meridian/advisory-note";
import type { Advisory } from "@/lib/plan/advisories";
import { ConfirmRemove, ConfirmChoice } from "@/components/meridian/confirm-remove";
import { UpgradeNudge } from "@/components/meridian/upgrade-nudge";
import { snapMobileStepTop } from "@/components/meridian/snap-mobile-top";
import { usePlannerCopy } from "@/components/meridian/use-planner-copy";
import { atIncomeCap, useEntitlement } from "@/lib/billing/use-entitlement";

const KINDS: { value: IncomeKind; label: string }[] = [
  { value: "salary", label: "Salary / wages" },
  { value: "bonus", label: "Bonus" },
  { value: "allowance", label: "Allowance / stipend" },
  { value: "pension", label: "Pension (FRS, civilian, etc.)" },
  { value: "military", label: "Military retired pay" },
  { value: "va", label: "VA disability" },
  { value: "ss", label: "Social Security" },
  { value: "other_retirement", label: "Other retirement income" },
  { value: "other", label: "Other income" },
];

const TAX: { value: TaxTreatment; label: string }[] = [
  { value: "ordinary", label: "Ordinary income" },
  { value: "tax_free", label: "Tax-free" },
  { value: "ss", label: "Social Security" },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ask = "w-full items-center text-center [&>span]:w-full";
const control = "max-w-none text-center text-base";

function kindLabel(kind: IncomeKind): string {
  return KINDS.find((row) => row.value === kind)?.label ?? "Income";
}

function taxLabel(kind: IncomeKind, tax: TaxTreatment): string {
  const value = kind === "ss" ? "ss" : tax;
  return TAX.find((row) => row.value === value)?.label ?? "Ordinary income";
}

function shortDate(iso: string | null | undefined): string {
  if (!iso) return "ongoing";
  const match = /^(\d{4})-(\d{2})/.exec(iso);
  if (!match) return "ongoing";
  return `${MONTHS[Number(match[2]) - 1] ?? match[2]} ${match[1]}`;
}

function whenLabel(plan: Plan, stream: IncomeStream): string {
  const end = stream.endDate
    ? shortDate(stream.endDate)
    : projectionEndMonth(plan.primary.birthDate, plan.assumptions.projectionEndAge);
  return `${shortDate(stream.startDate)} → ${end}`;
}

function amountLabel(plan: Plan, stream: IncomeStream): string {
  if (stream.kind === "ss" && stream.ssPia) {
    return `${usd(ssBenefitFromPia(stream.ssPia, stream.ssClaimAge ?? 67, stream.ssFra ?? 67))}/mo`;
  }
  if (stream.kind === "va") {
    const pay = vaPayTodayDollars(plan, stream, monthStart(plan.assumptions.asOfDate));
    if (pay > 0) return `${usd(pay)}/mo`;
  }
  if (
    (stream.kind === "salary" || stream.kind === "bonus" || stream.kind === "allowance") &&
    (stream.payCadence === "week" || stream.payCadence === "biweek" || stream.payCadence === "year") &&
    stream.payAmount != null
  ) {
    const paid =
      stream.payCadence === "week"
        ? `${usd(stream.payAmount)}/week`
        : stream.payCadence === "biweek"
          ? `${usd(stream.payAmount)} every 2 weeks`
          : `${usd(stream.payAmount)}/year`;
    return paid;
  }
  return `${usd(stream.monthlyAmount)}/mo`;
}

function monthKey(value: string | null | undefined): string {
  const match = /^(\d{4})-(\d{2})/.exec(value ?? "");
  return match ? `${match[1]}-${match[2]}` : "9999-12";
}

function endSortKey(plan: Plan, stream: IncomeStream): string {
  if (stream.endDate) return monthKey(stream.endDate);
  const birth = plan.primary.birthDate;
  const age = plan.assumptions.projectionEndAge;
  if (birth && validIso(birth) && Number.isFinite(age)) return monthKey(iso(dateAtAge(birth, age)));
  return "9999-12";
}

function sortedIncomes(plan: Plan, incomes: IncomeStream[]): IncomeStream[] {
  return incomes
    .map((stream, index) => ({ stream, index }))
    .sort((a, b) => {
      const byStart = monthKey(a.stream.startDate).localeCompare(monthKey(b.stream.startDate));
      if (byStart !== 0) return byStart;
      const byEnd = endSortKey(plan, a.stream).localeCompare(endSortKey(plan, b.stream));
      if (byEnd !== 0) return byEnd;
      return a.index - b.index;
    })
    .map((row) => row.stream);
}

function earnedPay(kind: IncomeKind): boolean {
  return kind === "salary" || kind === "bonus" || kind === "allowance";
}

function stepAmount(step: PayStep): string {
  if (
    (step.payCadence === "week" || step.payCadence === "biweek" || step.payCadence === "year") &&
    step.payAmount != null
  ) {
    if (step.payCadence === "week") return `${usd(step.payAmount)}/week`;
    if (step.payCadence === "biweek") return `${usd(step.payAmount)} every 2 weeks`;
    return `${usd(step.payAmount)}/year`;
  }
  return `${usd(step.monthlyAmount)}/mo`;
}

function stepRange(step: PayStep): string {
  return `${shortDate(step.startDate)} → ${step.endDate ? shortDate(step.endDate) : "ongoing"}`;
}

function sortStoredSteps(steps: PayStep[]): PayStep[] {
  return steps.slice().sort((a, b) => {
    const byStart = monthKey(a.startDate).localeCompare(monthKey(b.startDate));
    if (byStart !== 0) return byStart;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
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

function windowEnd(plan: Plan, stream: IncomeStream): string | null {
  const win = streamWindow(plan, stream);
  if (win.end) return win.end;
  const birth = plan.primary.birthDate;
  const age = plan.assumptions.projectionEndAge;
  if (birth && validIso(birth) && Number.isFinite(age)) return iso(dateAtAge(birth, age));
  return null;
}

function uncoveredMonth(plan: Plan, stream: IncomeStream, steps: PayStep[]): string | null {
  const win = streamWindow(plan, stream);
  const end = windowEnd(plan, stream);
  if (!validIso(win.start) || !end || !validIso(end)) return null;
  let cursor = iso(monthStart(win.start));
  for (let guard = 0; guard < 1200; guard++) {
    if (monthKey(cursor) > monthKey(end)) return null;
    const covered = steps.some((step) => inRange(monthStart(cursor), step.startDate, step.endDate));
    if (!covered) return cursor;
    const next = monthAfter(cursor);
    if (!next || next === cursor) return null;
    cursor = next;
  }
  return null;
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

function sharedMonthLines(steps: PayStep[]): string[] {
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

function raiseWindow(paySteps: PayStep[]): {
  startDate: string;
  endDate: string | null;
  startDayAfterPrevious: false;
} | null {
  const starts = paySteps.filter((step) => validIso(step.startDate));
  if (starts.length === 0) return null;
  let startDate = starts[0].startDate;
  for (const step of starts) {
    if (monthKey(step.startDate) < monthKey(startDate)) startDate = step.startDate;
  }
  const open = paySteps.some((step) => step.endDate == null);
  if (open) return { startDate, endDate: null, startDayAfterPrevious: false };
  const ends = paySteps.filter((step): step is PayStep & { endDate: string } => step.endDate != null && validIso(step.endDate));
  if (ends.length === 0) return { startDate, endDate: null, startDayAfterPrevious: false };
  let endDate = ends[0].endDate;
  for (const step of ends) {
    if (monthKey(step.endDate) > monthKey(endDate)) endDate = step.endDate;
  }
  return { startDate, endDate, startDayAfterPrevious: false };
}

function paycheckFromSteps(plan: Plan, stream: IncomeStream, paySteps: PayStep[]): Partial<IncomeStream> {
  const usable = usablePaySteps({ ...stream, paySteps });
  const asOf = monthStart(plan.assumptions.asOfDate);
  let cover: PayStep | null = null;
  for (const step of usable) {
    if (inRange(asOf, step.startDate, step.endDate)) cover = step;
  }
  const chosen = cover ?? usable[0];
  const window = usable.length > 0 ? raiseWindow(paySteps) : null;
  if (!chosen) return { paySteps, ...(window ?? {}) };
  return {
    paySteps,
    monthlyAmount: chosen.monthlyAmount,
    payCadence: chosen.payCadence,
    payAmount: chosen.payAmount,
    ...(window ?? {}),
  };
}

export function IncomeForm() {
  const plan = usePlanStore((s) => s.plan);
  const addIncome = usePlanStore((s) => s.addIncome);
  const removeIncome = usePlanStore((s) => s.removeIncome);
  const ent = useEntitlement();
  const capped = atIncomeCap(plan.incomes.length, ent);
  const advisories = useOpenAdvisories();
  const copy = usePlannerCopy();
  const [openId, setOpenId] = useState<string | null>(null);
  const [pendingRemove, setPendingRemove] = useState<string | null>(null);
  const [ssOffer, setSsOffer] = useState<IncomeStream[] | null>(null);
  const [frozen, setFrozen] = useState<string[] | null>(null);
  const sortTimer = useRef<number | null>(null);
  const freshIds = useRef(new Set<string>());
  const askedIds = useRef(new Set<string>());

  useEffect(() => {
    return () => {
      if (sortTimer.current != null) window.clearTimeout(sortTimer.current);
    };
  }, []);

  function orderedIds(): string[] {
    const live = plan.incomes.map((stream) => stream.id);
    const have = new Set(live);
    if (frozen) {
      const kept = frozen.filter((id) => have.has(id));
      for (const id of live) {
        if (!kept.includes(id)) kept.push(id);
      }
      return kept;
    }
    return sortedIncomes(plan, plan.incomes).map((stream) => stream.id);
  }

  function holdOrder() {
    setFrozen((current) => current ?? orderedIds());
  }

  function offerSocialSecurity(stream: IncomeStream) {
    if (!freshIds.current.has(stream.id) || askedIds.current.has(stream.id)) return;
    if (stream.kind !== "salary" && stream.kind !== "bonus") return;
    if (!(stream.monthlyAmount > 0)) return;
    const live = usePlanStore.getState().plan;
    const rows = ssIncomesToCreate(live, () => newId("inc"));
    if (rows.length === 0) return;
    setSsOffer(rows);
    askedIds.current.add(stream.id);
  }

  function releaseOrder() {
    if (sortTimer.current != null) window.clearTimeout(sortTimer.current);
    sortTimer.current = window.setTimeout(() => {
      sortTimer.current = null;
      setFrozen(null);
      const live = usePlanStore.getState().plan;
      const next = sortedIncomes(live, live.incomes);
      const same = next.every((row, index) => row.id === live.incomes[index]?.id);
      if (!same) usePlanStore.getState().setPlan({ ...live, incomes: next });
    }, 320);
  }

  const rows = orderedIds()
    .map((id) => plan.incomes.find((stream) => stream.id === id))
    .filter((stream): stream is IncomeStream => Boolean(stream));

  const bar = (on: boolean) => (on ? "h-1.5 flex-1 rounded-full bg-[#3a8a58]" : "h-1.5 flex-1 rounded-full bg-[#d5d0c6]");
  const named = plan.incomes.some((stream) => stream.name.trim().length > 0);
  const funded = plan.incomes.some((stream) => {
    if (stream.monthlyAmount > 0) return true;
    if (stream.kind === "ss" && (stream.ssPia ?? 0) > 0) return true;
    if (stream.kind === "va") return vaPayTodayDollars(plan, stream, monthStart(plan.assumptions.asOfDate)) > 0;
    return false;
  });
  const dated = (() => {
    const real = plan.incomes.filter((stream) => {
      if (stream.name.trim()) return true;
      if (stream.monthlyAmount > 0) return true;
      if ((stream.ssPia ?? 0) > 0) return true;
      if (stream.kind === "va" && (stream.vaRatingPct ?? 0) > 0) return true;
      return false;
    });
    return real.length > 0 && real.every((stream) => Boolean(stream.startDate));
  })();

  return (
    <div className="flex w-full flex-col">
      <div className="mb-4 flex gap-1.5" aria-hidden="true">
        <span className={bar(named)} />
        <span className={bar(funded)} />
        <span className={bar(dated)} />
      </div>
      <h2 className="text-center font-sans text-[1.65rem] font-medium leading-tight text-[#1a2330]">
        What income is coming in?
      </h2>
      {copy.incomeBody.trim() ? (
        <p className="mt-2 whitespace-pre-wrap text-center text-sm text-[#3d4a54]">{copy.incomeBody}</p>
      ) : null}
      <div className="mt-6 flex flex-col gap-4">
        {rows.length ? (
          <ul className="flex flex-col gap-2">
            {rows.map((stream, index) => (
              <IncomeRow
                key={stream.id}
                stream={stream}
                index={index}
                open={openId === stream.id}
                advisory={advisories.find((row) => row.cardId === `card-income-${stream.id}`)}
                onEdit={() => {
                  holdOrder();
                  setOpenId(stream.id);
                }}
                onSave={() => {
                  setOpenId(null);
                  releaseOrder();
                  offerSocialSecurity(stream);
                  snapMobileStepTop();
                }}
                onRemove={() => setPendingRemove(stream.id)}
                fresh={freshIds.current.has(stream.id)}
              />
            ))}
          </ul>
        ) : null}
        {capped ? (
          <UpgradeNudge kind="incomes" />
        ) : (
          <button
            type="button"
            className="min-h-12 rounded-xl bg-[#f3f0e8] px-3 text-base text-[#1a2330] hover:bg-[#e7e2d8]"
            onClick={() => {
              const id = newId("inc");
              freshIds.current.add(id);
              const base = frozen ?? sortedIncomes(plan, plan.incomes).map((stream) => stream.id);
              setFrozen([...base, id]);
              addIncome({
                id,
                name: "",
                kind: "salary",
                monthlyAmount: 0,
                startDate: plan.assumptions.asOfDate,
                endDate: null,
                colaPct: null,
                taxTreatment: "ordinary",
                person: "household",
              });
              setOpenId(id);
            }}
          >
            Add income
          </button>
        )}
      </div>

      {pendingRemove ? (
        <ConfirmRemove
          title="Remove income"
          body="Are you sure you want to remove this income? This cannot be undone."
          onCancel={() => setPendingRemove(null)}
          onConfirm={() => {
            removeIncome(pendingRemove);
            setFrozen((current) => current?.filter((id) => id !== pendingRemove) ?? null);
            if (openId === pendingRemove) {
              setOpenId(null);
              releaseOrder();
            }
            setPendingRemove(null);
          }}
        />
      ) : null}
      {ssOffer ? (
        <ConfirmChoice
          title="Auto generate estimated Social Security payment at Full Retirement Age (FRA)?"
          body={
            ssOffer.length > 1
              ? "This adds a Social Security income for you and your spouse at full retirement age."
              : `This adds a Social Security income for ${ssOffer[0]?.person === "spouse" ? plan.spouse.name.trim() || "your spouse" : plan.primary.name.trim() || "you"} at full retirement age.`
          }
          onNo={() => setSsOffer(null)}
          onYes={() => {
            for (const row of ssOffer) addIncome(row);
            setSsOffer(null);
          }}
        />
      ) : null}
    </div>
  );
}

function IncomeRow({
  stream: s,
  index: i,
  open,
  advisory,
  onEdit,
  onSave,
  onRemove,
  fresh,
}: {
  stream: IncomeStream;
  index: number;
  open: boolean;
  advisory?: Advisory;
  onEdit: () => void;
  onSave: () => void;
  onRemove: () => void;
  fresh: boolean;
}) {
  const plan = usePlanStore((s) => s.plan);
  const updateIncome = usePlanStore((s) => s.updateIncome);
  const ssOrdinal =
    plan.incomes.filter((row) => row.kind === "ss").findIndex((row) => row.id === s.id) + 1;
  const person: "primary" | "spouse" | "other" =
    s.person === "spouse" ? "spouse" : s.person === "other" ? "other" : "primary";
  const ownerLabel =
    person === "other"
      ? s.name.trim() || "other household member"
      : person === "spouse"
        ? plan.spouse.name.trim() || "Spouse"
        : plan.primary.name.trim() || "You (primary)";
  const claimAge = s.ssClaimAge ?? 67;
  const endAge = plan.assumptions.projectionEndAge;
  const birth = ssBirthFor(plan, s);
  const ssWindow = ssScheduleDates(birth, claimAge, endAge);
  const previous = i > 0 ? plan.incomes[i - 1] : null;
  const monthAfterPrevious = previous?.endDate ? monthAfter(previous.endDate) : "";
  const previousLabel = previous?.name.trim() || (previous ? `Income ${i}` : "");
  const name = s.name.trim() || `Income ${i + 1}`;
  const hasRaises = (s.paySteps?.length ?? 0) > 0;
  const [choice, setChoice] = useState<"unset" | "no" | "yes">(() =>
    hasRaises ? "yes" : fresh ? "unset" : "no",
  );
  const earned = earnedPay(s.kind);
  const steps = earned ? usablePaySteps(s) : [];
  const asOf = monthStart(plan.assumptions.asOfDate);
  let covering: PayStep | null = null;
  for (const step of steps) {
    if (inRange(asOf, step.startDate, step.endDate)) covering = step;
  }
  const paycheckStep = covering ?? steps[0] ?? null;
  const gapMonth = steps.length > 0 ? uncoveredMonth(plan, s, steps) : null;

  useEffect(() => {
    if (s.kind === "ss" || !s.startDayAfterPrevious) return;
    if (!monthAfterPrevious) {
      updateIncome(s.id, { startDayAfterPrevious: false });
      return;
    }
    if (s.startDate === monthAfterPrevious) return;
    updateIncome(s.id, { startDate: monthAfterPrevious });
  }, [
    s.kind,
    s.startDayAfterPrevious,
    s.startDate,
    s.id,
    monthAfterPrevious,
    updateIncome,
  ]);

  useEffect(() => {
    if (s.kind !== "ss" || s.ssEstimated === false) return;
    if (!ssWindow) return;
    if (s.startDate === ssWindow.startDate && s.endDate === ssWindow.endDate) return;
    updateIncome(s.id, { startDate: ssWindow.startDate, endDate: ssWindow.endDate });
  }, [
    s.kind,
    s.ssEstimated,
    s.id,
    s.startDate,
    s.endDate,
    ssWindow?.startDate,
    ssWindow?.endDate,
    updateIncome,
  ]);

  useEffect(() => {
    if (s.kind === "ss" && s.taxTreatment !== "ss") {
      updateIncome(s.id, { taxTreatment: "ss" });
    }
    if (s.kind === "va" && s.taxTreatment !== "tax_free") {
      updateIncome(s.id, { taxTreatment: "tax_free" });
    }
  }, [s.kind, s.taxTreatment, s.id, updateIncome]);

  function setKind(kind: IncomeKind) {
    if (kind === "ss") {
      const others = plan.incomes.filter((row) => row.id !== s.id && row.kind === "ss");
      const primaryTaken = others.some((row) => row.person === "primary");
      const spouseTaken = others.some((row) => row.person === "spouse");
      const nextPerson: "primary" | "spouse" | "other" =
        others.length >= 2
          ? "other"
          : primaryTaken && !spouseTaken
            ? "spouse"
            : "primary";
      const nextBirth =
        nextPerson === "other"
          ? s.ssBirthDate ?? ""
          : nextPerson === "spouse"
            ? plan.spouse.birthDate
            : plan.primary.birthDate;
      const window = ssScheduleDates(nextBirth, s.ssClaimAge ?? 67, endAge);
      updateIncome(s.id, {
        kind,
        person: nextPerson,
        taxTreatment: "ss",
        ssClaimAge: s.ssClaimAge ?? 67,
        startDayAfterPrevious: false,
        ...(window ?? {}),
      });
      return;
    }
    updateIncome(s.id, {
      kind,
      ...(kind === "va" ? { taxTreatment: "tax_free" as TaxTreatment } : {}),
    });
  }

  function setPerson(next: "primary" | "spouse" | "other") {
    const nextBirth =
      next === "other"
        ? s.ssBirthDate ?? ""
        : next === "spouse"
          ? plan.spouse.birthDate
          : plan.primary.birthDate;
    const window = ssScheduleDates(nextBirth, claimAge, endAge);
    updateIncome(s.id, { person: next, ...(window ?? {}) });
  }

  function setClaimAge(n: number) {
    const window = ssScheduleDates(ssBirthFor(plan, s), n, endAge);
    updateIncome(s.id, { ssClaimAge: n, ...(window ?? {}) });
  }

  return (
    <li id={`card-income-${s.id}`} className="rounded-xl bg-[#f3f0e8] px-3 py-2">
      {open ? (
          <div className="flex flex-col gap-4 py-2">
            <Field label="Name" className={ask}>
              <TextInput
                value={s.name}
                placeholder="Name this income"
                onChange={(e) => updateIncome(s.id, { name: e.target.value })}
                className={control}
              />
            </Field>
            <Field label="Kind" className={ask}>
              <SelectInput
                value={s.kind}
                className={control}
                onChange={(e) => setKind(e.target.value as IncomeKind)}
              >
                {KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </SelectInput>
            </Field>
            {s.kind === "salary" || s.kind === "bonus" ? (
              <Field label="Who earns this?" className={ask}>
                <SelectInput
                  value={s.person === "spouse" ? "spouse" : "primary"}
                  className={control}
                  onChange={(e) =>
                    updateIncome(s.id, { person: e.target.value === "spouse" ? "spouse" : "primary" })
                  }
                >
                  <option value="primary">{plan.primary.name.trim() || "Primary"}</option>
                  <option value="spouse">{plan.spouse.name.trim() || "Spouse"}</option>
                </SelectInput>
              </Field>
            ) : null}
            {earned ? (
              <div className="flex flex-col gap-3">
                <p className="text-center text-sm leading-relaxed text-[#1a2330]">
                  Does this paycheck have multiple stages or are you expecting specific raises over the life of this paycheck/employment? For example, military promotions with guaranteed raises, airline pilot yearly raises, etc. Select "NO" below if you are only expecting standard cost of living adjustments (COLA) pay bumps. Select "YES" if you are expecting specific, staged pay raises.
                </p>
                <div className="mx-auto grid w-full max-w-xs grid-cols-2 overflow-hidden rounded-xl border border-[#1a2330]/20">
                  <button
                    type="button"
                    aria-pressed={choice === "no"}
                    className={
                      choice === "no"
                        ? "min-h-12 bg-[#1a2330] px-3 text-base font-medium text-white"
                        : "min-h-12 bg-[#f3f0e8] px-3 text-base text-[#1a2330]"
                    }
                    onClick={() => {
                      setChoice("no");
                      if ((s.paySteps ?? []).length === 0) return;
                      updateIncome(s.id, { paySteps: [] });
                    }}
                  >
                    No
                  </button>
                  <button
                    type="button"
                    aria-pressed={choice === "yes"}
                    className={
                      choice === "yes"
                        ? "min-h-12 bg-[#3a8a58] px-3 text-base font-medium text-white"
                        : "min-h-12 border-l border-[#1a2330]/20 bg-[#f3f0e8] px-3 text-base text-[#1a2330]"
                    }
                    onClick={() => setChoice("yes")}
                  >
                    Yes
                  </button>
                </div>
                {choice === "yes" ? (
                  <div className="flex flex-col gap-3">
                    <p className="text-center text-base font-medium text-[#1a2330]">Pay Raise Steps</p>
                    <p className="text-center text-sm leading-relaxed text-subtle">
                      This paycheck can change. Amounts are today's dollars. A blank COLA uses the COLA on this paycheck.
                    </p>
                    {(s.paySteps ?? []).map((step) => (
                      <div key={step.id} className="flex flex-col gap-3 rounded-lg border border-[#1a2330]/10 bg-white px-3 py-3">
                        <p className="text-center text-sm font-medium text-[#1a2330]">
                          {stepRange(step)} · {stepAmount(step)}
                        </p>
                        <div
                          className="flex flex-col gap-3"
                          onBlur={(e) => {
                            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                            const current = usePlanStore.getState().plan.incomes.find((row) => row.id === s.id);
                            const stored = current?.paySteps ?? [];
                            const sorted = sortStoredSteps(stored);
                            if (sorted.every((row, index) => row.id === stored[index]?.id)) return;
                            updateIncome(s.id, paycheckFromSteps(plan, current ?? s, sorted));
                          }}
                        >
                          <Field label="Start" className={ask}>
                            <DateInput
                              className="justify-center"
                              value={step.startDate}
                              onValue={(v) => {
                                if (!v) return;
                                const paySteps = (s.paySteps ?? []).map((row) =>
                                  row.id === step.id ? { ...row, startDate: v } : row,
                                );
                                updateIncome(s.id, paycheckFromSteps(plan, s, paySteps));
                              }}
                            />
                          </Field>
                          <Field label="End" className={ask}>
                            <DateInput
                              className="justify-center"
                              value={step.endDate}
                              clearable
                              onValue={(v) => {
                                const paySteps = (s.paySteps ?? []).map((row) =>
                                  row.id === step.id ? { ...row, endDate: v === "" ? null : v } : row,
                                );
                                updateIncome(s.id, paycheckFromSteps(plan, s, paySteps));
                              }}
                            />
                          </Field>
                        </div>
                        <div className="flex justify-center">
                          <PaycheckMoney
                            compact
                            monthly={step.monthlyAmount}
                            payAmount={step.payAmount}
                            cadence={step.payCadence}
                            onChange={(next) => {
                              const paySteps = (s.paySteps ?? []).map((row) =>
                                row.id === step.id ? { ...row, ...next } : row,
                              );
                              updateIncome(s.id, paycheckFromSteps(plan, s, paySteps));
                            }}
                          />
                        </div>
                        <Field label="Step COLA % / yr" className={ask}>
                          <TextInput
                            type="number"
                            step={0.1}
                            value={step.colaPct == null ? "" : String(step.colaPct)}
                            placeholder="Income COLA"
                            className={control}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const colaPct = raw === "" ? null : Number(raw);
                              if (colaPct != null && !Number.isFinite(colaPct)) return;
                              const paySteps = (s.paySteps ?? []).map((row) =>
                                row.id === step.id ? { ...row, colaPct } : row,
                              );
                              updateIncome(s.id, { paySteps });
                            }}
                          />
                        </Field>
                        {step.colaPct != null ? (
                          <button
                            type="button"
                            className="text-sm font-medium text-muted"
                            onClick={() => {
                              const paySteps = (s.paySteps ?? []).map((row) =>
                                row.id === step.id ? { ...row, colaPct: null } : row,
                              );
                              updateIncome(s.id, { paySteps });
                            }}
                          >
                            Clear step COLA
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="min-h-12 rounded-xl border border-negative/35 bg-negative/10 px-3 text-base font-medium text-negative hover:bg-negative/15"
                          onClick={() => {
                            const paySteps = (s.paySteps ?? []).filter((row) => row.id !== step.id);
                            updateIncome(s.id, paycheckFromSteps(plan, s, paySteps));
                          }}
                        >
                          Remove this raise
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="min-h-12 rounded-xl border border-[#1a2330]/15 bg-white px-3 text-base font-medium text-[#1a2330]"
                      onClick={() => {
                        const stored = s.paySteps ?? [];
                        const usable = usablePaySteps(s);
                        if (usable.length === 0) {
                          const win = streamWindow(plan, s);
                          const first: PayStep = {
                            id: newId("pay"),
                            startDate: win.start,
                            endDate: win.end,
                            monthlyAmount: s.monthlyAmount,
                            payCadence: s.payCadence,
                            payAmount: s.payAmount,
                            colaPct: null,
                          };
                          updateIncome(s.id, paycheckFromSteps(plan, s, sortStoredSteps([...stored, first])));
                          return;
                        }
                        const previous = usable[usable.length - 1];
                        const startDate = monthsAhead(previous.startDate, 12);
                        const oldEnd = previous.endDate;
                        const nextEnd =
                          oldEnd == null || monthKey(oldEnd) >= monthKey(startDate) ? oldEnd : null;
                        const added: PayStep = {
                          id: newId("pay"),
                          startDate,
                          endDate: nextEnd,
                          monthlyAmount: previous.monthlyAmount,
                          payCadence: previous.payCadence,
                          payAmount: previous.payAmount,
                          colaPct: previous.colaPct ?? null,
                        };
                        const closed = monthBefore(startDate);
                        const paySteps = stored.map((row) =>
                          row.id === previous.id ? { ...row, endDate: closed || row.endDate } : row,
                        );
                        paySteps.push(added);
                        updateIncome(s.id, paycheckFromSteps(plan, s, sortStoredSteps(paySteps)));
                      }}
                    >
                      Add a raise
                    </button>
                    {sharedMonthLines(steps).map((line) => (
                      <p key={line} className="text-center text-sm leading-relaxed text-[#5c4a18]">
                        {line}
                      </p>
                    ))}
                    {gapMonth ? (
                      <p className="text-center text-sm leading-relaxed text-[#5c4a18]">
                        {shortDate(gapMonth)} pays $0.
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
            {s.kind === "ss" ? (
              <>
                <Field label="Who is this Social Security for?" className={ask}>
                  <SelectInput
                    value={person}
                    className={control}
                    onChange={(e) => {
                      const v = e.target.value;
                      setPerson(v === "spouse" ? "spouse" : v === "other" ? "other" : "primary");
                    }}
                  >
                    <option value="primary">{plan.primary.name.trim() || "You (primary)"}</option>
                    <option value="spouse">{plan.spouse.name.trim() || "Spouse"}</option>
                    <option value="other">Other household member</option>
                  </SelectInput>
                </Field>
                {person === "other" ? (
                  <Field label="Their birth date" className={ask}>
                    <DateInput
                      className="justify-center"
                      value={s.ssBirthDate ?? ""}
                      onValue={(v) => {
                        const window = ssScheduleDates(v, claimAge, endAge);
                        updateIncome(s.id, { ssBirthDate: v, ...(window ?? {}) });
                      }}
                    />
                  </Field>
                ) : null}
                <Field label="PIA at FRA (today $)" className={ask}>
                  <MoneyInput
                    value={s.ssPia ?? 0}
                    className={control}
                    onValue={(n) =>
                      updateIncome(s.id, {
                        ssPia: n,
                        ...(s.ssEstimated && n !== (s.ssPia ?? 0) ? { ssEstimated: false } : {}),
                      })
                    }
                  />
                </Field>
                <Field label="Claiming age" className={ask}>
                  <NumberInput
                    min={62}
                    max={70}
                    step={1}
                    value={claimAge}
                    className={control}
                    onValue={setClaimAge}
                  />
                </Field>
              </>
            ) : s.kind === "va" ? null : s.kind === "salary" ||
              s.kind === "bonus" ||
              s.kind === "allowance" ? (
              choice === "no" ? (
              <>
              <div className="flex justify-center">
              <PaycheckMoney
                compact
                monthly={paycheckStep ? paycheckStep.monthlyAmount : s.monthlyAmount}
                payAmount={paycheckStep ? paycheckStep.payAmount : s.payAmount}
                cadence={paycheckStep ? paycheckStep.payCadence : s.payCadence}
                onChange={(next) => {
                  if (!paycheckStep) {
                    updateIncome(s.id, next);
                    return;
                  }
                  const paySteps = (s.paySteps ?? []).map((row) =>
                    row.id === paycheckStep.id ? { ...row, ...next } : row,
                  );
                  updateIncome(s.id, paycheckFromSteps(plan, s, paySteps));
                }}
              />
              </div>
              {paycheckStep && !covering ? (
                <p className="text-center text-sm leading-relaxed text-[#5c4a18]">
                  The run pays $0 until {shortDate(paycheckStep.startDate)}.
                </p>
              ) : null}
              </>
              ) : null
            ) : (
              <MonthYearMoney
                compact
                fieldClassName={ask}
                monthLabel="$ / month"
                yearLabel="$ / year"
                monthly={s.monthlyAmount}
                onMonthly={(n) => updateIncome(s.id, { monthlyAmount: n })}
              />
            )}
            {!earned || choice === "no" ? (
              <>
            <Field label="Start" className={ask}>
              <DateInput
                      className="justify-center"
                value={s.startDate}
                onValue={(v) =>
                  updateIncome(s.id, {
                    startDate: v,
                    startDayAfterPrevious: false,
                    ...(s.kind === "ss" && s.ssEstimated ? { ssEstimated: false } : {}),
                  })
                }
              />
            </Field>
            <Field
              label={blankEndLabel(plan.primary.birthDate, plan.assumptions.projectionEndAge)}
              className={ask}
            >
              <DateInput
                      className="justify-center"
                value={s.endDate}
                clearable
                onValue={(v) =>
                  updateIncome(s.id, {
                    endDate: v === "" ? null : v,
                    ...(s.kind === "ss" && s.ssEstimated ? { ssEstimated: false } : {}),
                  })
                }
              />
            </Field>
            <Field label="Tax" className={ask}>
              <SelectInput
                value={s.kind === "ss" ? "ss" : s.taxTreatment}
                className={control}
                onChange={(e) =>
                  updateIncome(s.id, { taxTreatment: e.target.value as TaxTreatment })
                }
              >
                {TAX.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="COLA % / yr" className={ask}>
              <NumberInput
                step={0.1}
                value={s.colaPct ?? plan.assumptions.defaultColaPct ?? 2.5}
                className={control}
                onValue={(n) => updateIncome(s.id, { colaPct: n })}
              />
            </Field>
            <p className="text-center text-sm leading-relaxed text-subtle">
              COLA starts at the Family default. Type over it for this income only.
            </p>
            {monthAfterPrevious && s.kind !== "ss" ? (
              <label className="flex items-center justify-center gap-2 text-center text-sm text-[#1a2330]">
                <input
                  type="checkbox"
                  className="size-4 shrink-0"
                  checked={Boolean(s.startDayAfterPrevious)}
                  onChange={(e) => {
                    const on = e.target.checked;
                    updateIncome(s.id, {
                      startDayAfterPrevious: on,
                      ...(on ? { startDate: monthAfterPrevious } : {}),
                    });
                  }}
                />
                Start the month after {previousLabel} ends
              </label>
            ) : null}
              </>
            ) : null}
            {s.kind !== "va" ? (
              <>
                <button type="button" className="min-h-12 rounded-xl bg-[#3a8a58] px-3 text-base font-medium text-white" onClick={onSave}>
                  Save income
                </button>
                <button type="button" className="min-h-12 rounded-xl border border-negative/35 bg-negative/10 px-3 text-base font-medium text-negative hover:bg-negative/15" onClick={onRemove}>
                  Remove
                </button>
              </>
            ) : null}
            {s.kind === "ss" ? (
              <p className="text-center text-sm leading-relaxed text-subtle">
                Primary and spouse come from Family. Other is anyone else in the household.
              </p>
            ) : null}
            {s.kind === "ss" && ssOrdinal >= 3 ? (
              <p className="text-center text-sm leading-relaxed text-[#5c4a18]">
                You already have two Social Security incomes. Are you sure you want a third? That’s
                unusual unless another family member lives with you and has their own benefit.
              </p>
            ) : null}
            {s.kind === "ss" ? (
              !ssWindow ? (
                <p className="text-center text-sm leading-relaxed text-[#5c4a18]">
                  {person === "other"
                    ? "Add a birth date for this other household member so MACH RUN can set the Social Security start and end dates."
                    : `Add a birth date for ${ownerLabel} in Family so MACH RUN can set the Social Security start and end dates.`}
                </p>
              ) : (
                <p className="text-center text-sm leading-relaxed text-[#5c4a18]">
                  Social Security for {ownerLabel} starts at claiming age {claimAge} and is set to
                  expire at age {endAge} (Family → Project through longevity age). Pays{" "}
                  {s.ssPia
                    ? `${usd(ssBenefitFromPia(s.ssPia, claimAge, s.ssFra ?? 67), true)}/mo`
                    : "from the PIA you enter"}{" "}
                  at claim age {claimAge}. FRA is 67.
                </p>
              )
            ) : null}
            {s.kind === "ss" ? (
              <p className="text-center text-sm leading-relaxed text-subtle">
                Social Security tax treatment is set automatically when Kind is Social Security.
              </p>
            ) : null}
            {s.kind === "ss" && s.ssEstimated ? (
              <p className="text-center text-sm leading-relaxed text-[#5c4a18]">
                Estimated from covered pay since age 22, in today's dollars, capped at the wage base.
                Not a Social Security statement.
              </p>
            ) : null}
            {s.kind === "ss" && s.ssEstimated === false ? (
              <p className="text-center text-sm leading-relaxed text-subtle">
                The plan is using your amount, not the covered-pay estimate.
              </p>
            ) : null}
            {s.kind === "va" ? (
              <div>
                <VaKids stream={s} />
                <button type="button" className="mt-3 min-h-12 w-full rounded-xl bg-[#3a8a58] px-3 text-base font-medium text-white" onClick={onSave}>
                  Save income
                </button>
                <button type="button" className="mt-2 block min-h-12 w-full rounded-xl border border-negative/35 bg-negative/10 px-3 text-base font-medium text-negative hover:bg-negative/15" onClick={onRemove}>
                  Remove
                </button>
              </div>
            ) : null}
            {open && advisory ? (
              <div>
                <AdvisoryNote advisory={advisory} />
              </div>
            ) : null}
          </div>
      ) : (
        <div>
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-left">
              <span className="block truncate text-sm font-medium text-fg">{name}</span>
              <span className="block text-xs text-muted">{kindLabel(s.kind)} · {amountLabel(plan, s)}</span>
              <span className="block text-xs text-muted">Start: {shortDate(s.startDate) === "ongoing" ? "—" : shortDate(s.startDate)} · End: {s.endDate ? shortDate(s.endDate) : "Ongoing"}</span>
            </span>
            <span className="flex shrink-0 items-center gap-3">
              <button type="button" className="text-xs font-medium text-negative" onClick={onRemove}>
                Remove
              </button>
              <button type="button" className="text-sm font-medium text-fg" onClick={onEdit}>
                Edit
              </button>
            </span>
          </div>
          {advisory ? (
            <div className="mt-2">
              <AdvisoryNote advisory={advisory} />
            </div>
          ) : null}
        </div>
      )}
    </li>
  );
}
