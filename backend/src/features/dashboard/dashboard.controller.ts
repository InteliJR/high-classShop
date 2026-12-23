import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  Req,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { UserEntity } from 'src/auth/entities/user.entity';
import { Roles } from 'src/shared/decorators/roles.decorator';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  // Traz vendas com nomes de clientes e comissões: só o admin.
  @Get('stats')
  @Roles(UserRole.ADMIN)
  getAdminStats() {
    return this.dashboardService.getAdminStats();
  }

  @Get('specialist-stats/:specialistId')
  @Roles(UserRole.ADMIN, UserRole.SPECIALIST)
  getSpecialistStats(
    @Param('specialistId') specialistId: string,
    @Req() req: { user?: UserEntity },
  ) {
    const user = req.user;
    if (user?.role !== UserRole.ADMIN && user?.id !== specialistId) {
      throw new ForbiddenException(
        'Você não pode ver os números de outro especialista.',
      );
    }
    return this.dashboardService.getSpecialistStats(specialistId);
  }
}
