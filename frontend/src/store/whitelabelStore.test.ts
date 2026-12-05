// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyBranding, UserProps } from "../types/types";

const getCompanyBySlug = vi.fn();
vi.mock("../services/companies.service", () => ({ getCompanyBySlug }));

const company = {
  id: "c-1",
  slug: "escritorio-x",
  name: "Escritório X",
  logoUrl: "https://s3.example/logo.png?X-Amz-Expires=3600",
} as CompanyBranding;

async function loadStores() {
  vi.resetModules();
  const { useWhitelabel } = await import("./whitelabelStore");
  const { useAuth } = await import("./authStateManager");
  return { useWhitelabel, useAuth };
}

describe("useWhitelabel", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    getCompanyBySlug.mockReset();
  });

  it("guarda só o slug na sessão, não o logoUrl que expira", async () => {
    const { useWhitelabel } = await loadStores();
    useWhitelabel.getState().setCompany(company);
    expect(sessionStorage.getItem("whitelabel-slug")).toBe("escritorio-x");
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("X-Amz");
  });

  it("depois de recarregar, busca a marca de novo pelo slug", async () => {
    sessionStorage.setItem("whitelabel-slug", "escritorio-x");
    getCompanyBySlug.mockResolvedValue(company);
    const { useWhitelabel } = await loadStores();
    await vi.waitFor(() =>
      expect(useWhitelabel.getState().company?.slug).toBe("escritorio-x"),
    );
    expect(getCompanyBySlug).toHaveBeenCalledWith("escritorio-x");
  });

  it("mantém o slug se a busca falhar por rede, para o cadastro ainda vincular o escritório", async () => {
    sessionStorage.setItem("whitelabel-slug", "escritorio-x");
    getCompanyBySlug.mockRejectedValue(new Error("Network Error"));
    await loadStores();
    await vi.waitFor(() => expect(getCompanyBySlug).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(sessionStorage.getItem("whitelabel-slug")).toBe("escritorio-x");
  });

  it("esquece o slug quando o escritório não existe mais (404)", async () => {
    sessionStorage.setItem("whitelabel-slug", "escritorio-x");
    getCompanyBySlug.mockRejectedValue({ response: { status: 404 } });
    await loadStores();
    await vi.waitFor(() => expect(sessionStorage.getItem("whitelabel-slug")).toBeNull());
  });

  it("solta a marca quando alguém entra ou sai de uma conta", async () => {
    const { useWhitelabel, useAuth } = await loadStores();
    useWhitelabel.getState().setCompany(company);
    useAuth.getState().setUser({ id: "admin-1" } as UserProps);
    expect(useWhitelabel.getState().company).toBeNull();
    expect(sessionStorage.getItem("whitelabel-slug")).toBeNull();
  });
});
