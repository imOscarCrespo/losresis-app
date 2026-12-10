#!/usr/bin/env node
// Las N fuentes activas que llevan más tiempo sin revisarse, en JSON, para el
// comando /buscar-cursos.
//
//   node scripts/course-bot/next_sources.mjs 20
//   node scripts/course-bot/next_sources.mjs --stats         # resumen de fuentes y últimas ejecuciones
//   node scripts/course-bot/next_sources.mjs --specialities  # nombres exactos del catálogo

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { dbQuery } from "./lib.mjs";

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const q = (sql) => dbQuery(sql, { cwd: APP_DIR });

if (process.argv.includes("--specialities")) {
  q("select name from public.specialities order by name").forEach((r) => console.log(r.name));
  process.exit(0);
}

if (process.argv.includes("--stats")) {
  console.log(
    JSON.stringify(
      {
        sources: q(`select is_active, last_result, count(*)::int n, min(last_checked_at) oldest
                    from public.course_sources group by 1, 2 order by 1 desc, 2`),
        last_runs: q(`select created_at, origin, input_name, sources_checked, published, updated, duplicates, rejected
                      from public.course_bot_runs order by created_at desc limit 5`),
      },
      null,
      2
    )
  );
  process.exit(0);
}

const n = Math.max(1, Math.min(100, Number(process.argv[2]) || 10));
const rows = q(`
  select cs.id, cs.name, cs.urls, sp.name as speciality, cs.region,
         cs.last_checked_at, cs.last_result, cs.last_note
  from public.course_sources cs
  left join public.specialities sp on sp.id = cs.speciality_id
  where cs.is_active
  order by cs.last_checked_at nulls first, cs.name
  limit ${n}
`);
console.log(JSON.stringify(rows, null, 2));
