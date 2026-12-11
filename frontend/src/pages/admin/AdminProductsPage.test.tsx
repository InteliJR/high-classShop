// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import AdminProductsPage from "./AdminProductsPage";
import {
  getAdminSpecialistProducts,
  setAdminProductActive,
} from "../../services/admin-specialist-journey.service";

vi.mock("../../services/admin-specialist-journey.service", async (original) => ({
  ...(await original<object>()),
  getAdminSpecialistProducts: vi.fn(),
  setAdminProductActive: vi.fn(),
}));

afterEach(cleanup);

describe("AdminProductsPage", () => {
  beforeEach(() => {
    vi.mocked(getAdminSpecialistProducts).mockReset().mockResolvedValue({
      products: [
        {
          id: "car-1",
          marca: "Porsche",
          modelo: "911",
          valor: 100,
          currency: "BRL",
          is_active: false,
          specialist_id: "spec-1",
          specialist: { id: "spec-1", name: "Ana", surname: "Lima" },
        } as any,
      ],
      pagination: { current_page: 1, total_pages: 1 } as any,
    });
    vi.mocked(setAdminProductActive).mockReset().mockResolvedValue();
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });

  it("lista todos os especialistas e filtra pela situação", async () => {
    render(
      <MemoryRouter>
        <AdminProductsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("Ana Lima")).toBeTruthy();
    expect(getAdminSpecialistProducts).toHaveBeenLastCalledWith("CAR", 1, 20, "", {
      status: "all",
      allSpecialists: true,
    });

    fireEvent.change(screen.getByLabelText("Situação no catálogo"), {
      target: { value: "inactive" },
    });
    await waitFor(() =>
      expect(getAdminSpecialistProducts).toHaveBeenLastCalledWith("CAR", 1, 20, "", {
        status: "inactive",
        allSpecialists: true,
      }),
    );
  });

  it("reativa em nome do especialista dono do produto", async () => {
    render(
      <MemoryRouter>
        <AdminProductsPage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Reativar" }));

    await waitFor(() =>
      expect(setAdminProductActive).toHaveBeenCalledWith("CAR", "car-1", true, "spec-1"),
    );
  });
});
