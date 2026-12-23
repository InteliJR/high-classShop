// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProcessCard from "./ProcessCard";
import type { Process } from "../../services/processes.service";
import {
  confirmAppointment,
  getMeetingByProcess,
  getProcessCompletionReason,
  getProcessWithActiveContract,
  markConversationDone,
  rejectProcess,
} from "../../services/processes.service";
import { rescheduleAppointment } from "../../services/appointments.service";
import { isoToLocalDateTimeInput } from "../../lib/appointment-datetime";

vi.mock("../../services/processes.service", () => ({
  confirmAppointment: vi.fn(),
  cancelAppointment: vi.fn(),
  getMeetingByProcess: vi.fn(),
  getProcessCompletionReason: vi.fn(),
  getProcessWithActiveContract: vi.fn(),
  markConversationDone: vi.fn(),
  rejectProcess: vi.fn(),
  startMeeting: vi.fn(),
  updateProcessStatus: vi.fn(),
}));

vi.mock("../../services/appointments.service", () => ({
  rescheduleAppointment: vi.fn(),
}));

const baseProcess: Process = {
  id: "process-1",
  status: "SCHEDULING",
  appointment_id: "appointment-1",
  appointment_status: "PENDING",
  appointment_datetime: null,
  appointment_scheduling_method: "EMAIL",
  specialist_rescheduled_at: null,
  specialist_rescheduled_from: null,
  product_type: "CAR",
  product_id: "car-1",
  client_id: "customer-1",
  specialist_id: "specialist-1",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  client: { id: "customer-1", name: "Cliente" },
  specialist: { id: "specialist-1", name: "Especialista" },
};

function renderCard(
  process: Process = baseProcess,
  props: {
    isClientView?: boolean;
    isExpanded?: boolean;
    onStatusUpdated?: () => void;
    onUploadDocuments?: () => void;
    adminJourney?: boolean;
  } = {},
) {
  return render(
    <MemoryRouter>
      <ProcessCard process={process} {...props} />
    </MemoryRouter>,
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

describe("ProcessCard appointment time actions", () => {
  beforeEach(() => {
    vi.mocked(getProcessCompletionReason).mockResolvedValue(null);
    vi.mocked(getProcessWithActiveContract).mockResolvedValue({
      activeContract: null,
    });
    vi.mocked(getMeetingByProcess).mockResolvedValue(null);
    vi.mocked(confirmAppointment).mockResolvedValue({
      processId: "process-1",
      status: "SCHEDULING",
      appointment_status: "SCHEDULED",
    });
    vi.mocked(rescheduleAppointment).mockResolvedValue({} as never);
    vi.mocked(rejectProcess).mockResolvedValue({} as never);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows the persisted consultancy reason to the specialist even after product assignment", async () => {
    const reason = "Quero um carro para viagens em família";
    const process = { ...baseProcess, consultancy_reason: reason, notes: "Nota técnica" };
    const { unmount } = renderCard(process);
    expect(screen.getByRole("region", { name: "Motivo da consultoria" }).textContent).toContain(reason);
    unmount();
    renderCard(process, { isClientView: true });
    expect(screen.queryByRole("region", { name: "Motivo da consultoria" })).toBeNull();
  });

  it("keeps legacy processes without a reason readable", () => {
    renderCard(baseProcess);
    expect(screen.queryByRole("region", { name: "Motivo da consultoria" })).toBeNull();
  });

  it("lets only the specialist define a missing email appointment time", () => {
    const { unmount } = renderCard();
    expect(
      screen.getByRole("button", { name: "Alterar e confirmar" }),
    ).toBeTruthy();

    unmount();
    renderCard(baseProcess, { isClientView: true });
    expect(
      screen.queryByRole("button", { name: "Alterar e confirmar" }),
    ).toBeNull();
  });

  it("does not offer manual confirmation for an undated Calendly request", () => {
    renderCard({
      ...baseProcess,
      appointment_scheduling_method: "CALENDLY",
    });

    expect(
      screen.queryByRole("button", { name: "Alterar e confirmar" }),
    ).toBeNull();
    expect(screen.getByText("Aguardando sincronização do Calendly")).toBeTruthy();
  });

  it("tells the client that a pending Calendly request is synchronizing, not awaiting specialist confirmation", () => {
    renderCard(
      {
        ...baseProcess,
        appointment_scheduling_method: "CALENDLY",
      },
      { isClientView: true },
    );

    expect(screen.getByText("Aguardando sincronização do Calendly")).toBeTruthy();
    expect(
      screen.queryByText("Aguardando confirmação do especialista"),
    ).toBeNull();
  });

  it("labels a provisional Calendly datetime as synchronizing", () => {
    renderCard(
      {
        ...baseProcess,
        appointment_scheduling_method: "CALENDLY",
        appointment_datetime: "2099-09-20T17:30:00.000Z",
      },
      { isClientView: true },
    );

    expect(
      screen.getAllByText(/aguardando sincronização do Calendly/i),
    ).toHaveLength(2);
    expect(
      screen.queryByText(/aguardando confirmação do especialista/i),
    ).toBeNull();
  });

  it("lets the specialist recover a legacy undated request", () => {
    renderCard({
      ...baseProcess,
      appointment_scheduling_method: null,
    });

    expect(
      screen.getByRole("button", { name: "Alterar e confirmar" }),
    ).toBeTruthy();
    expect(
      screen.queryByText("Aguardando sincronização do Calendly"),
    ).toBeNull();
  });

  it("confirms the time selected by the specialist", async () => {
    const onStatusUpdated = vi.fn();
    renderCard(baseProcess, { onStatusUpdated });

    fireEvent.click(
      screen.getByRole("button", { name: "Alterar e confirmar" }),
    );
    fireEvent.change(screen.getByLabelText("Data e hora"), {
      target: { value: "2099-09-20T14:30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar horário" }));

    await waitFor(() => {
      expect(confirmAppointment).toHaveBeenCalledWith(
        "process-1",
        new Date("2099-09-20T14:30").toISOString(),
      );
      expect(onStatusUpdated).toHaveBeenCalledOnce();
    });
  });

  it("offers the single definitive reschedule and submits it", async () => {
    const onStatusUpdated = vi.fn();
    renderCard(
      {
        ...baseProcess,
        appointment_status: "SCHEDULED",
        appointment_datetime: "2099-09-20T17:30:00.000Z",
      },
      { onStatusUpdated },
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Alterar horário" }),
    );
    expect(
      screen.getByText(/Esta é a única alteração permitida/i),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Data e hora"), {
      target: { value: "2099-09-21T16:00" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Confirmar alteração" }),
    );

    await waitFor(() => {
      expect(rescheduleAppointment).toHaveBeenCalledWith(
        "appointment-1",
        new Date("2099-09-21T16:00").toISOString(),
      );
      expect(onStatusUpdated).toHaveBeenCalledOnce();
    });
  });

  it("replaces rescheduling with a definitive status after it was used", () => {
    renderCard({
      ...baseProcess,
      appointment_status: "SCHEDULED",
      appointment_datetime: "2099-09-20T17:30:00.000Z",
      specialist_rescheduled_at: "2026-09-16T20:00:00.000Z",
      specialist_rescheduled_from: "2099-09-19T17:30:00.000Z",
    });

    expect(
      screen.queryByRole("button", { name: "Alterar horário" }),
    ).toBeNull();
    expect(screen.getByText("Horário alterado definitivamente")).toBeTruthy();
  });

  it("keeps the modal open on backend errors and does not report success", async () => {
    const onStatusUpdated = vi.fn();
    vi.mocked(confirmAppointment).mockRejectedValue({
      response: {
        data: { error: { message: "Esse horário não está disponível." } },
      },
    });
    renderCard(baseProcess, { onStatusUpdated });

    fireEvent.click(
      screen.getByRole("button", { name: "Alterar e confirmar" }),
    );
    fireEvent.change(screen.getByLabelText("Data e hora"), {
      target: { value: "2099-09-20T14:30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar horário" }));

    expect(
      await screen.findByText("Esse horário não está disponível."),
    ).toBeTruthy();
    expect(screen.getByLabelText("Data e hora")).toBeTruthy();
    expect(onStatusUpdated).not.toHaveBeenCalled();
  });

  it("refreshes the meeting action when the polled process changes", async () => {
    const scheduledProcess = {
      ...baseProcess,
      appointment_status: "SCHEDULED" as const,
      appointment_datetime: "2099-09-20T17:30:00.000Z",
    };
    vi.mocked(getMeetingByProcess)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "meeting-1",
        process_id: scheduledProcess.id,
        meet_link: "https://meet.example/1",
        started_at: "2026-09-16T20:00:00.000Z",
      });

    const view = renderCard(scheduledProcess, { isClientView: true });
    await waitFor(() => expect(getMeetingByProcess).toHaveBeenCalledTimes(1));

    view.rerender(
      <MemoryRouter>
        <ProcessCard
          process={{ ...scheduledProcess }}
          isClientView
        />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("button", { name: "Entrar Reunião" }),
    ).toBeTruthy();
    expect(getMeetingByProcess).toHaveBeenCalledTimes(2);
  });

  it("confirms the exact stored ISO without consuming rescheduling", async () => {
    const appointment_datetime = "2099-09-20T14:30:45.123-03:00";
    const onStatusUpdated = vi.fn();
    renderCard({ ...baseProcess, appointment_datetime }, { onStatusUpdated });
    expect(screen.getByRole("button", { name: "Alterar e confirmar" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar horário" }));
    await waitFor(() => expect(confirmAppointment).toHaveBeenCalledWith(baseProcess.id, appointment_datetime));
    expect(onStatusUpdated).toHaveBeenCalledOnce();
    expect(rescheduleAppointment).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("prefills change-and-confirm and calls the canonical endpoint", async () => {
    const appointment_datetime = "2099-09-20T14:30:45.123-03:00";
    renderCard({ ...baseProcess, appointment_datetime });
    fireEvent.click(screen.getByRole("button", { name: "Alterar e confirmar" }));
    expect((screen.getByLabelText("Data e hora") as HTMLInputElement).value).toBe(isoToLocalDateTimeInput(appointment_datetime));
    expect(screen.queryByText(/única alteração permitida/i)).toBeNull();
    fireEvent.change(screen.getByLabelText("Data e hora"), { target: { value: "2099-09-21T16:00" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirmar horário" }));
    await waitFor(() => expect(confirmAppointment).toHaveBeenCalledWith(baseProcess.id, new Date("2099-09-21T16:00").toISOString()));
    expect(rescheduleAppointment).not.toHaveBeenCalled();
  });

  it("opens change-and-confirm after a direct 409 and keeps conflict inline", async () => {
    const appointment_datetime = "2099-09-20T17:30:00.000Z";
    vi.mocked(confirmAppointment).mockRejectedValue({ response: { status: 409, data: { error: { message: "Horário ocupado. Escolha outro horário." } } } });
    const onStatusUpdated = vi.fn();
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    renderCard({ ...baseProcess, appointment_datetime }, { onStatusUpdated });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar horário" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("alert").textContent).toContain("Horário ocupado");
    expect((screen.getByLabelText("Data e hora") as HTMLInputElement).value).toBe(isoToLocalDateTimeInput(appointment_datetime));
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar horário" }));
    await waitFor(() => expect(confirmAppointment).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(onStatusUpdated).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it("keeps a non-conflict direct error inline without opening the modal", async () => {
    vi.mocked(confirmAppointment).mockRejectedValue({ response: { status: 500, data: { error: { message: "Falha temporária." } } } });
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    renderCard({ ...baseProcess, appointment_datetime: "2099-09-20T17:30:00.000Z" });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar horário" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Falha temporária");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it("disables both confirmation actions and reject while a direct request is pending", async () => {
    let resolve!: (value: Awaited<ReturnType<typeof confirmAppointment>>) => void;
    vi.mocked(confirmAppointment).mockImplementation(() => new Promise((done) => { resolve = done; }));
    renderCard({ ...baseProcess, appointment_datetime: "2099-09-20T17:30:00.000Z" });
    const confirm = screen.getByRole("button", { name: "Confirmar horário" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Alterar e confirmar" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Recusar" }) as HTMLButtonElement).disabled).toBe(true);
    expect(confirmAppointment).toHaveBeenCalledOnce();
    await act(async () => resolve({ processId: baseProcess.id, status: "SCHEDULING", appointment_status: "SCHEDULED" }));
  });

  it("keeps meeting and later reschedule actions in SCHEDULED plus SCHEDULING", async () => {
    renderCard({ ...baseProcess, appointment_status: "SCHEDULED", appointment_datetime: "2099-09-20T17:30:00.000Z" });
    expect(await screen.findByRole("button", { name: "Iniciar Reunião" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Alterar horário" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirmar horário" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Alterar e confirmar" })).toBeNull();
    expect(screen.queryByText("Solicitação de agendamento")).toBeNull();
  });

  it("offers only the authorized manual transition from negotiation", () => {
    renderCard({ ...baseProcess, status: "NEGOTIATION" }, { isExpanded: true });

    fireEvent.click(screen.getByRole("button", { name: "Alterar Status" }));

    const statusSelect = screen.getByLabelText(/Novo Status/i);
    const options = within(statusSelect).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Documentação",
    ]);
    expect(screen.queryByRole("option", { name: "Agendamento" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Negociação" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Concluído" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Rejeitado" })).toBeNull();
  });

  it.each(["SCHEDULING", "PROCESSING_CONTRACT", "DOCUMENTATION", "COMPLETED", "REJECTED"] as const)(
    "hides the status pencil when %s has no manual transition",
    (status) => {
      renderCard({ ...baseProcess, status }, { isExpanded: true });

      expect(
        screen.queryByRole("button", { name: "Alterar Status" }),
      ).toBeNull();
    },
  );

  it("keeps rejection separate from the status selector", async () => {
    renderCard(
      {
        ...baseProcess,
        status: "DOCUMENTATION",
        appointment_status: "COMPLETED",
      },
      { isExpanded: true },
    );

    expect(
      screen.queryByRole("button", { name: "Alterar Status" }),
    ).toBeNull();
    fireEvent.click(
      await screen.findByRole("button", { name: "Recusar processo" }),
    );
    expect(screen.getByText("Rejeitar Processo")).toBeTruthy();
    expect(screen.queryByLabelText(/Novo Status/i)).toBeNull();
  });

  it.each(["PENDING", "SCHEDULED"] as const)(
    "does not offer process rejection while an appointment is %s",
    (appointment_status) => {
      renderCard(
        {
          ...baseProcess,
          appointment_status,
          appointment_datetime: "2099-09-20T17:30:00.000Z",
        },
        { isExpanded: true },
      );

      expect(
        screen.queryByRole("button", { name: "Recusar processo" }),
      ).toBeNull();
      if (appointment_status === "PENDING") {
        expect(screen.getByRole("button", { name: "Recusar" })).toBeTruthy();
      }
    },
  );

  it.each([
    { actor: "specialist", isClientView: false, status: "NEGOTIATION" as const },
    { actor: "customer", isClientView: true, status: "NEGOTIATION" as const },
    { actor: "specialist", isClientView: false, status: "DOCUMENTATION" as const },
  ])(
    "lets the $actor reject in $status after the meeting time even if the appointment is still SCHEDULED",
    async ({ isClientView, status }) => {
      renderCard(
        {
          ...baseProcess,
          status,
          appointment_status: "SCHEDULED",
          appointment_datetime: "2026-01-01T10:00:00.000Z",
        },
        { isClientView },
      );

      fireEvent.click(
        await screen.findByRole("button", { name: "Recusar processo" }),
      );
      expect(screen.getByText("Rejeitar Processo")).toBeTruthy();
    },
  );

  describe("confirmed appointment whose meeting did not happen", () => {
    const noShow: Process = {
      ...baseProcess,
      appointment_status: "SCHEDULED",
      appointment_datetime: "2026-01-01T10:00:00.000Z",
    };

    it("lets the specialist reject after the scheduled time", async () => {
      renderCard(noShow);

      fireEvent.click(
        await screen.findByRole("button", { name: "Recusar processo" }),
      );
      expect(screen.getByText(/A reunião não aconteceu\?/)).toBeTruthy();
      const submit = screen.getByRole<HTMLButtonElement>("button", {
        name: "Confirmar Rejeição",
      });
      expect(submit.disabled).toBe(true);
      fireEvent.click(screen.getByLabelText("Não aconteceu"));
      fireEvent.click(submit);
      await waitFor(() =>
        expect(rejectProcess).toHaveBeenCalledWith(noShow.id, undefined, false),
      );
    });

    it("lets the specialist reject with the room still open", async () => {
      vi.mocked(getMeetingByProcess).mockResolvedValue({
        id: "meeting-active",
        process_id: baseProcess.id,
        meet_link: "https://meet.example/active",
        started_at: "2026-01-01T10:00:00.000Z",
        ended_at: null,
        is_active: true,
      });
      renderCard(noShow);

      fireEvent.click(
        await screen.findByRole("button", { name: "Recusar processo" }),
      );
      fireEvent.click(screen.getByLabelText(/^Aconteceu/));
      fireEvent.click(
        screen.getByRole("button", { name: "Confirmar Rejeição" }),
      );
      await waitFor(() =>
        expect(rejectProcess).toHaveBeenCalledWith(noShow.id, undefined, true),
      );
    });

    it("requires a reason, and lets it be typed, in the admin journey", async () => {
      renderCard(noShow, { adminJourney: true });

      fireEvent.click(
        await screen.findByRole("button", { name: "Recusar processo" }),
      );
      const reason = screen.getByLabelText<HTMLTextAreaElement>(
        /Motivo da Rejeição/i,
      );
      const submit = screen.getByRole<HTMLButtonElement>("button", {
        name: "Confirmar Rejeição",
      });
      expect(reason.disabled).toBe(false);
      expect(submit.disabled).toBe(true);

      fireEvent.change(reason, { target: { value: "Cliente não compareceu" } });
      expect(submit.disabled).toBe(true);
      fireEvent.click(screen.getByLabelText("Não aconteceu"));
      fireEvent.click(submit);
      await waitFor(() =>
        expect(rejectProcess).toHaveBeenCalledWith(
          noShow.id,
          "Cliente não compareceu",
          false,
        ),
      );
    });

    it.each([
      ["to the client", {}, { isClientView: true }, null],
      [
        "before the scheduled time",
        { appointment_datetime: "2099-09-20T17:30:00.000Z" },
        {},
        null,
      ],
      [
        "to the client while the meeting is open",
        {},
        { isClientView: true },
        {
          id: "meeting-active",
          process_id: baseProcess.id,
          meet_link: "https://meet.example/active",
          started_at: "2026-01-01T10:00:00.000Z",
          ended_at: null,
          is_active: true,
        },
      ],
    ])("does not offer it %s", async (_label, overrides, props, meeting) => {
      vi.mocked(getMeetingByProcess).mockResolvedValue(meeting);
      renderCard({ ...noShow, ...overrides }, props);

      await waitFor(() => expect(getMeetingByProcess).toHaveBeenCalledOnce());
      await act(async () => {});
      expect(
        screen.queryByRole("button", { name: "Recusar processo" }),
      ).toBeNull();
      expect(screen.queryByText(/A reunião não aconteceu\?/)).toBeNull();
    });

    it("stops announcing the meeting once its appointment is cancelled", async () => {
      renderCard({
        ...noShow,
        status: "REJECTED",
        appointment_status: "CANCELLED",
      });

      await act(async () => {});
      expect(screen.queryByText(/Reunião agendada para/)).toBeNull();
    });
  });

  it("offers rejection for an early meeting already ended with the appointment still SCHEDULED", async () => {
    vi.mocked(getMeetingByProcess).mockResolvedValue({
      id: "meeting-ended",
      process_id: baseProcess.id,
      meet_link: "https://meet.example/ended",
      started_at: "2026-09-16T20:00:00.000Z",
      ended_at: "2026-09-16T21:00:00.000Z",
      is_active: false,
    });
    renderCard({
      ...baseProcess,
      status: "NEGOTIATION",
      appointment_status: "SCHEDULED",
      appointment_datetime: "2099-09-20T17:30:00.000Z",
    });

    expect(
      await screen.findByRole("button", { name: "Recusar processo" }),
    ).toBeTruthy();
  });

  it("does not offer rejection in NEGOTIATION while the meeting is still to come", async () => {
    renderCard({
      ...baseProcess,
      status: "NEGOTIATION",
      appointment_status: "SCHEDULED",
      appointment_datetime: "2099-09-20T17:30:00.000Z",
    });

    await waitFor(() => expect(getMeetingByProcess).toHaveBeenCalledOnce());
    await act(async () => {});
    expect(
      screen.queryByRole("button", { name: "Recusar processo" }),
    ).toBeNull();
  });

  it("lets only the specialist close a meeting left open after the process advanced", async () => {
    vi.mocked(getMeetingByProcess).mockResolvedValue({
      id: "meeting-active",
      process_id: baseProcess.id,
      meet_link: "https://meet.example/active",
      started_at: "2026-09-16T20:00:00.000Z",
      ended_at: null,
      is_active: true,
    });
    vi.mocked(markConversationDone).mockResolvedValue({
      processTransition: { requires_product_selection: false },
    } as never);
    const onStatusUpdated = vi.fn();
    const process = {
      ...baseProcess,
      status: "NEGOTIATION" as const,
      appointment_status: "SCHEDULED" as const,
      appointment_datetime: "2026-01-01T10:00:00.000Z",
    };

    const { unmount } = renderCard(process, { onStatusUpdated });
    fireEvent.click(
      await screen.findByRole("button", { name: "Já conversei com o cliente" }),
    );
    await waitFor(() => expect(onStatusUpdated).toHaveBeenCalledOnce());
    expect(markConversationDone).toHaveBeenCalledWith(process.id);
    expect(
      screen.queryByRole("button", { name: "Recusar processo" }),
    ).toBeNull();
    unmount();

    renderCard(process, { isClientView: true });
    await act(async () => {});
    expect(
      screen.queryByRole("button", { name: "Já conversei com o cliente" }),
    ).toBeNull();
  });

  it("does not offer process rejection while a meeting is active", async () => {
    vi.mocked(getMeetingByProcess).mockResolvedValue({
      id: "meeting-active",
      process_id: baseProcess.id,
      meet_link: "https://meet.example/active",
      started_at: "2026-09-16T20:00:00.000Z",
      ended_at: null,
      is_active: true,
    });
    renderCard(
      {
        ...baseProcess,
        appointment_status: "COMPLETED",
        appointment_datetime: "2099-09-20T17:30:00.000Z",
      },
      { isExpanded: true },
    );

    await waitFor(() => expect(getMeetingByProcess).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Recusar processo" }),
      ).toBeNull(),
    );
  });

  it.each([
    { actor: "specialist", isClientView: false },
    { actor: "customer", isClientView: true },
  ])("lets the $actor reject a safe process without expanding the card", async ({ isClientView }) => {
    renderCard(
      {
        ...baseProcess,
        status: "DOCUMENTATION",
        appointment_status: "COMPLETED",
      },
      { isClientView },
    );

    expect(
      await screen.findByRole("button", { name: "Recusar processo" }),
    ).toBeTruthy();
  });

  it.each([null, "CANCELLED", "COMPLETED"] as const)(
    "keeps rejection fail-closed until meeting lookup completes for appointment %s",
    async (appointment_status) => {
      const lookup = deferred<null>();
      vi.mocked(getMeetingByProcess).mockReturnValue(lookup.promise);
      renderCard({
        ...baseProcess,
        status: "DOCUMENTATION",
        appointment_status,
      });

      expect(getMeetingByProcess).toHaveBeenCalledWith(baseProcess.id);
      expect(
        screen.queryByRole("button", { name: "Recusar processo" }),
      ).toBeNull();

      lookup.resolve(null);
      expect(
        await screen.findByRole("button", { name: "Recusar processo" }),
      ).toBeTruthy();
    },
  );

  it("keeps rejection fail-closed when meeting lookup fails", async () => {
    vi.mocked(getMeetingByProcess).mockRejectedValue(
      new Error("meeting lookup unavailable"),
    );
    renderCard({
      ...baseProcess,
      status: "DOCUMENTATION",
      appointment_status: "COMPLETED",
    });

    await waitFor(() => expect(getMeetingByProcess).toHaveBeenCalledOnce());
    expect(
      screen.queryByRole("button", { name: "Recusar processo" }),
    ).toBeNull();
  });

  it("allows rejection after the meeting is known to be ended", async () => {
    vi.mocked(getMeetingByProcess).mockResolvedValue({
      id: "meeting-ended",
      process_id: baseProcess.id,
      meet_link: "https://meet.example/ended",
      started_at: "2026-09-16T20:00:00.000Z",
      ended_at: "2026-09-16T21:00:00.000Z",
      is_active: false,
    });
    renderCard({
      ...baseProcess,
      status: "DOCUMENTATION",
      appointment_status: "COMPLETED",
    });

    expect(
      await screen.findByRole("button", { name: "Recusar processo" }),
    ).toBeTruthy();
  });

  it("uses the same manual-transition guard for the advance action", () => {
    renderCard(
      {
        ...baseProcess,
        status: "NEGOTIATION",
        product_type: null,
        product_id: null,
      },
      { isExpanded: true },
    );

    expect(
      screen.queryByRole("button", { name: "Alterar Status" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Avançar processo" }),
    ).toBeNull();
  });

  it("opens an announced rejection dialog and restores focus after Escape", async () => {
    renderCard({
      ...baseProcess,
      status: "DOCUMENTATION",
      appointment_status: "COMPLETED",
    });
    const trigger = await screen.findByRole("button", {
      name: "Recusar processo",
    });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", {
      name: "Rejeitar Processo",
    });
    expect(within(dialog).getByRole("alert")).toBeTruthy();
    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("submits the rejection reason once while busy and reports success", async () => {
    const request = deferred<Awaited<ReturnType<typeof rejectProcess>>>();
    const onStatusUpdated = vi.fn();
    vi.mocked(rejectProcess).mockReturnValue(request.promise);
    renderCard(
      {
        ...baseProcess,
        status: "DOCUMENTATION",
        appointment_status: "COMPLETED",
      },
      { onStatusUpdated },
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Recusar processo" }),
    );
    fireEvent.change(screen.getByLabelText(/Motivo da Rejeição/i), {
      target: { value: "Cliente desistiu" },
    });
    const submit = screen.getByRole("button", {
      name: "Confirmar Rejeição",
    });
    fireEvent.click(submit);
    fireEvent.click(submit);

    expect(rejectProcess).toHaveBeenCalledOnce();
    expect(rejectProcess).toHaveBeenCalledWith(
      baseProcess.id,
      "Cliente desistiu",
      undefined,
    );
    expect((screen.getByLabelText(/Motivo da Rejeição/i) as HTMLTextAreaElement).disabled).toBe(true);
    expect(onStatusUpdated).not.toHaveBeenCalled();

    await act(async () => request.resolve({} as Process));
    await waitFor(() => expect(onStatusUpdated).toHaveBeenCalledOnce());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps a rejection error inline without reporting success", async () => {
    const onStatusUpdated = vi.fn();
    vi.mocked(rejectProcess).mockRejectedValue(
      new Error("Não foi possível recusar agora."),
    );
    renderCard(
      {
        ...baseProcess,
        status: "DOCUMENTATION",
        appointment_status: "CANCELLED",
      },
      { onStatusUpdated },
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Recusar processo" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirmar Rejeição" }),
    );

    expect(
      await screen.findByText("Não foi possível recusar agora."),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("dialog")).getAllByRole("alert"),
    ).toHaveLength(2);
    expect(onStatusUpdated).not.toHaveBeenCalled();
  });

  it.each([
    {
      error: Object.assign(new Error("Request failed with status code 500"), {
        friendlyMessage: "Serviço temporariamente indisponível. Tente novamente em instantes.",
        response: { data: { message: "internal database detail" } },
      }),
      expected: "Serviço temporariamente indisponível. Tente novamente em instantes.",
    },
    {
      error: Object.assign(new Error("Request failed with status code 409"), {
        response: { data: { message: "Este processo já foi rejeitado." } },
      }),
      expected: "Este processo já foi rejeitado.",
    },
  ])("shows the safe rejection API message instead of the Axios transport message", async ({ error, expected }) => {
    vi.mocked(rejectProcess).mockRejectedValue(error);
    renderCard({
      ...baseProcess,
      status: "DOCUMENTATION",
      appointment_status: "CANCELLED",
    });

    fireEvent.click(
      await screen.findByRole("button", { name: "Recusar processo" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirmar Rejeição" }),
    );

    expect(await screen.findByText(expected)).toBeTruthy();
    expect(screen.queryByText(error.message)).toBeNull();
  });

  it.each(["(11) 98765-4321", "11987654321", "+55 11 98765-4321", "5511987654321"])("renders safe WhatsApp and the client phone %s in the local format", async (phone) => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    renderCard({ ...baseProcess, client: { ...baseProcess.client!, email: "cliente@example.com", phone } });
    const link = screen.getByRole("link", { name: /WhatsApp/i });
    expect(link.getAttribute("href")).toBe("https://wa.me/5511987654321");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText("(11) 98765-4321")).toBeTruthy();
    expect(screen.queryByText(/\(55\)|\+55/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copiar telefone do cliente: (11) 98765-4321" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("(11) 98765-4321"));
  });

  it("shows a non-Brazilian phone as stored, without a WhatsApp link to a wrong number", () => {
    renderCard({ ...baseProcess, client: { ...baseProcess.client!, phone: " +1 415 555 0100 " } });
    expect(screen.getByText("+1 415 555 0100")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /WhatsApp/i })).toBeNull();
  });

  it.each(["123", "ligar para ramal 42", null])("never generates WhatsApp for invalid/absent phone %s", (phone) => {
    renderCard({ ...baseProcess, client: { ...baseProcess.client!, phone } });
    expect(screen.queryByRole("link", { name: /WhatsApp/i })).toBeNull();
    if (phone) expect(screen.getByText(phone)).toBeTruthy();
    else expect(screen.queryByRole("button", { name: /Copiar telefone/i })).toBeNull();
  });

  it.each([
    { appointment_status: "CANCELLED" as const },
    { appointment_status: null },
    { appointment_status: undefined },
    { appointment_id: null },
  ])("does not offer confirmation outside an attached pending appointment: %j", (overrides) => {
    renderCard({ ...baseProcess, appointment_datetime: "2099-09-20T17:30:00.000Z", ...overrides });
    expect(screen.queryByRole("button", { name: "Confirmar horário" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Alterar e confirmar" })).toBeNull();
    expect(screen.queryByText("Solicitação de agendamento")).toBeNull();
  });

  it.each(["Cancelar", "Fechar", "Escape"])("returns focus to the change-and-confirm trigger after %s", async (action) => {
    renderCard({ ...baseProcess, appointment_datetime: "2099-09-20T17:30:00.000Z" });
    const trigger = screen.getByRole("button", { name: "Alterar e confirmar" });
    trigger.focus();
    fireEvent.click(trigger);
    expect(await screen.findByRole("dialog")).toBeTruthy();
    if (action === "Escape") fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    else fireEvent.click(screen.getByRole("button", { name: action }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("returns focus to direct confirmation after dismissing its 409 recovery", async () => {
    vi.mocked(confirmAppointment).mockRejectedValue({ response: { status: 409, data: { error: { message: "Escolha outro horário." } } } });
    renderCard({ ...baseProcess, appointment_datetime: "2099-09-20T17:30:00.000Z" });
    const trigger = screen.getByRole("button", { name: "Confirmar horário" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("keeps modal and card controls busy during changed confirmation", async () => {
    let resolve!: (value: Awaited<ReturnType<typeof confirmAppointment>>) => void;
    vi.mocked(confirmAppointment).mockImplementation(() => new Promise((done) => { resolve = done; }));
    renderCard({ ...baseProcess, appointment_datetime: "2099-09-20T17:30:00.000Z" });
    fireEvent.click(screen.getByRole("button", { name: "Alterar e confirmar" }));
    const dialog = screen.getByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: "Confirmar horário" }) as HTMLButtonElement;
    fireEvent.click(submit);
    expect(submit.disabled).toBe(true);
    expect((screen.getByLabelText("Data e hora") as HTMLInputElement).disabled).toBe(true);
    expect((within(dialog).getByRole("button", { name: "Cancelar" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(dialog).getByRole("button", { name: "Fechar" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    await act(async () => resolve({ processId: baseProcess.id, status: "SCHEDULING", appointment_status: "SCHEDULED" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(rescheduleAppointment).not.toHaveBeenCalled();
  });

  it("hides send contract after an active envelope was sent", async () => {
    vi.mocked(getProcessWithActiveContract).mockResolvedValue({
      activeContract: { id: "contract-1", provider_status: "sent" },
    } as never);
    renderCard(
      { ...baseProcess, status: "DOCUMENTATION" },
      { onUploadDocuments: vi.fn() },
    );
    await waitFor(() => {
      expect(screen.getByText(/Estado externo:/)).toBeTruthy();
      expect(screen.queryAllByRole("button", { name: "Enviar Contrato" })).toHaveLength(0);
    });
  });

  it("offers a new contract after the previous envelope was voided", async () => {
    vi.mocked(getProcessWithActiveContract).mockResolvedValue({
      activeContract: { id: "contract-1", provider_status: "VOIDED" },
    } as never);
    renderCard(
      { ...baseProcess, status: "DOCUMENTATION" },
      { onUploadDocuments: vi.fn() },
    );
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Enviar Contrato" }).length).toBeGreaterThan(0),
    );
  });
});
