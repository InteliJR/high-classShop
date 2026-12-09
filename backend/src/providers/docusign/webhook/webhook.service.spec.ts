import { ProcessStatus, ProviderStatus } from '@prisma/client';
import { DocuSignWebhookService } from './webhook.service';

const completedPayload = {
  event: 'envelope-completed',
  generatedDateTime: '2026-09-04T12:00:00.000Z',
  retryCount: 0,
  configurationId: 1,
  apiVersion: 'v2.1',
  data: { envelopeId: 'envelope-1', accountId: 'account-1', userId: 'user-1' },
};

describe('DocuSignWebhookService monotonic convergence', () => {
  it('returns a retryable error when the webhook arrives before local insertion', async () => {
    const prisma = {
      contract: { findFirst: jest.fn().mockResolvedValue(null) },
    } as any;
    const service = new DocuSignWebhookService(prisma, {} as any);

    await expect(
      service.handleEnvelopeStatusChanged(completedPayload),
    ).rejects.toMatchObject({ status: 503 });
  });

  it('does not downgrade a completed contract with a delayed delivered event', async () => {
    const prisma = {
      contract: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'contract-1',
          process_id: 'process-1',
          provider_status: ProviderStatus.COMPLETED,
          status: 'SIGNED',
        }),
      },
      $transaction: jest.fn(),
    } as any;
    const service = new DocuSignWebhookService(prisma, {} as any);

    await service.handleEnvelopeStatusChanged({
      ...completedPayload,
      event: 'envelope-delivered',
    });

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // Antes caíam no ERROR do mapper e recusavam o contrato no meio da assinatura.
  it.each([
    'recipient-sent',
    'recipient-completed',
    'envelope-resent',
    'envelope-corrected',
  ])('ignora o evento %s sem mexer no contrato', async (event) => {
    const prisma = {
      contract: { findFirst: jest.fn() },
      $transaction: jest.fn(),
    } as any;
    const service = new DocuSignWebhookService(prisma, {} as any);

    await service.handleEnvelopeStatusChanged({ ...completedPayload, event });

    expect(prisma.contract.findFirst).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // Recusa e cancelamento continuam encerrando a venda depois do filtro acima.
  it.each([
    ['envelope-declined', ProviderStatus.DECLINED, 'CLIENT_DECLINED'],
    ['envelope-voided', ProviderStatus.VOIDED, 'CONTRACT_VOIDED'],
  ])(
    '%s recusa o contrato e o processo',
    async (event, providerStatus, reason) => {
      const contractUpdate = jest.fn().mockResolvedValue({ count: 1 });
      const processUpdate = jest.fn().mockResolvedValue({ count: 1 });
      const historyCreate = jest.fn().mockResolvedValue({});
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ locked: null }]),
        contract: {
          updateMany: contractUpdate,
          findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'contract-1' }),
        },
        process: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'process-1',
            status: ProcessStatus.DOCUMENTATION,
            active_contract_id: 'contract-1',
            removed_at: null,
          }),
          updateMany: processUpdate,
        },
        processStatusHistory: { create: historyCreate },
      };
      const prisma = {
        contract: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'contract-1',
            process_id: 'process-1',
            provider_status: ProviderStatus.SENT,
            status: 'PENDING',
            provider_meta: {},
            signed_at: null,
          }),
          findUnique: jest.fn().mockResolvedValue(null),
        },
        $transaction: jest
          .fn()
          .mockImplementation(async (callback) => callback(tx)),
      } as any;

      await new DocuSignWebhookService(
        prisma,
        {} as any,
      ).handleEnvelopeStatusChanged({ ...completedPayload, event });

      expect(contractUpdate).toHaveBeenCalledWith({
        where: { id: 'contract-1', provider_status: ProviderStatus.SENT },
        data: expect.objectContaining({
          provider_status: providerStatus,
          status: 'REJECTED',
        }),
      });
      expect(processUpdate).toHaveBeenCalledWith({
        where: { id: 'process-1', removed_at: null },
        data: { status: ProcessStatus.REJECTED, active_contract_id: null },
      });
      expect(historyCreate).toHaveBeenCalledWith({
        data: {
          processId: 'process-1',
          status: ProcessStatus.REJECTED,
          reason,
        },
      });
    },
  );

  it('claims a concurrent terminal webhook once and writes explicit history status', async () => {
    let providerStatus = ProviderStatus.SENT;
    const historyCreate = jest.fn().mockResolvedValue({});
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: null }]),
      contract: {
        updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
          if (providerStatus !== where.provider_status) return { count: 0 };
          providerStatus = data.provider_status;
          return { count: 1 };
        }),
        findUniqueOrThrow: jest.fn().mockImplementation(async () => ({
          id: 'contract-1',
          process_id: 'process-1',
          provider_status: providerStatus,
          status: 'SIGNED',
          signed_at: new Date(),
        })),
      },
      process: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'process-1',
          status: ProcessStatus.DOCUMENTATION,
          active_contract_id: 'contract-1',
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      processStatusHistory: { create: historyCreate },
    };
    const prisma = {
      contract: {
        findFirst: jest.fn().mockImplementation(async () => ({
          id: 'contract-1',
          process_id: 'process-1',
          provider_status: providerStatus,
          status: 'PENDING',
          provider_meta: {},
          signed_at: null,
        })),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      $transaction: jest
        .fn()
        .mockImplementation(async (callback) => callback(tx)),
    } as any;
    const service = new DocuSignWebhookService(prisma, {} as any);

    await Promise.all([
      service.handleEnvelopeStatusChanged(completedPayload),
      service.handleEnvelopeStatusChanged(completedPayload),
    ]);

    expect(historyCreate).toHaveBeenCalledTimes(1);
    expect(historyCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: ProcessStatus.COMPLETED }),
    });
  });

  it('retries a lost CAS so COMPLETED overtakes a concurrent DELIVERED event', async () => {
    let providerStatus = ProviderStatus.CREATED;
    let contractStatus = 'PENDING';
    let processStatus = ProcessStatus.DOCUMENTATION;
    let initialReads = 0;
    let releaseInitialReads!: () => void;
    const initialReadBarrier = new Promise<void>((resolve) => {
      releaseInitialReads = resolve;
    });
    let releaseDeliveredClaim!: () => void;
    const deliveredClaimed = new Promise<void>((resolve) => {
      releaseDeliveredClaim = resolve;
    });
    const historyCreate = jest.fn().mockResolvedValue({});
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: null }]),
      contract: {
        updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
          if (data.provider_status === ProviderStatus.COMPLETED) {
            await deliveredClaimed;
          }
          if (providerStatus !== where.provider_status) return { count: 0 };
          providerStatus = data.provider_status;
          contractStatus = data.status;
          if (providerStatus === ProviderStatus.DELIVERED) {
            releaseDeliveredClaim();
          }
          return { count: 1 };
        }),
        findUniqueOrThrow: jest.fn().mockImplementation(async () => ({
          id: 'contract-1',
          process_id: 'process-1',
          provider_status: providerStatus,
          status: contractStatus,
          signed_at:
            providerStatus === ProviderStatus.COMPLETED ? new Date() : null,
        })),
      },
      process: {
        findUnique: jest.fn().mockImplementation(async () => ({
          id: 'process-1',
          status: processStatus,
          active_contract_id: 'contract-1',
        })),
        updateMany: jest.fn().mockImplementation(async ({ data }) => {
          if (data.status) processStatus = data.status;
          return { count: 1 };
        }),
      },
      processStatusHistory: { create: historyCreate },
    };
    const prisma = {
      contract: {
        findFirst: jest.fn().mockImplementation(async () => {
          initialReads += 1;
          if (initialReads <= 2) {
            if (initialReads === 2) releaseInitialReads();
            await initialReadBarrier;
          }
          return {
            id: 'contract-1',
            process_id: 'process-1',
            provider_status: providerStatus,
            status: contractStatus,
            provider_meta: {},
            signed_at: null,
          };
        }),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      $transaction: jest
        .fn()
        .mockImplementation(async (callback) => callback(tx)),
    } as any;
    const service = new DocuSignWebhookService(prisma, {} as any);

    await Promise.all([
      service.handleEnvelopeStatusChanged(completedPayload),
      service.handleEnvelopeStatusChanged({
        ...completedPayload,
        event: 'envelope-delivered',
      }),
    ]);

    expect(providerStatus).toBe(ProviderStatus.COMPLETED);
    expect(contractStatus).toBe('SIGNED');
    expect(processStatus).toBe(ProcessStatus.COMPLETED);
    expect(historyCreate).toHaveBeenCalledTimes(1);
  });

  it('returns a retryable error after bounded CAS contention', async () => {
    const contract = {
      id: 'contract-1',
      process_id: 'process-1',
      provider_status: ProviderStatus.CREATED,
      status: 'PENDING',
      provider_meta: {},
      signed_at: null,
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: null }]),
      contract: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      contract: {
        findFirst: jest.fn().mockResolvedValue(contract),
      },
      $transaction: jest
        .fn()
        .mockImplementation(async (callback) => callback(tx)),
    } as any;
    const service = new DocuSignWebhookService(prisma, {} as any);

    await expect(
      service.handleEnvelopeStatusChanged(completedPayload),
    ).rejects.toMatchObject({
      status: 503,
      response: {
        error: { code: 'CONTRACT_WEBHOOK_CONTENTION' },
      },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it('preserva contrato, mas não altera processo removido em webhook atrasado', async () => {
    const contractUpdate = jest.fn().mockResolvedValue({ count: 1 });
    const processUpdate = jest.fn();
    const historyCreate = jest.fn();
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: null }]),
      contract: {
        updateMany: contractUpdate,
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'contract-1' }),
      },
      process: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'process-1',
          status: ProcessStatus.COMPLETED,
          active_contract_id: 'contract-1',
          removed_at: new Date(),
        }),
        updateMany: processUpdate,
      },
      processStatusHistory: { create: historyCreate },
    };
    const prisma = {
      contract: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'contract-1',
          process_id: 'process-1',
          provider_status: ProviderStatus.DELIVERED,
          status: 'PENDING',
          provider_meta: {},
          signed_at: null,
        }),
        findUnique: jest.fn().mockResolvedValue({
          process: { removed_at: new Date() },
        }),
      },
      $transaction: jest
        .fn()
        .mockImplementation(async (callback) => callback(tx)),
    } as any;

    await new DocuSignWebhookService(
      prisma,
      {} as any,
    ).handleEnvelopeStatusChanged(completedPayload);

    expect(contractUpdate).toHaveBeenCalledTimes(1);
    expect(processUpdate).not.toHaveBeenCalled();
    expect(historyCreate).not.toHaveBeenCalled();
  });
});
