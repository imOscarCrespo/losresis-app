// node --test scripts/course-bot/
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildSpecialityResolver,
  clean,
  findDuplicate,
  fillableChanges,
  normalizeItem,
  resolveDates,
  stripContacts,
  insertCourseSql,
  BOT_SOURCE,
} from "./lib.mjs";
import { parseCsv } from "./csv.mjs";

const TODAY = "2026-12-10";
const resolveSpeciality = buildSpecialityResolver([
  { id: "alergo", name: "ALERGOLOGIA" },
  { id: "pedia", name: "PEDIATRIA Y SUS AREAS ESPECIFICAS" },
  { id: "oftalmo", name: "OFTAMOLOGIA" },
]);
const ctx = { resolveSpeciality, today: TODAY };

const base = {
  title: "XXIX Reunión Anual",
  dates: ["2027-02-21", "2027-02-22"],
  organization: "Alergoaragón",
  registration_url: "https://example.org/inscripcion",
  main_speciality: "ALERGOLOGIA",
  modality: "Presencial",
  type: "Congreso",
};

test("«No informado» cuenta como vacío y el matiz entre paréntesis se conserva", () => {
  assert.equal(clean("No informado"), null);
  assert.equal(clean("  no publicada "), null);
  assert.equal(clean("No informado (mismo precio)"), "mismo precio");
});

test("quita correos y teléfonos de los textos libres", () => {
  assert.equal(
    stripContacts("Resúmenes a mtsobrevia@salud.aragon.es antes del 31/01/2027."),
    "Resúmenes a antes del 31/01/2027."
  );
  assert.equal(stripContacts("Llamar al +34 600 123 456 o escribir"), "Llamar al o escribir");
  assert.equal(stripContacts("Congreso 2027 en Vic"), "Congreso 2027 en Vic");
});

test("se publica una actividad completa, sin especialidad duplicada", () => {
  const { course, error } = normalizeItem(
    { ...base, related_specialities: ["PEDIATRIA Y SUS AREAS ESPECIFICAS", "ALERGOLOGIA"] },
    ctx
  );
  assert.equal(error, undefined);
  assert.deepEqual(course.event_dates, ["2027-02-21", "2027-02-22"]);
  assert.deepEqual(course.speciality_ids, ["alergo", "pedia"]);
  assert.equal(course.registration_url, "https://example.org/inscripcion");
});

test("motivos de descarte", () => {
  const cases = [
    [{ title: "No informado" }, /sin título/],
    [{ organization: null }, /sin organización/],
    [{ registration_url: "www.sin-protocolo.es", official_url: null }, /sin URL/],
    [{ main_speciality: "ENFERMEDADES INFECCIOSAS" }, /especialidad principal desconocida/],
    [{ main_speciality: "" }, /sin especialidad principal/],
    [{ dates: ["2026-12-11"] }, /menos de 2 días/],
    [{ dates: ["2027-02-30"] }, /formato no válido/],
    [{ dates: [] }, /sin fechas/],
  ];
  for (const [patch, reason] of cases) {
    const { error } = normalizeItem({ ...base, ...patch }, ctx);
    assert.match(error || "", reason, JSON.stringify(patch));
  }
});

test("transversal: sin especialidad; relacionadas desconocidas solo avisan", () => {
  const { course, warnings } = normalizeItem(
    { ...base, main_speciality: "TRANSVERSAL (investigación)", related_specialities: "RADIOFISICA HOSPITALARIA; Oftalmología" },
    ctx
  );
  assert.deepEqual(course.speciality_ids, ["oftalmo"]);
  assert.deepEqual(warnings, ["especialidad relacionada ignorada: RADIOFISICA HOSPITALARIA"]);
});

test("un periodo online se guarda con una sola fecha", () => {
  // Empezó en el pasado: la fecha es el fin.
  assert.deepEqual(resolveDates({ dates: ["2026-02-13", "2027-02-13"] }, TODAY).eventDates, ["2027-02-13"]);
  // Aún no ha empezado: la fecha es el inicio.
  assert.deepEqual(resolveDates({ dates: ["2027-02-08", "2027-04-07"] }, TODAY).eventDates, ["2027-02-08"]);
  // Ya acabó.
  assert.match(resolveDates({ dates: ["2026-01-01", "2026-12-01"] }, TODAY).error, /periodo acabó/);
  // Dos días seguidos no son un periodo.
  assert.deepEqual(resolveDates({ dates: ["2027-01-29", "2027-01-30"] }, TODAY).eventDates, ["2027-01-29", "2027-01-30"]);

  const { course } = normalizeItem({ ...base, dates: ["2026-12-01", "2027-11-30"], modality: "Online", type: "Curso online" }, ctx);
  assert.deepEqual(course.event_dates, ["2027-11-30"]);
  assert.match(course.more_info, /^Curso online\nDisponible hasta el 30\/11\/2027\./);
  assert.equal(course.venue_name, "Online");
});

test("precio y dirección sin repeticiones", () => {
  const { course } = normalizeItem(
    {
      ...base,
      price_general: "No informado",
      price_residents: "Residentes/trainees: 650 USD",
      venue_name: "JW Marriott Berlin",
      address: "JW Marriott Berlin, Berlín, Alemania",
    },
    ctx
  );
  assert.equal(course.price_text, "Residentes/trainees: 650 USD");
  assert.equal(course.venue_address, "Berlín, Alemania");
  assert.equal(normalizeItem({ ...base, free: "sí", price_general: "0 €" }, ctx).course.price_text, "Gratuito");
});

test("duplicados: mismo id del bot, título parecido con fecha cercana, cambio de fecha", () => {
  const { course } = normalizeItem(base, ctx);
  const same = { id: "1", source: BOT_SOURCE, external_id: course.external_id, title: "x", event_dates: [] };
  assert.equal(findDuplicate(course, [same]).kind, "same");

  const hospital = { id: "2", source: null, title: "XXIX Reunión anual (Alergoaragón)", event_dates: ["2027-02-22"] };
  assert.equal(findDuplicate(course, [hospital]).kind, "similar");

  const moved = { id: "3", source: BOT_SOURCE, external_id: "otro", title: "XXIX Reunión Anual", event_dates: ["2027-06-01"] };
  assert.equal(findDuplicate(course, [moved]).kind, "date_change");

  // Título corto contenido en uno largo, mismas fechas (ESSM 2027, 2026-12-10).
  const essm = normalizeItem({ ...base, title: "ESSM Congress 2027", dates: ["2027-02-04", "2027-02-05"] }, ctx).course;
  const essmLong = { id: "5", source: BOT_SOURCE, external_id: "x", title: "ESSM Congress 2027 – Congreso de la European Society for Sexual Medicine", event_dates: ["2027-02-04", "2027-02-05"] };
  assert.equal(findDuplicate(essm, [essmLong]).kind, "similar");
  // Dos palabras comunes no bastan aunque coincida la fecha.
  const short = normalizeItem({ ...base, title: "Curso 2027", dates: ["2027-02-04"] }, ctx).course;
  assert.equal(findDuplicate(short, [essmLong]), null);

  const other = { id: "4", source: null, title: "Curso de ecografía", event_dates: ["2027-02-21"] };
  assert.equal(findDuplicate(course, [other]), null);
});

test("en un curso del bot que ya existe solo se rellenan huecos", () => {
  const { course } = normalizeItem({ ...base, duration: "2 días", description: "Nuevo texto" }, ctx);
  const changes = fillableChanges(course, { teaching_hours: null, objectives: "Editado a mano", more_info: "Editado a mano" });
  assert.deepEqual(changes, { teaching_hours: "2 días" });
});

test("el INSERT publica sin notificar y escapa comillas", () => {
  const { course } = normalizeItem({ ...base, title: "Curs d'Arrítmies" }, ctx);
  const sql = insertCourseSql(course, "org-1");
  assert.match(sql, /'Curs d''Arrítmies'/);
  assert.match(sql, /'published', 'none', 'external', 'course_bot'/);
  assert.doesNotMatch(sql, /speciality_id,/);
});

test("CSV con comas, comillas y saltos de línea dentro de campos", () => {
  const rows = parseCsv('﻿a,b\n"x, ""y""","línea 1\nlínea 2"\n');
  assert.deepEqual(rows, [{ a: 'x, "y"', b: "línea 1\nlínea 2" }]);
  assert.throws(() => parseCsv("a,b\n1,2,3\n"), /columnas/);
});
