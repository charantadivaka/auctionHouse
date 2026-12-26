import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

export class AdminAuditLogsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    example: 'auction.cancelled',
    description: 'Filter by audit action name',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  action?: string;

  @ApiPropertyOptional({
    example: 'auction',
    description: 'Filter by target entity type (e.g. user, auction)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  targetType?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Filter by target entity UUID',
  })
  @IsOptional()
  @IsUUID()
  targetId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Filter by admin actor UUID',
  })
  @IsOptional()
  @IsUUID()
  actorId?: string;
}
