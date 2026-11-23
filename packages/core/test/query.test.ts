import { describe, expect, test } from "bun:test";
import { runQuery, validateQuery } from "../src/index.ts";
import { dbWith, ev } from "./helpers/views-fixtures.ts";

const ok = (sql: string) => {
  const r = validateQuery(sql);
  expect(r.ok).toBe(true);
  return r.ok ? r.value : "";
};
const bad = (sql: string, re: RegExp) => {
  const r = validateQuery(sql);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.problems[0]!.message).toMatch(re);
};

describe("validator accepts", () => {
  test("plain select, with trailing semicolon, leading comments and whitespace", () => {
    expect(ok("select 1")).toBe("select 1");
    expect(ok("  \n select 1 ;  ")).toBe("select 1");
    expect(ok("-- hello\n/* block */ select 1; -- tail")).toBe("select 1");
    expect(ok("SELECT 1")).toBe("SELECT 1");
  });
  test("with ... select", () => {
    ok("with x as (select 1 as a) select a from x");
    ok("WITH RECURSIVE c(n) AS (select 1 union all select n+1 from c where n < 5) select n from c");
  });
  test("keywords inside strings, quoted identifiers and comments", () => {
    ok("select 'please delete this' as note");
    ok("select 'it''s; a drop table' as note");
    ok('select 1 as "update"');
    ok("select 1 as `insert`");
    ok("select 1 as [drop]");
    ok("select 1 /* delete from x; */");
    ok("select 1 -- drop table x");
    ok("select 'a' as \"semi;colon\"");
    ok("select ';' as s");
  });
  test("replace() as a function", () => {
    ok("select replace(metric, '.', '_') from events");
    ok("select REPLACE (metric, '.', '_') from events");
    ok("select replace /* c */ (metric, 'a', 'b') from events");
  });
  test("named parameters and JSON operators", () => {
    ok("select * from events where date >= :from and date <= @to and metric = $m");
    ok("select attrs->>'$.kg' from events");
    ok("select :update as x");
  });
});

describe("validator rejects", () => {
  for (const kw of [
    "INSERT", "UPDATE", "DELETE", "DROP", "CREATE", "ALTER", "ATTACH", "DETACH", "PRAGMA", "VACUUM",
    "REINDEX", "ANALYZE", "BEGIN", "COMMIT", "ROLLBACK", "SAVEPOINT", "RELEASE",
  ]) {
    test(`${kw} as first keyword`, () => {
      bad(`${kw.toLowerCase()} x`, /not allowed|only SELECT/);
    });
    test(`${kw} after a CTE or inside select`, () => {
      bad(`with x as (select 1) ${kw.toLowerCase()} from _events`, new RegExp(kw));
      bad(`select 1 ${kw}`, new RegExp(kw));
    });
  }
  test("REPLACE INTO", () => {
    bad("replace into _events values (1)", /only SELECT/);
    bad("with x as (select 1) replace into _events select * from x", /REPLACE/);
  });
  test("CTE followed by a write", () => {
    bad("with x as (select 1) delete from _events", /DELETE/);
    bad("with x as (select 1) insert into _events select * from x", /INSERT/);
  });
  test("empty input", () => {
    bad("", /empty/);
    bad("   \n\t", /empty/);
    bad("-- only a comment", /empty/);
    bad(";", /empty/);
  });
  test("multiple statements", () => {
    bad("select 1; select 2", /second statement|only one/);
    bad("select 1;;", /only one/);
    bad("select 1; drop table _events", /only one/);
  });
  test("comments do not hide a second statement", () => {
    bad("select 1 /* x */; /* y */ delete from _events", /only one/);
    bad("select 1; -- c\n delete from _events", /only one/);
    bad("select 1 /* ; */ ; select 2", /only one/);
  });
  test("a quote cannot swallow a real statement", () => {
    bad("select 'a'; delete from _events; select 'b'", /only one/);
  });
  test("not a select", () => {
    bad("explain select 1", /only SELECT/);
    bad("values (1)", /only SELECT/);
    bad("(select 1)", /only SELECT/);
  });
  test("unterminated tokens", () => {
    bad("select 'abc", /unterminated/);
    bad("select /* abc", /unterminated/);
    bad('select "abc', /unterminated/);
  });
  test("error messages name the refused keyword", () => {
    bad("select 1 where 1 in (select 1); pragma query_only = off", /only one/);
    bad("with x as (select 1) select * from x where attach", /ATTACH/);
  });
});

describe("runQuery", () => {
  test("columns and rows", async () => {
    const db = await dbWith({ events: [ev("2026-11-23", "m", 2), ev("2026-11-24", "m", 3)] });
    const r = runQuery(db, "select date, value from events order by date");
    expect(r).toEqual({
      ok: true,
      value: { columns: ["date", "value"], rows: [["2026-11-23", 2], ["2026-11-24", 3]], truncated: false },
    });
  });

  test("row limit and truncated", async () => {
    const db = await dbWith({ events: Array.from({ length: 5 }, (_, i) => ev(`2026-11-0${i + 1}`, "m", i)) });
    const cut = runQuery(db, "select value from events order by value", { limit: 3 });
    expect(cut.ok && cut.value.rows).toEqual([[0], [1], [2]]);
    expect(cut.ok && cut.value.truncated).toBe(true);
    const exact = runQuery(db, "select value from events", { limit: 5 });
    expect(exact.ok && exact.value.truncated).toBe(false);
    expect(exact.ok && exact.value.rows).toHaveLength(5);
    const bigger = runQuery(db, "select value from events", { limit: 50 });
    expect(bigger.ok && bigger.value.truncated).toBe(false);
  });

  test("default limit is 1000", async () => {
    const db = await dbWith({});
    const r = runQuery(db, "with recursive c(n) as (select 1 union all select n+1 from c where n < 1500) select n from c");
    expect(r.ok && r.value.rows.length).toBe(1000);
    expect(r.ok && r.value.truncated).toBe(true);
  });

  test("bad limit is a problem", async () => {
    const db = await dbWith({});
    const r = runQuery(db, "select 1", { limit: 0 });
    expect(r.ok).toBe(false);
  });

  test("named parameters", async () => {
    const db = await dbWith({
      events: [ev("2026-11-22", "m", 1), ev("2026-11-23", "m", 2), ev("2026-11-30", "m", 4)],
    });
    const r = runQuery(db, "select sum(value) from events where date >= :from and date <= :to", {
      params: { from: "2026-11-23", ":to": "2026-11-29" },
    });
    expect(r.ok && r.value.rows).toEqual([[2]]);
  });

  test("a parameter value is never spliced into SQL", async () => {
    const db = await dbWith({ events: [ev("2026-11-23", "m", 2)] });
    const r = runQuery(db, "select count(*) from events where metric = :m", { params: { m: "x'; drop table _events; --" } });
    expect(r.ok && r.value.rows).toEqual([[0]]);
    expect(runQuery(db, "select count(*) from events").ok).toBe(true);
  });

  test("a syntax error comes back as a problem carrying SQLite's message", async () => {
    const db = await dbWith({});
    const r = runQuery(db, "select from where");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.problems[0]!.code).toBe("sql-error");
      expect(r.problems[0]!.message).toMatch(/syntax error/);
    }
    const r2 = runQuery(db, "select * from nope");
    expect(!r2.ok && r2.problems[0]!.message).toMatch(/no such table/);
  });

  test("validation problems are returned, not thrown", async () => {
    const db = await dbWith({});
    const r = runQuery(db, "delete from _events");
    expect(r.ok).toBe(false);
  });
});

describe("engine-level protection (validator bypassed)", () => {
  test("insert into a base table fails", async () => {
    const db = await dbWith({ events: [ev("2026-11-23", "m", 1)] });
    expect(() => db.exec("insert into _events (id, ts, recorded_at, tz, date, metric, attrs, src) values ('x','t','t','UTC','d','m','{}','s')")).toThrow(/readonly|read-only/i);
    expect(() => db.exec("delete from _events")).toThrow(/readonly|read-only/i);
    expect(() => db.exec("create table t (a)")).toThrow(/readonly|read-only/i);
    expect(db.exec("select count(*) from _events")[0]!.values).toEqual([[1]]);
  });
});
