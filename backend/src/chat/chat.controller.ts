import { Controller, Get, Param, Query, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { ChatService } from './chat.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { LimitQueryDto } from '../common/dto/pagination-query.dto';

@ApiTags('chat')
@ApiBearerAuth('JWT')
@Controller('chat')
@UseGuards(JwtAuthGuard)
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @ApiOperation({ summary: 'Get recent chat messages for an auction room' })
  @ApiParam({ name: 'auctionId', description: 'Auction UUID' })
  @Get(':auctionId')
  async getMessages(
    @Param('auctionId', ParseUUIDPipe) auctionId: string,
    @Query() query: LimitQueryDto,
  ) {
    return this.chatService.getMessages(auctionId, query.limit ?? 50);
  }
}
