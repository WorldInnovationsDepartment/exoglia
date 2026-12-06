// A throwaway vault holding the sample plan (fixtures/vault-plan), committed, for plan command tests.
import { cpSync } from "node:fs";
import { resolve } from "node:path";
import { makeVault, type TestVault, type VaultOptions } from "./vault.ts";

export const PLAN_FIXTURE = resolve(import.meta.dir, "..", "..", "..", "..", "fixtures", "vault-plan");

export function makePlanVault(opts: VaultOptions & { editor?: boolean } = {}): TestVault {
  const v = makeVault({ ...opts, notes: false });
  cpSync(PLAN_FIXTURE, v.root, { recursive: true });
  v.git(["add", "-A"]);
  v.git(["commit", "-q", "-m", "plan fixture"]);
  if (opts.editor !== false) v.git(["config", "--local", "exo.editNotes", "true"]);
  return v;
}

/** Lines that differ between HEAD and the working tree of a file, as `-old` / `+new`. */
export function changedLines(v: TestVault, rel: string): string[] {
  return v
    .git(["diff", "-U0", "--", rel])
    .split("\n")
    .filter((l) => /^[-+]/.test(l) && !/^(---|\+\+\+) [ab/]/.test(l) && !/^(---|\+\+\+) \/dev\/null/.test(l));
}
