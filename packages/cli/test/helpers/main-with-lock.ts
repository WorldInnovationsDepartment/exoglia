// Runs the real main.ts dispatcher with two extra test commands: `lock-probe` takes the clone
// lock through the context and exits 0; `writer-probe` prints the writer id (a write's first step).
// Usage: bun main-with-lock.ts <exo args...>

import { withLock } from "../../src/lock.ts";
import { COMMANDS, runMain } from "../../src/main.ts";

const code = await runMain(process.argv.slice(2), {
  commands: {
    ...COMMANDS,
    "lock-probe": async () => ({
      run: async (ctx) => {
        await withLock(ctx, async () => {});
        ctx.print("locked and released");
        return 0;
      },
    }),
    "writer-probe": async () => ({
      run: async (ctx) => {
        ctx.print(`writer ${await ctx.writerId()}`);
        return 0;
      },
    }),
  },
});
process.exitCode = code;
