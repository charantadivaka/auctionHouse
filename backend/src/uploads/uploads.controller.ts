import {
  Body,
  Controller,
  Post,
  UseInterceptors,
  UploadedFile,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { join } from 'path';
import { v4 as uuidv4 } from 'uuid';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiConsumes,
  ApiBody,
  ApiResponse,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { ConfigService } from '@nestjs/config';
import { CloudinaryService } from './cloudinary.service';
import { PresignUploadDto } from './dto/presign-upload.dto';
import { Throttle } from '@nestjs/throttler';

const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

function detectImageMime(buffer: Buffer): string | null {
  if (!buffer || buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // GIF: GIF87a / GIF89a
  const header6 = buffer.subarray(0, 6).toString('ascii');
  if (header6 === 'GIF87a' || header6 === 'GIF89a') {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

@ApiTags('uploads')
@Controller('uploads')
export class UploadsController {
  constructor(
    private configService: ConfigService,
    private cloudinaryService: CloudinaryService,
  ) {}

  /**
   * POST /uploads/image
   * Authenticated endpoint — uploads a single image file.
   *
   * • If Cloudinary is configured → uploads to Cloudinary CDN
   * • Otherwise → saves to local disk (dev fallback)
   *
   * Returns: { url: string }
   */
  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: 'Upload an image',
    description:
      'Uploads a single image (JPEG, PNG, WebP, GIF). Max 5 MB. ' +
      'Returns a permanent CDN URL (Cloudinary) or local URL (dev fallback).',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary', description: 'Image file to upload' },
      },
      required: ['file'],
    },
  })
  @ApiResponse({ status: 201, description: 'Returns { url, filename }.' })
  @ApiResponse({ status: 400, description: 'Invalid file type or size.' })
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @UseGuards(JwtAuthGuard)
  @Post('image')
  @UseInterceptors(
    FileInterceptor('file', {
      // Use memory storage so we get a Buffer for Cloudinary.
      // For local-disk fallback we'll write manually, but multer memory storage
      // also works for the fallback path.
      storage: memoryStorage(),
      limits: { fileSize: MAX_SIZE_BYTES },
      fileFilter: (_req, file, cb) => {
        if (ALLOWED_MIME.includes(file.mimetype)) {
          cb(null, true);
        } else {
          cb(new BadRequestException('Only JPEG, PNG, WebP and GIF images are allowed'), false);
        }
      },
    }),
  )
  async uploadImage(@UploadedFile() file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }

    const detectedMime = detectImageMime(file.buffer);
    if (!detectedMime || !ALLOWED_MIME.includes(detectedMime)) {
      throw new BadRequestException(
        'Invalid image file signature. Only JPEG, PNG, WebP and GIF images are allowed.',
      );
    }

    // ── Cloudinary path (production) ─────────────────────────────────────
    if (this.cloudinaryService.enabled) {
      const result = await this.cloudinaryService.uploadImage(file.buffer, file.originalname);
      return { url: result.url, filename: result.publicId };
    }

    // ── Local-disk fallback (development) ────────────────────────────────
    const fs = await import('fs/promises');
    const ext = MIME_TO_EXT[detectedMime] || '.bin';
    const filename = `${uuidv4()}${ext}`;
    const uploadsDir = join(process.cwd(), 'uploads');

    // Ensure the uploads directory exists
    await fs.mkdir(uploadsDir, { recursive: true });
    await fs.writeFile(join(uploadsDir, filename), file.buffer);

    const backendUrl =
      this.configService.get<string>('BACKEND_URL') ||
      `http://localhost:${this.configService.get<number>('APP_PORT', 3001)}`;

    const url = `${backendUrl}/uploads/${filename}`;
    return { url, filename };
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: 'Generate a short-lived pre-signed direct image upload payload',
    description:
      'Allows clients to upload images directly to Cloudinary without buffering bytes in API memory.',
  })
  @ApiResponse({ status: 201, description: 'Returns signed direct-upload fields.' })
  @ApiResponse({ status: 503, description: 'Cloudinary is not configured.' })
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @UseGuards(JwtAuthGuard)
  @Post('presign')
  createPresignedUpload(@Body() _dto: PresignUploadDto) {
    return this.cloudinaryService.createPresignedUpload();
  }
}
