import { IsNotEmpty, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class GoogleExchangeDto {
  @ApiProperty({ example: '9f8e7d6c5b4a...' })
  @IsString()
  @IsNotEmpty()
  code: string;
}
