import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UnauthorizedException,
  ForbiddenException,
  UseGuards,
  Req,
  Optional,
} from '@nestjs/common';
import { ProcessesService } from './processes.service';
import { CreateProcessDTO } from './dto/create-process.dto';
import { AssignProductToProcessDto } from './dto/assign-product.dto';
import { ApiResponseDto } from 'src/shared/dto/api-response.dto';
import { ProcessResponse } from './entity/process.response.entity';
import { QueryDto } from 'src/shared/dto/query.dto';
import { ProcessSummary } from 'src/shared/dto/summary.dto';
import { PaginationDto } from 'src/shared/dto/pagination.dto';
import { UpdateProcessDto } from './dto/update-process.dto';
import { RejectProcessDto } from './dto/reject-process.dto';
import { ProcessWithHistory } from './entity/process-history.response';
import { AuthGuard } from 'src/auth/auth.guard';
import { GetProcessesFilterDto } from './dto/get-processes-filter.dto';
import { UserEntity } from 'src/auth/entities/user.entity';
import { UserRole } from '@prisma/client';
import { ConfirmProcessAppointmentDto } from './dto/confirm-process-appointment.dto';
import {
  ActorContext,
  ActorContextService,
} from 'src/shared/actor-context/actor-context.service';
import { Roles } from 'src/shared/decorators/roles.decorator';
import { DelegatedActionAuditService } from 'src/shared/actor-context/delegated-action-audit.service';

@Controller('processes')
export class ProcessesController {
  constructor(
    private readonly processesService: ProcessesService,
    @Optional() private readonly actorContextService?: ActorContextService,
    @Optional() private readonly delegatedAudit?: DelegatedActionAuditService,
  ) {}

  private async resolveSpecialistContext(
    user: UserEntity,
    targetSpecialistId?: string,
  ): Promise<ActorContext | undefined> {
    if (
      user.role !== UserRole.ADMIN &&
      user.role !== UserRole.SPECIALIST
    ) {
      return undefined;
    }
    if (!this.actorContextService) {
      return undefined;
    }
    return this.actorContextService.resolve(user, targetSpecialistId);
  }

  @Get(':id/admin-timeline')
  @Roles(UserRole.ADMIN)
  async getAdminTimeline(
    @Param('id', new ParseUUIDPipe()) processId: string,
    @Query('target_specialist_id') targetSpecialistId: string,
    @Req() req: { user?: UserEntity },
  ) {
    if (!req.user || !this.actorContextService || !this.delegatedAudit) {
      throw new UnauthorizedException('Contexto administrativo indisponível');
    }
    const context = await this.actorContextService.resolve(
      req.user,
      targetSpecialistId,
    );
    const process = await this.processesService.getById(
      processId,
      req.user.id,
      req.user.role,
      req.user.company_id,
    );
    this.actorContextService.assertResourceSpecialist(
      context,
      process.specialist.id,
    );
    return {
      success: true,
      data: await this.delegatedAudit.listForProcess(context, processId),
    };
  }

  /**
   * POST /api/processes
   * Cria um processo no estado normal de agendamento ('SCHEDULING')
   *
   * @param {CreateProcessDTO} createProcessDto - Dto para criar o processo
   * @throws {BadRequestException} - Request incorreta
   * @returns {Promise<ApiResponseDto<ProcessResponse>>} - Processo com o formato de resposta de API
   */
  @Post()
  async create(
    @Body() createProcessDto: CreateProcessDTO,
    @Req() req: { user?: UserEntity },
  ): Promise<ApiResponseDto<ProcessResponse>> {
    const user = req.user;
    if (!user) {
      throw new UnauthorizedException('Usuário autenticado não identificado');
    }

    const context = await this.resolveSpecialistContext(
      user,
      createProcessDto.specialist_id,
    );
    const process = await this.processesService.create(createProcessDto, {
      id: user.id,
      role: user.role,
      companyId: user.company_id,
    }, context);

    return {
      success: true,
      message: 'Processo criado com sucesso',
      data: process,
    };
  }

  /**
   * GET /api/processes
   * Retorna os processos de maneira paginada com filtros opcionais.
   *
   * O resultado é escopado pelo papel de quem pede (ver
   * ProcessesService.buildVisibilityFilter): ADMIN vê tudo, gerente de
   * escritório vê os processos dos clientes da própria empresa, e os demais
   * papéis veem apenas os processos de que participam.
   *
   * @param {QueryDto} - Parâmetros de paginação
   * @param {GetProcessesFilterDto} - Parâmetros de filtro (status, search, etc)
   * @returns {Promise<ApiResponseDto<ProcessResponse[], unknown, ProcessSummary>>} - Listagem de processos de maneira paginada e sumário
   * @throws {UnauthorizedException} - Usuário autenticado não identificado
   * @throws {ForbiddenException} - Papel sem regra de visibilidade definida
   */
  @Get()
  async getAll(
    @Query() queryDto: QueryDto & GetProcessesFilterDto,
    @Req() req: { user?: UserEntity },
  ): Promise<ApiResponseDto<ProcessResponse[], unknown, ProcessSummary>> {
    // Tratamento de variáveis do front
    const page = Number(queryDto.page);
    const perPage = Number(queryDto.perPage);

    const user = req.user;
    if (!user) {
      throw new UnauthorizedException('Usuário autenticado não identificado');
    }

    const { count, processes, byStatus } = await this.processesService.getAll({
      perPage,
      page,
      status: queryDto.status,
      search: queryDto.search,
      sortBy: queryDto.sortBy,
      order: queryDto.order,
      requester: {
        id: user.id,
        role: user.role,
        companyId: user.company_id,
      },
    });

    // Criação do objeto de pagination
    const skip = (page - 1) * perPage;
    const pagination = new PaginationDto();
    pagination.current_page = page;
    pagination.total_pages = Math.ceil(count / perPage);
    pagination.has_next = skip + perPage < count;
    pagination.has_prev = skip > 0;
    pagination.total = count;

    return {
      success: true,
      message: 'Processos listados com sucesso',
      data: processes,
      meta: {
        pagination: pagination,
        summary: {
          by_status: byStatus,
        },
      },
    };
  }

  @Get('admin/client-options')
  @Roles(UserRole.ADMIN)
  async getAdminClientOptions(
    @Query('target_specialist_id') targetSpecialistId: string,
    @Query('search') search: string | undefined,
    @Req() req: { user?: UserEntity },
  ) {
    if (!req.user) {
      throw new UnauthorizedException('Usuário autenticado não identificado');
    }
    await this.resolveSpecialistContext(req.user, targetSpecialistId);
    return this.processesService.getAdminClientOptions(search);
  }

  /**
   * GET /api/processes/:id
   * Get a single process by its ID
   *
   * @param {string} processId - The ID of the process (UUID)
   * @returns {Promise<ApiResponseDto<ProcessResponse>>} - Single process with all related data
   * @throws {NotFoundException} - Process not found
   */
  @UseGuards(AuthGuard)
  @Get(':id')
  async getById(
    @Param('id', new ParseUUIDPipe()) processId: string,
    @Req() req: { user?: UserEntity },
    @Query('target_specialist_id') targetSpecialistId?: string,
  ): Promise<ApiResponseDto<ProcessResponse>> {
    const process = await this.processesService.getById(
      processId,
      req.user?.id,
      req.user?.role,
      req.user?.company_id,
    );
    if (req.user) {
      const context = await this.resolveSpecialistContext(
        req.user,
        targetSpecialistId,
      );
      if (context) {
        this.actorContextService?.assertResourceSpecialist(
          context,
          process.specialist.id,
        );
      }
    }

    return {
      success: true,
      message: 'Processo obtido com sucesso',
      data: process,
    };
  }

  /**
   * GET /api/processes/specialist/:specialistId
   * Get all processes created by a specific specialist with optional filters
   *
   * @param {string} specialistId - The ID of the specialist
   * @param {GetProcessesFilterDto} - Filter parameters (page, perPage, status, search, sortBy, order)
   * @returns {Promise<ApiResponseDto<ProcessResponse[], unknown, unknown>>} - Processos do especialista de forma paginada
   */
  @Get('specialist/:specialistId')
  async getBySpecialist(
    @Param('specialistId', new ParseUUIDPipe()) specialistId: string,
    @Query() filters: GetProcessesFilterDto,
    @Req() req: { user?: UserEntity },
  ): Promise<ApiResponseDto<ProcessResponse[], unknown>> {
    const user = req.user;
    if (
      !user ||
      (user.role !== UserRole.ADMIN &&
        (user.role !== UserRole.SPECIALIST || user.id !== specialistId))
    ) {
      throw new ForbiddenException(
        'Você não pode listar processos de outro especialista.',
      );
    }
    const context = await this.resolveSpecialistContext(
      user,
      filters.target_specialist_id,
    );
    if (context && context.specialistId !== specialistId) {
      throw new ForbiddenException(
        'A lista não pertence ao especialista representado.',
      );
    }
    const page = Number(filters.page) || 1;
    const perPage = Number(filters.perPage) || 20;

    const { processes, count } =
      await this.processesService.getBySpecialistIdWithFilters(
        specialistId,
        {
          page,
          perPage,
          status: filters.status,
          search: filters.search,
          sortBy: filters.sortBy,
          order: filters.order,
        },
        {
          id: user.id,
          role: user.role,
        },
      );

    // Criação do objeto de pagination
    const skip = (page - 1) * perPage;
    const pagination = new PaginationDto();
    pagination.current_page = page;
    pagination.total_pages = Math.ceil(count / perPage);
    pagination.has_next = skip + perPage < count;
    pagination.has_prev = skip > 0;
    pagination.total = count;

    return {
      success: true,
      message: 'Processos do especialista listados com sucesso',
      data: processes,
      meta: {
        pagination,
        summary: {
          total_specialist_processes: count,
        },
      },
    };
  }

  /**
   * PATCH /api/processes/:id/status
   * Atualiza status do processo
   *
   * @param {string} processId - Id do processo obtido nos parametros
   * @param {UpdateProcessDto} updateProcessDto - Parâmetros obtidos do body da request para atualizar os status de um processo
   * @returns {Promise<ApiResponseDto<ProcessWithHistory>>}
   * @throws {BadRequestException} - Request errada
   * @throws {NotFoundException} - Não existe nenhum processo com o id passado
   * @throws {InternalServerErrorException} - Erro desconhecido
   */
  @Patch(':id/status')
  async update(
    @Param('id', new ParseUUIDPipe()) processId: string,
    @Body() updateProcessDto: UpdateProcessDto,
    @Req() req: any,
    @Query('target_specialist_id') targetSpecialistId?: string,
  ): Promise<ApiResponseDto<ProcessWithHistory>> {
    const userId = req.user?.sub || req.user?.id;
    const userRole = req.user?.role;

    if (!userId) {
      throw new UnauthorizedException('Usuário autenticado não identificado');
    }

    const context = await this.resolveSpecialistContext(
      req.user,
      targetSpecialistId,
    );
    const updatedProcess = await this.processesService.update(
      processId,
      updateProcessDto,
      userId,
      userRole,
      req.user?.company_id,
      context,
    );

    return {
      success: true,
      message: 'Status do processo atualizado com sucesso',
      data: updatedProcess,
    };
  }

  /**
   * PATCH /api/processes/:id/assign-product
   * Associa um produto a um processo de consultoria
   * Usado quando especialista seleciona o produto após reunião
   *
   * @param {string} processId - Id do processo de consultoria
   * @param {AssignProductToProcessDto} dto - Dados do produto
   * @param {Request} req - Request com usuário autenticado
   * @returns {Promise<ApiResponseDto<ProcessResponse>>}
   * @throws {NotFoundException} - Processo não encontrado
   * @throws {BadRequestException} - Processo não é consultoria ou não está em SCHEDULING
   * @throws {ForbiddenException} - Usuário não tem permissão
   */
  @UseGuards(AuthGuard)
  @Patch(':id/assign-product')
  async assignProduct(
    @Param('id', new ParseUUIDPipe()) processId: string,
    @Body() dto: AssignProductToProcessDto,
    @Req() req: any,
    @Query('target_specialist_id') targetSpecialistId?: string,
  ): Promise<ApiResponseDto<ProcessResponse>> {
    const userId = req.user?.sub || req.user?.id;
    const userRole = req.user?.role;

    if (!userId) {
      throw new UnauthorizedException('Usuário autenticado não identificado');
    }

    const context = await this.resolveSpecialistContext(
      req.user,
      targetSpecialistId,
    );
    const updatedProcess = await this.processesService.assignProduct(
      processId,
      dto,
      userId,
      userRole,
      context,
    );

    return {
      success: true,
      message: 'Produto associado ao processo com sucesso',
      data: updatedProcess,
    };
  }

  /**
   * GET /api/processes/:id/completion-reason
   * Retorna a razão de conclusão do processo
   *
   * @param {string} processId - Id do processo obtido nos parametros
   * @returns {Promise<ApiResponseDto<{ reason: string | null }>>}
   * @throws {NotFoundException} - Não existe nenhum processo com o id passado
   */
  @Get(':id/completion-reason')
  async getCompletionReason(
    @Param('id', new ParseUUIDPipe()) processId: string,
    @Req() req: { user?: UserEntity },
  ): Promise<ApiResponseDto<{ reason: string | null }>> {
    const user = req.user;
    if (!user) {
      throw new UnauthorizedException('Usuário autenticado não identificado');
    }
    const reason = await this.processesService.getProcessCompletionReason(
      processId,
      {
        id: user.id,
        role: user.role,
        companyId: user.company_id,
      },
    );

    return {
      success: true,
      message: 'Razão de conclusão do processo obtida com sucesso',
      data: { reason },
    };
  }

  /**
   * GET /api/processes/:id/with-contract
   * Retorna processo com dados do contrato ativo
   *
   * @param {string} processId - Id do processo obtido nos parametros
   * @returns {Promise<ApiResponseDto<any>>}
   * @throws {NotFoundException} - Não existe nenhum processo com o id passado
   */
  @Get(':id/with-contract')
  async getWithContract(
    @Param('id', new ParseUUIDPipe()) processId: string,
    @Req() req: { user?: UserEntity },
  ): Promise<ApiResponseDto<any>> {
    const user = req.user;
    if (!user) {
      throw new UnauthorizedException('Usuário autenticado não identificado');
    }
    const processWithContract =
      await this.processesService.getByIdWithActiveContract(processId, {
        id: user.id,
        role: user.role,
        companyId: user.company_id,
      });

    return {
      success: true,
      message: 'Processo com contrato ativo obtido com sucesso',
      data: processWithContract,
    };
  }

  /**
   * GET /api/processes/client/:clientId
   * Retorna processos de um cliente específico
   *
   * @param {string} clientId - Id do cliente
   * @param {QueryDto} - Parâmetros de paginação
   * @returns {Promise<ApiResponseDto<ProcessResponse[], unknown>>} - Processos do cliente de forma paginada
   */
  @Get('client/:clientId')
  @UseGuards(AuthGuard)
  async getByClient(
    @Param('clientId', new ParseUUIDPipe()) clientId: string,
    @Query() { perPage, page }: QueryDto,
    @Req() req: { user?: { id: string; role?: string } },
  ): Promise<ApiResponseDto<ProcessResponse[], unknown>> {
    page = Number(page);
    perPage = Number(perPage);

    const { processes, count } = await this.processesService.getByClientId(
      clientId,
      { page, perPage },
      req.user?.id,
      req.user?.role,
    );

    const skip = (page - 1) * perPage;
    const pagination = new PaginationDto();
    pagination.current_page = page;
    pagination.total_pages = Math.ceil(count / perPage);
    pagination.has_next = skip + perPage < count;
    pagination.has_prev = skip > 0;
    pagination.total = count;

    return {
      success: true,
      message: 'Processos do cliente listados com sucesso',
      data: processes,
      meta: {
        pagination,
        summary: {
          total_client_processes: count,
        },
      },
    };
  }

  /**
   * PATCH /api/processes/:id/reject
   * Rejeita um processo com motivo opcional
   *
   * @param {string} processId - Id do processo
   * @param {RejectProcessDto} rejectProcessDto - Motivo da rejeição (opcional)
   * @param {Request} req - Request com dados do usuário autenticado
   * @returns {Promise<ApiResponseDto<ProcessWithHistory>>}
   * @throws {NotFoundException} - Processo não encontrado
   * @throws {BadRequestException} - Processo já está rejeitado
   */
  @Patch(':id/reject')
  @UseGuards(AuthGuard)
  async rejectProcess(
    @Param('id', new ParseUUIDPipe()) processId: string,
    @Body() rejectProcessDto: RejectProcessDto,
    @Req() req: any,
    @Query('target_specialist_id') targetSpecialistId?: string,
  ): Promise<ApiResponseDto<ProcessWithHistory>> {
    const userId = req.user?.sub || req.user?.id;
    const userRole = req.user?.role;

    if (!userId || !userRole) {
      throw new UnauthorizedException('Usuário autenticado não identificado');
    }

    if (
      userRole === UserRole.ADMIN &&
      !rejectProcessDto.rejection_reason?.trim()
    ) {
      throw new BadRequestException(
        'Motivo é obrigatório para rejeição administrativa.',
      );
    }
    const context = await this.resolveSpecialistContext(
      req.user,
      targetSpecialistId,
    );
    const result = await this.processesService.rejectProcess(
      processId,
      userId,
      rejectProcessDto.rejection_reason,
      userRole,
      req.user?.company_id,
      context,
      rejectProcessDto.meeting_happened,
    );

    return {
      success: true,
      message: 'Processo rejeitado com sucesso',
      data: result,
    };
  }

  /**
   * POST /api/processes/:id/confirm-appointment
   * Confirma o agendamento de um processo em status SCHEDULING
   * Define/confirma o horário e mantém o processo em SCHEDULING
   * Apenas o especialista pode confirmar
   *
   * @param {string} processId - Id do processo
   * @param {Request} req - Request com dados do usuário autenticado
   * @returns {Promise<ApiResponseDto<any>>}
   * @throws {NotFoundException} - Processo ou appointment não encontrado
   * @throws {ForbiddenException} - Usuário não autorizado
   */
  @Post(':id/confirm-appointment')
  @UseGuards(AuthGuard)
  async confirmAppointment(
    @Param('id', new ParseUUIDPipe()) processId: string,
    @Body() dto: ConfirmProcessAppointmentDto,
    @Req() req: any,
    @Query('target_specialist_id') targetSpecialistId?: string,
  ): Promise<ApiResponseDto<any>> {
    const userId = req.user?.sub || req.user?.id;

    if (
      !userId ||
      ![UserRole.SPECIALIST, UserRole.ADMIN].includes(req.user?.role)
    ) {
      throw new ForbiddenException(
        'Apenas o especialista pode confirmar o agendamento',
      );
    }

    const context = await this.resolveSpecialistContext(
      req.user,
      targetSpecialistId,
    );
    const result = context
      ? await this.processesService.confirmAppointment(
          processId,
          userId,
          dto.appointment_datetime,
          context,
        )
      : await this.processesService.confirmAppointment(
          processId,
          userId,
          dto.appointment_datetime,
        );

    return {
      success: true,
      message: 'Agendamento confirmado com sucesso',
      data: result,
    };
  }

  /**
   * POST /api/processes/:id/cancel-appointment
   * Cancela o agendamento ainda não confirmado de um processo em SCHEDULING
   * Deleta tanto o appointment quanto o processo
   * Cliente ou especialista podem cancelar
   *
   * @param {string} processId - Id do processo
   * @param {Request} req - Request com dados do usuário autenticado
   * @returns {Promise<ApiResponseDto<any>>}
   * @throws {NotFoundException} - Processo ou appointment não encontrado
   * @throws {ForbiddenException} - Usuário não autorizado
   */
  @Post(':id/cancel-appointment')
  @UseGuards(AuthGuard)
  async cancelAppointment(
    @Param('id', new ParseUUIDPipe()) processId: string,
    @Req() req: any,
    @Body('reason') reason?: string,
    @Query('target_specialist_id') targetSpecialistId?: string,
  ): Promise<ApiResponseDto<any>> {
    const userId = req.user?.sub || req.user?.id;

    if (req.user?.role === UserRole.ADMIN && !reason?.trim()) {
      throw new BadRequestException(
        'Motivo é obrigatório para cancelamento administrativo.',
      );
    }
    const context = await this.resolveSpecialistContext(
      req.user,
      targetSpecialistId,
    );
    const result = await this.processesService.cancelAppointment(
      processId,
      userId,
      context,
      reason,
    );

    return {
      success: true,
      message: 'Agendamento cancelado com sucesso',
      data: result,
    };
  }
}
