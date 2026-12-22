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
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { WatchlistService } from './watchlist.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User } from '../users/user.entity';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';

@ApiTags('watchlist')
@ApiBearerAuth('JWT')
@Controller('watchlist')
@UseGuards(JwtAuthGuard)
export class WatchlistController {
  constructor(private readonly watchlistService: WatchlistService) {}

  @ApiOperation({ summary: "Get current user's watchlisted auctions" })
  @Get()
  async getMyWatchlist(@CurrentUser() user: User, @Query() query: PaginationQueryDto) {
    return this.watchlistService.getUserWatchlist(user.id, query.page ?? 1, query.limit ?? 12);
  }

  // FEAT-03/BUG-12: Efficient single-item watchlist check
  @ApiOperation({ summary: 'Check whether an auction is in the current user watchlist' })
  @ApiParam({ name: 'auctionId', description: 'Auction UUID' })
  @Get('check/:auctionId')
  async checkWatchlist(
    @Param('auctionId', ParseUUIDPipe) auctionId: string,
    @CurrentUser() user: User,
  ) {
    const isWatchlisted = await this.watchlistService.isWatchlisted(user.id, auctionId);
    return { isWatchlisted };
  }

  @ApiOperation({ summary: 'Add an auction to watchlist' })
  @ApiParam({ name: 'auctionId', description: 'Auction UUID' })
  @Post(':auctionId')
  async addToWatchlist(
    @Param('auctionId', ParseUUIDPipe) auctionId: string,
    @CurrentUser() user: User,
  ) {
    await this.watchlistService.add(user.id, auctionId);
    return { success: true };
  }

  @ApiOperation({ summary: 'Remove an auction from watchlist' })
  @ApiParam({ name: 'auctionId', description: 'Auction UUID' })
  @Delete(':auctionId')
  async removeFromWatchlist(
    @Param('auctionId', ParseUUIDPipe) auctionId: string,
    @CurrentUser() user: User,
  ) {
    await this.watchlistService.remove(user.id, auctionId);
    return { success: true };
  }
}
