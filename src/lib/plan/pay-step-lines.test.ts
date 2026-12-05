import assert from "node:assert/strict";
import test from "node:test";
import { sharedMonthLines } from "./pay-step-lines.ts";

test("a shared month uses the same line as the income card", () => {
  const lines = sharedMonthLines([
    { id: "a", startDate: "2030-01-01", endDate: "2030-12-31", monthlyAmount: 1, colaPct: null },
    { id: "b", startDate: "2030-06-01", endDate: null, monthlyAmount: 1, colaPct: null },
  ]);
  assert.deepEqual(lines, ["Jun 2030 → ongoing is the step that pays in a shared month."]);
});
