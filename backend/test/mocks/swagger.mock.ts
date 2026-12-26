const noopDecorator = () => () => {};

export const ApiTags = noopDecorator;
export const ApiOperation = noopDecorator;
export const ApiResponse = noopDecorator;
export const ApiBearerAuth = noopDecorator;
export const ApiParam = noopDecorator;
export const ApiQuery = noopDecorator;
export const ApiHeader = noopDecorator;
export const ApiProperty = noopDecorator;
export const ApiPropertyOptional = noopDecorator;
export const ApiConsumes = noopDecorator;
export const ApiBody = noopDecorator;
export const SwaggerModule = {
  createDocument: () => ({}),
  setup: () => {},
};
export class DocumentBuilder {
  setTitle() { return this; }
  setDescription() { return this; }
  setVersion() { return this; }
  addBearerAuth() { return this; }
  addTag() { return this; }
  build() { return {}; }
}
