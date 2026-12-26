import { IsNumber, Min, Max } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class PlaceProxyBidDto {
  @ApiProperty({
    example: 250.0,
    description: 'Secret maximum auto-bid amount in USD',
    minimum: 0.01,
    maximum: 99999999.99,
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  maxAmount: number;
}
