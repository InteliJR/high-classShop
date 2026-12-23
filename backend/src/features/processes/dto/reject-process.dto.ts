import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * DTO para rejeitar um processo
 *
 * Campos:
 * - rejection_reason: motivo da rejeição (opcional)
 * - meeting_happened: se a reunião aconteceu. Obrigatório quando o especialista
 *   recusa, em SCHEDULING, depois do horário e sem a reunião encerrada
 *
 * Usado pelo endpoint PATCH /processes/:id/reject
 * Grava o motivo na tabela ProcessRejection
 */
export class RejectProcessDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000, {
    message: 'Motivo da rejeição deve ter no máximo 1000 caracteres',
  })
  rejection_reason?: string;

  @IsOptional()
  @IsBoolean({ message: 'Informe se a reunião aconteceu' })
  meeting_happened?: boolean;
}
