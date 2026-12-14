import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { CompanyBranding, UserProps } from "../../types/types";
import AuthBrandPanel from "./AuthBrandPanel";

const state = vi.hoisted(() => ({
  user: null as UserProps | null,
  whitelabelCompany: null as CompanyBranding | null,
}));

vi.mock("../../store/authStateManager", () => ({
  useAuth: (selector: (value: { user: UserProps | null }) => unknown) =>
    selector({ user: state.user }),
}));
vi.mock("../../store/whitelabelStore", () => ({
  useWhitelabel: (
    selector: (value: { company: CompanyBranding | null }) => unknown,
  ) => selector({ company: state.whitelabelCompany }),
}));

const render = () =>
  renderToStaticMarkup(
    <MemoryRouter>
      <AuthBrandPanel />
    </MemoryRouter>,
  );

describe("AuthBrandPanel", () => {
  beforeEach(() => {
    state.user = null;
    state.whitelabelCompany = null;
  });

  it("leva a logo da plataforma à página inicial", () => {
    const html = render();

    expect(html).toMatch(/aria-label="Ir para o início — BMF Lux Brokerage"[^>]*href="\/"/);
    expect(html).toContain('alt="BMF Lux Brokerage"');
  });

  it("leva a logo do escritório à página do escritório", () => {
    state.whitelabelCompany = {
      id: "company-1",
      name: "AXBR Investimentos",
      slug: "axbr",
      logoUrl: "https://cdn.example.com/axbr.png",
    };

    const html = render();

    expect(html).toMatch(/aria-label="Ir para o início — AXBR Investimentos"[^>]*href="\/i\/axbr"/);
    expect(html).toContain('alt="AXBR Investimentos"');
  });
});
