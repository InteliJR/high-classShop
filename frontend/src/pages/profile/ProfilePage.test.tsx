// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProfilePage from "./ProfilePage";
import { useAuth } from "../../store/authStateManager";
import { getUserById, updateUser, type UserProfile } from "../../services/users.service";
import { getCalendlyOAuthStatus } from "../../services/appointments.service";
import { getMyAdvisor } from "../../services/advisor.service";
import type { UserProps } from "../../types/types";

vi.mock("../../services/users.service", () => ({ getUserById: vi.fn(), updateUser: vi.fn() }));
vi.mock("../../services/appointments.service", () => ({ getCalendlyOAuthStatus: vi.fn(), getCalendlyAuthorizeUrl: vi.fn(), disconnectCalendlyOAuth: vi.fn() }));
vi.mock("../../services/advisor.service", () => ({ getMyAdvisor: vi.fn(), inviteAdvisor: vi.fn(), removeAdvisor: vi.fn() }));

const profile: UserProfile = { id: "user-1", name: "Ana", surname: "Silva", email: "ana@example.com", role: "SPECIALIST", cpf: "12345678900", rg: "12345678", phone: "11987654321", civil_state: null, speciality: "CAR", calendly_url: "https://calendly.com/ana/reuniao", created_at: "2026-01-01T00:00:00.000Z" };
function renderPage(role: UserProps["role"] = "SPECIALIST") {
  useAuth.setState({ user: { id: profile.id, name: profile.name, surname: profile.surname, email: profile.email, cpf: profile.cpf, rg: profile.rg, role } });
  return render(<MemoryRouter><ProfilePage /></MemoryRouter>);
}

describe("ProfilePage Calendly payload", () => {
  beforeEach(() => {
    vi.mocked(getUserById).mockResolvedValue(profile);
    vi.mocked(updateUser).mockResolvedValue(profile);
    vi.mocked(getCalendlyOAuthStatus).mockResolvedValue({ connected: false, calendly_user_uri: null, expires_at: null, is_active: false });
    vi.mocked(getMyAdvisor).mockResolvedValue(null);
  });
  afterEach(() => { cleanup(); vi.resetAllMocks(); useAuth.setState({ user: null }); });

  it.each(["", "   "])("sends null when a specialist clears Calendly with %j", async (value) => {
    renderPage();
    const input = await screen.findByPlaceholderText("https://calendly.com/seu-usuario");
    fireEvent.change(input, { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar Alterações" }));
    await waitFor(() => expect(updateUser).toHaveBeenCalledWith(profile.id, expect.objectContaining({ calendly_url: null })));
  });

  it("sends the trimmed specialist URL", async () => {
    renderPage();
    const input = await screen.findByPlaceholderText("https://calendly.com/seu-usuario");
    fireEvent.change(input, { target: { value: "https://calendly.com/ana/novo" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar Alterações" }));
    await waitFor(() => expect(updateUser).toHaveBeenCalledWith(profile.id, expect.objectContaining({ calendly_url: "https://calendly.com/ana/novo" })));
  });

  it("shows webhook degradation without presenting OAuth as disconnected", async () => {
    vi.mocked(getCalendlyOAuthStatus).mockResolvedValue({
      connected: true,
      calendly_user_uri: "https://api.calendly.com/users/1",
      expires_at: null,
      is_active: true,
      last_error: "webhook_subscription_failed",
    });

    renderPage();

    expect(await screen.findByText("Status: Conectado")).toBeTruthy();
    expect(
      screen.getByText(/sincronização automática.*degradada/i),
    ).toBeTruthy();
  });

  it.each(["CUSTOMER", "CONSULTANT", "OFFICE", "ADMIN"] as const)("never sends calendly_url for %s even if the loaded profile has a URL", async (role) => {
    renderPage(role);
    const save = await screen.findByRole("button", { name: "Salvar Alterações" });
    expect(screen.queryByPlaceholderText("https://calendly.com/seu-usuario")).toBeNull();
    fireEvent.click(save);
    await waitFor(() => expect(updateUser).toHaveBeenCalledOnce());
    expect(Object.hasOwn(vi.mocked(updateUser).mock.calls[0][1], "calendly_url")).toBe(false);
    expect(getUserById).toHaveBeenCalledWith(profile.id);
  });
});

describe("ProfilePage phone", () => {
  beforeEach(() => {
    vi.mocked(updateUser).mockResolvedValue(profile);
    vi.mocked(getCalendlyOAuthStatus).mockResolvedValue({ connected: false, calendly_user_uri: null, expires_at: null, is_active: false });
    vi.mocked(getMyAdvisor).mockResolvedValue(null);
  });
  afterEach(() => { cleanup(); vi.resetAllMocks(); useAuth.setState({ user: null }); });

  const phoneInput = () => screen.findByPlaceholderText("(11) 99999-9999") as Promise<HTMLInputElement>;
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Salvar Alterações" }));

  it.each([
    ["11987654321", "(11) 98765-4321"],
    ["1132654321", "(11) 3265-4321"],
    // Antes: applyPhoneMask mostrava "(55) 11987-6543".
    ["5511987654321", "(11) 98765-4321"],
    ["+55 11 98765-4321", "(11) 98765-4321"],
    ["+1 415 555 0100", "+1 415 555 0100"],
  ])("prefills stored phone %j as %j", async (stored, shown) => {
    vi.mocked(getUserById).mockResolvedValue({ ...profile, phone: stored });
    renderPage("CUSTOMER");
    await waitFor(async () => expect((await phoneInput()).value).toBe(shown));
  });

  it.each(["5511987654321", "+1 415 555 0100"])(
    "does not rewrite an untouched stored phone %j when saving other fields",
    async (stored) => {
      vi.mocked(getUserById).mockResolvedValue({ ...profile, phone: stored });
      renderPage("CUSTOMER");
      await waitFor(async () => expect((await phoneInput()).value).not.toBe(""));
      save();
      await waitFor(() => expect(updateUser).toHaveBeenCalledOnce());
      expect(Object.hasOwn(vi.mocked(updateUser).mock.calls[0][1], "phone")).toBe(false);
    },
  );

  it("does not save an edited phone from another country as a wrong local number", async () => {
    vi.mocked(getUserById).mockResolvedValue({ ...profile, phone: "+1 415 555 0100" });
    renderPage("CUSTOMER");
    const input = await phoneInput();
    await waitFor(() => expect(input.value).toBe("+1 415 555 0100"));
    fireEvent.change(input, { target: { value: "+1 415 555 01009" } });
    expect(input.value).toBe("+1 415 555 01009");
    save();
    expect(await screen.findByText("Informe o telefone com DDD: (11) 99999-9999.")).toBeTruthy();
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("sends the edited phone as local digits", async () => {
    vi.mocked(getUserById).mockResolvedValue({ ...profile, phone: "5511987654321" });
    renderPage("CUSTOMER");
    const input = await phoneInput();
    await waitFor(() => expect(input.value).toBe("(11) 98765-4321"));
    fireEvent.change(input, { target: { value: "21912345678" } });
    expect(input.value).toBe("(21) 91234-5678");
    save();
    await waitFor(() => expect(updateUser).toHaveBeenCalledWith(profile.id, expect.objectContaining({ phone: "21912345678" })));
  });
});
