#!/usr/bin/env node
// Publica en `courses` las actividades que encuentra el bot de cursos
// (/buscar-cursos) o las de un CSV con el formato del informe de cursos.
//
//   node scripts/course-bot/publish_courses.mjs <fichero.json|fichero.csv>          # ensayo
//   node scripts/course-bot/publish_courses.mjs <fichero.json|fichero.csv> --apply  # publica
//
// El ensayo ejecuta el mismo SQL en producción dentro de una transacción que se
// deshace (ROLLBACK): valida triggers y límites sin dejar nada. Con --apply se
// confirma (COMMIT).
//
// Una actividad se publica directamente si tiene título, una fecha futura
// (al menos a MIN_LEAD_DAYS días), organización, una URL válida y una
// especialidad principal del catálogo (o «TRANSVERSAL»). Si no, se descarta y
// queda el motivo en `course_bot_runs`. Entra con notify_scope = 'none': no
// manda notificaciones.

import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BOT_ORG_NAME,
  BOT_SOURCE,
  buildSpecialityResolver,
  dbQuery,
  fillCourseSql,
  fillableChanges,
  findDuplicate,
  fromReportCsvRow,
  insertCourseSql,
  normalizeItem,
  sqlText,
  todayMadrid,
  addDays,
  FILLABLE_COLUMNS,
} from "./lib.mjs";
import { parseCsv } from "./csv.mjs";

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const PROD_REF = "chgretwxywvaaruwovbb";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const inputPath = args.find((a) => !a.startsWith("--"));
if (!inputPath) {
  console.error("Uso: publish_courses.mjs <fichero.json|fichero.csv> [--apply]");
  process.exit(1);
}

const ref = readFileSync(join(APP_DIR, "supabase/.temp/project-ref"), "utf8").trim();
if (ref !== PROD_REF) {
  console.error(`El CLI de Supabase apunta a ${ref}, no a ${PROD_REF}. Abortado.`);
  process.exit(1);
}

// --- Entrada ----------------------------------------------------------------

const raw = readFileSync(inputPath, "utf8");
let origin;
let items;
let checkedSources = [];
if (inputPath.toLowerCase().endsWith(".csv")) {
  origin = "csv";
  items = parseCsv(raw).map(fromReportCsvRow);
} else {
  origin = "bot";
  const data = JSON.parse(raw);
  items = Array.isArray(data) ? data : data.courses || [];
  checkedSources = Array.isArray(data.checked_sources) ? data.checked_sources : [];
}

// --- Contexto de la base ----------------------------------------------------

const q = (sql) => dbQuery(sql, { cwd: APP_DIR });
const today = todayMadrid();
const catalog = q("select id, name from public.specialities");
const resolveSpeciality = buildSpecialityResolver(catalog);
const [org] = q(`select id from public.employer_org where name = ${sqlText(BOT_ORG_NAME)} limit 1`);
if (!org) throw new Error(`No existe la organización ${BOT_ORG_NAME}`);
const existing = q(`
  select id, title, event_dates, source, external_id, status, ${FILLABLE_COLUMNS.join(", ")}
  from public.courses
  where status <> 'archived'
    and event_dates[array_upper(event_dates, 1)] >= ${sqlText(addDays(today, -60))}::date
`);

// --- Clasificación ----------------------------------------------------------

const results = [];
const toInsert = [];
const toFill = [];
const seenIds = new Set();

for (const item of items) {
  const label = String(item.title ?? "").trim().slice(0, 140) || "(sin título)";
  const base = { ref: item.ref || null, title: label, source_id: item.source_id || null };

  if (item.action && item.action.toUpperCase() !== "CREAR") {
    results.push({ ...base, result: "rejected", reason: `acción ${item.action} no soportada` });
    continue;
  }

  const { course, warnings, error } = normalizeItem(item, { resolveSpeciality, today });
  if (error) {
    results.push({ ...base, result: "rejected", reason: error });
    continue;
  }
  if (seenIds.has(course.external_id)) {
    results.push({ ...base, result: "duplicate", reason: "repetida en este mismo fichero" });
    continue;
  }
  seenIds.add(course.external_id);

  const dup = findDuplicate(course, existing);
  if (dup?.kind === "same") {
    const changes = fillableChanges(course, dup.existing);
    if (Object.keys(changes).length) {
      toFill.push({ id: dup.existing.id, changes });
      results.push({ ...base, result: "updated", course_id: dup.existing.id, filled: Object.keys(changes), warnings });
    } else {
      results.push({ ...base, result: "duplicate", course_id: dup.existing.id, reason: "ya publicada por el bot" });
    }
    continue;
  }
  if (dup?.kind === "similar") {
    results.push({
      ...base,
      result: "duplicate",
      course_id: dup.existing.id,
      reason: `ya existe: «${dup.existing.title}»`,
    });
    continue;
  }
  if (dup?.kind === "date_change") {
    results.push({
      ...base,
      result: "rejected",
      course_id: dup.existing.id,
      reason: `posible cambio de fecha de «${dup.existing.title}» (${(dup.existing.event_dates || []).join(", ")}): revisar a mano`,
    });
    continue;
  }

  toInsert.push(course);
  results.push({ ...base, result: "published", external_id: course.external_id, dates: course.event_dates, warnings });
}

const count = (r) => results.filter((x) => x.result === r).length;
const summary = {
  published: count("published"),
  updated: count("updated"),
  duplicates: count("duplicate"),
  rejected: count("rejected"),
};

// --- SQL --------------------------------------------------------------------

const sourceUpdates = checkedSources
  .filter((s) => s && s.id && ["new_courses", "no_news", "failed"].includes(s.result))
  .map(
    (s) => `UPDATE public.course_sources SET last_checked_at = now(), last_result = ${sqlText(s.result)},
  last_note = ${sqlText(s.note ? String(s.note).slice(0, 1000) : null)}, updated_at = now()
  WHERE id = ${sqlText(s.id)};`
  );

const details = JSON.stringify(results);
const externalIds = toInsert.map((c) => sqlText(c.external_id)).join(",") || "NULL";
const sql = [
  "BEGIN;",
  ...toInsert.map((c) => insertCourseSql(c, org.id)),
  ...toFill.map((f) => fillCourseSql(f.id, f.changes)),
  ...sourceUpdates,
  `INSERT INTO public.course_bot_runs (origin, input_name, sources_checked, published, updated, duplicates, rejected, details)
VALUES (${sqlText(origin)}, ${sqlText(basename(inputPath))}, ${sourceUpdates.length}, ${summary.published}, ${summary.updated},
  ${summary.duplicates}, ${summary.rejected}, ${sqlText(details)}::jsonb);`,
  `SELECT
  (SELECT count(*) FROM public.courses WHERE source = '${BOT_SOURCE}' AND external_id IN (${externalIds}) AND status = 'published') AS published_now,
  (SELECT count(*) FROM public.notifications WHERE type = 'course_published' AND entity_id IN (
     SELECT id FROM public.courses WHERE source = '${BOT_SOURCE}' AND external_id IN (${externalIds}))) AS notifications;`,
  apply ? "COMMIT;" : "ROLLBACK;",
].join("\n\n");

const workDir = mkdtempSync(join(tmpdir(), "course-bot-"));
const sqlFile = join(workDir, "publish.sql");
writeFileSync(sqlFile, sql);

const [check] = dbQuery(null, { cwd: APP_DIR, file: sqlFile });

// --- Informe ----------------------------------------------------------------

const reportFile = inputPath.replace(/\.(json|csv)$/i, "") + `.report${apply ? "" : ".dry"}.json`;
writeFileSync(reportFile, JSON.stringify({ apply, today, summary, check, results }, null, 2));

const line = (r) => {
  const extra = r.reason ? ` — ${r.reason}` : r.dates ? ` — ${r.dates.join(", ")}` : "";
  return `  ${r.ref ? r.ref + " " : ""}${r.title}${extra}`;
};
console.log(`\n${apply ? "PUBLICADO" : "ENSAYO (nada se ha guardado)"} · ${origin} · ${basename(inputPath)} · hoy ${today}`);
console.log(
  `publicadas ${summary.published} · actualizadas ${summary.updated} · repetidas ${summary.duplicates} · descartadas ${summary.rejected}` +
    (sourceUpdates.length ? ` · fuentes revisadas ${sourceUpdates.length}` : "")
);
console.log(`comprobación en la base: ${check?.published_now ?? "?"} publicadas, ${check?.notifications ?? "?"} notificaciones`);
for (const [kind, title] of [
  ["published", "Publicadas"],
  ["updated", "Actualizadas (huecos rellenados)"],
  ["duplicate", "Repetidas"],
  ["rejected", "Descartadas"],
]) {
  const rows = results.filter((r) => r.result === kind);
  if (!rows.length) continue;
  console.log(`\n${title} (${rows.length}):`);
  rows.forEach((r) => console.log(line(r)));
}
const warned = results.filter((r) => r.warnings?.length);
if (warned.length) {
  console.log(`\nAvisos:`);
  warned.forEach((r) => console.log(`  ${r.ref ? r.ref + " " : ""}${r.title}: ${r.warnings.join("; ")}`));
}
console.log(`\nInforme: ${reportFile}`);

if (check && Number(check.notifications) > 0) {
  console.error("\n¡ATENCIÓN! Se habrían creado notificaciones. Revisar notify_scope.");
  process.exit(2);
}
