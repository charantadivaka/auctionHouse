import { ArgumentsHost, BadRequestException, HttpStatus } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let jsonMock: jest.Mock;
  let statusMock: jest.Mock;
  let host: ArgumentsHost;

  beforeEach(() => {
    filter = new AllExceptionsFilter();
    jsonMock = jest.fn();
    statusMock = jest.fn(() => ({ json: jsonMock }));
    host = {
      getType: jest.fn(() => 'http'),
      switchToHttp: () => ({
        getResponse: () => ({ status: statusMock, headersSent: false }),
        getRequest: () => ({ method: 'GET', url: '/auctions/123' }),
      }),
    } as any;
  });

  it('formats HttpException responses while preserving status and validation messages', () => {
    filter.catch(new BadRequestException(['title should not be empty']), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        message: ['title should not be empty'],
        error: 'Bad Request',
        path: '/auctions/123',
      }),
    );
  });

  it('maps Postgres unique violation (23505) to 409 without leaking SQL details', () => {
    filter.catch(
      { driverError: { code: '23505' }, message: 'duplicate key value violates unique constraint' },
      host,
    );
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 409,
        message: 'Resource already exists',
        error: 'Conflict',
      }),
    );
  });

  it('maps Postgres invalid input syntax (22P02) to 400', () => {
    filter.catch({ code: '22P02', message: 'invalid input syntax for type uuid' }, host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        message: 'Invalid input format',
      }),
    );
  });

  it('maps CORS errors to 403 Forbidden', () => {
    filter.catch(new Error('Origin https://evil.test not allowed by CORS'), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.FORBIDDEN);
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 403,
        message: 'Origin not allowed by CORS',
      }),
    );
  });

  it('returns sanitized 500 for unexpected errors', () => {
    filter.catch(new Error('Internal DB password leak'), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 500,
        message: 'Internal server error',
        path: '/auctions/123',
      }),
    );
  });
});
