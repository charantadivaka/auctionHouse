import { Controller, Get, Param, Query, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { ChatService } from './chat.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { LimitQueryDto } from '../common/dto/pagination-query.dto';

@Controller('chat')
@UseGuards(JwtAuthGuard)
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Get(':auctionId')
  async getMessages(
    @Param('auctionId', ParseUUIDPipe) auctionId: string,
    @Query() query: LimitQueryDto,
  ) {
    return this.chatService.getMessages(auctionId, query.limit ?? 50);
  }
}
