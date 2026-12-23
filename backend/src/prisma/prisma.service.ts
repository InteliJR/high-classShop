import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService
  extends PrismaClient<{ omit: { user: { password_hash: true } } }>
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    // O hash da senha fica fora de toda leitura de User, inclusive por relação.
    // Quem compara senha pede com `omit: { password_hash: false }`.
    super({ omit: { user: { password_hash: true } } });
  }

  async onModuleInit() {
    await this.$connect();
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }
}
