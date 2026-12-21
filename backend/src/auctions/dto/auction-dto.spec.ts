jest.mock('@nestjs/swagger', () => {
  const noop = () => () => {};
  return {
    ApiProperty: noop,
    ApiPropertyOptional: noop,
  };
});

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateAuctionDto } from './create-auction.dto';
import { UpdateAuctionDto } from './update-auction.dto';
import { QueryAuctionDto } from './query-auction.dto';

describe('Auction DTOs (image URL and field bounds validation)', () => {
  const validPayload = {
    title: 'Vintage Rolex Submariner',
    description: 'Pristine vintage watch with original box and papers.',
    startingPrice: 500,
    endTime: '2026-12-31T10:00:00Z',
  };

  it('accepts valid http/https and localhost upload image URLs', async () => {
    const dto = plainToInstance(CreateAuctionDto, {
      ...validPayload,
      images: [
        'https://res.cloudinary.com/demo/image/upload/sample.jpg',
        'http://localhost:3001/uploads/032ea8ee-a845-40b4-a6b3-794c93ad9b59.jpg',
      ],
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('rejects data: and javascript: URLs in images', async () => {
    const dtoData = plainToInstance(CreateAuctionDto, {
      ...validPayload,
      images: ['data:image/svg+xml;base64,PHN2Zz4='],
    });
    expect((await validate(dtoData)).length).toBeGreaterThan(0);

    const dtoJs = plainToInstance(UpdateAuctionDto, {
      images: ['javascript:alert(1)'],
    });
    expect((await validate(dtoJs)).length).toBeGreaterThan(0);
  });

  it('rejects more than 5 images or oversized location/shippingInfo', async () => {
    const dto = plainToInstance(CreateAuctionDto, {
      ...validPayload,
      images: Array(6).fill('https://example.com/img.jpg'),
      location: 'x'.repeat(121),
      shippingInfo: 'y'.repeat(501),
    });
    const errors = await validate(dto);
    const props = errors.map((e) => e.property);
    expect(props).toEqual(expect.arrayContaining(['images', 'location', 'shippingInfo']));
  });

  it('rejects unsupported sort options in QueryAuctionDto and accepts valid ones', async () => {
    const validQuery = plainToInstance(QueryAuctionDto, { sort: 'most_bids' });
    expect(await validate(validQuery)).toHaveLength(0);

    const invalidQuery = plainToInstance(QueryAuctionDto, { sort: 'drop_table' });
    const errors = await validate(invalidQuery);
    expect(errors.map((e) => e.property)).toContain('sort');
  });

  it('validates inherited page and limit bounds on QueryAuctionDto', async () => {
    const valid = plainToInstance(QueryAuctionDto, { page: '2', limit: '24' });
    expect(await validate(valid)).toHaveLength(0);
    expect(valid.page).toBe(2);
    expect(valid.limit).toBe(24);

    const invalid = plainToInstance(QueryAuctionDto, { page: '0', limit: '150' });
    const errors = await validate(invalid);
    expect(errors.map((e) => e.property)).toEqual(expect.arrayContaining(['page', 'limit']));
  });

  it('validates minPrice and maxPrice numeric bounds and decimal precision on QueryAuctionDto', async () => {
    const valid = plainToInstance(QueryAuctionDto, { minPrice: '0', maxPrice: '99999999.99' });
    expect(await validate(valid)).toHaveLength(0);
    expect(valid.minPrice).toBe(0);
    expect(valid.maxPrice).toBe(99999999.99);

    const overflow = plainToInstance(QueryAuctionDto, {
      minPrice: '-1',
      maxPrice: '100000000',
    });
    const overflowErrors = await validate(overflow);
    expect(overflowErrors.map((e) => e.property)).toEqual(
      expect.arrayContaining(['minPrice', 'maxPrice']),
    );

    const nonNumeric = plainToInstance(QueryAuctionDto, {
      minPrice: 'abc',
      maxPrice: '10.123',
    });
    const nonNumericErrors = await validate(nonNumeric);
    expect(nonNumericErrors.map((e) => e.property)).toEqual(
      expect.arrayContaining(['minPrice', 'maxPrice']),
    );
  });

  it('transforms blank optional strings to null in UpdateAuctionDto and rejects invalid non-null values', async () => {
    const cleared = plainToInstance(UpdateAuctionDto, {
      categoryId: '  ',
      location: '',
      shippingInfo: '   ',
      videoUrl: '',
    });
    expect(await validate(cleared)).toHaveLength(0);
    expect(cleared.categoryId).toBeNull();
    expect(cleared.location).toBeNull();
    expect(cleared.shippingInfo).toBeNull();
    expect(cleared.videoUrl).toBeNull();

    const invalidVideo = plainToInstance(UpdateAuctionDto, {
      videoUrl: 'https://evil.example.com/video.mp4',
    });
    const videoErrors = await validate(invalidVideo);
    expect(videoErrors.map((e) => e.property)).toContain('videoUrl');
  });
});
