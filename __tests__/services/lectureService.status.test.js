// El catálogo de cursos solo enseña publicados: la RLS de courses deja leer
// borradores y archivados (2026-12-10, cursos de Kimi archivados).
// Supabase se mockea en la frontera: el builder es «thenable» y la respuesta la
// decide cada test.
jest.mock("../../config/supabase", () => {
  const builder = { response: { data: [], error: null, count: 0 } };
  ["from", "select", "order", "eq", "neq", "or", "range", "in"].forEach((method) => {
    builder[method] = jest.fn(() => builder);
  });
  builder.then = (resolve, reject) => Promise.resolve(builder.response).then(resolve, reject);
  return { supabase: builder };
});

const { supabase: mockBuilder } = jest.requireMock("../../config/supabase");

import { getCourses } from "../../services/lectureService";

const future = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};

beforeEach(() => {
  jest.clearAllMocks();
  mockBuilder.response = { data: [], error: null, count: 0 };
});

describe("getCourses · estado", () => {
  it("el catálogo pide solo cursos publicados", async () => {
    mockBuilder.response = {
      data: [{ id: "c1", status: "published", event_dates: [future(5)] }],
      error: null,
      count: 1,
    };
    const result = await getCourses({ specialityId: "s1" });
    expect(mockBuilder.eq).toHaveBeenCalledWith("status", "published");
    expect(mockBuilder.neq).not.toHaveBeenCalled();
    expect(result.courses.map((c) => c.id)).toEqual(["c1"]);
  });

  it("«Mis cursos» enseña también los borradores del autor, no los archivados", async () => {
    await getCourses({ createdById: "u1" });
    expect(mockBuilder.eq).toHaveBeenCalledWith("created_by_id", "u1");
    expect(mockBuilder.neq).toHaveBeenCalledWith("status", "archived");
    expect(mockBuilder.eq).not.toHaveBeenCalledWith("status", "published");
  });
});
