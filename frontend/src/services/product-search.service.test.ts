import { beforeEach, describe, expect, it, vi } from "vitest";
import { getActiveProductsPage } from "./product-search.service";
import { getCars } from "./cars.service";
import { getBoats } from "./boats.service";
import { getAircrafts } from "./aircrafts.service";

vi.mock("./cars.service", () => ({ getCars: vi.fn() }));
vi.mock("./boats.service", () => ({ getBoats: vi.fn() }));
vi.mock("./aircrafts.service", () => ({ getAircrafts: vi.fn() }));

const pagination = {
  current_page: 1,
  per_page: 20,
  total: 0,
  total_pages: 0,
  has_next: false,
  has_prev: false,
};

describe("getActiveProductsPage", () => {
  beforeEach(() => {
    vi.mocked(getCars).mockReset().mockResolvedValue({
      cars: [{ id: "c1" }],
      pagination,
      filters: {},
    } as never);
    vi.mocked(getBoats).mockReset().mockResolvedValue({
      boats: [{ id: "b1" }],
      pagination,
      filters: {},
    } as never);
    vi.mocked(getAircrafts).mockReset().mockResolvedValue({
      aircrafts: [{ id: "a1" }],
      pagination,
      filters: {},
    } as never);
  });

  it("filtra por especialista e envia a busca aparada ao servidor", async () => {
    const result = await getActiveProductsPage("BOAT", {
      page: 3,
      perPage: 20,
      search: "  Azimut ",
      specialistId: "spec-1",
    });

    expect(getBoats).toHaveBeenCalledWith(3, 20, {
      specialist_id: "spec-1",
      search: "Azimut",
    });
    expect(result).toEqual({ products: [{ id: "b1" }], pagination });
  });

  it("omite busca vazia e especialista ausente", async () => {
    await getActiveProductsPage("CAR", { page: 1, perPage: 50, search: "  " });
    expect(getCars).toHaveBeenCalledWith(1, 50, {});
  });

  it("usa a listagem de aeronaves para AIRCRAFT", async () => {
    const result = await getActiveProductsPage("AIRCRAFT", {
      page: 1,
      perPage: 50,
      search: "2019",
    });
    expect(getAircrafts).toHaveBeenCalledWith(1, 50, { search: "2019" });
    expect(result.products).toEqual([{ id: "a1" }]);
  });
});
