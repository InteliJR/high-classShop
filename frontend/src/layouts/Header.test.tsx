import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { CompanyBranding, UserProps } from "../types/types";
import { AppContext, type AppContextProps } from "../contexts/AppContext";
import Header from "./Header";

const AXBR: CompanyBranding = {
  id: "company-1",
  name: "AXBR Investimentos",
  slug: "axbr",
  logoUrl: "https://cdn.example.com/axbr.png",
};

const state = vi.hoisted(() => ({
  user: null as UserProps | null,
  whitelabelCompany: null as CompanyBranding | null,
}));

vi.mock("../hooks/use-is-mobile", () => ({ useIsMobile: () => true }));
vi.mock("../store/authStateManager", () => ({
  useAuth: () => ({ user: state.user }),
}));
vi.mock("../store/whitelabelStore", () => ({
  useWhitelabel: (
    selector: (value: { company: CompanyBranding | null }) => unknown,
  ) => selector({ company: state.whitelabelCompany }),
}));

const appContext: AppContextProps = {
  isSidebarCollapsed: false,
  setSidebarCollapsed: vi.fn(),
  isSidebarDesktopCollapsed: false,
  toggleSidebarDesktopCollapsed: vi.fn(),
  searchTerm: "",
  setSearchTerm: vi.fn(),
};

beforeEach(() => {
  state.user = null;
  state.whitelabelCompany = AXBR;
  vi.clearAllMocks();
});

describe("Header mobile", () => {
  it("expõe um botão acessível para abrir o drawer", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <AppContext.Provider value={appContext}>
          <Header />
        </AppContext.Provider>
      </MemoryRouter>,
    );

    expect(html).toContain('aria-label="Abrir menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="main-sidebar"');
    expect(html).toContain('alt="AXBR Investimentos"');
  });

  it("leva a marca white-label do visitante à página do escritório", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <AppContext.Provider value={appContext}>
          <Header />
        </AppContext.Provider>
      </MemoryRouter>,
    );

    expect(html).toMatch(/aria-label="Ir para o início — AXBR Investimentos"[^>]*href="\/i\/axbr"/);
    expect(html).toContain('alt="AXBR Investimentos"');
  });

  it("leva a logo do visitante sem escritório à página inicial", () => {
    state.whitelabelCompany = null;
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <AppContext.Provider value={appContext}>
          <Header />
        </AppContext.Provider>
      </MemoryRouter>,
    );

    expect(html).toMatch(/aria-label="Ir para o início — BMF Lux Brokerage"[^>]*href="\/"/);
  });

  it("leva a marca de um escritório autenticado ao dashboard", () => {
    state.user = {
      id: "office-1",
      name: "Gerente",
      surname: "Teste",
      email: "office@example.com",
      cpf: "00000000000",
      rg: "000000000",
      role: "OFFICE",
      company: { id: "company-1", name: "AXBR Investimentos" },
    };

    const html = renderToStaticMarkup(
      <MemoryRouter>
        <AppContext.Provider value={appContext}>
          <Header />
        </AppContext.Provider>
      </MemoryRouter>,
    );

    expect(html).toContain('aria-label="Ir para o início — AXBR Investimentos"');
    expect(html).toMatch(
      /aria-label="Ir para o início — AXBR Investimentos"[^>]*href="\/office\/dashboard"/,
    );
  });
});
