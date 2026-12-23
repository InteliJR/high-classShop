// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import api from "./api";
import { getAdminSpecialistProducts } from "./admin-specialist-journey.service";
import { persistAdminSpecialistTarget } from "../lib/admin-specialist-journey";
import { useAuth } from "../store/authStateManager";

// Passa pelo interceptor real: o localStorage vale para todas as abas, e outra
// aba pode limpar ou trocar o especialista enquanto a tela está aberta.
describe("getAdminSpecialistProducts — especialista da consulta", () => {
  const adapter = api.defaults.adapter;
  let params: Record<string, unknown>;

  beforeEach(() => {
    useAuth.setState({ user: { id: "admin-1", role: "ADMIN" } as never });
    api.defaults.adapter = async (config) => {
      params = config.params;
      return {
        data: { data: [], meta: { pagination: {} } },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    };
  });
  afterEach(() => {
    api.defaults.adapter = adapter;
    useAuth.setState({ user: null });
    localStorage.clear();
  });

  it.each([null, "outro"])("usa o da tela com a jornada em %s", async (stored) => {
    persistAdminSpecialistTarget(stored);
    await getAdminSpecialistProducts("CAR", 1, 20, undefined, {
      specialistId: "julia",
    });
    expect(params.target_specialist_id).toBe("julia");
  });

  it("a lista geral não herda o especialista da jornada", async () => {
    persistAdminSpecialistTarget("outro");
    await getAdminSpecialistProducts("CAR", 1, 20, undefined, {
      allSpecialists: true,
    });
    expect(params.target_specialist_id).toBeUndefined();
  });
});
