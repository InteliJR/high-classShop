/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { CompanyBranding } from "../../types/types";
import WhitelabelPage from "./WhitelabelPage";

const company: CompanyBranding = {
  id: "company-1",
  name: "AXBR Investimentos",
  slug: "axbr",
  logoUrl: "https://cdn.example.com/axbr.png",
};

vi.mock("../../services/companies.service", () => ({
  getCompanyBySlug: vi.fn(() => Promise.resolve(company)),
}));
vi.mock("../../store/whitelabelStore", () => ({
  useWhitelabel: (
    selector: (value: {
      company: CompanyBranding | null;
      setCompany: () => void;
    }) => unknown,
  ) => selector({ company, setCompany: () => {} }),
}));

afterEach(cleanup);

describe("WhitelabelPage", () => {
  it("leva a logo do escritório à página do escritório", () => {
    render(
      <MemoryRouter initialEntries={["/i/axbr"]}>
        <Routes>
          <Route path="/i/:slug" element={<WhitelabelPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const link = screen.getByRole("link", { name: "Ir para o início — AXBR Investimentos" });
    expect(link.getAttribute("href")).toBe("/i/axbr");
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(screen.getByAltText("AXBR Investimentos")).not.toBeNull();
  });
});
