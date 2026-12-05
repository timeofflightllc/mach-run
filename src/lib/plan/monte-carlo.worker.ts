import { runOnePath } from "./monte-carlo-run.ts";
import type { SwingName } from "./monte-carlo.ts";
import type { Plan } from "./types.ts";

type WorkerRequest = {
  plan: Plan;
  swing: SwingName;
  hash: string;
  start: number;
  count: number;
  workerId: number;
  paths?: boolean;
};

type ColumnData = { nominal: number[]; real: number[] };

type WorkerResponse = {
  type: "progress" | "done" | "error";
  workerId?: number;
  done?: number;
  total?: number;
  survived?: number;
  runOutAges?: number[];
  downYears?: number | null;
  yearsScored?: number | null;
  columns?: [number, ColumnData][];
  message?: string;
};

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  try {
    const { plan, swing, hash, start, count, workerId, paths } = event.data;
    const picture = paths === true;
    let survived = 0;
    const runOutAges: number[] = [];
    const columns = new Map<number, ColumnData>();
    let downYears: number | null = 0;
    let yearsScored: number | null = 0;
    const end = start + count;

    for (let path = start; path < end; path++) {
      const result = runOnePath(plan, swing, hash, path);
      if (result.depletedAge == null) survived += 1;
      else runOutAges.push(result.depletedAge);
      if (downYears == null || yearsScored == null || result.downYears == null || result.yearsScored == null) {
        downYears = null;
        yearsScored = null;
      } else {
        downYears += result.downYears;
        yearsScored += result.yearsScored;
      }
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
      const done = path - start + 1;
      const last = done === count;
      if (last || done % 50 === 0) {
        const message: WorkerResponse = {
          type: last ? "done" : "progress",
          workerId,
          done,
          total: count,
          survived,
          downYears,
          yearsScored,
        };
        if (last || picture) {
          message.runOutAges = [...runOutAges];
          message.columns = [...columns.entries()];
        }
        self.postMessage(message);
      }
    }
  } catch (err) {
    self.postMessage({
      type: "error",
      workerId: event.data?.workerId,
      message: err instanceof Error ? err.message : "worker failed",
    } satisfies WorkerResponse);
  }
};
