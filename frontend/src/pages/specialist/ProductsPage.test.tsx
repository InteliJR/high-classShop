// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  createMemoryRouter,
  Link,
  MemoryRouter,
  Route,
  RouterProvider,
  Routes,
  useLocation,
} from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProductsPage from "./ProductsPage";
import ProductFormPage from "./ProductFormPage";
import {
  getAdminSpecialistProducts,
  type AdminCatalogProduct,
} from "../../services/admin-specialist-journey.service";
import type { PaginationMeta } from "../../types/types";
import {
  deleteBoat,
  getBoatById,
  updateBoat,
} from "../../services/boats.service";

const authState: { user: Record<string, unknown> | null } = { user: null };

vi.mock("../../store/authStateManager", () => ({
  useAuth: (selector: (state: typeof authState) => unknown) =>
    selector(authState),
}));

vi.mock("../../services/admin-specialist-journey.service", () => ({
  getAdminSpecialistProducts: vi.fn(),
}));

vi.mock("../../services/cars.service", () => ({ deleteCar: vi.fn() }));
vi.mock("../../services/boats.service", () => ({
  deleteBoat: vi.fn(),
  getBoatById: vi.fn(),
  updateBoat: vi.fn(),
}));
vi.mock("../../services/aircrafts.service", () => ({
  deleteAircraft: vi.fn(),
}));
// O formulário real de produto é usado no retorno da edição; só o importador
// de planilha e o upload de imagens são simulados.
vi.mock("../../components/shared/XlsxImporter", () => ({
  XlsxImporter: () => null,
}));
vi.mock("../../components/shared/ImageUploader", () => ({
  ImageUploader: ({ onChange }: { onChange: (images: unknown[]) => void }) => (
    <button
      type="button"
      onClick={() =>
        onChange([{ data: "data:image/png;base64,dGVzdA==", is_primary: true }])
      }
    >
      Adicionar imagem de teste
    </button>
  ),
}));

const getProducts = vi.mocked(getAdminSpecialistProducts);

function boat(id: string, modelo: string, isActive = true): AdminCatalogProduct {
  return {
    id,
    marca: "Azimut",
    modelo,
    ano: 2024,
    valor: 1000000,
    currency: "BRL",
    estado: "novo",
    imageUrl: "",
    specialist_id: "paulo",
    is_active: isActive,
  } as unknown as AdminCatalogProduct;
}

function pageResult(
  products: AdminCatalogProduct[],
  pagination: Partial<PaginationMeta>,
) {
  return {
    products,
    pagination: {
      current_page: 1,
      per_page: 20,
      total: products.length,
      total_pages: 1,
      has_next: false,
      has_prev: false,
      ...pagination,
    } as PaginationMeta,
  };
}

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <span data-testid="rota-atual">{location.pathname + location.search}</span>
      <span data-testid="estado-navegacao">{JSON.stringify(location.state)}</span>
      {/* Mesmo destino do item "Meus produtos" da sidebar. */}
      <Link to="/specialist/products">Meus produtos</Link>
    </>
  );
}

function renderPage(initialEntry = "/specialist/products") {
  const utils = render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/specialist/products" element={<ProductsPage />} />
        <Route
          path="/specialist/products/edit/:productType/:id"
          element={<ProductFormPage />}
        />
        <Route path="/specialist/products/new" element={<p>Novo produto</p>} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
  return {
    ...utils,
    setSearch: (term: string) =>
      fireEvent.change(screen.getByLabelText("Buscar produtos"), {
        target: { value: term },
      }),
  };
}

beforeEach(() => {
  authState.user = { id: "paulo", role: "SPECIALIST", speciality: "BOAT" };
  vi.spyOn(window, "alert").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("ProductsPage (especialista)", () => {
  it("pagina no servidor só os produtos do especialista, incluindo inativos", async () => {
    getProducts
      .mockResolvedValueOnce(
        pageResult([boat("b1", "Flybridge 68"), boat("b2", "S7", false)], {
          total: 45,
          total_pages: 3,
          has_next: true,
        }),
      )
      .mockResolvedValueOnce(
        pageResult([boat("b21", "Magellano 60")], {
          current_page: 2,
          total: 45,
          total_pages: 3,
          has_next: true,
          has_prev: true,
        }),
      );

    renderPage();

    expect(await screen.findAllByText("Azimut Flybridge 68")).toHaveLength(2);
    expect(getProducts).toHaveBeenCalledWith("BOAT", 1, 20, "");
    expect(screen.getByText("45 produtos")).toBeTruthy();
    expect(screen.getAllByText("Inativo")).toHaveLength(2);
    expect(screen.getByText(/Página/).textContent).toContain("1 de 3");

    fireEvent.click(screen.getByTitle("Próxima"));

    expect(await screen.findAllByText("Azimut Magellano 60")).toHaveLength(2);
    expect(getProducts).toHaveBeenLastCalledWith("BOAT", 2, 20, "");
    expect(screen.getByText(/Página/).textContent).toContain("2 de 3");
  });

  it("envia a busca ao servidor com debounce e volta para a primeira página", async () => {
    getProducts
      .mockResolvedValueOnce(
        pageResult([boat("b21", "Magellano 60")], {
          current_page: 1,
          total: 45,
          total_pages: 3,
        }),
      )
      .mockResolvedValueOnce(pageResult([boat("b7", "S7")], {}));

    const { setSearch } = renderPage();
    await screen.findAllByText("Azimut Magellano 60");

    setSearch("  s7 ");

    expect(await screen.findAllByText("Azimut S7")).toHaveLength(2);
    expect(getProducts).toHaveBeenCalledTimes(2);
    expect(getProducts).toHaveBeenLastCalledWith("BOAT", 1, 20, "s7");
    expect(screen.queryByText(/Página/)).toBeNull();
  });

  it("ignora resposta antiga que chega depois da busca mais recente", async () => {
    let resolveFirst: (value: ReturnType<typeof pageResult>) => void = () => {};
    getProducts
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveFirst = resolve)),
      )
      .mockResolvedValueOnce(pageResult([boat("b7", "S7")], {}));

    const { setSearch } = renderPage();
    setSearch("S7");

    expect(await screen.findAllByText("Azimut S7")).toHaveLength(2);

    await act(async () => {
      resolveFirst(pageResult([boat("old", "Antigo")], {}));
    });

    expect(screen.queryByText("Azimut Antigo")).toBeNull();
    expect(screen.getAllByText("Azimut S7")).toHaveLength(2);
  });

  it("avisa quando o especialista não tem especialidade e não chama a API", async () => {
    authState.user = { id: "paulo", role: "SPECIALIST" };

    renderPage();

    expect(screen.getByText(/não tem uma especialidade definida/)).toBeTruthy();
    await waitFor(() => expect(getProducts).not.toHaveBeenCalled());
  });

  it("mostra erro amigável quando a listagem falha", async () => {
    getProducts.mockRejectedValueOnce({ friendlyMessage: "Sem permissão." });

    renderPage();

    expect(await screen.findByText("Sem permissão.")).toBeTruthy();
    expect(screen.queryByText("Nenhum produto cadastrado")).toBeNull();
  });

  it("confirma a desativação e marca o item como inativo sem recarregar", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(deleteBoat).mockResolvedValueOnce(undefined as never);
    getProducts.mockResolvedValueOnce(
      pageResult([boat("b1", "Flybridge 68")], {}),
    );

    renderPage();
    await screen.findAllByText("Azimut Flybridge 68");

    fireEvent.click(
      screen.getAllByRole("button", { name: "Desativar Azimut Flybridge 68" })[0],
    );

    expect(await screen.findByRole("status")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(
      "Produto desativado",
    );
    expect(deleteBoat).toHaveBeenCalledWith("b1");
    expect(getProducts).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText("Inativo")).toHaveLength(2);
    expect(screen.queryByRole("alert", { name: /Não foi possível/ })).toBeNull();
  });

  it("não sobrescreve uma busca feita enquanto a desativação está em andamento", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    let resolveDelete: () => void = () => {};
    vi.mocked(deleteBoat).mockImplementationOnce(
      () => new Promise<never>((resolve) => (resolveDelete = () => resolve(undefined as never))),
    );
    getProducts
      .mockResolvedValueOnce(
        pageResult([boat("b1", "Flybridge 68"), boat("b2", "S7")], {}),
      )
      .mockResolvedValueOnce(pageResult([boat("b2", "S7")], {}));

    const { setSearch } = renderPage();
    await screen.findAllByText("Azimut Flybridge 68");

    fireEvent.click(
      screen.getAllByRole("button", { name: "Desativar Azimut Flybridge 68" })[0],
    );
    setSearch("s7");
    await waitFor(() =>
      expect(getProducts).toHaveBeenLastCalledWith("BOAT", 1, 20, "s7"),
    );
    await waitFor(() =>
      expect(screen.queryByText("Azimut Flybridge 68")).toBeNull(),
    );

    await act(async () => resolveDelete());

    expect(await screen.findByRole("status")).toBeTruthy();
    // Nenhuma nova listagem com o termo antigo depois do DELETE.
    expect(getProducts).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Azimut Flybridge 68")).toBeNull();
    expect(screen.getAllByText("Azimut S7")).toHaveLength(2);
    expect(screen.queryByText("Inativo")).toBeNull();
  });

  it("restaura página e busca a partir da URL", async () => {
    getProducts.mockResolvedValueOnce(
      pageResult([boat("b41", "Magellano 60")], {
        current_page: 3,
        total: 45,
        total_pages: 3,
      }),
    );

    renderPage("/specialist/products?page=3&q=magellano");

    expect(await screen.findAllByText("Azimut Magellano 60")).toHaveLength(2);
    expect(getProducts).toHaveBeenCalledTimes(1);
    expect(getProducts).toHaveBeenCalledWith("BOAT", 3, 20, "magellano");
    expect(
      (screen.getByLabelText("Buscar produtos") as HTMLInputElement).value,
    ).toBe("magellano");
    expect(screen.getByText(/Página/).textContent).toContain("3 de 3");
  });

  it("salvar a edição no formulário real volta para a mesma página e busca", async () => {
    getProducts.mockImplementation(async (_type, page, _perPage, search) =>
      pageResult([boat(`b${page}`, `Modelo ${search || "todos"} p${page}`)], {
        current_page: page,
        total: 45,
        total_pages: 3,
      }),
    );

    const { setSearch } = renderPage();
    await screen.findAllByText("Azimut Modelo todos p1");

    setSearch("azimut");
    await screen.findAllByText("Azimut Modelo azimut p1");
    fireEvent.click(screen.getByTitle("Próxima"));
    await screen.findAllByText("Azimut Modelo azimut p2");
    fireEvent.click(screen.getByTitle("Próxima"));
    await screen.findAllByText("Azimut Modelo azimut p3");
    expect(screen.getByTestId("rota-atual").textContent).toBe(
      "/specialist/products?q=azimut&page=3",
    );

    vi.mocked(getBoatById).mockResolvedValueOnce({
      id: "b3",
      marca: "Azimut",
      modelo: "Modelo azimut p3",
      identificador: "AZ-3",
      ano: 2024,
      estado: "novo",
      valor: "1000000",
      currency: "BRL",
      created_at: "2026-01-01",
      updated_at: "2026-01-01",
    } as never);
    vi.mocked(updateBoat).mockResolvedValueOnce({ id: "b3" } as never);
    fireEvent.click(
      screen.getAllByRole("button", {
        name: "Editar Azimut Modelo azimut p3",
      })[0],
    );
    await screen.findByRole("button", { name: "Salvar Alterações" });
    expect(getBoatById).toHaveBeenCalledWith("b3");
    fireEvent.click(screen.getByText("Adicionar imagem de teste"));
    fireEvent.click(screen.getByRole("button", { name: "Salvar Alterações" }));
    await waitFor(() =>
      expect(updateBoat).toHaveBeenCalledWith("b3", expect.any(Object)),
    );

    expect(await screen.findAllByText("Azimut Modelo azimut p3")).toHaveLength(
      2,
    );
    expect(screen.getByTestId("rota-atual").textContent).toBe(
      "/specialist/products?q=azimut&page=3",
    );
    expect(getProducts).toHaveBeenLastCalledWith("BOAT", 3, 20, "azimut");
    expect(
      (screen.getByLabelText("Buscar produtos") as HTMLInputElement).value,
    ).toBe("azimut");
  });

  it("vai para a última página quando a da URL não existe mais", async () => {
    let resolveLastPage: (value: ReturnType<typeof pageResult>) => void =
      () => {};
    getProducts
      .mockResolvedValueOnce(
        pageResult([], { current_page: 9, total: 45, total_pages: 3 }),
      )
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveLastPage = resolve)),
      );

    // Data router, como em produção: a navegação do redirecionamento é
    // assíncrona, então um estado intermediário apareceria na tela.
    const router = createMemoryRouter(
      [{ path: "/specialist/products", element: <ProductsPage /> }],
      { initialEntries: ["/specialist/products?page=9"] },
    );
    const emptySeen = vi.fn();
    const observer = new MutationObserver(() => {
      if (document.body.textContent?.includes("Nenhum produto cadastrado")) {
        emptySeen();
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    render(<RouterProvider router={router} />);

    await waitFor(() => expect(getProducts).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Carregando...")).toBeTruthy();

    await act(async () =>
      resolveLastPage(
        pageResult([boat("b41", "Magellano 60")], {
          current_page: 3,
          total: 45,
          total_pages: 3,
        }),
      ),
    );

    expect(await screen.findAllByText("Azimut Magellano 60")).toHaveLength(2);
    observer.disconnect();
    expect(emptySeen).not.toHaveBeenCalled();
    expect(getProducts).toHaveBeenLastCalledWith("BOAT", 3, 20, "");
    expect(router.state.location.search).toBe("?page=3");
  });

  it("limpa a busca ao voltar para a lista pelo menu", async () => {
    getProducts.mockImplementation(async (_type, page, _perPage, search) =>
      pageResult([boat(`b${page}`, `Modelo ${search || "todos"} p${page}`)], {
        current_page: page,
        total: 45,
        total_pages: 3,
      }),
    );

    renderPage("/specialist/products?q=azimut&page=3");
    await screen.findAllByText("Azimut Modelo azimut p3");

    fireEvent.click(screen.getByRole("link", { name: "Meus produtos" }));

    expect(await screen.findAllByText("Azimut Modelo todos p1")).toHaveLength(2);
    expect(
      (screen.getByLabelText("Buscar produtos") as HTMLInputElement).value,
    ).toBe("");
    // Passado o debounce, o termo antigo não volta para a URL.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.getByTestId("rota-atual").textContent).toBe(
      "/specialist/products",
    );
    expect(getProducts).toHaveBeenLastCalledWith("BOAT", 1, 20, "");
  });

  it.each(["abc", "-1", "3abc", "0", "99999999999999999999"])(
    "trata page=%s como página 1 e limpa a URL",
    async (pageParam) => {
      getProducts.mockResolvedValue(
        pageResult([boat("b1", "Flybridge 68")], {
          total: 45,
          total_pages: 3,
        }),
      );

      renderPage(`/specialist/products?q=azimut&page=${pageParam}`);

      await screen.findAllByText("Azimut Flybridge 68");
      await waitFor(() =>
        expect(screen.getByTestId("rota-atual").textContent).toBe(
          "/specialist/products?q=azimut",
        ),
      );
      for (const call of getProducts.mock.calls) {
        expect(call).toEqual(["BOAT", 1, 20, "azimut"]);
      }
    },
  );

  it("abre Novo Produto sem levar página e busca da lista", async () => {
    getProducts.mockResolvedValue(
      pageResult([boat("b1", "Flybridge 68")], { total: 45, total_pages: 3 }),
    );

    renderPage("/specialist/products?q=azimut&page=2");
    await screen.findAllByText("Azimut Flybridge 68");

    fireEvent.click(screen.getByRole("button", { name: /Novo Produto/ }));

    expect(await screen.findByText("Novo produto")).toBeTruthy();
    expect(screen.getByTestId("estado-navegacao").textContent).toBe("null");
  });

  it("bloqueia a paginação enquanto a busca digitada ainda não foi aplicada", async () => {
    getProducts.mockResolvedValue(
      pageResult([boat("b1", "Flybridge 68")], {
        total: 45,
        total_pages: 3,
        has_next: true,
      }),
    );

    const { setSearch } = renderPage();
    await screen.findAllByText("Azimut Flybridge 68");
    const next = screen.getByTitle("Próxima") as HTMLButtonElement;
    expect(next.disabled).toBe(false);

    setSearch("bmw");

    expect((screen.getByTitle("Próxima") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
