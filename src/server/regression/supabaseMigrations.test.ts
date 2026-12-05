import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "supabase/migrations");
const FUNCTIONS_DIR = path.resolve(process.cwd(), "supabase/functions");
const CONFIG_PATH = path.resolve(process.cwd(), "supabase/config.toml");

function stripSqlComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
}

describe("Supabase Preview / Migrations Chronological Integrity", () => {
  const migrationFiles = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  it("loads all chronological migration files", () => {
    expect(migrationFiles.length).toBeGreaterThanOrEqual(41);
  });

  it("executes DDL chronologically with valid table, column, FK, trigger, policy, and realtime references", () => {
    const tables = new Map<string, Set<string>>();
    // Storage schema table provided by Supabase
    tables.set("objects", new Set(["id", "bucket_id", "name", "owner", "created_at", "updated_at"]));
    const functions = new Set<string>();
    const realtimeTables = new Set<string>();
    const errors: string[] = [];

    for (const file of migrationFiles) {
      const raw = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      const sql = stripSqlComments(raw);

      // 1. Track CREATE FUNCTION
      const fnRe = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?([a-zA-Z0-9_]+)\s*\(/gi;
      let m: RegExpExecArray | null;
      while ((m = fnRe.exec(sql)) !== null) {
        functions.add(m[1].toLowerCase());
      }

      // 2. Check EXECUTE FUNCTION references
      const trgExecRe = /EXECUTE\s+(?:FUNCTION|PROCEDURE)\s+(?:public\.)?([a-zA-Z0-9_]+)\s*\(/gi;
      while ((m = trgExecRe.exec(sql)) !== null) {
        const fn = m[1].toLowerCase();
        if (!functions.has(fn)) {
          errors.push(`${file}: trigger references undefined function ${fn}`);
        }
      }

      // 3. Process statements in order inside this migration file so ADD COLUMN before CREATE INDEX is respected
      const ctRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-zA-Z0-9_]+)\s*\(([\s\S]*?)\n\)\s*;/gi;
      const events: Array<{ idx: number; kind: string; match: RegExpExecArray }> = [];

      while ((m = ctRe.exec(sql)) !== null) events.push({ idx: m.index, kind: "ct", match: m });
      const atRe = /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:public\.)?([a-zA-Z0-9_]+)\s+([^;]+);/gi;
      while ((m = atRe.exec(sql)) !== null) events.push({ idx: m.index, kind: "at", match: m });
      const idxRe = /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_]+)\s+ON\s+(?:public\.)?([a-zA-Z0-9_]+)\s*\(((?:[^()]|\([^)]*\))+)\)/gi;
      while ((m = idxRe.exec(sql)) !== null) events.push({ idx: m.index, kind: "idx", match: m });
      const polRe = /CREATE\s+POLICY\s+"([^"]+)"\s+ON\s+(?:public\.|storage\.)?([a-zA-Z0-9_]+)([\s\S]*?);/gi;
      while ((m = polRe.exec(sql)) !== null) events.push({ idx: m.index, kind: "pol", match: m });

      events.sort((a, b) => a.idx - b.idx);

      for (const ev of events) {
        if (ev.kind === "ct") {
          const t = ev.match[1].toLowerCase();
          const ifNotExists = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS/i.test(ev.match[0]);
          const body = ev.match[2];
          const cols = new Set<string>();
          for (const line of body.split("\n")) {
            const trimmed = line.trim();
            if (!trimmed || /^(CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY)/i.test(trimmed)) continue;
            const colMatch = trimmed.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s+/);
            if (colMatch) cols.add(colMatch[1].toLowerCase());
          }
          if (!tables.has(t)) {
            tables.set(t, cols);
          } else if (!ifNotExists) {
            errors.push(`${file}: duplicate CREATE TABLE without IF NOT EXISTS for ${t}`);
          }
          const refRe = /REFERENCES\s+public\.([a-zA-Z0-9_]+)/gi;
          let rm: RegExpExecArray | null;
          while ((rm = refRe.exec(body)) !== null) {
            if (!tables.has(rm[1].toLowerCase())) {
              errors.push(`${file}: FK on ${t} references missing table ${rm[1]}`);
            }
          }
        } else if (ev.kind === "at") {
          const t = ev.match[1].toLowerCase();
          const clause = ev.match[2];
          if (!tables.has(t)) continue;
          const addRe = /ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z_][a-zA-Z0-9_]*)/gi;
          let am: RegExpExecArray | null;
          while ((am = addRe.exec(clause)) !== null) {
            tables.get(t)!.add(am[1].toLowerCase());
          }
          const dropRe = /DROP\s+COLUMN\s+(?:IF\s+EXISTS\s+)?([a-zA-Z_][a-zA-Z0-9_]*)/gi;
          let dm: RegExpExecArray | null;
          while ((dm = dropRe.exec(clause)) !== null) {
            tables.get(t)!.delete(dm[1].toLowerCase());
          }
        } else if (ev.kind === "idx") {
          const t = ev.match[2].toLowerCase();
          const colsExpr = ev.match[3];
          const tCols = tables.get(t);
          if (!tCols) {
            errors.push(`${file}: CREATE INDEX on missing table ${t}`);
            continue;
          }
          for (const rawPart of colsExpr.split(",")) {
            const fnMatch = rawPart.trim().match(/^[a-zA-Z_]+\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\)/);
            const clean = fnMatch
              ? fnMatch[1].toLowerCase()
              : rawPart.trim().split(/\s+/)[0].toLowerCase();
            if (clean && !tCols.has(clean)) {
              errors.push(`${file}: CREATE INDEX ${ev.match[1]} references missing column ${t}.${clean}`);
            }
          }
        } else if (ev.kind === "pol") {
          const polBody = ev.match[3];
          // Look at surrounding block to see if guarded by to_regclass(...)
          const prefixSlice = sql.slice(Math.max(0, ev.idx - 250), ev.idx);
          const guardedByRegclass = /to_regclass\s*\(/i.test(prefixSlice);
          const refRe = /(?:FROM|JOIN)\s+public\.([a-zA-Z0-9_]+)/gi;
          let rm: RegExpExecArray | null;
          while ((rm = refRe.exec(polBody)) !== null) {
            const refTable = rm[1].toLowerCase();
            if (!tables.has(refTable) && !guardedByRegclass) {
              errors.push(`${file}: policy "${ev.match[1]}" references non-existent table ${refTable}`);
            }
          }
        }
      }

      // 4. Realtime publication checks
      const pubAddRe = /ALTER\s+PUBLICATION\s+supabase_realtime\s+ADD\s+TABLE\s+(?:public\.)?([a-zA-Z0-9_]+)/gi;
      while ((m = pubAddRe.exec(sql)) !== null) {
        const t = m[1].toLowerCase();
        if (realtimeTables.has(t) && !/EXCEPTION\s+WHEN\s+duplicate_object/i.test(sql)) {
          errors.push(`${file}: unguarded duplicate supabase_realtime ADD TABLE ${t}`);
        }
        realtimeTables.add(t);
      }
      const pubDropRe = /ALTER\s+PUBLICATION\s+supabase_realtime\s+DROP\s+TABLE\s+(?:public\.)?([a-zA-Z0-9_]+)/gi;
      while ((m = pubDropRe.exec(sql)) !== null) {
        const t = m[1].toLowerCase();
        if (!realtimeTables.has(t)) {
          errors.push(`${file}: supabase_realtime DROP TABLE on non-member ${t}`);
        }
        realtimeTables.delete(t);
      }
    }

    expect(errors).toEqual([]);
  });

  it("has valid edge function entrypoints for functions configured in supabase/config.toml", () => {
    const config = fs.readFileSync(CONFIG_PATH, "utf8");
    const fnMatches = [...config.matchAll(/\[functions\.([a-zA-Z0-9_-]+)\]/g)].map((m) => m[1]);
    expect(fnMatches.length).toBeGreaterThan(0);
    for (const slug of fnMatches) {
      const entry = path.join(FUNCTIONS_DIR, slug, "index.ts");
      expect(fs.existsSync(entry)).toBe(true);
    }
  });
});
