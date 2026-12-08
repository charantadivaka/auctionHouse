import {
  Controller,
  Post,
  Delete,
  Get,
  Param,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { WatchlistService } from './watchlist.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User } from '../users/user.entity';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';

@Controller('watchlist')
@UseGuards(JwtAuthGuard)
export class WatchlistController {
  constructor(private readonly watchlistService: WatchlistService) {}

  @Get()
  async getMyWatchlist(@CurrentUser() user: User, @Query() query: PaginationQueryDto) {
    return this.watchlistService.getUserWatchlist(user.id, query.page ?? 1, query.limit ?? 12);
  }

  // FEAT-03/BUG-12: Efficient single-item watchlist check
  @Get('check/:auctionId')
  async checkWatchlist(
    @Param('auctionId', ParseUUIDPipe) auctionId: string,
    @CurrentUser() user: User,
  ) {
    const isWatchlisted = await this.watchlistService.isWatchlisted(user.id, auctionId);
    return { isWatchlisted };
  }

  @Post(':auctionId')
  async addToWatchlist(
    @Param('auctionId', ParseUUIDPipe) auctionId: string,
    @CurrentUser() user: User,
  ) {
    await this.watchlistService.add(user.id, auctionId);
    return { success: true };
  }

  @Delete(':auctionId')
  async removeFromWatchlist(
    @Param('auctionId', ParseUUIDPipe) auctionId: string,
    @CurrentUser() user: User,
  ) {
    await this.watchlistService.remove(user.id, auctionId);
    return { success: true };
  }
}
