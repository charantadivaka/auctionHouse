import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class AdminActionReasonDto {
  @ApiPropertyOptional({
    example: 'Violated marketplace terms',
    description: 'Optional moderation reason recorded in the audit log',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
