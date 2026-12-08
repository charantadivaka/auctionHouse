jest.mock('@nestjs/swagger', () => {
  const noop = () => () => {};
  return {
    ApiProperty: noop,
    ApiPropertyOptional: noop,
  };
});

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LimitQueryDto, PaginationQueryDto } from './pagination-query.dto';
import { NotificationQueryDto } from '../../notifications/dto/notification-query.dto';

describe('PaginationQueryDto & LimitQueryDto', () => {
  it('accepts valid integer query strings and empty optional values', async () => {
    const valid = plainToInstance(PaginationQueryDto, { page: '2', limit: '50' });
    expect(await validate(valid)).toHaveLength(0);
    expect(valid.page).toBe(2);
    expect(valid.limit).toBe(50);

    const empty = plainToInstance(PaginationQueryDto, { page: '', limit: '  ' });
    expect(await validate(empty)).toHaveLength(0);
    expect(empty.page).toBeUndefined();
    expect(empty.limit).toBeUndefined();
  });

  it('rejects non-integer, zero, negative, and >100 limit values', async () => {
    const invalidPage = plainToInstance(PaginationQueryDto, { page: 'abc', limit: '200' });
    const errors = await validate(invalidPage);
    expect(errors.map((e) => e.property)).toEqual(expect.arrayContaining(['page', 'limit']));

    const zeroValues = plainToInstance(PaginationQueryDto, { page: '0', limit: '0' });
    const zeroErrors = await validate(zeroValues);
    expect(zeroErrors.map((e) => e.property)).toEqual(expect.arrayContaining(['page', 'limit']));

    const limitDto = plainToInstance(LimitQueryDto, { limit: '-5' });
    expect((await validate(limitDto)).map((e) => e.property)).toContain('limit');
  });

  it('validates NotificationQueryDto unreadOnly alongside pagination', async () => {
    const valid = plainToInstance(NotificationQueryDto, {
      unreadOnly: 'true',
      page: '1',
      limit: '25',
    });
    expect(await validate(valid)).toHaveLength(0);

    const invalid = plainToInstance(NotificationQueryDto, { unreadOnly: 'yes', limit: '101' });
    const errors = await validate(invalid);
    expect(errors.map((e) => e.property)).toEqual(expect.arrayContaining(['unreadOnly', 'limit']));
  });
});
