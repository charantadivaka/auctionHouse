import { Controller, Get, Param, Query, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiResponse } from '@nestjs/swagger';
import { BidsService } from './bids.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User } from '../users/user.entity';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';

@ApiTags('bids')
@Controller('bids')
export class BidsController {
  constructor(private readonly bidsService: BidsService) {}

  @ApiOperation({
    summary: 'Get bid history for an auction',
    description:
      'Returns all bids placed on a given auction, paginated, sorted by highest amount then time.',
  })
  @ApiParam({ name: 'auctionId', description: 'Auction UUID' })
  @ApiResponse({ status: 200, description: 'Paginated bid list.' })
  @Get('auction/:auctionId')
  async findByAuction(
    @Param('auctionId', ParseUUIDPipe) auctionId: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.bidsService.findByAuction(
      auctionId,
      query.page ?? 1,
      query.limit ?? 20,
      query.cursor,
    );
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: "Get current user's bid history",
    description: 'Returns all bids placed by the authenticated user across all auctions.',
  })
  @ApiResponse({ status: 200, description: 'Paginated bid list.' })
  @UseGuards(JwtAuthGuard)
  @Get('me')
  async findMyBids(@CurrentUser() user: User, @Query() query: PaginationQueryDto) {
    return this.bidsService.findByUser(user.id, query.page ?? 1, query.limit ?? 20);
  }
}
