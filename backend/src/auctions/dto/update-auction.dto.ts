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
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true, require_tld: false },
    { each: true, message: 'Each image must be a valid http or https URL' },
  )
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
  minBidIncrement?: number;

  @ValidateIf((_, value) => value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  @IsOptional()
  reservePrice?: number | null;

  @IsDateString()
  @IsOptional()
  endTime?: string;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  location?: string;

  @IsString()
  @MaxLength(500)
  @IsOptional()
  shippingInfo?: string;

  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @Matches(/^https:\/\/(www\.)?(youtube\.com|youtu\.be|vimeo\.com|player\.vimeo\.com)\//i, {
    message: 'Video URL must be a valid YouTube or Vimeo HTTPS link',
  })
  videoUrl?: string;
}
