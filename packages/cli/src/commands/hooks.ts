// `exo hooks install`: placeholder. The owner of this command replaces this whole file.
// Contract: export run(ctx, argv) -> exit code. argv is everything after the command name
// (global flags already removed; it starts with the subcommand, "install").

import type { Context } from "../context.ts";

export async function run(ctx: Context, argv: string[]): Promise<number> {
  void argv;
  ctx.warn("exo hooks install: not implemented");
  return 2;
}
