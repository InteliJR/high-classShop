// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { CompanyBranding } from "../types/types";
import { useWhitelabel } from "./whitelabelStore";

describe("useWhitelabel", () => {
  it("mantém o escritório na sessão da aba depois de recarregar", async () => {
    const company = { slug: "escritorio-x", name: "Escritório X" } as CompanyBranding;
    useWhitelabel.getState().setCompany(company);
    expect(sessionStorage.getItem("whitelabel-company")).toContain("escritorio-x");

    useWhitelabel.setState({ company: null }, false);
    sessionStorage.setItem(
      "whitelabel-company",
      JSON.stringify({ state: { company }, version: 0 }),
    );
    await useWhitelabel.persist.rehydrate();
    expect(useWhitelabel.getState().company?.slug).toBe("escritorio-x");
  });
});
