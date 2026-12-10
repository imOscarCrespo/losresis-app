// Bot de cursos y congresos: normaliza, valida y deduplica actividades antes de
// publicarlas en `courses`. Lo usan publish_courses.mjs (bot y CSV) y sus tests.
// Sin dependencias: solo Node.

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

export const BOT_SOURCE = "course_bot";
export const BOT_ORG_NAME = "losresis_app";
// Una actividad que empieza en menos de estos días no se publica: no da tiempo
// a que nadie se inscriba.
export const MIN_LEAD_DAYS = 2;

// ---------------------------------------------------------------------------
// Texto

const EMPTY_VALUES = new Set([
  "",
  "no informado",
  "no informada",
  "no consta",
  "no publicado",
  "no publicada",
  "n/d",
  "nd",
  "null",
  "undefined",
  "-",
  "desconocido",
  "sin id (no publicada)",
]);

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// Teléfonos de 9+ cifras con espacios/puntos opcionales (+34 600 000 000).
const PHONE_RE = /(?:\+\d{2}\s?)?(?:\d[\s.-]?){8,}\d/g;

/** Texto limpio o null. «No informado» y similares cuentan como vacío. */
export const clean = (value) => {
  if (value == null) return null;
  let text = String(value).replace(/\s+/g, " ").trim();
  // «No informado (mismo precio)» → «mismo precio».
  const qualified = text.match(/^no (?:informad[oa]|consta)\s*[(:.,;-]\s*(.+?)\)?\.?$/i);
  if (qualified) text = qualified[1].trim();
  if (EMPTY_VALUES.has(text.toLowerCase())) return null;
  return text;
};

/** Quita correos y teléfonos de un texto libre (pueden ser de personas). */
export const stripContacts = (text) => {
  if (!text) return text;
  const out = text
    .replace(EMAIL_RE, "")
    .replace(PHONE_RE, (m) => (/[a-z]/i.test(m) ? m : ""))
    .replace(/\s+([,.;:)])/g, "$1")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return out || null;
};

/** Texto libre listo para publicar: limpio, sin contactos y con tope de longitud. */
export const publicText = (value, max = 2000) => {
  const text = stripContacts(clean(value));
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};

const stripAccents = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Clave para comparar nombres: sin acentos, mayúsculas, espacios simples. */
export const nameKey = (s) =>
  stripAccents(String(s || ""))
    .toUpperCase()
    .replace(/[^A-Z0-9(), -]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Clave para comparar títulos: sin acentos, sin puntuación, minúsculas. */
export const titleKey = (s) =>
  stripAccents(String(s || ""))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const STOP = new Set(["de", "la", "el", "en", "y", "del", "los", "las", "para", "con", "a", "the", "of", "and", "on", "in", "for", "i", "d", "l"]);

const titleWords = (s) => new Set(titleKey(s).split(" ").filter((w) => w && !STOP.has(w)));

const overlap = (a, b) => {
  const ta = titleWords(a);
  const tb = titleWords(b);
  let inter = 0;
  for (const w of ta) if (tb.has(w)) inter++;
  return { ta: ta.size, tb: tb.size, inter };
};

/** Parecido entre títulos (0–1): Jaccard de palabras con contenido. */
export const titleSimilarity = (a, b) => {
  const { ta, tb, inter } = overlap(a, b);
  if (!ta || !tb) return 0;
  return inter / (ta + tb - inter);
};

/**
 * Cuánto del título más corto está en el otro (0–1). «ESSM Congress 2027» está
 * entero en «ESSM Congress 2027 – Congreso de la European Society…». Con menos
 * de 3 palabras no cuenta: «Curso 2027» estaría en cualquier título.
 */
export const titleContainment = (a, b) => {
  const { ta, tb, inter } = overlap(a, b);
  const shorter = Math.min(ta, tb);
  return shorter < 3 ? 0 : inter / shorter;
};

// ---------------------------------------------------------------------------
// URLs y fechas

export const validUrl = (value) => {
  const text = clean(value);
  if (!text || /\s/.test(text)) return null;
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
};

export const isoDate = (value) => {
  const text = clean(value);
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const d = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== text ? null : text;
};

export const addDays = (iso, days) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const daysBetween = (a, b) =>
  Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);

export const esDate = (iso) => {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
};

/** Hoy en Madrid, YYYY-MM-DD. */
export const todayMadrid = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());

// ---------------------------------------------------------------------------
// Especialidades

// Nombres que llegan con otra grafía que la del catálogo.
const SPECIALITY_ALIASES = {
  OFTALMOLOGIA: "OFTAMOLOGIA",
  "BIOQUIMICA CLINICA": "BIOQUIMICA CLINICA",
  "MEDICINA FAMILIAR": "MEDICINA FAMILIAR Y COMUNITARIA",
  PEDIATRIA: "PEDIATRIA Y SUS AREAS ESPECIFICAS",
  MATRONA: "ENFERMERIA OBSTETRICO-GINECOLOGICA (MATRONA)",
};

export const isTransversal = (name) => nameKey(name).startsWith("TRANSVERSAL");

/**
 * Traduce nombres de especialidad al catálogo.
 * @param {{id:string,name:string}[]} catalog
 */
export const buildSpecialityResolver = (catalog) => {
  const byKey = new Map(catalog.map((s) => [nameKey(s.name), s.id]));
  return (name) => {
    const key = nameKey(name);
    if (!key) return null;
    return byKey.get(key) || byKey.get(SPECIALITY_ALIASES[key] || "") || null;
  };
};

// ---------------------------------------------------------------------------
// Modelo de entrada
//
// El bot escribe JSON con estos campos (los mismos que el CSV del informe):
//   title, dates[], is_period, duration, organization, directors, venue_name,
//   address, city, region, country, main_speciality, related_specialities[],
//   seats, price_general, price_residents, free, registration_url,
//   official_url, program_url, description, type, modality,
//   registration_status, registration_deadline, abstracts_deadline,
//   accreditation, audience, grants, residents_specific, course_code, source_id

const splitList = (value) =>
  (Array.isArray(value) ? value : String(value ?? "").split(/[;|]/))
    .map((s) => clean(s))
    .filter(Boolean);

const yesNo = (value) => {
  if (value === true || value === false) return value;
  const text = (clean(value) || "").toLowerCase();
  if (["sí", "si", "yes", "true"].includes(text)) return true;
  if (["no", "false"].includes(text)) return false;
  return null;
};

/** Fila del CSV del informe (cabeceras en español) → modelo de entrada. */
export const fromReportCsvRow = (row) => {
  const dates = splitList(row["Fechas del Evento"]);
  return {
    ref: clean(row["Referencia"]),
    action: clean(row["Acción"]),
    title: row["Título del Curso"],
    dates,
    is_period: null, // se deduce de las fechas
    duration: row["Duración"],
    organization: row["Organización"],
    directors: row["Directores del Curso"],
    venue_name: row["Lugar del Evento"],
    address: row["Dirección del Evento"],
    city: row["Ciudad"],
    region: row["Comunidad autónoma"],
    country: row["País"],
    main_speciality: row["Especialidad"],
    related_specialities: splitList(row["Especialidades relacionadas"]),
    seats: row["Plazas Disponibles"],
    price_general: row["Precio general"],
    price_residents: row["Precio residentes"],
    free: row["Gratuito"],
    registration_url: row["URL de Inscripción"],
    official_url: row["Web oficial"],
    program_url: row["URL programa"],
    description: row["Objetivos del Curso"],
    type: row["Tipo"],
    modality: row["Modalidad"],
    registration_status: row["Estado de inscripción"],
    registration_deadline: row["Fecha límite de inscripción"],
    abstracts_deadline: row["Fecha límite de comunicaciones"],
    accreditation: row["Acreditación"],
    audience: row["Destinatarios"],
    grants: row["Becas o ayudas"],
    residents_specific: row["Específica para residentes"],
    course_code: row["Código del Curso"],
    source_id: null,
  };
};

// ---------------------------------------------------------------------------
// Normalización → fila de `courses`

const REGISTRATION_STATUS = {
  abierta: "abierta",
  "próxima apertura": "próxima apertura",
  "proxima apertura": "próxima apertura",
  cerrada: "cerrada",
  "no confirmada": null,
};

const collapseParts = (text) => {
  if (!text) return null;
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  const seen = new Set();
  const out = parts.filter((p) => {
    const k = p.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return out.join(", ") || null;
};

const buildPrice = (item) => {
  if (yesNo(item.free) === true) return "Gratuito";
  const general = publicText(item.price_general, 300);
  const residents = publicText(item.price_residents, 300);
  const res = residents && /^residentes?\b/i.test(residents) ? residents : residents && `Residentes: ${residents}`;
  if (general && res) return `General: ${general} · ${res}`;
  if (general) return general;
  if (res) return res;
  return null;
};

/**
 * Fechas de publicación. Un periodo (curso online con acceso de X a Y) se
 * guarda como una sola fecha: el inicio si aún no ha llegado, si no el fin.
 */
export const resolveDates = (item, today) => {
  const raw = [...new Set(splitList(item.dates).map(isoDate))];
  if (raw.some((d) => d == null)) return { error: "fecha con formato no válido" };
  const dates = raw.sort();
  if (!dates.length) return { error: "sin fechas" };

  const minDay = addDays(today, MIN_LEAD_DAYS);
  // Dos fechas separadas por más de una semana no son dos días de evento,
  // son el inicio y el fin de un periodo.
  const isPeriod =
    item.is_period === true ||
    (item.is_period !== false && dates.length === 2 && daysBetween(dates[0], dates[1]) > 7);

  if (isPeriod) {
    const [start, end] = [dates[0], dates[dates.length - 1]];
    if (end < minDay) return { error: `el periodo acabó o acaba ya (${end})` };
    const pick = start >= minDay ? start : end;
    return {
      eventDates: [pick],
      period: { start, end },
      firstDate: start,
    };
  }

  if (dates[0] < minDay) {
    return { error: `empieza en el pasado o en menos de ${MIN_LEAD_DAYS} días (${dates[0]})` };
  }
  if (dates.length > 31) return { error: "más de 31 días de evento: revisar si es un periodo" };
  return { eventDates: dates, period: null, firstDate: dates[0] };
};

export const externalIdFor = (title, firstDate) =>
  createHash("sha256").update(`${titleKey(title)}|${firstDate}`).digest("hex").slice(0, 32);

/**
 * Valida y normaliza una actividad. Devuelve { course, warnings } si se puede
 * publicar, o { error } con el motivo si no.
 */
export const normalizeItem = (item, { resolveSpeciality, today }) => {
  const warnings = [];
  const title = publicText(item.title, 250);
  if (!title) return { error: "sin título" };

  const dates = resolveDates(item, today);
  if (dates.error) return { error: dates.error };

  const organization = publicText(item.organization, 300);
  if (!organization) return { error: "sin organización" };

  const registrationUrl = validUrl(item.registration_url);
  const officialUrl = validUrl(item.official_url);
  const programUrl = validUrl(item.program_url);
  const mainUrl = registrationUrl || officialUrl;
  if (!mainUrl) return { error: "sin URL válida de inscripción ni web oficial" };

  // Especialidades: la principal tiene que existir (o ser transversal).
  const specialityIds = [];
  const main = clean(item.main_speciality);
  if (!main) return { error: "sin especialidad principal" };
  if (!isTransversal(main)) {
    const id = resolveSpeciality(main);
    if (!id) return { error: `especialidad principal desconocida: ${main}` };
    specialityIds.push(id);
  }
  for (const name of splitList(item.related_specialities)) {
    if (isTransversal(name)) continue;
    const id = resolveSpeciality(name);
    if (!id) warnings.push(`especialidad relacionada ignorada: ${name}`);
    else if (!specialityIds.includes(id)) specialityIds.push(id);
  }

  const seatsText = clean(item.seats);
  const seats = seatsText && /^\d+$/.test(seatsText) ? Number(seatsText) : null;
  if (seatsText && seats == null) warnings.push(`plazas no numéricas ignoradas: ${seatsText}`);

  const modality = clean(item.modality);
  const type = clean(item.type);
  const isOnline = /online/i.test(modality || "") && !/h[ií]brid/i.test(modality || "");

  let venueName = publicText(item.venue_name, 300);
  if (venueName && /^online$/i.test(venueName)) venueName = isOnline ? "Online" : null;
  if (!venueName && isOnline) venueName = "Online";

  let address = collapseParts(publicText(item.address, 400));
  if (!address) {
    address = collapseParts(
      [clean(item.city), clean(item.region), clean(item.country)]
        .filter((p) => p && !/^online$/i.test(p))
        .join(", ")
    );
  }
  if (address && venueName) {
    // La dirección no repite la sede: «JW Marriott Berlin, Berlín» → «Berlín».
    if (address.toLowerCase() === venueName.toLowerCase()) address = null;
    else if (address.toLowerCase().startsWith(`${venueName.toLowerCase()},`)) {
      address = address.slice(venueName.length + 1).trim() || null;
    }
  }
  if (isOnline && address && /^online(, )?/i.test(address)) {
    address = collapseParts(address.replace(/^online,?\s*/i, "")) || null;
  }

  // «Más información»: lo que no tiene columna propia en `courses`.
  const info = [];
  const kind = [type, modality && type?.toLowerCase().includes(modality.toLowerCase()) ? null : modality]
    .filter(Boolean)
    .join(" · ");
  if (kind) info.push(kind);
  if (dates.period) {
    info.push(
      dates.period.start >= today
        ? `Disponible del ${esDate(dates.period.start)} al ${esDate(dates.period.end)}.`
        : `Disponible hasta el ${esDate(dates.period.end)}.`
    );
  }
  const status = REGISTRATION_STATUS[(clean(item.registration_status) || "").toLowerCase()];
  if (status) info.push(`Inscripción: ${status}.`);
  const regDeadline = isoDate(item.registration_deadline);
  if (regDeadline) info.push(`Fecha límite de inscripción: ${esDate(regDeadline)}.`);
  const absDeadline = isoDate(item.abstracts_deadline);
  if (absDeadline) info.push(`Fecha límite de comunicaciones: ${esDate(absDeadline)}.`);
  const accreditation = publicText(item.accreditation, 400);
  if (accreditation) info.push(`Acreditación: ${accreditation}`);
  const audience = publicText(item.audience, 400);
  if (audience) info.push(`Dirigido a: ${audience}`);
  const grants = publicText(item.grants, 400);
  if (grants) info.push(`Becas o ayudas: ${grants}`);
  if (yesNo(item.residents_specific) === true) info.push("Actividad específica para residentes.");
  if (officialUrl && officialUrl !== mainUrl) info.push(`Web oficial: ${officialUrl}`);
  if (programUrl && programUrl !== mainUrl && programUrl !== officialUrl) {
    info.push(`Programa: ${programUrl}`);
  }

  const course = {
    title,
    event_dates: dates.eventDates,
    teaching_hours: publicText(item.duration, 200),
    price_text: buildPrice(item),
    course_directors: publicText(item.directors, 400),
    organization,
    venue_name: venueName,
    venue_address: address,
    seats_available: seats,
    course_code: publicText(item.course_code, 100),
    more_info: info.length ? info.join("\n") : null,
    objectives: publicText(item.description, 2000),
    registration_url: mainUrl,
    speciality_ids: specialityIds,
    external_id: externalIdFor(title, dates.firstDate),
  };
  return { course, warnings };
};

// ---------------------------------------------------------------------------
// Duplicados

/**
 * Busca un curso existente que sea la misma actividad.
 * @returns {{kind:'same'|'similar'|'date_change', existing:object}|null}
 */
export const findDuplicate = (course, existingCourses) => {
  for (const ex of existingCourses) {
    if (ex.source === BOT_SOURCE && ex.external_id === course.external_id) {
      return { kind: "same", existing: ex };
    }
  }
  const dates = new Set(course.event_dates);
  for (const ex of existingCourses) {
    const sim = titleSimilarity(course.title, ex.title);
    const contained = titleContainment(course.title, ex.title);
    if (sim < 0.6 && contained < 0.8) continue;
    const exDates = ex.event_dates || [];
    const shared = exDates.some((d) => dates.has(d));
    const near = exDates.some((d) =>
      course.event_dates.some((c) => Math.abs(daysBetween(c, d)) <= 3)
    );
    if (shared || near) return { kind: "similar", existing: ex };
    if (sim >= 0.85) return { kind: "date_change", existing: ex };
  }
  return null;
};

// Columnas que el bot puede rellenar en un curso suyo que ya existe, solo si
// están vacías. Nunca pisa lo que ya tiene (pudo editarse a mano).
export const FILLABLE_COLUMNS = [
  "teaching_hours",
  "price_text",
  "course_directors",
  "venue_name",
  "venue_address",
  "seats_available",
  "course_code",
  "more_info",
  "objectives",
];

export const fillableChanges = (course, existing) =>
  Object.fromEntries(
    FILLABLE_COLUMNS.filter((c) => existing[c] == null && course[c] != null).map((c) => [
      c,
      course[c],
    ])
  );

// ---------------------------------------------------------------------------
// SQL

export const sqlText = (v) => (v == null ? "NULL" : `'${String(v).replace(/'/g, "''")}'`);
const sqlInt = (v) => (v == null ? "NULL" : String(Math.trunc(Number(v))));
const sqlDateArray = (a) => `ARRAY[${a.map(sqlText).join(",")}]::date[]`;
const sqlUuidArray = (a) => (a.length ? `ARRAY[${a.map(sqlText).join(",")}]::uuid[]` : "'{}'::uuid[]");

export const insertCourseSql = (c, orgId) => `INSERT INTO public.courses (
  title, event_dates, teaching_hours, price_text, course_directors, organization,
  venue_name, venue_address, seats_available, course_code, more_info, objectives,
  registration_url, speciality_ids, all_specialities, hospital_id, created_by_id,
  org_id, status, notify_scope, enrollment_mode, source, external_id
) VALUES (
  ${sqlText(c.title)}, ${sqlDateArray(c.event_dates)}, ${sqlText(c.teaching_hours)},
  ${sqlText(c.price_text)}, ${sqlText(c.course_directors)}, ${sqlText(c.organization)},
  ${sqlText(c.venue_name)}, ${sqlText(c.venue_address)}, ${sqlInt(c.seats_available)},
  ${sqlText(c.course_code)}, ${sqlText(c.more_info)}, ${sqlText(c.objectives)},
  ${sqlText(c.registration_url)}, ${sqlUuidArray(c.speciality_ids)}, false, NULL, NULL,
  ${sqlText(orgId)}, 'published', 'none', 'external', '${BOT_SOURCE}', ${sqlText(c.external_id)}
) ON CONFLICT (source, external_id) WHERE source IS NOT NULL AND external_id IS NOT NULL DO NOTHING;`;

export const fillCourseSql = (id, changes) => {
  const sets = Object.entries(changes).map(([col, v]) =>
    col === "seats_available"
      ? `${col} = COALESCE(${col}, ${sqlInt(v)})`
      : `${col} = COALESCE(${col}, ${sqlText(v)})`
  );
  return `UPDATE public.courses SET ${sets.join(", ")}, updated_at = now() WHERE id = ${sqlText(id)} AND source = '${BOT_SOURCE}';`;
};

// ---------------------------------------------------------------------------
// Base de datos (CLI de Supabase, enlazado desde losresis-app)

/** Ejecuta SQL en producción con `supabase db query --linked` y devuelve las filas. */
export const dbQuery = (sql, { cwd, file } = {}) => {
  const args = ["db", "query", "--linked", "-o", "json"];
  if (file) args.push("-f", file);
  else args.push(sql);
  const res = spawnSync("supabase", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0) {
    throw new Error(`supabase db query falló:\n${res.stderr || res.stdout}`);
  }
  const start = res.stdout.indexOf("{");
  const parsed = JSON.parse(res.stdout.slice(start));
  return parsed.rows || [];
};
