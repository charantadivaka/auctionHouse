import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary, UploadApiResponse } from 'cloudinary';
import { join } from 'path';
import { randomUUID } from 'crypto';

const LOCAL_UPLOAD_FILENAME_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|gif)$/i;

@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger(CloudinaryService.name);
  private readonly isConfigured: boolean;

  constructor(private configService: ConfigService) {
    const cloudName = this.configService.get<string>('CLOUDINARY_CLOUD_NAME');
    const apiKey = this.configService.get<string>('CLOUDINARY_API_KEY');
    const apiSecret = this.configService.get<string>('CLOUDINARY_API_SECRET');

    if (cloudName && apiKey && apiSecret) {
      cloudinary.config({
        cloud_name: cloudName,
        api_key: apiKey,
        api_secret: apiSecret,
        secure: true,
      });
      this.isConfigured = true;
      this.logger.log(`Cloudinary configured (cloud: ${cloudName})`);
    } else {
      this.isConfigured = false;
      this.logger.warn(
        'Cloudinary credentials not set — uploads will fall back to local disk. ' +
          'Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET in .env to enable.',
      );
    }
  }

  /** Whether Cloudinary is configured and ready */
  get enabled(): boolean {
    return this.isConfigured;
  }

  /**
   * Generates a short-lived signed direct-upload payload so browsers upload
   * straight to Cloudinary without buffering file bytes in Node memory.
   */
  createPresignedUpload() {
    if (!this.isConfigured) {
      throw new ServiceUnavailableException(
        'Direct pre-signed uploads require Cloudinary configuration.',
      );
    }

    const cloudName = this.configService.get<string>('CLOUDINARY_CLOUD_NAME')!;
    const apiKey = this.configService.get<string>('CLOUDINARY_API_KEY')!;
    const apiSecret = this.configService.get<string>('CLOUDINARY_API_SECRET')!;
    const timestamp = Math.floor(Date.now() / 1000);
    const folder = 'auction-house';
    const publicId = randomUUID();
    const transformation = 'q_auto,f_auto';

    const paramsToSign = {
      folder,
      public_id: publicId,
      timestamp,
      transformation,
    };
    const signature = cloudinary.utils.api_sign_request(paramsToSign, apiSecret);

    return {
      uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
      cloudName,
      apiKey,
      folder,
      publicId,
      timestamp,
      transformation,
      signature,
      expiresAt: new Date((timestamp + 3600) * 1000).toISOString(),
    };
  }

  /**
   * Upload a file buffer to Cloudinary.
   * Returns the secure CDN URL and public_id.
   */
  async uploadImage(
    fileBuffer: Buffer,
    _originalname: string,
  ): Promise<{ url: string; publicId: string }> {
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: 'auction-house',
          resource_type: 'image',
          public_id: randomUUID(),
          overwrite: false,
          unique_filename: true,
          // Optimisation: auto quality + format
          transformation: [{ quality: 'auto', fetch_format: 'auto' }],
        },
        (error, result?: UploadApiResponse) => {
          if (error) {
            this.logger.error(`Cloudinary upload failed: ${error.message}`);
            return reject(error);
          }
          resolve({
            url: result!.secure_url,
            publicId: result!.public_id,
          });
        },
      );

      uploadStream.end(fileBuffer);
    });
  }

  /**
   * Delete an image from Cloudinary by its public_id.
   */
  async deleteImage(publicId: string): Promise<void> {
    try {
      await cloudinary.uploader.destroy(publicId);
    } catch (err: any) {
      this.logger.error(`Cloudinary delete failed for ${publicId}: ${err.message}`);
    }
  }

  /**
   * Best-effort cleanup of an uploaded image URL (Cloudinary or local /uploads/).
   * External URLs not hosted by this app are ignored.
   */
  async deleteImageByUrl(imageUrl: string): Promise<void> {
    if (!imageUrl || typeof imageUrl !== 'string') return;
    try {
      const parsed = new URL(imageUrl);

      if (
        this.isConfigured &&
        parsed.hostname.endsWith('res.cloudinary.com') &&
        parsed.pathname.includes('/upload/')
      ) {
        const afterUpload = parsed.pathname.split('/upload/')[1] || '';
        const match = afterUpload.match(/(?:v\d+\/)?(auction-house\/[^.?#]+)/i);
        if (match?.[1]) {
          const publicId = match[1].replace(/\.[a-z0-9]+$/i, '');
          await this.deleteImage(publicId);
        }
        return;
      }

      const uploadsMatch = parsed.pathname.match(/\/uploads\/([^/?#]+)$/);
      const filename = uploadsMatch?.[1];
      if (filename && LOCAL_UPLOAD_FILENAME_REGEX.test(filename)) {
        const fs = await import('fs/promises');
        await fs.unlink(join(process.cwd(), 'uploads', filename)).catch(() => null);
      }
    } catch {
      // Ignore malformed URLs or missing files during best-effort cleanup
    }
  }
}
