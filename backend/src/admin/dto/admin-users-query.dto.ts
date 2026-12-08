import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

export class AdminUsersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    example: 'alice',
    description: 'Case-insensitive search by user name or email',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
