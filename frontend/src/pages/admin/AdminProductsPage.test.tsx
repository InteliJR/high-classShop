// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import AdminProductsPage from "./AdminProductsPage";
import {
  getAdminSpecialistProducts,
  setAdminProductActive,
} from "../../services/admin-specialist-journey.service";
import { ADMIN_SPECIALIST_TARGET_KEY } from "../../lib/admin-specialist-journey";

vi.mock("../../services/admin-specialist-journey.service", async (original) => ({
  ...(await original<object>()),
  getAdminSpecialistProducts: vi.fn(),
  setAdminProductActive: vi.fn(),
}));
vi.mock("../../services/specialists.service", () => ({
  getSpecialists: vi.fn().mockResolvedValue([]),
}));

const product = (id: string, extra: object = {}) =>
  ({
    id,
    marca: "Porsche",
    modelo: id,
    valor: 100,
    currency: "BRL",
    is_active: false,
    specialist_id: "spec-1",
    specialist: { id: "spec-1", name: "Ana", surname: "Lima" },
    owner_block: null,
    ...extra,
  }) as never;

function EditStub() {
  const location = useLocation();
  return (
    <p>
      editando {location.pathname}
      {location.search} volta para {(location.state as { returnTo: string }).returnTo}
    </p>
  );
}

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Link to="/admin/products">Produtos (menu)</Link>
      <Routes>
        <Route path="/admin/products" element={<AdminProductsPage />} />
        <Route path="/admin/products/edit/:type/:id" element={<EditStub />} />
      </Routes>
    </MemoryRouter>,
  );
}

const pagination = (total_pages: number) =>
  ({ current_page: 1, total_pages }) as never;

afterEach(cleanup);

describe("AdminProductsPage", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(getAdminSpecialistProducts)
      .mockReset()
      .mockResolvedValue({ products: [product("911")], pagination: pagination(1) });
    vi.mocked(setAdminProductActive).mockReset().mockResolvedValue();
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });

  it("lista todos os especialistas e filtra pela situação", async () => {
    renderAt("/admin/products");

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
    renderAt("/admin/products");

    fireEvent.click(await screen.findByRole("button", { name: "Reativar" }));

    await waitFor(() =>
      expect(setAdminProductActive).toHaveBeenCalledWith("CAR", "911", true, "spec-1"),
    );
  });

  it("bloqueia as ações e explica quando o dono não pode ser representado", async () => {
    vi.mocked(getAdminSpecialistProducts).mockResolvedValue({
      products: [product("911", { owner_block: "O especialista está inativo." })],
      pagination: pagination(1),
    });
    renderAt("/admin/products");

    expect(await screen.findByText(/O especialista está inativo\. Transfira/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Editar" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Reativar" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Transferir" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("desativa o produto ativo mesmo com o dono bloqueado", async () => {
    vi.mocked(getAdminSpecialistProducts).mockResolvedValue({
      products: [
        product("911", { is_active: true, owner_block: "O especialista está inativo." }),
      ],
      pagination: pagination(1),
    });
    renderAt("/admin/products");

    fireEvent.click(await screen.findByRole("button", { name: "Desativar" }));

    await waitFor(() =>
      expect(setAdminProductActive).toHaveBeenCalledWith("CAR", "911", false, "spec-1"),
    );
  });

  it("sem especialista responsável, só a transferência fica disponível", async () => {
    vi.mocked(getAdminSpecialistProducts).mockResolvedValue({
      products: [
        product("911", { is_active: true, specialist_id: null, specialist: null }),
      ],
      pagination: pagination(1),
    });
    renderAt("/admin/products");

    expect(await screen.findByText(/para editar, desativar ou reativar/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Desativar" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Transferir" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("limpa o campo de busca quando o menu tira a busca da URL", async () => {
    renderAt("/admin/products?search=bmw");
    expect(await screen.findByDisplayValue("bmw")).toBeTruthy();

    fireEvent.click(screen.getByText("Produtos (menu)"));

    await waitFor(() => expect(screen.queryByDisplayValue("bmw")).toBeNull());
  });

  it("se a carga falhar ao trocar de tipo, não mostra os itens do tipo anterior", async () => {
    renderAt("/admin/products");
    await screen.findByText("Porsche 911");
    vi.mocked(getAdminSpecialistProducts).mockRejectedValueOnce(new Error("falha"));

    fireEvent.click(screen.getByRole("button", { name: "Embarcações" }));

    expect(await screen.findByText("Não foi possível carregar os produtos.")).toBeTruthy();
    expect(screen.queryByText("Porsche 911")).toBeNull();
    expect(screen.queryByText("Nenhum produto encontrado.")).toBeNull();
  });

  it("edita sem trocar o especialista da jornada e volta com os filtros", async () => {
    localStorage.setItem(ADMIN_SPECIALIST_TARGET_KEY, "outro");
    renderAt("/admin/products?type=CAR&status=inactive&page=1");

    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));

    expect(
      await screen.findByText(
        "editando /admin/products/edit/cars/911?specialist=spec-1 volta para /admin/products?type=CAR&status=inactive&page=1",
      ),
    ).toBeTruthy();
    expect(localStorage.getItem(ADMIN_SPECIALIST_TARGET_KEY)).toBe("outro");
  });

  it("volta para a última página quando a atual fica vazia", async () => {
    vi.mocked(getAdminSpecialistProducts).mockResolvedValue({
      products: [],
      pagination: pagination(2),
    });
    renderAt("/admin/products?page=3");

    await waitFor(() =>
      expect(getAdminSpecialistProducts).toHaveBeenLastCalledWith("CAR", 2, 20, "", {
        status: "all",
        allSpecialists: true,
      }),
    );
  });
});
