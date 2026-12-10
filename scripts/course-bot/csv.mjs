// Lector CSV mínimo (RFC 4180: comillas, comillas dobles, saltos de línea
// dentro de campos). Devuelve objetos por cabecera.

export const parseCsv = (text) => {
  const src = text.replace(/^﻿/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f !== "")) rows.push(row);

  const [header, ...body] = rows;
  return body.map((cells, n) => {
    if (cells.length !== header.length) {
      throw new Error(`CSV: la fila ${n + 2} tiene ${cells.length} columnas y la cabecera ${header.length}`);
    }
    return Object.fromEntries(header.map((h, i) => [h.trim(), cells[i]]));
  });
};
