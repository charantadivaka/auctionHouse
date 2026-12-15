import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsEnum, IsIn, IsNumber, Min, Max } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { AuctionStatus, AuctionCondition, AuctionType } from '../auction.entity';
import { PaginationQueryDto, toOptionalNumber } from '../../common/dto/pagination-query.dto';

export const AUCTION_SORT_OPTIONS = [
  'price_asc',
  'price_desc',
  'ending_soon',
  'most_bids',
  'newest',
  'most_viewed',
] as const;

export type AuctionSortOption = (typeof AUCTION_SORT_OPTIONS)[number];

export class QueryAuctionDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    example: 'rolex',
    description: 'Full-text search on title and description',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ example: 'uuid-of-seller', description: 'Filter by seller user ID' })
  @IsOptional()
  @IsString()
  seller?: string;

  @ApiPropertyOptional({ example: 'Electronics', description: 'Filter by category name or ID' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ enum: AuctionStatus, example: AuctionStatus.ACTIVE })
  @IsOptional()
  @IsEnum(AuctionStatus)
  status?: AuctionStatus;

  @ApiPropertyOptional({ enum: AuctionCondition, example: AuctionCondition.GOOD })
  @IsOptional()
  @IsEnum(AuctionCondition)
  condition?: AuctionCondition;

  @ApiPropertyOptional({ enum: AuctionType, example: AuctionType.TIMED })
  @IsOptional()
  @IsEnum(AuctionType)
  auctionType?: AuctionType;

  @ApiPropertyOptional({
    example: 100,
    minimum: 0,
    maximum: 99999999.99,
    description: 'Minimum current price filter (USD)',
  })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  minPrice?: number;

  @ApiPropertyOptional({
    example: 5000,
    minimum: 0,
    maximum: 99999999.99,
    description: 'Maximum current price filter (USD)',
  })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  maxPrice?: number;

  @ApiPropertyOptional({
    example: 'ending_soon',
    enum: AUCTION_SORT_OPTIONS,
    description: 'Sort order for results',
  })
  @IsOptional()
  @IsIn(AUCTION_SORT_OPTIONS)
  sort?: AuctionSortOption;
}
