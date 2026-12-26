import { IsIn, IsInt, Max, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export const ALLOWED_UPLOAD_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

export const MAX_UPLOAD_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export class PresignUploadDto {
  @ApiProperty({
    enum: ALLOWED_UPLOAD_MIME_TYPES,
    example: 'image/webp',
    description: 'MIME type of the image to upload directly to object storage',
  })
  @IsIn(ALLOWED_UPLOAD_MIME_TYPES)
  contentType: (typeof ALLOWED_UPLOAD_MIME_TYPES)[number];

  @ApiProperty({
    example: 102400,
    minimum: 1,
    maximum: MAX_UPLOAD_SIZE_BYTES,
    description: 'File size in bytes (max 5 MB)',
  })
  @IsInt()
  @Min(1)
  @Max(MAX_UPLOAD_SIZE_BYTES)
  fileSizeBytes: number;
}
