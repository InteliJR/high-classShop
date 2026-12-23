import { getConsultancyReason } from './consultancy-reason';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Logger,
  ForbiddenException,
  HttpException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { CreateProcessDTO } from './dto/create-process.dto';
import {
  ProcessResponse,
  ProcessWithProducts,
  Product,
} from './entity/process.response.entity';
import { QueryDto } from 'src/shared/dto/query.dto';
import {
  AppointmentSchedulingMethod,
  Prisma,
  ProcessStatus,
  ProductCurrency,
  ProductType,
  ProviderStatus,
  StatusAgendamento,
  UserRole,
} from '@prisma/client';
import { ProcessesByStatus } from 'src/shared/dto/summary.dto';
import { UpdateProcessDto } from './dto/update-process.dto';
import { ProcessWithHistory } from './entity/process-history.response';
import { NotificationService } from 'src/features/notifications/notification.service';
import { buildNegotiationSnapshotUpdate } from './negotiation-snapshot';
import {
  acquireProductMonetaryLock,
  lockNegotiationProductMoney,
} from '../products/product-monetary-lock';
import { validateSpecialistProductAssociation } from '../products/product-association-validator';
import {
  acquireActiveProcessDedupLock,
  assertNoActiveProcess,
  lockAndAssertNoActiveProcess,
} from './process-dedup-lock';
import { parseDate, isFutureDate } from 'src/shared/utils/date.utils';
import { isISO8601 } from 'class-validator';
import { PENDING_APPOINTMENT_DATETIME_PATTERN } from '../appointments/dto';
import {
  acquireSpecialistScheduleLock,
  assertSpecialistScheduleAvailable,
  completeHeldAppointment,
  SCHEDULE_SLOT_MS,
} from '../appointments/appointment-schedule-lock';
import {
  isMeetingInitializationClaim,
  isStaleMeetingInitializationClaim,
} from '../meetings/meeting-initialization-claim';
import { ActorContext } from 'src/shared/actor-context/actor-context.service';
import { DelegatedActionAuditService } from 'src/shared/actor-context/delegated-action-audit.service';

/**
 * Quem está pedindo a operação. `companyId` só é usado por OFFICE.
 */
export type ProcessesRequester = {
  id: string;
  role: UserRole;
  companyId?: string | null;
};

type ProcessAccessAction = 'read' | 'update-status' | 'reject';

type ProcessAccessRecord = {
  client_id: string;
  specialist_id: string;
  removed_at?: Date | null;
  client?: {
    consultant_id?: string | null;
    company_id?: string | null;
    consultant?: { company_id?: string | null } | null;
  } | null;
};

const PROCESS_STATUS_TRANSITIONS: Record<
  ProcessStatus,
  readonly ProcessStatus[]
> = {
  [ProcessStatus.SCHEDULING]: [ProcessStatus.NEGOTIATION],
  [ProcessStatus.NEGOTIATION]: [ProcessStatus.DOCUMENTATION],
  [ProcessStatus.PROCESSING_CONTRACT]: [],
  [ProcessStatus.DOCUMENTATION]: [],
  [ProcessStatus.COMPLETED]: [],
  [ProcessStatus.REJECTED]: [],
};

/**
 * Dados para abrir um processo em nome de um cliente.
 *
 * `actorLabel` entra nas notas do Appointment e do Process ("consultor",
 * "gerente do escritório") — é o que permite saber depois quem abriu o
 * processo em nome de quem.
 */
export type CreateOnBehalfInput = {
  client_id: string;
  specialist_id: string;
  product_type: 'CAR' | 'BOAT' | 'AIRCRAFT';
  product_id?: string;
  createdBy: string;
  actorLabel: string;
};

function hasScheduledTimePassed(appointment: {
  appointment_datetime: Date | null;
}): boolean {
  return (
    appointment.appointment_datetime != null &&
    appointment.appointment_datetime.getTime() <= Date.now()
  );
}

/**
 * A reunião já aconteceu? Ou foi encerrada na plataforma, ou o horário marcado
 * passou. O segundo critério só vale para quem já saiu de SCHEDULING: antes
 * disso, horário passado pode ser só um não comparecimento.
 */
function hasMeetingTakenPlace(
  appointment: { appointment_datetime: Date | null },
  meetingSession: { ended_at: Date | null } | null | undefined,
): boolean {
  return (
    Boolean(meetingSession?.ended_at) || hasScheduledTimePassed(appointment)
  );
}

@Injectable()
export class ProcessesService {
  private readonly logger = new Logger(ProcessesService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly notificationService: NotificationService,
    @Optional()
    private readonly delegatedAudit?: DelegatedActionAuditService,
  ) {}

  async getAdminClientOptions(search?: string) {
    const normalizedSearch = search?.trim();
    return this.prismaService.user.findMany({
      where: {
        role: UserRole.CUSTOMER,
        is_active: true,
        ...(normalizedSearch
          ? {
              OR: [
                { name: { contains: normalizedSearch, mode: 'insensitive' } },
                {
                  surname: { contains: normalizedSearch, mode: 'insensitive' },
                },
                { email: { contains: normalizedSearch, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      select: { id: true, name: true, surname: true, email: true },
      orderBy: [{ name: 'asc' }, { surname: 'asc' }],
      take: 50,
    });
  }

  private assertRepresentedSpecialist(
    context: ActorContext | undefined,
    specialistId: string,
  ): void {
    if (context && context.specialistId !== specialistId) {
      throw new ForbiddenException(
        'O processo não pertence ao especialista representado.',
      );
    }
  }

  /**
   * Política única de acesso a um processo. Todo papel desconhecido e toda
   * combinação de ação/vínculo não declarada são negados por padrão.
   */
  private assertProcessAccess(
    process: ProcessAccessRecord,
    requester: ProcessesRequester,
    action: ProcessAccessAction,
  ): void {
    if (
      process.removed_at &&
      (action !== 'read' || requester.role !== UserRole.ADMIN)
    ) {
      throw new NotFoundException('Processo não encontrado');
    }
    const isAssignedSpecialist =
      requester.role === UserRole.SPECIALIST &&
      process.specialist_id === requester.id;
    const isClient =
      requester.role === UserRole.CUSTOMER &&
      process.client_id === requester.id;
    const isClientConsultant =
      requester.role === UserRole.CONSULTANT &&
      process.client?.consultant_id === requester.id;
    const isClientOffice =
      requester.role === UserRole.OFFICE &&
      !!requester.companyId &&
      (process.client?.company_id === requester.companyId ||
        process.client?.consultant?.company_id === requester.companyId);

    const allowed =
      requester.role === UserRole.ADMIN ||
      (action === 'read' &&
        (isAssignedSpecialist ||
          isClient ||
          isClientConsultant ||
          isClientOffice)) ||
      (action === 'update-status' &&
        (isAssignedSpecialist || isClientOffice)) ||
      (action === 'reject' && (isAssignedSpecialist || isClient));

    if (!allowed) {
      this.logger.warn(
        `[process-access] negado action=${action} role=${requester.role} user=${requester.id}`,
      );
      throw new ForbiddenException(
        'Você não tem permissão para acessar este processo',
      );
    }
  }

  private assertStatusTransition(
    currentStatus: ProcessStatus,
    nextStatus: ProcessStatus,
  ): void {
    if (!PROCESS_STATUS_TRANSITIONS[currentStatus]?.includes(nextStatus)) {
      throw new BadRequestException(
        `Transição de ${currentStatus} para ${nextStatus} não permitida`,
      );
    }
  }

  private assertManualStatusPreconditions(
    process: ProcessWithProducts & {
      negotiation_currency?: ProductCurrency | null;
      negotiation_product_value?: Prisma.Decimal | null;
    },
    nextStatus: ProcessStatus,
  ): void {
    if (nextStatus !== ProcessStatus.DOCUMENTATION) return;

    const hasNegotiationProduct =
      !!process.product_type &&
      !!this.getProductId(process) &&
      !!this.buildProduct(process);
    const hasNegotiationSnapshot =
      process.negotiation_currency != null &&
      process.negotiation_product_value != null;

    if (!hasNegotiationProduct || !hasNegotiationSnapshot) {
      throw new BadRequestException(
        'O processo precisa de produto e snapshot de negociação antes da documentação',
      );
    }
  }

  private throwStatusTransitionConflict(processId: string): never {
    throw new ConflictException({
      success: false,
      error: {
        code: 'PROCESS_STATUS_TRANSITION_CONFLICT',
        message:
          'O processo foi alterado por outra operação. Recarregue e tente novamente.',
        details: { process_id: processId },
      },
    });
  }

  private async assertNoPendingProposalBeforeDocumentation(
    tx: Prisma.TransactionClient,
    processId: string,
  ): Promise<void> {
    const lockKey = `proposal-process:${processId}`;
    await tx.$queryRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))::text AS locked
    `;
    const pendingRows = await tx.$queryRaw<Array<{ id?: string }>>`
      SELECT "id"::text AS "id"
      FROM "NegotiationProposal"
      WHERE "process_id" = ${processId}::uuid
        AND "status" = 'PENDING'::"ProposalStatus"
      LIMIT 1
      FOR UPDATE
    `;
    const pending = pendingRows.find((row) => typeof row.id === 'string');
    if (pending) {
      throw new ConflictException({
        success: false,
        error: {
          code: 'PENDING_PROPOSAL_BLOCKS_DOCUMENTATION',
          message:
            'Responda a proposta pendente antes de avançar para documentação.',
          details: { proposal_id: pending.id },
        },
      });
    }
  }

  /**
   * Cria um objeto "product" de acordo com o processo enviado
   *
   * @param {ProcessWithProducts} process - processo com o produto car, boats ou aircraft
   * @returns  {Product | null} - retorna o produto específico
   */
  private buildProduct(process: ProcessWithProducts): Product | null {
    // Mapa de acordo com o tipo de produtos existente
    const productMap = {
      CAR: 'car',
      BOAT: 'boat',
      AIRCRAFT: 'aircraft',
    } as const;

    // Consultoria: processo sem produto_type
    if (!process.product_type) return null;

    // Obtém qual é a relação de produto no process
    const relation = productMap[process.product_type];
    if (!relation) return null;

    // Obtém as informações do produto
    const product = process[relation];
    if (!product) return null;

    return {
      id: product.id,
      marca: product.marca,
      modelo: product.modelo,
    };
  }

  /**
   * Helper: Retorna o product_id (car_id, boat_id ou aircraft_id) do processo
   *
   * @param {ProcessWithProducts} process - processo com os produtos includos
   * @returns {string | null} - ID do produto ou null se for consultoria
   */
  private getProductId(process: ProcessWithProducts | any): string | null {
    if (!process.product_type) return null;

    // Retorna o ID específico baseado no tipo de produto
    switch (process.product_type) {
      case 'CAR':
        return process.car_id || null;
      case 'BOAT':
        return process.boat_id || null;
      case 'AIRCRAFT':
        return process.aircraft_id || null;
      default:
        return null;
    }
  }

  /**
   * Telefones da contraparte só ficam disponíveis após a confirmação do
   * agendamento e permanecem visíveis quando ele é concluído.
   */
  private isAppointmentContactVisible(
    status: StatusAgendamento | null | undefined,
  ): boolean {
    return (
      status === StatusAgendamento.SCHEDULED ||
      status === StatusAgendamento.COMPLETED
    );
  }

  private projectSpecialistContacts(
    process: {
      client_id: string;
      status: ProcessStatus;
      appointment?: { status: StatusAgendamento } | null;
      specialist: {
        id: string;
        name: string;
        surname?: string;
        speciality: ProductType | null;
        email?: string | null;
        phone?: string | null;
      };
    },
    requester: { id?: string; role?: string },
  ): ProcessResponse['specialist'] {
    const visible =
      requester.role === UserRole.CUSTOMER &&
      requester.id === process.client_id &&
      process.status !== ProcessStatus.REJECTED &&
      this.isAppointmentContactVisible(process.appointment?.status);

    return {
      id: process.specialist.id,
      name: process.specialist.name,
      surname: process.specialist.surname,
      especialidade: process.specialist.speciality,
      email: visible ? (process.specialist.email?.trim() || null) : null,
      phone: visible ? (process.specialist.phone?.trim() || null) : null,
    };
  }

  private projectClientContacts(
    process: any,
    requester?: { id?: string; role?: string },
  ): ProcessResponse['client'] {
    const visible =
      requester?.role === UserRole.SPECIALIST &&
      requester.id === process.specialist_id &&
      (this.isAppointmentContactVisible(process.appointment?.status) ||
        (process.status === ProcessStatus.SCHEDULING &&
          process.appointment?.status === StatusAgendamento.PENDING &&
          process.appointment?.scheduling_method ===
            AppointmentSchedulingMethod.EMAIL));
    return {
      id: process.client_id,
      name: process.client?.name ?? '',
      ...(visible ? { email: process.client?.email ?? '' } : {}),
      phone: visible ? (process.client?.phone ?? null) : null,
    };
  }

  /**
   * Helper: Retorna descrição formatada do produto para emails
   *
   * @param process - processo com produto incluído
   * @returns string formatada "Marca Modelo"
   */
  private getProductDetails(process: any): string {
    const productMap: Record<string, string> = {
      CAR: 'car',
      BOAT: 'boat',
      AIRCRAFT: 'aircraft',
    };

    const relation = productMap[process.product_type];
    if (!relation || !process[relation]) {
      return 'Produto não especificado';
    }

    const product = process[relation];
    return `${product.marca || ''} ${product.modelo || ''}`.trim() || 'Produto';
  }

  private notifyProcessStatusChange(params: {
    processId: string;
    previousStatus?: string;
    currentStatus: string;
    changedByName?: string;
    reason?: string;
    productDetails?: string;
    client?: {
      email?: string | null;
      name?: string | null;
      surname?: string | null;
    };
    specialist?: {
      email?: string | null;
      name?: string | null;
      surname?: string | null;
    };
  }): void {
    const recipients = [
      {
        email: params.client?.email,
        name: `${params.client?.name || ''} ${params.client?.surname || ''}`.trim(),
      },
      {
        email: params.specialist?.email,
        name: `${params.specialist?.name || ''} ${params.specialist?.surname || ''}`.trim(),
      },
    ].filter((recipient) => Boolean(recipient.email));

    if (!recipients.length) {
      return;
    }

    setImmediate(() => {
      Promise.allSettled(
        recipients.map((recipient) =>
          this.notificationService.sendProcessStatusChangedEmail({
            recipientEmail: recipient.email!,
            recipientName: recipient.name || 'Usuário',
            processId: params.processId,
            previousStatus: params.previousStatus,
            currentStatus: params.currentStatus,
            changedByName: params.changedByName,
            reason: params.reason,
            productDetails: params.productDetails,
          }),
        ),
      ).catch((err) => {
        this.logger.error('Notification failed (non-critical)', {
          method: 'notifyProcessStatusChange',
          processId: params.processId,
          error: err.message,
        });
      });
    });
  }

  /**
   * Autoriza a criação de um processo para um `client_id`.
   *
   * Antes disso o endpoint aceitava qualquer `client_id` de qualquer usuário
   * autenticado: dava para abrir processo em nome de um cliente alheio.
   *
   * Especialistas não usam esta rota genérica: o fluxo legítimo parte de um
   * pedido autenticado do cliente, ou das rotas delegadas de consultor/escritório.
   * Assim, um client_id arbitrário nunca vira um oráculo de dados pessoais.
   *
   * @throws {ForbiddenException} - Sem vínculo com o cliente informado
   */
  private async assertCanCreateFor(
    requester: ProcessesRequester,
    dto: CreateProcessDTO,
  ): Promise<void> {
    const deny = (motivo: string): never => {
      this.logger.warn(
        `[create] acesso negado role=${requester.role} user=${requester.id} client=${dto.client_id}: ${motivo}`,
      );
      throw new ForbiddenException({
        success: false,
        error: {
          code: 403,
          message: 'Você não pode criar processo para este cliente',
          details: { user_id: requester.id, client_id: dto.client_id },
        },
      });
    };

    switch (requester.role) {
      case UserRole.ADMIN:
        return;

      case UserRole.SPECIALIST: {
        // O fluxo legítimo começa pelo pedido autenticado do próprio cliente.
        // Esta rota genérica devolve dados do cliente criado; permitir que o
        // especialista forneça client_id a transformaria em um oráculo de PII.
        deny('especialista deve partir de um pedido do cliente');
        break;
      }

      case UserRole.CUSTOMER:
        if (dto.client_id !== requester.id) {
          deny('cliente só cria processo para si mesmo');
        }
        return;

      case UserRole.CONSULTANT: {
        const client = await this.prismaService.user.findFirst({
          where: {
            id: dto.client_id,
            role: UserRole.CUSTOMER,
            consultant_id: requester.id,
          },
          select: { id: true },
        });
        if (!client) deny('cliente não pertence a este consultor');
        return;
      }

      case UserRole.OFFICE: {
        if (!requester.companyId) deny('escritório sem empresa vinculada');

        // Mesma regra de "cliente do escritório" de OfficeService.listClients.
        const client = await this.prismaService.user.findFirst({
          where: {
            id: dto.client_id,
            role: UserRole.CUSTOMER,
            OR: [
              { consultant: { company_id: requester.companyId } },
              { company_id: requester.companyId },
            ],
          },
          select: { id: true },
        });
        if (!client) deny('cliente não pertence a este escritório');
        return;
      }

      default:
        deny('papel sem regra de criação definida');
    }
  }

  /**
   * Cria um processo, normalmente no status de agendamento
   *
   * @param {CreateProcessDTO} createProcessDto - Dto para criar o processo
   * @param {ProcessesRequester} requester - Quem está criando (autorização)
   * @returns {Promise<ProcessResponse>} - Entidade do processo
   */
  async create(
    createProcessDto: CreateProcessDTO,
    requester: ProcessesRequester,
    context?: ActorContext,
  ): Promise<ProcessResponse> {
    this.logger.log(
      `[create] Iniciando criação de processo para cliente ${createProcessDto.client_id}`,
    );

    await this.assertCanCreateFor(requester, createProcessDto);
    this.assertRepresentedSpecialist(context, createProcessDto.specialist_id);

    const { product_id, client_id, specialist_id, ...dataToSave } =
      createProcessDto;

    // Para processo com produto (não consultoria)
    const hasProduct =
      createProcessDto.product_type && createProcessDto.product_id;

    // Criação de um objeto para incluir na response do processo
    const include = {
      client: true,
      specialist: true,
      aircraft: false,
      car: false,
      boat: false,
    };
    const finalProduct: {
      aircraft_id: string | null;
      boat_id: string | null;
      car_id: string | null;
    } = {
      aircraft_id: null,
      boat_id: null,
      car_id: null,
    };

    // Preenchimento do id e o include do produto de acordo com o tipo dele
    switch (createProcessDto.product_type) {
      case 'AIRCRAFT':
        finalProduct.aircraft_id = createProcessDto.product_id ?? null;
        include.aircraft = true;
        break;
      case 'CAR':
        finalProduct.car_id = createProcessDto.product_id ?? null;
        include.car = true;
        break;
      case 'BOAT':
        finalProduct.boat_id = createProcessDto.product_id ?? null;
        include.boat = true;
        break;
    }

    // Criar o processo e adiciona os status inicial dele na tabela de histórico
    const processCreated = await this.prismaService.$transaction(async (tx) => {
      await validateSpecialistProductAssociation(tx, {
        specialistId: createProcessDto.specialist_id,
        productType: createProcessDto.product_type,
        productId: createProcessDto.product_id,
      });

      await lockAndAssertNoActiveProcess(tx, {
        clientId: client_id,
        specialistId: specialist_id,
        productType: hasProduct ? createProcessDto.product_type : null,
        productId: hasProduct ? createProcessDto.product_id : null,
      });

      let appointmentId: string | undefined;
      if (context?.actorRole === UserRole.ADMIN) {
        const pendingExpiresAt = new Date();
        pendingExpiresAt.setDate(pendingExpiresAt.getDate() + 7);
        const appointment = await tx.appointment.create({
          data: {
            client_id,
            specialist_id,
            product_type: hasProduct ? createProcessDto.product_type : null,
            product_id: hasProduct ? createProcessDto.product_id : null,
            status: StatusAgendamento.PENDING,
            scheduling_method: AppointmentSchedulingMethod.EMAIL,
            user_clicked_at: new Date(),
            pending_expires_at: pendingExpiresAt,
            notes: 'Criado por administrador em nome do especialista.',
          },
        });
        appointmentId = appointment.id;
      }

      const process = await tx.process.create({
        data: {
          specialist_id,
          client_id,
          ...dataToSave,
          ...finalProduct,
          ...(appointmentId ? { appointment_id: appointmentId } : {}),
        },
        include,
      });

      await tx.processStatusHistory.create({
        data: {
          processId: process.id,
          status: process.status,
          changed_by: requester.id,
          changed_at: new Date(),
        },
      });

      if (context && this.delegatedAudit) {
        await this.delegatedAudit.record(
          {
            context,
            action: 'PROCESS_CREATE',
            resourceType: 'PROCESS',
            resourceId: process.id,
            metadata: { appointmentId: appointmentId ?? null },
          },
          tx,
        );
      }

      return process;
    });

    return {
      id: processCreated.id,
      status: processCreated.status,
      product_type: processCreated.product_type,
      product_id: this.getProductId(processCreated),
      client: {
        id: processCreated.client_id,
        email: processCreated.client?.email,
        name: processCreated.client?.name,
      },
      specialist: {
        especialidade: processCreated.specialist.speciality,
        id: processCreated.specialist.id,
        name: processCreated.specialist.name,
      },
      product: this.buildProduct(processCreated),
      created_at: processCreated.created_at,
      notes: processCreated.notes,
    };
  }

  /**
   * Abre um processo em nome de um cliente, junto com o Appointment pendente
   * que permite marcar o horário depois (Calendly).
   *
   * Diferente de `create`, que só grava o Process: sem Appointment o
   * especialista não consegue confirmar o agendamento
   * (`confirmAppointment` exige um) e o processo fica sem caminho natural.
   *
   * Quem chama é responsável por autorizar o vínculo com o cliente ANTES —
   * este método não sabe se o cliente pertence ao consultor ou ao escritório.
   *
   * @throws {NotFoundException} - Especialista inexistente
   * @throws {ConflictException} - Já existe processo/consultoria ativa equivalente
   */
  async createOnBehalfOfClient(input: CreateOnBehalfInput) {
    const productFieldMap = {
      CAR: 'car_id',
      BOAT: 'boat_id',
      AIRCRAFT: 'aircraft_id',
    } as const;
    const productField = input.product_id
      ? productFieldMap[input.product_type]
      : undefined;

    const pendingExpiresAt = new Date();
    pendingExpiresAt.setDate(pendingExpiresAt.getDate() + 7);

    const isConsultancy = !productField || !input.product_id;

    const [, process] = await this.prismaService.$transaction(async (tx) => {
      await validateSpecialistProductAssociation(tx, {
        specialistId: input.specialist_id,
        productType: isConsultancy ? null : input.product_type,
        productId: isConsultancy ? null : input.product_id,
      });

      const processScope = {
        clientId: input.client_id,
        specialistId: input.specialist_id,
        productType: isConsultancy ? null : input.product_type,
        productId: isConsultancy ? null : input.product_id,
      };

      if (isConsultancy) {
        await acquireActiveProcessDedupLock(tx, processScope);
        await assertNoActiveProcess(tx, processScope);
        const existingAppointment = await tx.appointment.findFirst({
          where: {
            client_id: input.client_id,
            specialist_id: input.specialist_id,
            product_type: null,
            product_id: null,
            status: {
              in: [StatusAgendamento.PENDING, StatusAgendamento.SCHEDULED],
            },
          },
        });
        if (existingAppointment) {
          throw new ConflictException({
            success: false,
            error: {
              code: 409,
              message:
                'Já existe um agendamento de consultoria pendente com este especialista',
              details: {
                existing_id: existingAppointment.id,
                existing_status: existingAppointment.status,
              },
            },
          });
        }
      } else {
        await lockAndAssertNoActiveProcess(tx, processScope);
      }

      const appointmentData: any = {
        client_id: input.client_id,
        specialist_id: input.specialist_id,
        appointment_datetime: null,
        status: 'PENDING',
        scheduling_method: AppointmentSchedulingMethod.EMAIL,
        notes: isConsultancy
          ? `Consultoria criada pelo ${input.actorLabel} em nome do cliente (${new Date().toISOString()})`
          : `Processo criado pelo ${input.actorLabel} em nome do cliente (${new Date().toISOString()})`,
        user_clicked_at: new Date(),
        pending_expires_at: pendingExpiresAt,
      };
      if (!isConsultancy) {
        appointmentData.product_type = input.product_type;
        appointmentData.product_id = input.product_id;
      }

      const createdAppointment = await tx.appointment.create({
        data: appointmentData,
      });

      const processData: any = {
        client_id: input.client_id,
        specialist_id: input.specialist_id,
        appointment_id: createdAppointment.id,
        product_type: isConsultancy ? null : input.product_type,
        status: 'SCHEDULING',
        notes: isConsultancy
          ? `Consultoria iniciada pelo ${input.actorLabel} (${new Date().toISOString()})`
          : `Processo iniciado pelo ${input.actorLabel} (${new Date().toISOString()})`,
      };
      if (!isConsultancy && productField && input.product_id) {
        processData[productField] = input.product_id;
      }

      const createdProcess = await tx.process.create({ data: processData });

      await tx.processStatusHistory.create({
        data: {
          processId: createdProcess.id,
          status: 'SCHEDULING',
          changed_by: input.createdBy,
          changed_at: new Date(),
        },
      });

      return [createdAppointment, createdProcess];
    });

    return process;
  }

  /**
   * Retorna os processos de com a contagem total de elementos no banco de dados
   *
   * @param {QueryDto} - Parâmetros de paginação
   * @returns {Promise<{
   *  count: number,
   *  processes: ProcessResponse[],
   *  byStatus: Record<ProcessStatus, number>
   * }>} - Objeto com numero total de elementos, array de processos e contagem de processos por status
   */
  /**
   * Monta o filtro de visibilidade da listagem de processos.
   *
   * ADMIN enxerga tudo. Os demais papéis enxergam só o que lhes diz respeito,
   * usando a mesma noção de "participante" já aplicada em getById (cliente,
   * especialista ou consultor do cliente), somada ao gerente de escritório —
   * que vê os processos dos clientes da própria empresa.
   *
   * Papel desconhecido cai no default e é barrado: sem regra explícita de
   * visibilidade, negar é o único padrão seguro.
   *
   * @returns filtro Prisma, ou null quando não há restrição (ADMIN)
   */
  private buildVisibilityFilter(requester: ProcessesRequester): any | null {
    switch (requester.role) {
      case UserRole.ADMIN:
        return null;

      case UserRole.OFFICE: {
        if (!requester.companyId) {
          this.logger.error(
            `[getAll] OFFICE user=${requester.id} sem company_id — config inválida`,
          );
          throw new ForbiddenException({
            success: false,
            error: {
              code: 403,
              message: 'Escritório sem empresa vinculada',
              details: { user_id: requester.id },
            },
          });
        }

        // Mesma definição de "cliente do escritório" usada em
        // OfficeService.listClients: cliente ligado a um consultor da empresa
        // OU vinculado direto à empresa (sem consultor). Se as duas regras
        // divergirem, a aba Clientes e a aba Processos passam a discordar.
        return {
          client: {
            role: UserRole.CUSTOMER,
            OR: [
              { consultant: { company_id: requester.companyId } },
              { company_id: requester.companyId },
            ],
          },
        };
      }

      case UserRole.SPECIALIST:
        return { specialist_id: requester.id };

      case UserRole.CONSULTANT:
        return { client: { consultant_id: requester.id } };

      case UserRole.CUSTOMER:
        return { client_id: requester.id };

      default:
        this.logger.warn(
          `[getAll] acesso negado role=${requester.role} user=${requester.id}`,
        );
        throw new ForbiddenException({
          success: false,
          error: {
            code: 403,
            message: 'Acesso negado',
            details: { user_id: requester.id },
          },
        });
    }
  }

  async getAll({
    page,
    perPage,
    status,
    search,
    sortBy = 'created_at',
    order = 'desc',
    requester,
  }: QueryDto & {
    status?: ProcessStatus;
    search?: string;
    sortBy?: 'created_at' | 'updated_at' | 'status';
    order?: 'asc' | 'desc';
    requester: ProcessesRequester;
  }): Promise<{
    count: number;
    processes: ProcessResponse[];
    byStatus: Record<ProcessStatus, number>;
  }> {
    // Criação de variáveis para a paginação
    const take = perPage;
    const skip = page && take ? (page - 1) * take : 0;

    // Filtros compartilhados entre a listagem e o sumário por status.
    // O status fica de fora daqui de propósito: o sumário existe para mostrar
    // quantos processos há em CADA status, então filtrar por um deles zeraria
    // os demais e o contador das abas iria a zero ao selecionar uma.
    const scopedWhere: any = { removed_at: null };

    // Filtro de visibilidade por papel. Vai em AND porque a busca textual
    // abaixo ocupa o OR do nível raiz — se o escopo fosse escrito ali, a busca
    // sobrescreveria o filtro e vazaria processos de outros escritórios.
    const visibilityFilter = this.buildVisibilityFilter(requester);
    if (visibilityFilter) {
      scopedWhere.AND = [visibilityFilter];
    }

    // Filtro de busca textual (nome cliente, email, marca/modelo produto)
    if (search && search.trim()) {
      scopedWhere.OR = [
        {
          client: {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
            ],
          },
        },
        {
          car: {
            OR: [
              { marca: { contains: search, mode: 'insensitive' } },
              { modelo: { contains: search, mode: 'insensitive' } },
            ],
          },
        },
        {
          boat: {
            OR: [
              { marca: { contains: search, mode: 'insensitive' } },
              { modelo: { contains: search, mode: 'insensitive' } },
            ],
          },
        },
        {
          aircraft: {
            OR: [
              { marca: { contains: search, mode: 'insensitive' } },
              { modelo: { contains: search, mode: 'insensitive' } },
            ],
          },
        },
      ];
    }

    // Escopo + status: usado pela listagem e pela contagem total, não pelo sumário.
    const where: any = status ? { ...scopedWhere, status } : scopedWhere;

    // Construir ordenação
    const orderBy: any = {};
    orderBy[sortBy] = order;

    // Buscar os processos, a quantidade total e a quantidade por status de processo
    const [processes, count, rawStatusCount] =
      await this.prismaService.$transaction([
        this.prismaService.process.findMany({
          where,
          skip,
          take,
          orderBy,
          include: {
            client: true,
            aircraft: true,
            boat: true,
            car: true,
            specialist: true,
            appointment: {
              select: {
                status: true,
                notes: true,
                product_type: true,
                product_id: true,
                appointment_datetime: true,
                scheduling_method: true,
                specialist_rescheduled_at: true,
                specialist_rescheduled_from: true,
              },
            },
          },
        }),
        this.prismaService.process.count({ where }),
        // Escopo sem o filtro de status: sem o `where` o sumário contava os
        // processos da plataforma inteira, entregando números de fora do
        // escopo de quem pede.
        this.prismaService.process.groupBy({
          by: ['status'],
          where: scopedWhere,
          orderBy: {
            status: 'asc',
          },
          _count: {
            id: true,
          },
        }),
      ]);

    //Adequar a contagem de status na tipagem correta
    // Deixa ela mais curta
    const statusCount = rawStatusCount.reduce((acc: any, item: any) => {
      const id = item._count?.id ?? 0;
      acc[item.status] = id;
      return acc;
    }, {} as ProcessesByStatus);

    // Adequa a resposta de acordo com a tipagem
    const processEntities: ProcessResponse[] = processes.map(
      (process: any) => ({
        id: process.id,
        status: process.status,
        appointment_id: process.appointment_id ?? null,
        appointment_status: process.appointment?.status ?? null,
        consultancy_reason: getConsultancyReason(process.appointment),
        appointment_datetime: process.appointment?.appointment_datetime ?? null,
        appointment_scheduling_method:
          process.appointment?.scheduling_method ?? null,
        specialist_rescheduled_at:
          process.appointment?.specialist_rescheduled_at ?? null,
        specialist_rescheduled_from:
          process.appointment?.specialist_rescheduled_from ?? null,
        product_type: process.product_type,
        product_id: this.getProductId(process),
        client: this.projectClientContacts(process, requester),
        specialist: {
          especialidade: process.specialist.speciality,
          id: process.specialist.id,
          name: process.specialist.name,
        },
        product: this.buildProduct(process),
        created_at: process.created_at,
        notes: process.notes,
      }),
    );

    return {
      count,
      processes: processEntities,
      byStatus: statusCount,
    };
  }

  /**
   * Get a single process by its ID
   *
   * @param {string} processId - The ID of the process to retrieve
   * @returns {Promise<ProcessResponse>} - The process with all related data
   * @throws {NotFoundException} - Process not found with the given ID
   */
  async getById(
    processId: string,
    userId?: string,
    userRole?: UserRole,
    companyId?: string | null,
  ): Promise<ProcessResponse> {
    try {
      const process = await this.prismaService.process.findUniqueOrThrow({
        where: {
          id: processId,
          ...(userRole === UserRole.ADMIN ? {} : { removed_at: null }),
        },
        include: {
          client: {
            include: {
              consultant: { select: { company_id: true } },
            },
          },
          car: true,
          boat: true,
          aircraft: true,
          specialist: true,
          appointment: {
            select: {
              status: true,
              notes: true,
              product_type: true,
              product_id: true,
              appointment_datetime: true,
              scheduling_method: true,
              specialist_rescheduled_at: true,
              specialist_rescheduled_from: true,
            },
          },
        },
      });

      this.assertProcessAccess(
        process,
        {
          id: userId ?? '',
          role: userRole as UserRole,
          companyId,
        },
        'read',
      );

      return {
        id: process.id,
        status: process.status,
        appointment_id: process.appointment_id ?? null,
        appointment_status: process.appointment?.status ?? null,
        consultancy_reason: getConsultancyReason(process.appointment),
        appointment_datetime: process.appointment?.appointment_datetime ?? null,
        appointment_scheduling_method:
          process.appointment?.scheduling_method ?? null,
        specialist_rescheduled_at:
          process.appointment?.specialist_rescheduled_at ?? null,
        specialist_rescheduled_from:
          process.appointment?.specialist_rescheduled_from ?? null,
        product_type: process.product_type,
        product_id: this.getProductId(process),
        client: this.projectClientContacts(process, {
          id: userId,
          role: userRole,
        }),
        specialist: this.projectSpecialistContacts(process, {
          id: userId,
          role: userRole,
        }),
        product: this.buildProduct(process),
        created_at: process.created_at,
        notes: process.notes,
      };
    } catch (err) {
      if (
        err instanceof ForbiddenException ||
        err instanceof NotFoundException
      ) {
        throw err;
      }
      if (err.code === 'P2025') {
        throw new NotFoundException('Processo não encontrado');
      }
      throw new InternalServerErrorException('Erro ao buscar processo');
    }
  }

  /**
   * Get all processes created by a specific specialist
   *
   * @param {string} specialistId - The ID of the specialist
   * @param {QueryDto} queryDto - Query parameters (page, perPage)
   * @returns {Promise<{processes: ProcessResponse[], count: number}>} - Paginated list of specialist's processes
   */
  async getBySpecialistId(
    specialistId: string,
    { page, perPage }: QueryDto,
  ): Promise<{
    processes: ProcessResponse[];
    count: number;
  }> {
    // Ensure page and perPage are numbers
    const pageNum = Number(page) || 1;
    const perPageNum = Number(perPage) || 20;
    const skip = (pageNum - 1) * perPageNum;

    // Fetch processes and count in parallel
    const [processes, count] = await Promise.all([
      this.prismaService.process.findMany({
        where: {
          specialist_id: specialistId, // CRUCIAL FILTER
          removed_at: null,
        },
        include: {
          client: true,
          car: true,
          boat: true,
          aircraft: true,
          specialist: true,
          appointment: {
            select: {
              status: true,
              notes: true,
              product_type: true,
              product_id: true,
              appointment_datetime: true,
              scheduling_method: true,
              specialist_rescheduled_at: true,
              specialist_rescheduled_from: true,
            },
          },
        },
        orderBy: { created_at: 'desc' },
        skip,
        take: perPageNum,
      }),
      this.prismaService.process.count({
        where: {
          specialist_id: specialistId,
          removed_at: null,
        },
      }),
    ]);

    // Map processes to response entities
    const processEntities: ProcessResponse[] = processes.map(
      (process: any) => ({
        id: process.id,
        status: process.status,
        appointment_id: process.appointment_id ?? null,
        appointment_status: process.appointment?.status ?? null,
        consultancy_reason: getConsultancyReason(process.appointment),
        appointment_datetime: process.appointment?.appointment_datetime ?? null,
        appointment_scheduling_method:
          process.appointment?.scheduling_method ?? null,
        specialist_rescheduled_at:
          process.appointment?.specialist_rescheduled_at ?? null,
        specialist_rescheduled_from:
          process.appointment?.specialist_rescheduled_from ?? null,
        product_type: process.product_type,
        product_id: this.getProductId(process),
        client: this.projectClientContacts(process),
        specialist: {
          especialidade: process.specialist.speciality,
          id: process.specialist.id,
          name: process.specialist.name,
        },
        product: this.buildProduct(process),
        created_at: process.created_at,
        notes: process.notes,
      }),
    );

    return {
      processes: processEntities,
      count,
    };
  }

  /**
   * Get all processes by specialist with filters
   *
   * @param {string} specialistId - The ID of the specialist
   * @param options - Filter options: page, perPage, status, search, sortBy, order
   * @returns {Promise<{processes: ProcessResponse[], count: number}>} - Filtered paginated list
   */
  async getBySpecialistIdWithFilters(
    specialistId: string,
    options: {
      page?: number;
      perPage?: number;
      status?: string;
      search?: string;
      sortBy?: string;
      order?: 'asc' | 'desc';
    },
    requester: Pick<ProcessesRequester, 'id' | 'role'>,
  ): Promise<{
    processes: ProcessResponse[];
    count: number;
  }> {
    const pageNum = Number(options.page) || 1;
    const perPageNum = Number(options.perPage) || 20;
    const skip = (pageNum - 1) * perPageNum;
    const sortBy = options.sortBy || 'created_at';
    const order = options.order || 'desc';

    // Build where clause
    const where: any = {
      specialist_id: specialistId,
      removed_at: null,
    };

    // Add status filter
    if (options.status) {
      where.status = options.status;
    }

    // Add search filter (client name/email, product marca/modelo)
    if (options.search && options.search.trim()) {
      const searchTerm = options.search.trim();
      where.OR = [
        { client: { name: { contains: searchTerm, mode: 'insensitive' } } },
        { client: { email: { contains: searchTerm, mode: 'insensitive' } } },
        { car: { marca: { contains: searchTerm, mode: 'insensitive' } } },
        { car: { modelo: { contains: searchTerm, mode: 'insensitive' } } },
        { boat: { marca: { contains: searchTerm, mode: 'insensitive' } } },
        { boat: { modelo: { contains: searchTerm, mode: 'insensitive' } } },
        { aircraft: { marca: { contains: searchTerm, mode: 'insensitive' } } },
        { aircraft: { modelo: { contains: searchTerm, mode: 'insensitive' } } },
      ];
    }

    this.logger.log(
      `[getBySpecialistIdWithFilters] Buscando processos com filtros: ${JSON.stringify(options)}`,
    );

    // Fetch processes and count in parallel
    const [processes, count] = await Promise.all([
      this.prismaService.process.findMany({
        where,
        include: {
          client: true,
          car: true,
          boat: true,
          aircraft: true,
          specialist: true,
          appointment: {
            select: {
              status: true,
              notes: true,
              product_type: true,
              product_id: true,
              appointment_datetime: true,
              scheduling_method: true,
              specialist_rescheduled_at: true,
              specialist_rescheduled_from: true,
            },
          },
        },
        orderBy: { [sortBy]: order },
        skip,
        take: perPageNum,
      }),
      this.prismaService.process.count({ where }),
    ]);

    // Map processes to response entities
    const processEntities: ProcessResponse[] = processes.map(
      (process: any) => ({
        id: process.id,
        status: process.status,
        appointment_id: process.appointment_id ?? null,
        appointment_status: process.appointment?.status ?? null,
        consultancy_reason: getConsultancyReason(process.appointment),
        appointment_datetime: process.appointment?.appointment_datetime ?? null,
        appointment_scheduling_method:
          process.appointment?.scheduling_method ?? null,
        specialist_rescheduled_at:
          process.appointment?.specialist_rescheduled_at ?? null,
        specialist_rescheduled_from:
          process.appointment?.specialist_rescheduled_from ?? null,
        product_type: process.product_type,
        product_id: this.getProductId(process),
        client: this.projectClientContacts(process, requester),
        specialist: {
          especialidade: process.specialist.speciality,
          id: process.specialist.id,
          name: process.specialist.name,
        },
        product: this.buildProduct(process),
        created_at: process.created_at,
        notes: process.notes,
      }),
    );

    return {
      processes: processEntities,
      count,
    };
  }

  /**
   * Atualiza os status de um processo
   *
   * @param {string} processId - id do processo para ser atualizado
   * @param {UpdateProcessDto} updateProcessDto - dto para atualizar os status de um process
   * @returns {Promise<ProcessWithHistory>} - Processo com o histórico
   * @throws {NotFoundException} - Não existe nenhum processo com o id passado
   * @throws {BadRequestException} - Request com status já aplicado
   * @throws {InternalServerErrorException} - Erro desconhecido
   */
  async update(
    processId: string,
    updateProcessDto: UpdateProcessDto,
    callerId?: string,
    callerRole?: UserRole,
    callerCompanyId?: string | null,
    context?: ActorContext,
  ): Promise<ProcessWithHistory> {
    try {
      // Transction para atualizar o processo, adicionar mais uma linha sobre o histórico de status do processo, e obter o histórico atualizado
      const [updatedProcess, updatedStatusHistory] =
        await this.prismaService.$transaction(async (tx) => {
          // Verificar se o processo realmente existe
          let existingProcess = await tx.process.findUniqueOrThrow({
            where: { id: processId },
            include: {
              client: {
                select: {
                  email: true,
                  name: true,
                  surname: true,
                  consultant_id: true,
                  company_id: true,
                  consultant: { select: { company_id: true } },
                },
              },
              specialist: {
                select: { email: true, name: true, surname: true },
              },
              car: true,
              boat: true,
              aircraft: true,
            },
          });

          this.assertProcessAccess(
            existingProcess,
            {
              id: callerId ?? '',
              role: callerRole as UserRole,
              companyId: callerCompanyId,
            },
            'update-status',
          );
          this.assertRepresentedSpecialist(
            context,
            existingProcess.specialist_id,
          );

          const lockedSpecialistId = existingProcess.specialist_id;
          await acquireSpecialistScheduleLock(tx, lockedSpecialistId);
          existingProcess = await tx.process.findUniqueOrThrow({
            where: { id: processId },
            include: {
              client: {
                select: {
                  email: true,
                  name: true,
                  surname: true,
                  consultant_id: true,
                  company_id: true,
                  consultant: { select: { company_id: true } },
                },
              },
              specialist: {
                select: { email: true, name: true, surname: true },
              },
              car: true,
              boat: true,
              aircraft: true,
            },
          });
          if (existingProcess.specialist_id !== lockedSpecialistId) {
            this.throwStatusTransitionConflict(processId);
          }
          if (updateProcessDto.status === ProcessStatus.DOCUMENTATION) {
            await this.assertNoPendingProposalBeforeDocumentation(
              tx,
              processId,
            );
          }
          this.assertProcessAccess(
            existingProcess,
            {
              id: callerId ?? '',
              role: callerRole as UserRole,
              companyId: callerCompanyId,
            },
            'update-status',
          );
          this.assertRepresentedSpecialist(
            context,
            existingProcess.specialist_id,
          );

          //Verificar se ele já está com o status atualizado
          if (existingProcess.status === updateProcessDto.status) {
            throw new BadRequestException();
          }

          this.assertStatusTransition(
            existingProcess.status,
            updateProcessDto.status,
          );
          this.assertManualStatusPreconditions(
            existingProcess,
            updateProcessDto.status,
          );

          if (updateProcessDto.status === ProcessStatus.NEGOTIATION) {
            // Ordem global: agenda → produto → deduplicação. O lock da agenda
            // já foi adquirido antes da releitura acima; congelar o preço só
            // depois dele mantém a ordem compatível com confirmPending.
            const lockedProductType = existingProcess.product_type;
            const lockedProductId = this.getProductId(existingProcess);
            await lockNegotiationProductMoney(tx, existingProcess);
            existingProcess = await tx.process.findUniqueOrThrow({
              where: { id: processId },
              include: {
                client: {
                  select: {
                    email: true,
                    name: true,
                    surname: true,
                    consultant_id: true,
                    company_id: true,
                    consultant: { select: { company_id: true } },
                  },
                },
                specialist: {
                  select: { email: true, name: true, surname: true },
                },
                car: true,
                boat: true,
                aircraft: true,
              },
            });
            if (
              existingProcess.product_type !== lockedProductType ||
              this.getProductId(existingProcess) !== lockedProductId
            ) {
              this.throwStatusTransitionConflict(processId);
            }
            this.assertProcessAccess(
              existingProcess,
              {
                id: callerId ?? '',
                role: callerRole as UserRole,
                companyId: callerCompanyId,
              },
              'update-status',
            );
            if (existingProcess.status === updateProcessDto.status) {
              throw new BadRequestException();
            }
            this.assertStatusTransition(
              existingProcess.status,
              updateProcessDto.status,
            );
            this.assertManualStatusPreconditions(
              existingProcess,
              updateProcessDto.status,
            );
          }

          const snapshotData =
            updateProcessDto.status === ProcessStatus.NEGOTIATION
              ? buildNegotiationSnapshotUpdate(existingProcess)
              : {};

          const nextUpdatedAt = new Date();
          const claim = await tx.process.updateMany({
            data: {
              status: updateProcessDto.status,
              notes: updateProcessDto.notes,
              updated_at: nextUpdatedAt,
              ...snapshotData,
            },
            where: {
              id: processId,
              removed_at: null,
              status: existingProcess.status,
              updated_at: existingProcess.updated_at,
            },
          });

          if (claim.count !== 1) {
            this.throwStatusTransitionConflict(processId);
          }

          const process = await tx.process.findUniqueOrThrow({
            where: { id: processId },
          });
          await tx.processStatusHistory.create({
            data: {
              processId,
              status: updateProcessDto.status,
              changed_by: callerId,
              changed_at: nextUpdatedAt,
            },
          });
          if (context && this.delegatedAudit) {
            await this.delegatedAudit.record(
              {
                context,
                action: 'PROCESS_STATUS_UPDATE',
                resourceType: 'PROCESS',
                resourceId: processId,
                metadata: {
                  from: existingProcess.status,
                  to: updateProcessDto.status,
                },
              },
              tx,
            );
          }
          const statusHistory = await tx.processStatusHistory.findMany({
            where: { processId },
          });

          this.notifyProcessStatusChange({
            processId,
            previousStatus: existingProcess.status,
            currentStatus: updateProcessDto.status,
            reason: updateProcessDto.notes,
            productDetails: this.getProductDetails(existingProcess),
            client: existingProcess.client,
            specialist: existingProcess.specialist,
          });

          return [process, statusHistory];
        });

      // Formar o response
      return {
        id: updatedProcess.id,
        notes: updatedProcess.notes,
        status: updatedProcess.status,
        updated_at: updatedProcess.updated_at,
        status_history: updatedStatusHistory,
      };
      // Tratamento de erros
    } catch (err) {
      // Repassa exceções HTTP já tratadas (Forbidden/BadRequest/NotFound) sem
      // convertê-las em 500.
      if (err instanceof HttpException) {
        throw err;
      }
      // findUniqueOrThrow lança P2025 quando o processo não existe
      if (err.code === 'P2025') {
        throw new NotFoundException('Processo não encontrado');
      }
      throw new InternalServerErrorException();
    }
  }

  /**
   * Associa um produto a um processo de consultoria
   * Usado quando especialista seleciona o produto após reunião com cliente
   *
   * @param processId - ID do processo de consultoria
   * @param dto - Dados do produto (product_type e product_id)
   * @param userId - ID do usuário que está fazendo a associação
   * @param userRole - Role do usuário
   * @returns Processo atualizado com produto
   * @throws NotFoundException - Processo não encontrado
   * @throws BadRequestException - Processo não está em SCHEDULING ou já tem produto
   * @throws ForbiddenException - Usuário não tem permissão
   */
  async assignProduct(
    processId: string,
    dto: { product_type: string; product_id: string },
    userId: string,
    userRole: string,
    context?: ActorContext,
  ): Promise<ProcessResponse> {
    this.logger.log(
      `[assignProduct] Iniciando associação de produto ao processo ${processId}`,
    );

    // 1. Buscar processo
    const process = await this.prismaService.process.findUnique({
      where: { id: processId, removed_at: null },
      include: {
        client: true,
        specialist: true,
        car: true,
        boat: true,
        aircraft: true,
      },
    });

    if (!process) {
      throw new NotFoundException({
        success: false,
        error: {
          code: 404,
          message: 'Processo não encontrado',
          details: { process_id: processId },
        },
      });
    }

    // 2. Verificar permissão: apenas especialista do processo ou ADMIN
    const representedSpecialistId = context?.specialistId ?? userId;
    if (
      process.specialist_id !== representedSpecialistId ||
      (userRole !== 'ADMIN' && process.specialist_id !== userId)
    ) {
      throw new ForbiddenException({
        success: false,
        error: {
          code: 403,
          message: 'Apenas o especialista do processo pode associar um produto',
          details: { specialist_id: process.specialist_id, user_id: userId },
        },
      });
    }

    // 3. Verificar que processo está antes ou durante a negociação
    if (
      process.status !== ProcessStatus.SCHEDULING &&
      process.status !== ProcessStatus.NEGOTIATION
    ) {
      throw new BadRequestException({
        success: false,
        error: {
          code: 400,
          message:
            'Produto só pode ser associado antes ou durante a negociação',
          details: { current_status: process.status },
        },
      });
    }

    // 4. Verificar que processo não tem produto (é consultoria)
    if (
      process.product_type ||
      process.car_id ||
      process.boat_id ||
      process.aircraft_id
    ) {
      throw new BadRequestException({
        success: false,
        error: {
          code: 400,
          message: 'Este processo já possui um produto associado',
          details: {
            product_type: process.product_type,
            car_id: process.car_id,
            boat_id: process.boat_id,
            aircraft_id: process.aircraft_id,
          },
        },
      });
    }

    // 5. Validar tipo de produto
    const productType = dto.product_type as 'CAR' | 'BOAT' | 'AIRCRAFT';
    if (!['CAR', 'BOAT', 'AIRCRAFT'].includes(productType)) {
      throw new BadRequestException({
        success: false,
        error: {
          code: 400,
          message: 'Tipo de produto inválido',
          details: { product_type: dto.product_type },
        },
      });
    }

    // 6. Ler produto, validar e atualizar processo atomicamente
    const updatedProcess = await this.prismaService.$transaction(async (tx) => {
      // Ordem global dos locks: agenda → produto → deduplicação.
      await acquireSpecialistScheduleLock(tx, process.specialist_id);
      await acquireProductMonetaryLock(tx, {
        productType: productType as ProductType,
        productId: dto.product_id,
      });

      const processForAssignment = await tx.process.findUniqueOrThrow({
        where: { id: processId, removed_at: null },
        include: {
          client: true,
          specialist: true,
          car: true,
          boat: true,
          aircraft: true,
          meeting_session: {
            select: {
              ended_at: true,
              started_at: true,
              calendar_event_id: true,
            },
          },
        },
      });
      this.assertRepresentedSpecialist(
        context,
        processForAssignment.specialist_id,
      );

      const assignmentStateChanged =
        (processForAssignment.status !== ProcessStatus.SCHEDULING &&
          processForAssignment.status !== ProcessStatus.NEGOTIATION) ||
        Boolean(
          processForAssignment.product_type ||
            processForAssignment.car_id ||
            processForAssignment.boat_id ||
            processForAssignment.aircraft_id,
        );
      if (assignmentStateChanged) {
        throw new ConflictException({
          success: false,
          error: {
            code: 409,
            message: 'O processo foi alterado durante a associação do produto',
            details: { process_id: processId },
          },
        });
      }

      // Changing a consultancy into a product process changes its dedup
      // identity. Claim the target identity (after the product-money lock,
      // preserving the global lock order) and recheck before any mutation.
      await lockAndAssertNoActiveProcess(
        tx,
        {
          clientId: processForAssignment.client_id,
          specialistId: processForAssignment.specialist_id,
          productType: productType as ProductType,
          productId: dto.product_id,
        },
        processId,
      );

      let product: any;
      if (productType === 'CAR') {
        product = await tx.car.findUnique({ where: { id: dto.product_id } });
      } else if (productType === 'BOAT') {
        product = await tx.boat.findUnique({ where: { id: dto.product_id } });
      } else {
        product = await tx.aircraft.findUnique({
          where: { id: dto.product_id },
        });
      }

      if (!product) {
        throw new NotFoundException({
          success: false,
          error: {
            code: 404,
            message: 'Produto não encontrado',
            details: { product_type: productType, product_id: dto.product_id },
          },
        });
      }

      if (product.is_active === false) {
        throw new BadRequestException({
          success: false,
          error: {
            code: 400,
            message:
              'Produto inativo no catálogo. Selecione um produto ativo para continuar.',
            details: { product_type: productType, product_id: dto.product_id },
          },
        });
      }

      if (product.specialist_id !== processForAssignment.specialist_id) {
        throw new ForbiddenException({
          success: false,
          error: {
            code: 403,
            message: 'O produto deve pertencer ao especialista do processo',
            details: {
              product_specialist_id: product.specialist_id,
              process_specialist_id: processForAssignment.specialist_id,
            },
          },
        });
      }

      if (!processForAssignment.appointment_id) {
        throw new BadRequestException({
          success: false,
          error: {
            code: 400,
            message: 'Processo sem agendamento associado',
            details: { process_id: processId },
          },
        });
      }

      const appointment = await tx.appointment.findUnique({
        where: { id: processForAssignment.appointment_id },
      });
      if (!appointment) {
        throw new NotFoundException({
          success: false,
          error: {
            code: 404,
            message: 'Agendamento não encontrado para este processo',
            details: { appointment_id: processForAssignment.appointment_id },
          },
        });
      }
      if (
        appointment.status !== StatusAgendamento.SCHEDULED &&
        appointment.status !== StatusAgendamento.COMPLETED
      ) {
        throw new BadRequestException({
          success: false,
          error: {
            code: 400,
            message:
              'É necessário confirmar a reunião antes de associar o produto',
            details: {
              appointment_status: appointment.status,
              required_statuses: [
                StatusAgendamento.SCHEDULED,
                StatusAgendamento.COMPLETED,
              ],
            },
          },
        });
      }

      const snapshotData = buildNegotiationSnapshotUpdate({
        product_type: productType,
        negotiation_currency: processForAssignment.negotiation_currency,
        negotiation_product_value:
          processForAssignment.negotiation_product_value,
        car: productType === 'CAR' ? product : null,
        boat: productType === 'BOAT' ? product : null,
        aircraft: productType === 'AIRCRAFT' ? product : null,
      });
      let notes = `${processForAssignment.notes || ''}\n[${new Date().toISOString()}] Produto associado: ${product.marca} ${product.modelo}`;
      if (processForAssignment.status === ProcessStatus.SCHEDULING) {
        notes +=
          '\n[AUTO] Avançado para NEGOTIATION (produto atribuído após confirmação da reunião)';
      }

      const claim = await tx.process.updateMany({
        where: {
          id: processId,
          removed_at: null,
          status: processForAssignment.status,
          product_type: null,
          car_id: null,
          boat_id: null,
          aircraft_id: null,
          negotiation_currency: processForAssignment.negotiation_currency,
          negotiation_product_value:
            processForAssignment.negotiation_product_value,
          updated_at: processForAssignment.updated_at,
        },
        data: {
          product_type: productType,
          car_id: productType === 'CAR' ? product.id : null,
          boat_id: productType === 'BOAT' ? product.id : null,
          aircraft_id: productType === 'AIRCRAFT' ? product.id : null,
          status: ProcessStatus.NEGOTIATION,
          notes,
          updated_at: new Date(),
          ...snapshotData,
        },
      });

      if (claim.count !== 1) {
        throw new ConflictException({
          success: false,
          error: {
            code: 409,
            message: 'O processo foi alterado durante a associação do produto',
            details: { process_id: processId },
          },
        });
      }

      // Produto pode ser escolhido antes ou durante a reunião, inclusive por
      // telefone, sem sala. O horário só é liberado quando a reunião foi
      // encerrada ou o intervalo reservado na agenda acabou.
      const meetingSession = processForAssignment.meeting_session;
      const isMeetingOpen =
        Boolean(meetingSession && !meetingSession.ended_at) &&
        !isStaleMeetingInitializationClaim(meetingSession);
      const isSlotOver =
        appointment.appointment_datetime != null &&
        appointment.appointment_datetime.getTime() + SCHEDULE_SLOT_MS <
          Date.now();
      if (
        meetingSession?.ended_at ||
        (isSlotOver && !isMeetingOpen)
      ) {
        await completeHeldAppointment(tx, appointment.id);
      }

      if (processForAssignment.status === ProcessStatus.SCHEDULING) {
        await tx.processStatusHistory.create({
          data: {
            processId,
            status: ProcessStatus.NEGOTIATION,
            changed_by: userId,
            changed_at: new Date(),
          },
        });
      }

      if (context && this.delegatedAudit) {
        await this.delegatedAudit.record(
          {
            context,
            action: 'PROCESS_ASSIGN_PRODUCT',
            resourceType: 'PROCESS',
            resourceId: processId,
            metadata: {
              productType,
              productId: dto.product_id,
            },
          },
          tx,
        );
      }

      return tx.process.findUniqueOrThrow({
        where: { id: processId },
        include: {
          client: true,
          specialist: true,
          car: true,
          boat: true,
          aircraft: true,
        },
      });
    });

    this.logger.log(
      `[assignProduct] Produto ${productType}/${dto.product_id} associado ao processo ${processId}${process.status === ProcessStatus.SCHEDULING ? ' - Avançado para NEGOTIATION' : ''}`,
    );

    if (process.status !== updatedProcess.status) {
      this.notifyProcessStatusChange({
        processId,
        previousStatus: process.status,
        currentStatus: updatedProcess.status,
        changedByName:
          context?.delegated && context.actor
            ? `${context.actor.name} ${context.actor.surname}`.trim()
            : `${process.specialist.name} ${process.specialist.surname || ''}`.trim(),
        reason: 'Produto associado ao processo após confirmação da reunião',
        productDetails: this.getProductDetails(updatedProcess),
        client: process.client,
        specialist: process.specialist,
      });
    }

    // 8. Retornar processo atualizado
    return {
      id: updatedProcess.id,
      status: updatedProcess.status,
      product_type: updatedProcess.product_type,
      product_id: this.getProductId(updatedProcess),
      client: {
        id: updatedProcess.client_id,
        email: updatedProcess.client?.email,
        name: updatedProcess.client?.name,
      },
      specialist: {
        especialidade: updatedProcess.specialist.speciality,
        id: updatedProcess.specialist.id,
        name: updatedProcess.specialist.name,
      },
      product: this.buildProduct(updatedProcess),
      created_at: updatedProcess.created_at,
      notes: updatedProcess.notes,
    };
  }

  /**
   * Obtém a razão de conclusão de um processo
   *
   * @param {string} processId - Id do processo
   * @returns {Promise<string | null>} - Razão de conclusão ou null
   * @throws {NotFoundException} - Processo não encontrado
   */
  async getProcessCompletionReason(
    processId: string,
    requester: ProcessesRequester,
  ): Promise<string | null> {
    const process = await this.prismaService.process.findUnique({
      where: { id: processId },
      select: {
        id: true,
        client_id: true,
        specialist_id: true,
        removed_at: true,
        client: {
          select: {
            consultant_id: true,
            company_id: true,
            consultant: { select: { company_id: true } },
          },
        },
      },
    });

    if (!process || (process.removed_at && requester.role !== UserRole.ADMIN)) {
      throw new NotFoundException(
        `Processo com id ${processId} não encontrado`,
      );
    }

    this.assertProcessAccess(process, requester, 'read');

    const statusHistory =
      await this.prismaService.processStatusHistory.findFirst({
        where: { processId },
        orderBy: { changed_at: 'desc' },
        select: { reason: true },
      });

    return statusHistory?.reason || null;
  }

  /**
   * Obtém um processo com dados do contrato ativo
   *
   * @param {string} processId - Id do processo
   * @returns {Promise<any>} - Processo com contrato ativo
   * @throws {NotFoundException} - Processo não encontrado
   */
  async getByIdWithActiveContract(
    processId: string,
    requester: ProcessesRequester,
  ): Promise<any> {
    const process = await this.prismaService.process.findUnique({
      where: { id: processId },
      include: {
        car: true,
        boat: true,
        aircraft: true,
        client: {
          include: {
            consultant: { select: { company_id: true } },
          },
        },
      },
    });

    if (!process || (process.removed_at && requester.role !== UserRole.ADMIN)) {
      throw new NotFoundException(
        `Processo com id ${processId} não encontrado`,
      );
    }

    this.assertProcessAccess(process, requester, 'read');

    // Se houver contrato ativo, buscar seus dados completos
    let activeContract = null;
    if (process.active_contract_id) {
      activeContract = await this.prismaService.contract.findUnique({
        where: { id: process.active_contract_id },
        select: {
          id: true,
          file_name: true,
          provider_id: true,
          provider_status: true,
          status: true,
          original_pdf_url: true,
          created_at: true,
          signed_at: true,
        },
      });
    }

    return {
      id: process.id,
      status: process.status,
      notes: process.notes,
      product_type: process.product_type,
      active_contract_id: process.active_contract_id,
      activeContract,
      original_pdf_url: activeContract?.original_pdf_url,
      created_at: process.created_at,
      updated_at: process.updated_at,
    };
  }

  /**
   * Get all processes for a specific client
   *
   * @param {string} clientId - The ID of the client
   * @param {QueryDto} queryDto - Query parameters (page, perPage)
   * @returns {Promise<{processes: ProcessResponse[], count: number}>} - Paginated list of client's processes
   */
  async getByClientId(
    clientId: string,
    { page, perPage }: QueryDto,
    userId?: string,
    userRole?: string,
  ): Promise<{
    processes: (ProcessResponse & { rejection_reason?: string | null })[];
    count: number;
  }> {
    const deny = (): never => {
      throw new ForbiddenException({
        success: false,
        error: {
          code: 403,
          message: 'Você não tem acesso a este cliente',
          details: { user_id: userId, client_id: clientId },
        },
      });
    };
    if (!userId || !userRole) deny();

    const where: Prisma.ProcessWhereInput = {
      client_id: clientId,
      removed_at: null,
    };
    switch (userRole) {
      case UserRole.ADMIN:
        break;
      case UserRole.CUSTOMER:
        if (userId !== clientId) deny();
        break;
      case UserRole.SPECIALIST:
        where.specialist_id = userId;
        break;
      case UserRole.CONSULTANT: {
        const client = await this.prismaService.user.findUnique({
          where: { id: clientId },
          select: { role: true, consultant_id: true },
        });
        if (
          client?.role !== UserRole.CUSTOMER ||
          client.consultant_id !== userId
        )
          deny();
        // Repete a capability no próprio filtro de dados. Se o vínculo for
        // revogado depois da checagem acima, findMany e count deixam de ler o
        // cliente em vez de depender de uma autorização já obsoleta.
        where.client = {
          role: UserRole.CUSTOMER,
          consultant_id: userId,
        };
        break;
      }
      default:
        deny();
    }

    const pageNum = Number(page) || 1;
    const perPageNum = Number(perPage) || 20;
    const skip = (pageNum - 1) * perPageNum;
    const [processes, count] = await Promise.all([
      this.prismaService.process.findMany({
        where,
        include: {
          client: true,
          car: true,
          boat: true,
          aircraft: true,
          specialist: true,
          appointment: {
            select: {
              status: true,
              notes: true,
              product_type: true,
              product_id: true,
              appointment_datetime: true,
              scheduling_method: true,
              specialist_rescheduled_at: true,
              specialist_rescheduled_from: true,
            },
          },
          rejections: {
            orderBy: { rejected_at: 'desc' },
            take: 1,
          },
        },
        orderBy: { created_at: 'desc' },
        skip,
        take: perPageNum,
      }),
      this.prismaService.process.count({ where }),
    ]);

    const processEntities = processes.map((process: any) => ({
      id: process.id,
      status: process.status,
      appointment_id: process.appointment_id ?? null,
      appointment_status: process.appointment?.status ?? null,
        consultancy_reason: getConsultancyReason(process.appointment),
      appointment_datetime: process.appointment?.appointment_datetime ?? null,
      appointment_scheduling_method:
        process.appointment?.scheduling_method ?? null,
      specialist_rescheduled_at:
        process.appointment?.specialist_rescheduled_at ?? null,
      specialist_rescheduled_from:
        process.appointment?.specialist_rescheduled_from ?? null,
      product_type: process.product_type,
      product_id: this.getProductId(process),
      client: this.projectClientContacts(process, {
        id: userId,
        role: userRole,
      }),
      specialist: this.projectSpecialistContacts(process, {
        id: userId,
        role: userRole,
      }),
      product: this.buildProduct(process),
      created_at: process.created_at,
      notes: process.notes,
      rejection_reason:
        process.status === 'REJECTED' && process.rejections?.length > 0
          ? process.rejections[0].rejection_reason
          : null,
    }));

    return {
      processes: processEntities,
      count,
    };
  }

  /**
   * Rejects a process with an optional reason
   *
   * @param {string} processId - The ID of the process to reject
   * @param {string} rejectedById - The ID of the user rejecting
   * @param {string} rejectionReason - Optional reason for rejection
   * @returns {Promise<ProcessWithHistory>} - Updated process with history
   * @throws {NotFoundException} - Process not found
   * @throws {BadRequestException} - Process already rejected
   */
  async rejectProcess(
    processId: string,
    rejectedById: string,
    rejectionReason?: string,
    requesterRole?: UserRole,
    requesterCompanyId?: string | null,
    context?: ActorContext,
    meetingHappened?: boolean,
  ): Promise<ProcessWithHistory> {
    try {
      const [updatedProcess, updatedStatusHistory] =
        await this.prismaService.$transaction(async (tx) => {
          const candidate = await tx.process.findUniqueOrThrow({
            where: { id: processId },
            select: {
              id: true,
              client_id: true,
              specialist_id: true,
              removed_at: true,
              client: {
                select: {
                  consultant_id: true,
                  company_id: true,
                  consultant: { select: { company_id: true } },
                },
              },
            },
          });
          this.assertProcessAccess(
            candidate,
            {
              id: rejectedById ?? '',
              role: requesterRole as UserRole,
              companyId: requesterCompanyId,
            },
            'reject',
          );
          this.assertRepresentedSpecialist(context, candidate.specialist_id);

          // Mesma ordem de cancelamento/avanço: agenda do especialista,
          // releitura do processo e só então a reivindicação CAS.
          await acquireSpecialistScheduleLock(tx, candidate.specialist_id);

          const existingProcess = await tx.process.findUniqueOrThrow({
            where: { id: processId },
            include: {
              client: {
                select: {
                  id: true,
                  email: true,
                  name: true,
                  surname: true,
                  consultant_id: true,
                  company_id: true,
                  consultant: { select: { company_id: true } },
                },
              },
              specialist: {
                select: { id: true, email: true, name: true, surname: true },
              },
              car: true,
              boat: true,
              aircraft: true,
              appointment: {
                select: {
                  id: true,
                  client_id: true,
                  specialist_id: true,
                  status: true,
                  appointment_datetime: true,
                },
              },
              meeting_session: {
                select: {
                  id: true,
                  calendar_event_id: true,
                  started_at: true,
                  ended_at: true,
                },
              },
              active_contract: {
                select: {
                  id: true,
                  provider_id: true,
                  provider_status: true,
                },
              },
            },
          });

          this.assertProcessAccess(
            existingProcess,
            {
              id: rejectedById ?? '',
              role: requesterRole as UserRole,
              companyId: requesterCompanyId,
            },
            'reject',
          );
          this.assertRepresentedSpecialist(
            context,
            existingProcess.specialist_id,
          );

          // Verificar se já está rejeitado
          if (existingProcess.status === 'REJECTED') {
            throw new BadRequestException('Processo já está rejeitado');
          }
          if (existingProcess.status === ProcessStatus.COMPLETED) {
            throw new BadRequestException(
              'Processo concluído não pode ser rejeitado',
            );
          }
          if (
            existingProcess.active_contract?.provider_id &&
            !new Set<ProviderStatus>([
              ProviderStatus.DECLINED,
              ProviderStatus.VOIDED,
              ProviderStatus.TIMEDOUT,
              ProviderStatus.ERROR,
            ]).has(
              existingProcess.active_contract.provider_status as ProviderStatus,
            )
          ) {
            throw new BadRequestException(
              'O contrato ativo ainda possui um envelope DocuSign vigente. Anule e reconcilie o envelope antes de rejeitar o processo.',
            );
          }
          if (
            Boolean(existingProcess.appointment) !==
              Boolean(existingProcess.appointment_id) ||
            (existingProcess.appointment &&
              (existingProcess.appointment.id !==
                existingProcess.appointment_id ||
                existingProcess.appointment.client_id !==
                  existingProcess.client_id ||
                existingProcess.appointment.specialist_id !==
                  existingProcess.specialist_id))
          ) {
            throw new BadRequestException(
              'Agendamento não corresponde aos participantes do processo',
            );
          }
          // Só um agendamento PENDING é cancelado (e apagado). Depois da
          // reunião não há o que cancelar, mesmo que ele siga SCHEDULED.
          const isScheduling =
            existingProcess.status === ProcessStatus.SCHEDULING;
          const isMeetingOver =
            existingProcess.appointment?.status ===
              StatusAgendamento.SCHEDULED &&
            (isScheduling
              ? Boolean(existingProcess.meeting_session?.ended_at)
              : hasMeetingTakenPlace(
                  existingProcess.appointment,
                  existingProcess.meeting_session,
                ));
          // Horário passou e a reunião não foi encerrada: só quem atende sabe se
          // ela aconteceu (sala vazia, telefone, link externo), então responde.
          const needsMeetingAnswer =
            isScheduling &&
            !isMeetingOver &&
            existingProcess.appointment?.status ===
              StatusAgendamento.SCHEDULED &&
            hasScheduledTimePassed(existingProcess.appointment) &&
            (context?.specialistId ?? rejectedById) ===
              existingProcess.specialist_id;
          if (
            existingProcess.appointment &&
            (existingProcess.appointment.status === StatusAgendamento.PENDING ||
              existingProcess.appointment.status ===
                StatusAgendamento.SCHEDULED) &&
            !isMeetingOver &&
            !needsMeetingAnswer
          ) {
            if (!isScheduling) {
              throw new BadRequestException(
                'A reunião deste processo ainda não aconteceu. A recusa fica disponível depois do horário marcado.',
              );
            }
            throw new BadRequestException(
              existingProcess.appointment.status === StatusAgendamento.PENDING
                ? 'Cancele o agendamento pelo fluxo próprio antes de rejeitar o processo'
                : 'Com a reunião confirmada, só o especialista pode recusar o processo, e apenas depois do horário marcado.',
            );
          }
          // `null` passa pela validação do DTO e não conta como resposta.
          const hasMeetingAnswer = typeof meetingHappened === 'boolean';
          if (needsMeetingAnswer && !hasMeetingAnswer) {
            throw new BadRequestException(
              'Informe se a reunião aconteceu antes de recusar o processo.',
            );
          }
          if (!needsMeetingAnswer && hasMeetingAnswer) {
            throw new ConflictException(
              'A situação da reunião mudou. Recarregue e tente novamente.',
            );
          }
          const isNoShow = needsMeetingAnswer && !meetingHappened;
          const recordedReason =
            rejectionReason ||
            (isNoShow ? 'A reunião não aconteceu' : undefined);
          if (
            existingProcess.meeting_session &&
            !existingProcess.meeting_session.ended_at
          ) {
            if (
              isStaleMeetingInitializationClaim(existingProcess.meeting_session)
            ) {
              const staleClaimCleanup = await tx.meetingSession.deleteMany({
                where: {
                  id: existingProcess.meeting_session.id,
                  calendar_event_id:
                    existingProcess.meeting_session.calendar_event_id,
                },
              });
              if (staleClaimCleanup.count !== 1) {
                throw new ConflictException(
                  'A inicialização da reunião mudou. Recarregue e tente novamente.',
                );
              }
            } else if (
              needsMeetingAnswer &&
              !isMeetingInitializationClaim(existingProcess.meeting_session)
            ) {
              const endedMeeting = await tx.meetingSession.updateMany({
                where: {
                  id: existingProcess.meeting_session.id,
                  ended_at: null,
                },
                data: { ended_at: new Date(), ended_by_id: rejectedById },
              });
              if (endedMeeting.count === 1 && context && this.delegatedAudit) {
                await this.delegatedAudit.record(
                  {
                    context,
                    action: 'MEETING_END',
                    resourceType: 'MEETING',
                    resourceId: existingProcess.meeting_session.id,
                    metadata: { processId },
                  },
                  tx,
                );
              }
            } else {
              throw new BadRequestException(
                'Encerre a reunião antes de rejeitar o processo',
              );
            }
          }

          const rejectedAt = new Date();
          const claim = await tx.process.updateMany({
            data: {
              status: ProcessStatus.REJECTED,
              updated_at: rejectedAt,
            },
            where: {
              id: processId,
              removed_at: null,
              client_id: existingProcess.client_id,
              specialist_id: existingProcess.specialist_id,
              status: existingProcess.status,
              updated_at: existingProcess.updated_at,
            },
          });
          if (claim.count !== 1) {
            throw new ConflictException({
              success: false,
              error: {
                code: 'PROCESS_REJECTION_CONFLICT',
                message:
                  'O processo foi alterado por outra operação. Recarregue e tente novamente.',
                details: { process_id: processId },
              },
            });
          }

          // Encerrado o processo, um agendamento SCHEDULED esquecido impediria
          // nova consultoria e a transferência do produto.
          if (isMeetingOver || (needsMeetingAnswer && meetingHappened)) {
            await completeHeldAppointment(tx, existingProcess.appointment_id);
          } else if (isNoShow) {
            await tx.appointment.updateMany({
              where: {
                id: existingProcess.appointment!.id,
                status: StatusAgendamento.SCHEDULED,
              },
              data: { status: StatusAgendamento.CANCELLED },
            });
          }

          const process = await tx.process.findUniqueOrThrow({
            where: { id: processId },
          });

          // Criar registro de histórico
          await tx.processStatusHistory.create({
            data: {
              processId,
              status: ProcessStatus.REJECTED,
              changed_by: rejectedById,
              changed_at: rejectedAt,
            },
          });

          // Criar registro de rejeição (se houver motivo ou não)
          if (rejectedById) {
            await tx.processRejection.create({
              data: {
                process_id: processId,
                rejected_by_id: rejectedById,
                rejection_reason: recordedReason || 'Sem motivo informado',
              },
            });
          }
          if (context && this.delegatedAudit) {
            await this.delegatedAudit.record(
              {
                context,
                action: 'PROCESS_REJECT',
                resourceType: 'PROCESS',
                resourceId: processId,
                metadata: {
                  from: existingProcess.status,
                  reason: recordedReason ?? null,
                  ...(needsMeetingAnswer ? { meetingHappened } : {}),
                },
              },
              tx,
            );
          }

          // Buscar histórico atualizado
          const statusHistory = await tx.processStatusHistory.findMany({
            where: { processId },
          });

          const changedByName =
            context?.delegated && context.actor
              ? `${context.actor.name} ${context.actor.surname}`.trim()
              : rejectedById === existingProcess.client?.id
                ? `${existingProcess.client?.name || ''} ${existingProcess.client?.surname || ''}`.trim()
                : rejectedById === existingProcess.specialist?.id
                  ? `${existingProcess.specialist?.name || ''} ${existingProcess.specialist?.surname || ''}`.trim()
                  : undefined;

          this.notifyProcessStatusChange({
            processId,
            previousStatus: existingProcess.status,
            currentStatus: 'REJECTED',
            changedByName,
            reason: recordedReason,
            productDetails: this.getProductDetails(existingProcess),
            client: existingProcess.client,
            specialist: existingProcess.specialist,
          });

          return [process, statusHistory];
        });

      return {
        id: updatedProcess.id,
        notes: updatedProcess.notes,
        status: updatedProcess.status,
        updated_at: updatedProcess.updated_at,
        status_history: updatedStatusHistory,
      };
    } catch (err) {
      if (err instanceof HttpException) {
        throw err;
      }
      if (err.code === 'P2025') {
        throw new NotFoundException('Processo não encontrado');
      }
      if (err.status === 400) {
        throw new BadRequestException(err.message);
      }
      throw new InternalServerErrorException('Erro ao rejeitar processo');
    }
  }

  /**
   * Confirma um agendamento de um processo em status SCHEDULING
   * Atualiza o appointment para SCHEDULED
   * Regra: o processo permanece em SCHEDULING e só avança para NEGOTIATION quando um produto for associado
   * Apenas o especialista pode confirmar
   *
   * @param {string} processId - Id do processo
   * @param {string} userId - Id do usuário autenticado
   * @returns {Promise<any>}
   * @throws {NotFoundException} - Processo ou appointment não encontrado
   * @throws {ForbiddenException} - Usuário não autorizado
   * @throws {BadRequestException} - Processo não está em status SCHEDULING
   */
  async confirmAppointment(
    processId: string,
    userId: string,
    appointmentDatetime?: string,
    context?: ActorContext,
  ): Promise<any> {
    this.logger.log(
      `[confirmAppointment] Confirmando agendamento do processo ${processId}`,
    );

    // A leitura inicial identifica apenas o especialista para o lock.
    const process = await this.prismaService.process.findUnique({
      where: { id: processId, removed_at: null },
      select: { id: true, specialist_id: true },
    });

    if (!process) {
      throw new NotFoundException('Processo não encontrado');
    }

    // Verificar se o usuário é o especialista
    const representedSpecialistId = context?.specialistId ?? userId;
    if (process.specialist_id !== representedSpecialistId) {
      throw new ForbiddenException(
        'Apenas o especialista pode confirmar o agendamento',
      );
    }

    // Confirmar appointment em transação (sem alterar status do processo)
    const confirmation = await this.prismaService.$transaction(async (tx) => {
      await acquireSpecialistScheduleLock(tx, process.specialist_id);

      const lockedProcess = await tx.process.findUnique({
        where: { id: processId, removed_at: null },
        include: {
          appointment: true,
          client: {
            select: { id: true, email: true, name: true, surname: true },
          },
          specialist: {
            select: { id: true, email: true, name: true, surname: true },
          },
          car: true,
          boat: true,
          aircraft: true,
        },
      });
      if (!lockedProcess) {
        throw new NotFoundException('Processo não encontrado');
      }
      this.assertRepresentedSpecialist(context, lockedProcess.specialist_id);
      if (lockedProcess.specialist_id !== representedSpecialistId) {
        throw new ForbiddenException(
          'Apenas o especialista pode confirmar o agendamento',
        );
      }
      if (lockedProcess.status !== ProcessStatus.SCHEDULING) {
        throw new BadRequestException(
          'Apenas processos em status SCHEDULING podem ter o agendamento confirmado',
        );
      }
      if (!lockedProcess.appointment) {
        throw new NotFoundException(
          'Agendamento não encontrado para este processo',
        );
      }
      if (
        lockedProcess.appointment.specialist_id !==
          lockedProcess.specialist_id ||
        lockedProcess.appointment.client_id !== lockedProcess.client_id ||
        lockedProcess.appointment.id !== lockedProcess.appointment_id
      ) {
        throw new BadRequestException(
          'Agendamento não corresponde aos participantes do processo',
        );
      }
      if (
        appointmentDatetime !== undefined &&
        (typeof appointmentDatetime !== 'string' ||
          !PENDING_APPOINTMENT_DATETIME_PATTERN.test(appointmentDatetime) ||
          !isISO8601(appointmentDatetime, { strict: true }))
      ) {
        throw new BadRequestException(
          'Informe uma data e hora futura para confirmar o agendamento',
        );
      }

      const lockedConfirmedDate = parseDate(
        appointmentDatetime ??
          lockedProcess.appointment.appointment_datetime ??
          undefined,
      );
      const appointment = lockedProcess.appointment;
      if (
        appointment.status === StatusAgendamento.SCHEDULED &&
        appointment.confirmed_by_id === userId &&
        appointment.confirmed_at &&
        lockedConfirmedDate &&
        appointment.appointment_datetime?.getTime() ===
          lockedConfirmedDate.getTime()
      ) {
        return {
          changed: false,
          confirmedDate: lockedConfirmedDate,
          process: lockedProcess,
        };
      }
      if (appointment.status !== StatusAgendamento.PENDING) {
        throw new BadRequestException(
          'Agendamento já foi confirmado ou cancelado',
        );
      }
      if (!lockedConfirmedDate || !isFutureDate(lockedConfirmedDate)) {
        throw new BadRequestException(
          'Informe uma data e hora futura para confirmar o agendamento',
        );
      }

      await assertSpecialistScheduleAvailable(
        tx,
        lockedProcess.specialist_id,
        lockedConfirmedDate,
        lockedProcess.appointment.id,
      );

      const confirmedAt = new Date();
      const proposal =
        appointment.appointment_datetime?.toISOString() ??
        'sem horário definido';
      const note = `Agendamento confirmado pelo especialista (${confirmedAt.toISOString()}); proposta: ${proposal}; horário confirmado: ${lockedConfirmedDate.toISOString()}`;
      // Reivindicar Process antes de Appointment mantém a ordem de cancelamento.
      const processClaim = await tx.process.updateMany({
        where: {
          id: processId,
          removed_at: null,
          status: ProcessStatus.SCHEDULING,
          updated_at: lockedProcess.updated_at,
          specialist_id: lockedProcess.specialist_id,
          client_id: lockedProcess.client_id,
          appointment_id: appointment.id,
          notes: lockedProcess.notes,
        },
        data: {
          notes: lockedProcess.notes
            ? `${lockedProcess.notes}\n\n${note}`
            : note,
          updated_at: confirmedAt,
        },
      });
      if (processClaim.count !== 1) {
        throw new ConflictException(
          'O processo foi alterado enquanto o agendamento era confirmado',
        );
      }

      await tx.appointment.update({
        where: { id: appointment.id },
        data: {
          status: StatusAgendamento.SCHEDULED,
          appointment_datetime: lockedConfirmedDate,
          confirmed_at: confirmedAt,
          confirmed_by_id: userId,
        },
      });

      if (context && this.delegatedAudit) {
        await this.delegatedAudit.record(
          {
            context,
            action: 'APPOINTMENT_CONFIRM',
            resourceType: 'APPOINTMENT',
            resourceId: appointment.id,
            metadata: { processId, appointmentDatetime: lockedConfirmedDate },
          },
          tx,
        );
      }

      return {
        changed: true,
        confirmedDate: lockedConfirmedDate,
        process: lockedProcess,
      };
    });

    this.logger.log(
      `[confirmAppointment] Agendamento confirmado para processo ${processId}`,
    );

    // Fire-and-forget email notification (async, non-blocking)
    if (confirmation.changed)
      setImmediate(() => {
        const process = confirmation.process;
        this.notificationService
          .sendAppointmentConfirmedEmail({
            clientEmail: process.client.email,
            clientName:
              `${process.client.name} ${process.client.surname || ''}`.trim(),
            specialistName:
              `${process.specialist.name} ${process.specialist.surname || ''}`.trim(),
            appointmentDate: confirmation.confirmedDate,
            productDetails: this.getProductDetails(process),
            processId,
          })
          .catch((err) => {
            this.logger.error('Notification failed (non-critical)', {
              method: 'confirmAppointment',
              processId,
              error: err.message,
            });
          });
      });

    return {
      processId,
      status: 'SCHEDULING',
      appointment_status: StatusAgendamento.SCHEDULED,
      appointment_datetime: confirmation.confirmedDate,
    };
  }

  /**
   * Cancela um agendamento ainda não confirmado de um processo em SCHEDULING
   * Deleta tanto o appointment quanto o processo
   * Cliente ou especialista podem cancelar
   * Depois de confirmado, o processo é encerrado por rejectProcess, com histórico
   *
   * @param {string} processId - Id do processo
   * @param {string} userId - Id do usuário autenticado
   * @returns {Promise<any>}
   * @throws {NotFoundException} - Processo ou appointment não encontrado
   * @throws {ForbiddenException} - Usuário não autorizado
   * @throws {BadRequestException} - Processo não está em status SCHEDULING
   */
  async cancelAppointment(
    processId: string,
    userId: string,
    context?: ActorContext,
    reason?: string,
  ): Promise<any> {
    this.logger.log(
      `[cancelAppointment] Cancelando agendamento do processo ${processId}`,
    );

    const candidate = await this.prismaService.process.findUnique({
      where: { id: processId, removed_at: null },
      select: { id: true, client_id: true, specialist_id: true },
    });

    if (!candidate) {
      throw new NotFoundException('Processo não encontrado');
    }

    // Verificar se o usuário é o cliente ou especialista
    const isClient = candidate.client_id === userId;
    const representedSpecialistId = context?.specialistId ?? userId;
    const isSpecialist = candidate.specialist_id === representedSpecialistId;

    if (!isClient && !isSpecialist) {
      throw new ForbiddenException(
        'Sem permissão para cancelar este agendamento',
      );
    }

    // Serializar com a confirmação e revalidar toda a relação sob lock.
    const process = await this.prismaService.$transaction(async (tx) => {
      await acquireSpecialistScheduleLock(tx, candidate.specialist_id);
      const lockedProcess = await tx.process.findUnique({
        where: { id: processId, removed_at: null },
        include: {
          appointment: true,
          client: {
            select: { id: true, email: true, name: true, surname: true },
          },
          specialist: {
            select: { id: true, email: true, name: true, surname: true },
          },
          car: true,
          boat: true,
          aircraft: true,
        },
      });
      if (!lockedProcess) {
        throw new NotFoundException('Processo não encontrado');
      }
      if (
        lockedProcess.client_id !== userId &&
        lockedProcess.specialist_id !== representedSpecialistId
      ) {
        throw new ForbiddenException(
          'Sem permissão para cancelar este agendamento',
        );
      }
      this.assertRepresentedSpecialist(context, lockedProcess.specialist_id);
      if (lockedProcess.status !== ProcessStatus.SCHEDULING) {
        throw new BadRequestException(
          'Apenas processos em status SCHEDULING podem ter o agendamento cancelado',
        );
      }
      if (!lockedProcess.appointment) {
        throw new NotFoundException(
          'Agendamento não encontrado para este processo',
        );
      }
      if (
        lockedProcess.appointment.id !== lockedProcess.appointment_id ||
        lockedProcess.appointment.client_id !== lockedProcess.client_id ||
        lockedProcess.appointment.specialist_id !== lockedProcess.specialist_id
      ) {
        throw new BadRequestException(
          'Agendamento não corresponde aos participantes do processo',
        );
      }
      if (lockedProcess.appointment.status !== StatusAgendamento.PENDING) {
        throw new BadRequestException(
          'Apenas agendamentos ainda não confirmados podem ser cancelados',
        );
      }

      const processClaim = await tx.process.updateMany({
        where: {
          id: processId,
          removed_at: null,
          status: ProcessStatus.SCHEDULING,
          updated_at: lockedProcess.updated_at,
        },
        data: { updated_at: new Date() },
      });
      if (processClaim.count !== 1) {
        throw new ConflictException(
          'O processo foi alterado enquanto o agendamento era cancelado',
        );
      }

      if (context && this.delegatedAudit) {
        await this.delegatedAudit.record(
          {
            context,
            action: 'APPOINTMENT_CANCEL',
            resourceType: 'APPOINTMENT',
            resourceId: lockedProcess.appointment.id,
            metadata: { processId, reason: reason ?? null },
          },
          tx,
        );
      }

      // Deletar histórico do processo
      await tx.processStatusHistory.deleteMany({
        where: { processId },
      });

      // Deletar processo
      await tx.process.delete({
        where: { id: processId },
      });

      // Deletar appointment
      await tx.appointment.delete({
        where: { id: lockedProcess.appointment.id },
      });

      return lockedProcess;
    });

    this.logger.log(
      `[cancelAppointment] Agendamento e processo ${processId} deletados`,
    );

    // Fire-and-forget email notification (async, non-blocking)
    setImmediate(() => {
      const recipientId = isClient ? process.specialist_id : process.client_id;
      const recipient = isClient ? process.specialist : process.client;
      const canceller = isClient ? process.client : process.specialist;

      this.notificationService
        .sendAppointmentCancelledEmail({
          recipientEmail: recipient.email,
          recipientName: `${recipient.name} ${recipient.surname || ''}`.trim(),
          cancellerName: `${canceller.name} ${canceller.surname || ''}`.trim(),
          wasClient: isClient,
          appointmentDate:
            process.appointment!.appointment_datetime || new Date(),
          productDetails: this.getProductDetails(process),
        })
        .catch((err) => {
          this.logger.error('Notification failed (non-critical)', {
            method: 'cancelAppointment',
            processId,
            error: err.message,
          });
        });
    });

    return { success: true, message: 'Agendamento cancelado com sucesso' };
  }
}
