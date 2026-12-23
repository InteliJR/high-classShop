// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import api from "../services/api";
import CustomerProcessesPage from "./customer/CustomerProcessesPage";
import SpecialistProcessesPage from "./specialist/ProcessesPage";

vi.mock("../store/authStateManager", () => ({
  useAuth: () => ({ user: { id: "user-1", speciality: "CAR" } }),
}));
vi.mock("../services/api", () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
}));

const negotiation = {
  id: "process-1",
  status: "NEGOTIATION",
  appointment_id: "appointment-1",
  appointment_status: "COMPLETED",
  appointment_datetime: "2026-01-01T10:00:00.000Z",
  product_type: "CAR",
  product_id: "car-1",
  client_id: "customer-1",
  specialist_id: "specialist-1",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  client: { id: "customer-1", name: "Cliente" },
  specialist: { id: "specialist-1", name: "Especialista" },
};

const cases: [string, ComponentType, string][] = [
  ["cliente", CustomerProcessesPage, "/processes/client/"],
  ["especialista", SpecialistProcessesPage, "/processes/specialist/"],
];

describe.each(cases)("atualização automática (%s)", (_label, Page, listUrl) => {
  const listCalls = () =>
    vi.mocked(api.get).mock.calls.filter(([url]) => url.startsWith(listUrl))
      .length;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(api.get).mockImplementation(async (url: string) => ({
      data: { data: url.startsWith(listUrl) ? [{ ...negotiation }] : null },
    }));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it("não fecha a janela de recusa nem apaga o motivo, e volta ao fechar", async () => {
    render(
      <MemoryRouter>
        <Page />
      </MemoryRouter>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Recusar processo" }),
    );
    fireEvent.change(screen.getByLabelText(/Motivo da Rejeição/i), {
      target: { value: "Cliente desistiu" },
    });
    const before = listCalls();

    await act(() => vi.advanceTimersByTimeAsync(65_000));
    expect(
      screen.getByLabelText<HTMLTextAreaElement>(/Motivo da Rejeição/i).value,
    ).toBe("Cliente desistiu");
    expect(listCalls()).toBe(before);

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await act(() => vi.advanceTimersByTimeAsync(35_000));
    expect(listCalls()).toBeGreaterThan(before);
  });
});
