import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createContext } from "../src/context.ts";
import { eventFilePath, listMetricsFiles, registryFilePath, writerFiles } from "../src/files.ts";
import { cleanupTemps, git, tempDir, write } from "./helpers/repo.ts";

afterAll(cleanupTemps);

describe("listMetricsFiles", () => {
  test("classifies events, registry, notes and everything unexpected", () => {
    const v = realpathSync(tempDir("exo-files-"));
    const M = (p: string, c = "") => write(join(v, "Metrics", p), c);
    M("sport.boxing.md", "---\ntype: metric\n---\n");
    M("AGENTS.md", "rules\n");
    M("notes.txt", "not a note");
    M("sub/nested.md", "ignored: not top level");
    M("events/.gitkeep");
    M("events/2026-11/.gitkeep");
    M("events/2026-11/mac.jsonl", '{"a":1}\n');
    M("events/2026-11/relay.jsonl", '{"t":"press"}\n');
    M("events/2026-11/mac 2.jsonl", "{}\n"); // iCloud conflict copy
    M("events/2026-11/.mac.jsonl.icloud", ""); // placeholder
    M("events/2026-11/Bad_Name.jsonl", "{}\n"); // invalid writer id (not "Mac.jsonl": APFS is case-insensitive)
    M("events/2026-11/mac.json", "{}\n"); // wrong extension
    M("events/2026-11/deeper/x.jsonl", "{}\n");
    M("events/2026-13/mac.jsonl", "{}\n"); // not a month
    M("events/stray.jsonl", "{}\n");
    M("events/2026-12/import-wetware.jsonl", "{}\n");
    M("registry/.gitkeep");
    M("registry/mac.jsonl", '{"kind":"entity"}\n');
    M("registry/old.txt", "x");
    M("registry/mac 2.jsonl", "{}\n");
    mkdirSync(join(v, "Metrics/registry/dir.jsonl"));
    symlinkSync(join(v, "Metrics/registry/mac.jsonl"), join(v, "Metrics/registry/link.jsonl"));
    writeFileSync(join(v, "Metrics/events/2026-11/bad-utf8.jsonl"), Buffer.from([0x7b, 0xff, 0x7d, 0x0a]));

    const r = listMetricsFiles(v);
    expect(r.notes.map((f) => f.path)).toEqual(["Metrics/AGENTS.md", "Metrics/sport.boxing.md"]);
    expect(r.events.map((f) => [f.path, f.month, f.writer])).toEqual([
      ["Metrics/events/2026-11/bad-utf8.jsonl", "2026-11", "bad-utf8"],
      ["Metrics/events/2026-11/relay.jsonl", "2026-11", "relay"],
      ["Metrics/events/2026-11/mac.jsonl", "2026-11", "mac"],
      ["Metrics/events/2026-12/import-wetware.jsonl", "2026-12", "import-wetware"],
    ]);
    const relay = r.events.find((f) => f.writer === "relay")!;
    expect(relay.text).toBe('{"t":"press"}\n');
    expect(relay.utf8Valid).toBe(true);
    expect(relay.absPath).toBe(join(v, "Metrics/events/2026-11/relay.jsonl"));
    expect(r.events.find((f) => f.writer === "bad-utf8")!.utf8Valid).toBe(false);
    expect(r.registry.map((f) => [f.path, f.writer, f.text])).toEqual([["Metrics/registry/mac.jsonl", "mac", '{"kind":"entity"}\n']]);

    const unexpected = Object.fromEntries(r.unexpected.map((u) => [u.path, u.kind]));
    expect(unexpected).toEqual({
      "Metrics/events/2026-11/.mac.jsonl.icloud": "file",
      "Metrics/events/2026-11/Bad_Name.jsonl": "file",
      "Metrics/events/2026-11/deeper/": "directory",
      "Metrics/events/2026-11/deeper/x.jsonl": "file",
      "Metrics/events/2026-11/mac 2.jsonl": "file",
      "Metrics/events/2026-11/mac.json": "file",
      "Metrics/events/2026-13/": "directory",
      "Metrics/events/2026-13/mac.jsonl": "file",
      "Metrics/events/stray.jsonl": "file",
      "Metrics/registry/dir.jsonl/": "directory",
      "Metrics/registry/link.jsonl": "symlink",
      "Metrics/registry/mac 2.jsonl": "file",
      "Metrics/registry/old.txt": "file",
    });
    expect(r.unexpected.find((u) => u.path.endsWith("mac 2.jsonl"))!.reason).toContain("space");
    expect(r.unexpected.find((u) => u.path.endsWith(".icloud"))!.reason).toContain("placeholder");
  });

  test("a vault without Metrics/ yields empty lists", () => {
    const v = tempDir();
    expect(listMetricsFiles(v)).toEqual({ events: [], registry: [], notes: [], unexpected: [] });
  });
});

describe("writer file paths", () => {
  test("event file for the UTC month of now, registry file per writer", async () => {
    expect(eventFilePath("mac", new Date("2026-11-30T23:30:00-02:00"))).toBe("Metrics/events/2026-12/mac.jsonl");
    expect(registryFilePath("relay")).toBe("Metrics/registry/relay.jsonl");
    const d = realpathSync(tempDir());
    git(d, ["init", "-q"]);
    mkdirSync(join(d, "Metrics"));
    git(d, ["config", "--local", "exo.writer", "mac"]);
    const ctx = await createContext({ vault: d, env: { EXO_NOW: "2026-11-23T10:00:00.000Z" } });
    expect(await writerFiles(ctx)).toEqual({
      writer: "mac",
      events: "Metrics/events/2026-11/mac.jsonl",
      registry: "Metrics/registry/mac.jsonl",
    });
  });
});
