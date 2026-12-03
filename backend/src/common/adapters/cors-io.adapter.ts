import { INestApplicationContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { ServerOptions } from 'socket.io';

export class CorsIoAdapter extends IoAdapter {
  private readonly frontendUrl: string;

  constructor(app: INestApplicationContext) {
    super(app);
    const configService = app.get(ConfigService);
    this.frontendUrl = configService.get<string>('FRONTEND_URL', 'http://localhost:3000');
  }

  createIOServer(port: number, options?: ServerOptions): any {
    const serverOptions = {
      ...(options ?? {}),
      cors: {
        origin: this.frontendUrl,
        credentials: true,
      },
    } as ServerOptions;
    return super.createIOServer(port, serverOptions);
  }
}
