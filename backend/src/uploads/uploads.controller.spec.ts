jest.mock('@nestjs/swagger', () => {
  const noop = () => () => {};
  return {
    ApiTags: noop,
    ApiBearerAuth: noop,
    ApiOperation: noop,
    ApiConsumes: noop,
    ApiBody: noop,
    ApiResponse: noop,
    ApiProperty: noop,
  };
});

jest.mock('uuid', () => ({
  v4: () => 'test-uuid-1234',
}));

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { BadRequestException } from '@nestjs/common';
import * as fs from 'fs/promises';
import { UploadsController } from './uploads.controller';
import { CloudinaryService } from './cloudinary.service';

jest.mock('fs/promises', () => ({
  mkdir: jest.fn().mockResolvedValue(undefined),
  writeFile: jest.fn().mockResolvedValue(undefined),
}));

describe('UploadsController', () => {
  let controller: UploadsController;
  let cloudinaryService: {
    enabled: boolean;
    uploadImage: jest.Mock;
    createPresignedUpload: jest.Mock;
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    cloudinaryService = {
      enabled: false,
      uploadImage: jest.fn(),
      createPresignedUpload: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [UploadsController],
      providers: [
        {
          provide: ConfigService,
          useValue: { get: jest.fn((_k: string, def?: any) => def) },
        },
        { provide: CloudinaryService, useValue: cloudinaryService },
      ],
    }).compile();

    controller = module.get<UploadsController>(UploadsController);
  });

  it('throws BadRequestException when no file is uploaded', async () => {
    await expect(controller.uploadImage(undefined as any)).rejects.toThrow(BadRequestException);
  });

  it('rejects files with invalid magic-byte signatures', async () => {
    const fakePng = {
      originalname: 'evil.png',
      mimetype: 'image/png',
      buffer: Buffer.from('<svg>not a png file signature</svg>'),
    } as Express.Multer.File;

    await expect(controller.uploadImage(fakePng)).rejects.toThrow(BadRequestException);
  });

  it('uploads valid PNG buffers to Cloudinary when enabled', async () => {
    cloudinaryService.enabled = true;
    cloudinaryService.uploadImage.mockResolvedValue({
      url: 'https://res.cloudinary.com/demo/image/upload/v1/abc.png',
      publicId: 'abc',
    });

    const validPng = {
      originalname: 'photo.png',
      mimetype: 'image/png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
    } as Express.Multer.File;

    const res = await controller.uploadImage(validPng);
    expect(cloudinaryService.uploadImage).toHaveBeenCalledWith(validPng.buffer, 'photo.png');
    expect(res).toEqual({
      url: 'https://res.cloudinary.com/demo/image/upload/v1/abc.png',
      filename: 'abc',
    });
  });

  it('writes valid JPEG buffers to local uploads fallback when Cloudinary is disabled', async () => {
    const validJpeg = {
      originalname: 'photo.jpg',
      mimetype: 'image/jpeg',
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]),
    } as Express.Multer.File;

    const res = await controller.uploadImage(validJpeg);
    expect(fs.mkdir).toHaveBeenCalled();
    expect(fs.writeFile).toHaveBeenCalled();
    expect(res.filename).toMatch(/\.jpg$/);
    expect(res.url).toMatch(/^http:\/\/localhost:3001\/uploads\/.+\.jpg$/);
  });

  it('delegates createPresignedUpload() to CloudinaryService', () => {
    const presigned = {
      uploadUrl: 'https://api.cloudinary.com/v1_1/demo/image/upload',
      signature: 'sig-123',
      publicId: 'test-uuid-1234',
    };
    cloudinaryService.createPresignedUpload.mockReturnValueOnce(presigned);

    const res = controller.createPresignedUpload({
      contentType: 'image/webp',
      fileSizeBytes: 102400,
    });
    expect(cloudinaryService.createPresignedUpload).toHaveBeenCalledTimes(1);
    expect(res).toEqual(presigned);
  });
});
