// Synthetic event generator for the spike vault. Same record shapes as the real format
// (capture + event pairs, docs/format.md "Records"); deterministic; no real data.
const ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function mulberry32(a: number): () => number {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generate(): Map<string, string> {
  const rnd = mulberry32(20261124);
  const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)]!;
  const ulid = (ts: number): string => {
    let t = ts, time = "";
    for (let i = 0; i < 10; i++) { time = ALPHA[t % 32] + time; t = Math.floor(t / 32); }
    let r = "";
    for (let i = 0; i < 16; i++) r += ALPHA[Math.floor(rnd() * 32)];
    return time + r;
  };
  const kyivDate = (ts: number): string =>
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Kyiv" }).format(new Date(ts));
  const files = new Map<string, string[]>();
  const add = (ts: number, src: string, text: string, metric: string, value: number, attrs: Record<string, unknown> = {}): void => {
    const rec = ts + 60_000;
    const cap = { kind: "capture", id: ulid(rec), recorded_at: new Date(rec).toISOString(), src, text };
    const ev = {
      kind: "event", id: ulid(rec + 1), ts: new Date(ts).toISOString(), recorded_at: new Date(rec).toISOString(),
      tz: "Europe/Kyiv", date: kyivDate(ts), metric, value, attrs, src, capture: cap.id,
    };
    const key = `Metrics/events/${ev.date.slice(0, 7)}/${src}.jsonl`;
    const arr = files.get(key) ?? [];
    arr.push(JSON.stringify(cap), JSON.stringify(ev));
    files.set(key, arr);
  };

  const start = Date.UTC(2026, 8, 1); // Tue 2026-09-01; Monday of that week is 08-31
  const days = 83; // through Sun 2026-11-22
  for (let d = 0; d < days; d++) {
    const day = start + d * 86_400_000;
    const dow = new Date(day).getUTCDay(); // 0 Sun
    const at = (h: number, m = 0): number => day + (h - 3) * 3_600_000 + m * 60_000;
    const src = rnd() < 0.7 ? "mac" : "relay";
    if ([1, 3, 5].includes(dow) && rnd() < 0.85) {
      const v = pick([45, 60, 75, 90]);
      add(at(19), src, `boxing ${v} min`, "sport.boxing", v);
    }
    if (dow === 4 && rnd() < 0.7) add(at(20), src, "basketball 60 min", "sport.basketball", pick([45, 60, 90]));
    if (rnd() < 0.55) {
      const v = pick([15, 20, 25, 30, 40]);
      add(at(22), src, `read ${v} min`, "habit.read", v, { book: "thinking in systems" });
    }
    if (dow === 2 || dow === 6) {
      for (const [ex, kg] of [["dumbbell bench press", 56], ["pull-up", 0]] as const) {
        for (let s = 0; s < 3; s++) {
          const reps = 6 + Math.floor(rnd() * 8);
          add(at(18, 10 + s * 3), src, `${ex} ${reps}x${kg}`, "gym.set", 1, kg ? { exercise: ex, reps, kg } : { exercise: ex, reps });
        }
      }
    }
    if (rnd() < 0.8) add(at(13), src, "lunch", "food.meal", pick([350, 520, 640, 700]), { item: pick(["soup", "pasta", "salad", "rice bowl"]), meal: "lunch" });
    if (dow === 1 || dow === 4 || dow === 6) add(at(7, 5), src, "weight", "body.weight", Math.round((83.5 - d * 0.02 + (rnd() - 0.5)) * 10) / 10);
  }
  const out = new Map<string, string>();
  for (const [k, lines] of files) out.set(k, lines.join("\n") + "\n");
  return out;
}
