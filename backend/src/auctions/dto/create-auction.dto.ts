import {
  IsString,
  IsNumber,
  IsDateString,
  MinLength,
  MaxLength,
  Min,
  Max,
  IsOptional,
  IsArray,
  ArrayMaxSize,
  IsEnum,
  IsInt,
  IsUUID,
  IsUrl,
  Matches,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AuctionCondition, AuctionType } from '../auction.entity';

export class CreateAuctionDto {
  @ApiProperty({ example: 'Vintage Rolex Submariner', minLength: 3, maxLength: 120 })
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  title: string;

  @ApiProperty({
    example: 'A pristine 1969 Rolex Submariner in original condition...',
    minLength: 10,
    maxLength: 2000,
  })
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  description: string;

  @ApiPropertyOptional({ type: [String], example: ['https://example.com/image1.jpg'], maxItems: 5 })
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true, require_tld: false },
    { each: true, message: 'Each image must be a valid http or https URL' },
  )
  @IsOptional()
  images?: string[];

  @ApiPropertyOptional({ example: '3fa85f64-5717-4562-b3fc-2c963f66afa6', format: 'uuid' })
  @IsUUID()
  @IsOptional()
  categoryId?: string;

  @ApiPropertyOptional({ enum: AuctionCondition, example: AuctionCondition.GOOD })
  @IsEnum(AuctionCondition)
  @IsOptional()
  condition?: AuctionCondition;

  @ApiProperty({ example: 500.0, minimum: 0.01, description: 'Starting bid price in USD' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  startingPrice: number;

  @ApiPropertyOptional({
    example: 10.0,
    minimum: 0.01,
    description: 'Minimum increment between bids',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  @IsOptional()
  minBidIncrement?: number;

  @ApiPropertyOptional({
    example: 1000.0,
    minimum: 0.01,
    description: 'Hidden reserve price; auction only sells if this is met',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  @IsOptional()
  reservePrice?: number;

  @ApiPropertyOptional({
    example: 2500.0,
    minimum: 0.01,
    description: 'Optional instant-purchase price that closes the auction immediately',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  @IsOptional()
  buyNowPrice?: number;

  @ApiPropertyOptional({
    example: '2026-12-01T10:00:00Z',
    description: 'ISO 8601 — defaults to now if omitted',
  })
  @IsDateString()
  @IsOptional()
  startTime?: string;

  @ApiPropertyOptional({
    example: '2026-12-08T10:00:00Z',
    description: 'ISO 8601 auction end time (required for timed auctions)',
  })
  @IsDateString()
  @IsOptional()
  endTime?: string;

  @ApiPropertyOptional({ example: 'New York, NY', maxLength: 120 })
  @IsString()
  @MaxLength(120)
  @IsOptional()
  location?: string;

  @ApiPropertyOptional({
    example: 'Ships worldwide via FedEx. Buyer pays shipping.',
    maxLength: 500,
  })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  shippingInfo?: string;

  @ApiPropertyOptional({ enum: AuctionType, example: AuctionType.TIMED })
  @IsEnum(AuctionType)
  @IsOptional()
  auctionType?: AuctionType;

  @ApiPropertyOptional({
    example: 10,
    minimum: 0,
    maximum: 100,
    description: 'Maximum number of 30s anti-snipe extensions allowed (0 disables extensions)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  maxAntiSnipeExtensions?: number;

  @ApiPropertyOptional({ example: 'https://youtube.com/watch?v=example' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @Matches(/^https:\/\/(www\.)?(youtube\.com|youtu\.be|vimeo\.com|player\.vimeo\.com)\//i, {
    message: 'Video URL must be a valid YouTube or Vimeo HTTPS link',
  })
  videoUrl?: string;
}
