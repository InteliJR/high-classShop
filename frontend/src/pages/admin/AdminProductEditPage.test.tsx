// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AdminProductEditPage from "./AdminProductEditPage";
import { getSpecialists } from "../../services/specialists.service";
import { useAdminSpecialistJourney } from "../../contexts/AdminSpecialistJourneyContext";
import {
  ADMIN_SPECIALIST_TARGET_KEY,
  readAdminSpecialistRequestTarget,
} from "../../lib/admin-specialist-journey";

vi.mock("../../services/specialists.service", () => ({
  getSpecialists: vi.fn(),
}));
vi.mock("../specialist/ProductFormPage", () => ({
  default: function FormStub() {
    const journey = useAdminSpecialistJourney();
    return (
      <p>
        form de {journey?.targetSpecialistId} volta para {journey?.returnTo} alvo{" "}
        {readAdminSpecialistRequestTarget()}
      </p>
    );
  },
}));

const specialist = (extra: object = {}) =>
  ({
    id: "spec-1",
    name: "Ana",
    surname: "Lima",
    speciality: "CAR",
    is_active: true,
    ...extra,
  }) as never;

function renderEdit() {
  return render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: "/admin/products/edit/cars/car-1",
          search: "?specialist=spec-1",
          state: { returnTo: "/admin/products?page=2" },
        },
      ]}
    >
      <Routes>
        <Route
          path="/admin/products/edit/:productType/:id"
          element={<AdminProductEditPage />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe("AdminProductEditPage", () => {
  beforeEach(() => {
    localStorage.setItem(ADMIN_SPECIALIST_TARGET_KEY, "jornada");
  });

  it("age em nome do dono só nesta aba e volta para a lista", async () => {
    vi.mocked(getSpecialists).mockResolvedValue([specialist()]);
    const view = renderEdit();

    expect(
      await screen.findByText("form de spec-1 volta para /admin/products?page=2 alvo spec-1"),
    ).toBeTruthy();
    expect(localStorage.getItem(ADMIN_SPECIALIST_TARGET_KEY)).toBe("jornada");

    view.unmount();
    expect(readAdminSpecialistRequestTarget()).toBe("jornada");
  });

  it("não abre o formulário se o dono não pode ser representado", async () => {
    vi.mocked(getSpecialists).mockResolvedValue([specialist({ is_active: false })]);
    renderEdit();

    expect(
      await screen.findByText(/não pode ser representado/),
    ).toBeTruthy();
    expect(screen.queryByText(/form de/)).toBeNull();
  });
});
