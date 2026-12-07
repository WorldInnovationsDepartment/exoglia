// Credentials for tracker sources (docs/plan.md "Tracker credentials"). Read from the environment, then
// from one file outside every repository, `~/.config/exo/credentials` (`KEY=value` lines). Names:
// `<SOURCE>_LINEAR_API_KEY` for a Linear source, `<SOURCE>_JIRA_API_KEY` and `<SOURCE>_JIRA_EMAIL`
// for a Jira source, `<SOURCE>_NOTION_TOKEN` for a Notion source, where <SOURCE> is the source id in
// capitals with `-` as `_`. A credential is never written to the vault, to a log or to output.

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import type { TrackerSource } from "@exoglia/core";
import { EnvironmentError } from "../errors.ts";
import { runGit } from "../git.ts";

export type SourceCredentials = { kind: "linear"; apiKey: string } | { kind: "jira"; email: string; token: string } | { kind: "notion"; token: string };

export function credentialsPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.EXO_CREDENTIALS ?? resolve(env.HOME ?? "~", ".config", "exo", "credentials");
}

function envPrefix(id: string): string {
  return id.toUpperCase().replace(/-/g, "_");
}

/** The setting names a source needs. */
export function settingNames(s: Pick<TrackerSource, "id" | "kind">): string[] {
  const p = envPrefix(s.id);
  switch (s.kind) {
    case "linear":
      return [`${p}_LINEAR_API_KEY`];
    case "jira":
      return [`${p}_JIRA_API_KEY`, `${p}_JIRA_EMAIL`];
    case "notion":
      return [`${p}_NOTION_TOKEN`];
    default:
      return unknownKind(s.kind);
  }
}

/** The settings read from the environment: every name a kind can need. */
const SETTING = /_(LINEAR_API_KEY|JIRA_API_KEY|JIRA_EMAIL|NOTION_TOKEN)$/;

/** Ends a switch over the tracker kinds: a kind added to core without a branch here fails typecheck. */
export function unknownKind(kind: never): never {
  throw new Error(`unknown tracker kind ${String(kind)}`);
}

function parseDotenv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2]!.trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out.set(m[1]!, v);
  }
  return out;
}

export class Credentials {
  private constructor(
    private readonly values: Map<string, string>,
    readonly file: string | null,
  ) {}

  /**
   * Loads the file after its checks: refused (EnvironmentError, nothing read) when other users can
   * read it, when it lies inside the vault, or inside any git repository. A missing file is fine.
   */
  static async load(vaultRoot: string, env: NodeJS.ProcessEnv = process.env): Promise<Credentials> {
    const values = new Map<string, string>();
    const file = credentialsPath(env);
    let used: string | null = null;
    if (existsSync(file)) {
      const abs = realpathSync(resolve(file));
      const root = realpathSync(resolve(vaultRoot));
      if (abs === root || abs.startsWith(root + sep))
        throw new EnvironmentError(`the credentials file ${abs} lies inside the vault; move it outside every repository (default ~/.config/exo/credentials). Nothing was read`, { code: "credentials-in-repo" });
      const inRepo = await runGit(dirname(abs), ["rev-parse", "--show-toplevel"]);
      if (inRepo.code === 0)
        throw new EnvironmentError(`the credentials file ${abs} lies inside the git repository ${inRepo.stdout.trim()}; move it outside every repository. Nothing was read`, { code: "credentials-in-repo" });
      const mode = statSync(abs).mode & 0o777;
      if ((mode & 0o077) !== 0)
        throw new EnvironmentError(`the credentials file ${abs} can be read by other users (mode ${mode.toString(8)}); run chmod 600 ${abs}. Nothing was read`, { code: "credentials-mode" });
      for (const [k, v] of parseDotenv(readFileSync(abs, "utf8"))) values.set(k, v);
      used = abs;
    }
    for (const [k, v] of Object.entries(env)) if (v !== undefined && SETTING.test(k)) values.set(k, v);
    return new Credentials(values, used);
  }

  /** For tests: credentials from a map. */
  static of(values: Record<string, string>): Credentials {
    return new Credentials(new Map(Object.entries(values)), null);
  }

  /** The source's credentials, or the names of the settings that are missing. */
  for(s: Pick<TrackerSource, "id" | "kind">): { ok: true; creds: SourceCredentials } | { ok: false; missing: string[] } {
    const names = settingNames(s);
    const missing = names.filter((n) => !(this.values.get(n) ?? "").trim());
    if (missing.length > 0) return { ok: false, missing };
    const v = (i: number) => this.values.get(names[i]!)!.trim();
    switch (s.kind) {
      case "linear":
        return { ok: true, creds: { kind: "linear", apiKey: v(0) } };
      case "jira":
        return { ok: true, creds: { kind: "jira", token: v(0), email: v(1) } };
      case "notion":
        return { ok: true, creds: { kind: "notion", token: v(0) } };
      default:
        return unknownKind(s.kind);
    }
  }

  /** Removes every credential value from a text (for error messages that quote a response). */
  redact(text: string): string {
    let s = text;
    for (const v of this.values.values()) if (v.length >= 6) s = s.split(v).join("[credential]");
    return s;
  }
}
