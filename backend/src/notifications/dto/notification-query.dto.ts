import { IsBooleanString, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

export class NotificationQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    example: 'true',
    description: 'Filter to unread notifications only',
  })
  @IsOptional()
  @IsBooleanString()
  unreadOnly?: string;
}
