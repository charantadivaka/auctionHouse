import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import { CloudinaryService } from './cloudinary.service';

jest.mock('cloudinary', () => ({
  v2: {
    config: jest.fn(),
    uploader: {
      upload_stream: jest.fn(),
      destroy: jest.fn().mockResolvedValue({ result: 'ok' }),
    },
  },
}));

describe('CloudinaryService (deleteImageByUrl)', () => {
  const makeService = (configured: boolean) => {
    const configService = {
      get: jest.fn((key: string) => {
        if (!configured) return undefined;
        if (key === 'CLOUDINARY_CLOUD_NAME') return 'demo-cloud';
        if (key === 'CLOUDINARY_API_KEY') return 'key';
        if (key === 'CLOUDINARY_API_SECRET') return 'secret';
        return undefined;
      }),
    } as unknown as ConfigService;
    return new CloudinaryService(configService);
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('extracts publicId and destroys Cloudinary auction-house asset URLs', async () => {
    const service = makeService(true);
    await service.deleteImageByUrl(
      'https://res.cloudinary.com/demo-cloud/image/upload/v1733200000/auction-house/032ea8ee-a845-40b4-a6b3-794c93ad9b59.jpg',
    );
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith(
      'auction-house/032ea8ee-a845-40b4-a6b3-794c93ad9b59',
    );
  });

  it('ignores external non-hosted URLs', async () => {
    const service = makeService(true);
    await service.deleteImageByUrl('https://example.com/images/photo.jpg');
    expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
  });
});
