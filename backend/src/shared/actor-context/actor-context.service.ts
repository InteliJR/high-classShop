import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ProductType, UserRole } from '@prisma/client';
import { UserEntity } from 'src/auth/entities/user.entity';
import { PrismaService } from 'src/prisma/prisma.service';

export type ActorContext = {
  actorId: string;
  actorRole: UserRole;
  actor: { id: string; role: UserRole; name: string; surname: string };
  specialistId: string;
  specialist: {
    id: string;
    role: UserRole;
    is_active: boolean;
    speciality: ProductType | null;
    name: string;
    surname: string;
  };
  delegated: boolean;
};

type RepresentableUser = {
  role: UserRole;
  is_active: boolean;
  speciality: ProductType | null;
};

// Por que o admin não pode agir em nome deste usuário (null = pode). A mesma
// regra autoriza a ação e avisa na lista de produtos antes de o admin tentar.
export function representationBlock(
  specialist: RepresentableUser | null,
  requiredSpeciality?: ProductType,
): string | null {
  if (!specialist || specialist.role !== UserRole.SPECIALIST) {
    return 'O usuário não é um especialista.';
  }
  if (!specialist.is_active) return 'O especialista está inativo.';
  if (requiredSpeciality && specialist.speciality !== requiredSpeciality) {
    return 'A especialidade do especialista não corresponde a este tipo de produto.';
  }
  return null;
}

// Gestão de produtos: marca em cada item se o admin pode agir em nome do dono.
export async function withOwnerBlock<T extends { specialist_id: string | null }>(
  prisma: Pick<PrismaService, 'user'>,
  items: T[],
  productType: ProductType,
): Promise<(T & { owner_block: string | null })[]> {
  if (items.length === 0) return [];
  const ids = [
    ...new Set(items.map((item) => item.specialist_id).filter(Boolean)),
  ] as string[];
  const owners = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, role: true, is_active: true, speciality: true },
  });
  const byId = new Map(owners.map((owner) => [owner.id, owner]));
  return items.map((item) => ({
    ...item,
    owner_block: item.specialist_id
      ? representationBlock(byId.get(item.specialist_id) ?? null, productType)
      : 'Produto sem especialista responsável.',
  }));
}

@Injectable()
export class ActorContextService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(
    actor: Pick<UserEntity, 'id' | 'role' | 'is_active' | 'speciality' | 'name' | 'surname'>,
    targetSpecialistId?: string,
    requiredSpeciality?: ProductType,
    // Só para desativar produto: o admin precisa conseguir tirar do catálogo o
    // produto de um dono excluído, inativo ou que mudou de papel/especialidade.
    { allowBlockedOwner = false }: { allowBlockedOwner?: boolean } = {},
  ): Promise<ActorContext> {
    if (actor.role === UserRole.SPECIALIST) {
      if (targetSpecialistId && targetSpecialistId !== actor.id) {
        throw new ForbiddenException(
          'Especialistas não podem operar em nome de outro especialista.',
        );
      }
      if (actor.is_active === false) {
        throw new ForbiddenException('Especialista inativo.');
      }
      if (requiredSpeciality && actor.speciality !== requiredSpeciality) {
        throw new ForbiddenException(
          'A especialidade do especialista não corresponde ao recurso.',
        );
      }
      return {
        actorId: actor.id,
        actorRole: actor.role,
        actor: {
          id: actor.id,
          role: actor.role,
          name: actor.name ?? '',
          surname: actor.surname ?? '',
        },
        specialistId: actor.id,
        specialist: {
          id: actor.id,
          role: actor.role,
          is_active: true,
          speciality: actor.speciality ?? null,
          name: actor.name ?? '',
          surname: actor.surname ?? '',
        },
        delegated: false,
      };
    }

    if (actor.role !== UserRole.ADMIN) {
      throw new ForbiddenException(
        'Este papel não pode representar um especialista.',
      );
    }
    if (!targetSpecialistId) {
      throw new BadRequestException(
        'target_specialist_id é obrigatório para ações administrativas.',
      );
    }

    const specialist = await this.prisma.user.findUnique({
      where: { id: targetSpecialistId },
      select: {
        id: true,
        role: true,
        is_active: true,
        speciality: true,
        name: true,
        surname: true,
      },
    });
    const block = representationBlock(specialist, requiredSpeciality);
    if (!specialist || (block && !allowBlockedOwner)) {
      throw new ForbiddenException(block);
    }

    return {
      actorId: actor.id,
      actorRole: actor.role,
      actor: {
        id: actor.id,
        role: actor.role,
        name: actor.name ?? '',
        surname: actor.surname ?? '',
      },
      specialistId: specialist.id,
      specialist,
      delegated: true,
    };
  }

  assertResourceSpecialist(
    context: ActorContext,
    resourceSpecialistId: string | null | undefined,
  ): void {
    if (
      !resourceSpecialistId ||
      resourceSpecialistId !== context.specialistId
    ) {
      throw new ForbiddenException(
        'O recurso não pertence ao especialista representado.',
      );
    }
  }
}
