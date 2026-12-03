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
  IsEnum,
  IsUUID,
  IsUrl,
  Matches,
  ValidateIf,
} from 'class-validator';
import { AuctionCondition } from '../auction.entity';

export class UpdateAuctionDto {
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  @IsOptional()
  title?: string;

  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  @IsOptional()
  description?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  images?: string[];

  @IsUUID()
  @IsOptional()
  categoryId?: string;

  @IsEnum(AuctionCondition)
  @IsOptional()
  condition?: AuctionCondition;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  @IsOptional()
  startingPrice?: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  @IsOptional()
  minBidIncrement?: number;

  @ValidateIf((_, value) => value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  @IsOptional()
  reservePrice?: number | null;

  @IsDateString()
  @IsOptional()
  startTime?: string;

  @IsDateString()
  @IsOptional()
  endTime?: string;

  @IsString()
  @IsOptional()
  location?: string;

  @IsString()
  @IsOptional()
  shippingInfo?: string;

  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @Matches(/^https:\/\/(www\.)?(youtube\.com|youtu\.be|vimeo\.com|player\.vimeo\.com)\//i, {
    message: 'Video URL must be a valid YouTube or Vimeo HTTPS link',
  })
  videoUrl?: string;
}
