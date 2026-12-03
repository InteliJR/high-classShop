import { describe, expect, it } from "vitest";
import { processPathForRole } from "./process-link";

describe("processPathForRole", () => {
  it("leva cada papel para a sua página de processos", () => {
    expect(processPathForRole("CUSTOMER", "p-1")).toBe("/customer/processes");
    expect(processPathForRole("SPECIALIST", "p-1")).toBe("/specialist/processes");
    expect(processPathForRole("OFFICE", "p-1")).toBe("/office/processes");
    expect(processPathForRole("ADMIN", "p-1")).toBe("/admin/journey/processes");
  });

  it("abre o detalhe do processo para o consultor", () => {
    expect(processPathForRole("CONSULTANT", "p-1")).toBe(
      "/consultant/processes/p-1",
    );
    expect(processPathForRole("CONSULTANT", "")).toBe("/consultant/processes");
  });
});
