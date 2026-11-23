// Subprocess worker for the concurrency tests. Usage: bun worker.ts <mode> <json-args>
//
//   append      {file, proc, count, minPad, maxPad}        one appendBatch per record, no lock
//   append-big  {file, proc, count, sizes:number[]}        records of the given sizes, no lock
//   append-lock {gitDir, file, proc, batches, per, holdMs?, gapMs?}  batches under withLock
//   counter     {gitDir, file, iterations, delayMs}         read-increment-write under withLock
//   hold        {gitDir, holdMs, throwAfter?}               take the lock, print "acquired", hold
//   commit      {root, gitDir, file, line, message, holdMs?} locked (hold) + append + commitAndSync

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appendBatch } from "../../src/append.ts";
import { withLock } from "../../src/lock.ts";
import { commitAndSync, renderSyncLine } from "../../src/sync.ts";

const [mode, raw] = process.argv.slice(2);
const a = JSON.parse(raw ?? "{}");

function pad(n: number): string {
  return "x".repeat(n);
}

switch (mode) {
  case "append": {
    for (let s = 0; s < a.count; s++) {
      const n = a.minPad + ((s * 7919 + a.proc * 104729) % (a.maxPad - a.minPad + 1));
      appendBatch(a.file, `${JSON.stringify({ p: a.proc, s, pad: pad(n) })}\n`);
    }
    break;
  }
  case "append-big": {
    (a.sizes as number[]).forEach((size, s) => {
      appendBatch(a.file, `${JSON.stringify({ p: a.proc, s, len: size, pad: pad(size) })}\n`);
    });
    break;
  }
  case "append-lock": {
    for (let b = 0; b < a.batches; b++) {
      let text = "";
      for (let i = 0; i < a.per; i++) text += `${JSON.stringify({ p: a.proc, b, i, s: b * a.per + i })}\n`;
      await withLock({ gitDir: a.gitDir }, async () => {
        appendBatch(a.file, text);
        if (a.holdMs) await Bun.sleep(a.holdMs);
      });
      if (a.gapMs) await Bun.sleep(Math.random() * a.gapMs);
    }
    break;
  }
  case "counter": {
    for (let i = 0; i < a.iterations; i++) {
      await withLock({ gitDir: a.gitDir }, async () => {
        const v = Number(readFileSync(a.file, "utf8"));
        await Bun.sleep(a.delayMs);
        writeFileSync(a.file, String(v + 1));
      });
    }
    break;
  }
  case "hold": {
    await withLock(
      { gitDir: a.gitDir },
      async () => {
        process.stdout.write("acquired\n");
        await Bun.sleep(a.holdMs);
        if (a.throwAfter) throw new Error("boom");
      },
      { onWait: (o) => process.stdout.write(`waiting ${o.line}\n`) },
    );
    process.stdout.write("released\n");
    break;
  }
  case "commit": {
    const r = await withLock(
      { gitDir: a.gitDir },
      async () => {
        process.stdout.write("acquired\n");
        if (a.holdMs) await Bun.sleep(a.holdMs);
        appendBatch(join(a.root, a.file), `${a.line}\n`);
        return commitAndSync({ root: a.root, gitDir: a.gitDir }, { paths: [a.file], message: a.message });
      },
      { onWait: (o) => process.stdout.write(`waiting ${o.line}\n`) },
    );
    process.stdout.write(`${JSON.stringify(r)}\n${renderSyncLine(r)}\n`);
    break;
  }
  default:
    process.stderr.write(`unknown mode ${mode}\n`);
    process.exit(64);
}
