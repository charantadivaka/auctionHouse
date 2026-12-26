import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  Inject,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, LessThanOrEqual, MoreThan, In } from 'typeorm';
import { createHash, randomUUID } from 'crypto';
import type { Redis } from 'ioredis';
import { Auction, AuctionStatus, AuctionType, PaymentStatus } from './auction.entity';
import { Bid } from '../bids/bid.entity';
import { IdempotencyKey } from '../bids/idempotency-key.entity';
import { ProxyBid } from '../bids/proxy-bid.entity';
import { resolveProxyBid } from '../bids/proxy-bid.util';
import { User } from '../users/user.entity';
import { Category } from '../categories/category.entity';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { CreateAuctionDto } from './dto/create-auction.dto';
import { UpdateAuctionDto } from './dto/update-auction.dto';
import { QueryAuctionDto } from './dto/query-auction.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { NotificationType } from '../notifications/notification.entity';
import { CloudinaryService } from '../uploads/cloudinary.service';
import { enqueueOutboxEvent } from '../outbox/outbox.helper';
import { OUTBOX_AGGREGATE_AUCTION, OutboxEventType } from '../outbox/outbox-event.types';
import { OutboxRelayService } from '../outbox/outbox-relay.service';
import { MetricsService } from '../common/observability/metrics.service';
import { escapeLikePattern } from '../common/utils/sql.util';
import { decodeCursor, encodeCursor } from '../common/utils/cursor.util';
import { sanitizeAuction as sanitizeAuctionPayload } from '../common/utils/auction-sanitizer.util';

const MAX_AUCTION_DURATION_MS = 365 * 24 * 60 * 60 * 1000;
const ANTI_SNIPE_WINDOW_MS = 30_000;
const DEFAULT_MAX_ANTI_SNIPE_EXTENSIONS = 10;
const PLACE_BID_IDEMPOTENCY_SCOPE = 'place_bid';
const IDEMPOTENCY_KEY_TTL_MS = 24 * 60 * 60 * 1000;
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:/-]+$/;

export interface PlaceBidResult {
  auction: Auction;
  replayed: boolean;
}

@Injectable()
export class AuctionsService {
  constructor(
    @InjectRepository(Auction)
    private auctionsRepository: Repository<Auction>,
    private dataSource: DataSource,
    @InjectQueue('auctions') private auctionsQueue: Queue,
    private notificationsService: NotificationsService,
    private notificationsGateway: NotificationsGateway,
    @Optional() @Inject('REDIS_CLIENT') private readonly redis?: Redis,
    @Optional() private readonly cloudinaryService?: CloudinaryService,
    @Optional() private readonly outboxRelayService?: OutboxRelayService,
    @Optional() private readonly metricsService?: MetricsService,
  ) {}

  private toCents(value: number | string): number {
    return Math.round(Number(value) * 100);
  }

  private normalizeIdempotencyKey(rawKey?: string): string | null {
    if (rawKey === undefined || rawKey === null) return null;
    if (typeof rawKey !== 'string') {
      throw new BadRequestException('Idempotency-Key must be a string');
    }
    const trimmed = rawKey.trim();
    if (trimmed.length === 0) {
      throw new BadRequestException('Idempotency-Key cannot be blank');
    }
    if (trimmed.length > 128 || !IDEMPOTENCY_KEY_REGEX.test(trimmed)) {
      throw new BadRequestException(
        'Idempotency-Key must be 1-128 characters using letters, numbers, or . _ : / -',
      );
    }
    return trimmed;
  }

  private hashPlaceBidRequest(auctionId: string, amountCents: number): string {
    return createHash('sha256')
      .update(`${PLACE_BID_IDEMPOTENCY_SCOPE}:${auctionId}:${amountCents}`)
      .digest('hex');
  }

  private applyAntiSnipeExtension(
    auction: Auction,
    now: Date,
  ): { prevEndTimeMs: number | null; extendedEndTimeMs: number | null } {
    if (auction.auctionType !== AuctionType.TIMED) {
      return { prevEndTimeMs: null, extendedEndTimeMs: null };
    }
    const timeLeft = auction.endTime.getTime() - now.getTime();
    const extCount = Number(auction.antiSnipeExtensionCount) || 0;
    const maxExt =
      auction.maxAntiSnipeExtensions !== undefined && auction.maxAntiSnipeExtensions !== null
        ? Number(auction.maxAntiSnipeExtensions)
        : DEFAULT_MAX_ANTI_SNIPE_EXTENSIONS;
    if (timeLeft > 0 && timeLeft < ANTI_SNIPE_WINDOW_MS && extCount < maxExt) {
      const prevEndTimeMs = auction.endTime.getTime();
      const newEndTime = new Date(now.getTime() + ANTI_SNIPE_WINDOW_MS);
      auction.endTime = newEndTime;
      auction.antiSnipeExtensionCount = extCount + 1;
      return { prevEndTimeMs, extendedEndTimeMs: newEndTime.getTime() };
    }
    return { prevEndTimeMs: null, extendedEndTimeMs: null };
  }

  async create(createAuctionDto: CreateAuctionDto, creatorId: string): Promise<Auction> {
    const auctionType = createAuctionDto.auctionType ?? AuctionType.TIMED;
    if (auctionType === AuctionType.TIMED && !createAuctionDto.endTime) {
      throw new BadRequestException('End time is required for timed auctions');
    }

    const endTimeDate = createAuctionDto.endTime
      ? new Date(createAuctionDto.endTime)
      : new Date(Date.now() + MAX_AUCTION_DURATION_MS);
    if (isNaN(endTimeDate.getTime())) {
      throw new BadRequestException('Invalid endTime date format');
    }
    if (endTimeDate <= new Date()) {
      throw new BadRequestException('End time must be in the future');
    }

    const nowMs = Date.now();
    const startTimeDate = createAuctionDto.startTime
      ? new Date(createAuctionDto.startTime)
      : new Date(nowMs);
    if (isNaN(startTimeDate.getTime())) {
      throw new BadRequestException('Invalid startTime date format');
    }
    if (createAuctionDto.startTime && startTimeDate.getTime() < nowMs - 60_000) {
      throw new BadRequestException('Start time cannot be in the past');
    }
    if (startTimeDate >= endTimeDate) {
      throw new BadRequestException('Start time must be before end time');
    }
    if (endTimeDate.getTime() - startTimeDate.getTime() > MAX_AUCTION_DURATION_MS) {
      throw new BadRequestException('Auction duration cannot exceed 365 days');
    }
    if (createAuctionDto.buyNowPrice !== undefined && createAuctionDto.buyNowPrice !== null) {
      const buyNowCents = this.toCents(createAuctionDto.buyNowPrice);
      const startCents = this.toCents(createAuctionDto.startingPrice);
      if (buyNowCents < startCents) {
        throw new BadRequestException('Buy-It-Now price must be at least the starting price');
      }
      if (
        createAuctionDto.reservePrice !== undefined &&
        createAuctionDto.reservePrice !== null &&
        buyNowCents < this.toCents(createAuctionDto.reservePrice)
      ) {
        throw new BadRequestException('Buy-It-Now price must be at least the reserve price');
      }
    }

    const auction = this.auctionsRepository.create({
      ...createAuctionDto,
      startTime: startTimeDate,
      endTime: endTimeDate,
      currentPrice: createAuctionDto.startingPrice,
      creator: { id: creatorId },
      status: startTimeDate.getTime() > nowMs ? AuctionStatus.PENDING : AuctionStatus.ACTIVE,
    });

    if (createAuctionDto.categoryId) {
      if (typeof this.dataSource?.getRepository === 'function') {
        const category = await this.dataSource
          .getRepository(Category)
          .findOneBy({ id: createAuctionDto.categoryId });
        if (!category) {
          throw new NotFoundException('Category not found');
        }
      }
      auction.category = { id: createAuctionDto.categoryId } as any;
    }

    const savedAuction = await this.auctionsRepository.save(auction);

    // Schedule endAuction job (skip for manual auctions to avoid ghost jobs)
    if (savedAuction.auctionType !== AuctionType.MANUAL) {
      const delay = savedAuction.endTime.getTime() - Date.now();
      if (delay > 0) {
        await this.auctionsQueue.add(
          'endAuction',
          { auctionId: savedAuction.id },
          { delay, jobId: `auction-${savedAuction.id}-${savedAuction.endTime.getTime()}` },
        );
      }
    }

    // FEAT-01: If the auction is PENDING (future startTime), schedule activation job
    if (savedAuction.status === AuctionStatus.PENDING) {
      const activateDelay = savedAuction.startTime.getTime() - Date.now();
      if (activateDelay > 0) {
        await this.auctionsQueue.add(
          'activateAuction',
          { auctionId: savedAuction.id },
          { delay: activateDelay, jobId: `activate-auction-${savedAuction.id}` },
        );
      }
    }

    return this.sanitizeAuction(savedAuction, creatorId);
  }

  sanitizeAuction(auction: any, viewerId?: string): any {
    return sanitizeAuctionPayload(auction, viewerId);
  }

  async findAll(query: QueryAuctionDto) {
    const {
      search,
      seller,
      category,
      status,
      condition,
      auctionType,
      minPrice,
      maxPrice,
      sort,
      page = 1,
      limit = 12,
      cursor,
    } = query;

    const qb = this.auctionsRepository
      .createQueryBuilder('auction')
      .leftJoinAndSelect('auction.creator', 'creator')
      .leftJoinAndSelect('auction.category', 'cat');

    const trimmedSearch = search?.trim();
    if (trimmedSearch) {
      const escapedSearch = escapeLikePattern(trimmedSearch);
      qb.andWhere(
        `(auction."searchVector" @@ websearch_to_tsquery('english', :tsSearch) OR similarity(auction.title, :rawSearch) >= 0.2 OR auction.title ILIKE :likeSearch OR auction.description ILIKE :likeSearch)`,
        {
          tsSearch: trimmedSearch,
          rawSearch: trimmedSearch,
          likeSearch: `%${escapedSearch}%`,
        },
      );
    }

    const trimmedSeller = seller?.trim();
    if (trimmedSeller) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        trimmedSeller,
      );
      if (isUuid) {
        qb.andWhere('creator.id = :seller', { seller: trimmedSeller });
      } else {
        const escapedSeller = escapeLikePattern(trimmedSeller);
        qb.andWhere('creator.name ILIKE :seller', { seller: `%${escapedSeller}%` });
      }
    }

    if (category) {
      qb.andWhere('cat.slug = :category', { category });
    }

    if (status) {
      qb.andWhere('auction.status = :status', { status });
    }

    if (condition) {
      qb.andWhere('auction.condition = :condition', { condition });
    }

    if (auctionType) {
      qb.andWhere('auction.auctionType = :auctionType', { auctionType });
    }

    if (minPrice !== undefined) {
      qb.andWhere('auction.currentPrice >= :minPrice', { minPrice: Number(minPrice) });
    }

    if (maxPrice !== undefined) {
      qb.andWhere('auction.currentPrice <= :maxPrice', { maxPrice: Number(maxPrice) });
    }

    switch (sort) {
      case 'price_asc':
        qb.orderBy('auction.currentPrice', 'ASC');
        break;
      case 'price_desc':
        qb.orderBy('auction.currentPrice', 'DESC');
        break;
      case 'ending_soon':
        if (!status) {
          qb.andWhere('auction.status = :activeStatus', {
            activeStatus: AuctionStatus.ACTIVE,
          });
        }
        // Order timed auctions ('timed' > 'manual') first, then earliest endTime
        qb.orderBy('auction.auctionType', 'DESC').addOrderBy('auction.endTime', 'ASC');
        break;
      case 'most_bids':
        qb.orderBy('auction.bidsCount', 'DESC').addOrderBy('auction.createdAt', 'DESC');
        break;
      case 'most_viewed':
        qb.orderBy('auction.viewCount', 'DESC');
        break;
      case 'newest':
        qb.orderBy('auction.createdAt', 'DESC');
        break;
      default:
        if (trimmedSearch && !cursor) {
          qb.orderBy(
            `ts_rank_cd(auction."searchVector", websearch_to_tsquery('english', :tsSearch)) + similarity(auction.title, :rawSearch)`,
            'DESC',
          ).addOrderBy('auction.createdAt', 'DESC');
        } else {
          qb.orderBy('auction.createdAt', 'DESC');
        }
        break;
    }

    const limitNumber = Math.min(100, Math.max(1, Number(limit) || 12));

    if (cursor) {
      const decoded = decodeCursor(cursor);
      switch (sort) {
        case 'price_asc':
          qb.andWhere(
            '(auction.currentPrice > :cursorVal OR (auction.currentPrice = :cursorVal AND auction.id > :cursorId))',
            { cursorVal: Number(decoded.v), cursorId: decoded.id },
          ).addOrderBy('auction.id', 'ASC');
          break;
        case 'price_desc':
          qb.andWhere(
            '(auction.currentPrice < :cursorVal OR (auction.currentPrice = :cursorVal AND auction.id < :cursorId))',
            { cursorVal: Number(decoded.v), cursorId: decoded.id },
          ).addOrderBy('auction.id', 'DESC');
          break;
        case 'most_bids':
          qb.andWhere(
            '(auction.bidsCount < :cursorVal OR (auction.bidsCount = :cursorVal AND auction.id < :cursorId))',
            { cursorVal: Number(decoded.v), cursorId: decoded.id },
          ).addOrderBy('auction.id', 'DESC');
          break;
        case 'most_viewed':
          qb.andWhere(
            '(auction.viewCount < :cursorVal OR (auction.viewCount = :cursorVal AND auction.id < :cursorId))',
            { cursorVal: Number(decoded.v), cursorId: decoded.id },
          ).addOrderBy('auction.id', 'DESC');
          break;
        case 'ending_soon':
          qb.andWhere(
            '(auction.endTime > :cursorVal OR (auction.endTime = :cursorVal AND auction.id > :cursorId))',
            { cursorVal: new Date(String(decoded.v)), cursorId: decoded.id },
          ).addOrderBy('auction.id', 'ASC');
          break;
        case 'newest':
        default:
          qb.andWhere(
            '(auction.createdAt < :cursorVal OR (auction.createdAt = :cursorVal AND auction.id < :cursorId))',
            { cursorVal: new Date(String(decoded.v)), cursorId: decoded.id },
          ).addOrderBy('auction.id', 'DESC');
          break;
      }

      const rows = await qb.take(limitNumber + 1).getMany();
      const hasMore = rows.length > limitNumber;
      const pageItems = hasMore ? rows.slice(0, limitNumber) : rows;
      const last = pageItems[pageItems.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeCursor({
              v:
                sort === 'price_asc' || sort === 'price_desc'
                  ? Number(last.currentPrice)
                  : sort === 'most_bids'
                    ? Number(last.bidsCount)
                    : sort === 'most_viewed'
                      ? Number(last.viewCount)
                      : sort === 'ending_soon'
                        ? new Date(last.endTime).toISOString()
                        : new Date(last.createdAt).toISOString(),
              id: last.id,
            })
          : null;

      return {
        data: pageItems.map((item) => this.sanitizeAuction(item)),
        limit: limitNumber,
        nextCursor,
        hasMore,
      };
    }

    const pageNumber = Math.max(1, Number(page) || 1);
    qb.skip((pageNumber - 1) * limitNumber).take(limitNumber);

    const [items, total] = await qb.getManyAndCount();

    return {
      data: items.map((item) => this.sanitizeAuction(item)),
      total,
      page: pageNumber,
      limit: limitNumber,
      totalPages: Math.ceil(total / limitNumber),
    };
  }

  // Internal fetch — no side effects or entity mutations. Use for service-to-service calls.
  async findOneInternal(id: string): Promise<Auction> {
    const auction = await this.auctionsRepository.findOne({
      where: { id },
      relations: ['creator', 'category'],
    });
    if (!auction) {
      throw new NotFoundException(`Auction with id "${id}" not found`);
    }
    return auction;
  }

  async findOnePublic(id: string, viewerId?: string): Promise<Auction> {
    const auction = await this.findOneInternal(id);
    return this.sanitizeAuction(auction, viewerId);
  }

  // Public fetch — increments viewCount (deduplicated per viewer/IP via Redis). Use only for user-facing GET requests.
  async findOne(id: string, viewerId?: string, viewerIp?: string): Promise<Auction> {
    const auction = await this.findOneInternal(id);

    // Increment view count only if viewer is not the creator
    if (!viewerId || viewerId !== auction.creator?.id) {
      let shouldIncrement = true;
      const viewerKey = viewerId ? `user:${viewerId}` : viewerIp ? `ip:${viewerIp}` : null;
      if (this.redis && viewerKey) {
        const dedupKey = `auction:view:${id}:${viewerKey}`;
        const setResult = await this.redis.set(dedupKey, '1', 'EX', 1800, 'NX').catch(() => 'OK');
        shouldIncrement = setResult === 'OK';
      }
      if (shouldIncrement) {
        await this.auctionsRepository.increment({ id }, 'viewCount', 1);
        auction.viewCount += 1; // reflect in returned object
      }
    }

    return this.sanitizeAuction(auction, viewerId);
  }

  async update(id: string, updateDto: UpdateAuctionDto, userId: string): Promise<Auction> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let saved: Auction;
    let prevImages: string[] = [];
    let prevEndTimeMs = 0;
    let endTimeChanged = false;

    try {
      const auction = await queryRunner.manager.findOne(Auction, {
        where: { id },
        lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        relations: ['creator', 'category'],
      });

      if (!auction) {
        throw new NotFoundException(`Auction with id "${id}" not found`);
      }

      if (auction.creator.id !== userId) {
        throw new ForbiddenException('You can only edit your own auctions');
      }

      if (auction.status !== AuctionStatus.PENDING && auction.status !== AuctionStatus.ACTIVE) {
        throw new BadRequestException('Cannot edit an auction that has ended');
      }

      // Lock held on auctions row prevents concurrent placeBid/endAuction from racing with this check
      const bidsCount = await queryRunner.manager.count(Bid, { where: { auction: { id } } });
      if (bidsCount > 0) {
        if (updateDto.reservePrice !== undefined) {
          const prevReserve =
            auction.reservePrice !== null && auction.reservePrice !== undefined
              ? this.toCents(auction.reservePrice)
              : null;
          const nextReserve =
            updateDto.reservePrice !== null ? this.toCents(updateDto.reservePrice) : null;
          if (prevReserve !== nextReserve) {
            throw new BadRequestException(
              'Cannot change reserve price after bids have been placed',
            );
          }
        }
        if (
          updateDto.minBidIncrement !== undefined &&
          this.toCents(updateDto.minBidIncrement) !== this.toCents(auction.minBidIncrement)
        ) {
          throw new BadRequestException(
            'Cannot change minimum bid increment after bids have been placed',
          );
        }
        const imagesChanged =
          updateDto.images !== undefined &&
          JSON.stringify(updateDto.images) !== JSON.stringify(auction.images || []);
        const categoryChanged =
          updateDto.categoryId !== undefined &&
          updateDto.categoryId !== (auction.category?.id ?? auction.categoryId);
        if (
          (updateDto.title !== undefined && updateDto.title !== auction.title) ||
          (updateDto.description !== undefined && updateDto.description !== auction.description) ||
          imagesChanged ||
          (updateDto.condition !== undefined && updateDto.condition !== auction.condition) ||
          (updateDto.location !== undefined && updateDto.location !== auction.location) ||
          (updateDto.shippingInfo !== undefined &&
            updateDto.shippingInfo !== auction.shippingInfo) ||
          (updateDto.videoUrl !== undefined && updateDto.videoUrl !== auction.videoUrl) ||
          categoryChanged
        ) {
          throw new BadRequestException(
            'Cannot modify listing details after bids have been placed',
          );
        }
      }

      prevImages = Array.isArray(auction.images) ? [...auction.images] : [];
      prevEndTimeMs = new Date(auction.endTime).getTime();

      let validatedEndTime: Date | undefined;

      if (updateDto.endTime) {
        const newEndTime = new Date(updateDto.endTime);
        if (isNaN(newEndTime.getTime())) {
          throw new BadRequestException('Invalid endTime date format');
        }
        const startTimeDate = new Date(auction.startTime);
        if (newEndTime <= startTimeDate) {
          throw new BadRequestException('End time must be after start time');
        }
        if (newEndTime.getTime() - startTimeDate.getTime() > MAX_AUCTION_DURATION_MS) {
          throw new BadRequestException('Auction duration cannot exceed 365 days');
        }
        if (newEndTime.getTime() !== prevEndTimeMs) {
          if (bidsCount > 0) {
            if (auction.auctionType === AuctionType.MANUAL) {
              throw new BadRequestException(
                'Cannot change end time on a manual auction after bids have been placed',
              );
            }
            if (newEndTime.getTime() <= Date.now()) {
              throw new BadRequestException(
                'Cannot set end time to the past when bids already exist',
              );
            }
            if (newEndTime.getTime() < prevEndTimeMs) {
              throw new BadRequestException('Cannot shorten end time after bids have been placed');
            }
          }
          endTimeChanged = true;
          validatedEndTime = newEndTime;
        }
      }

      // BUG-09: Only apply safe, whitelisted fields — never allow currentPrice/status/winnerId
      const safeFields: (keyof UpdateAuctionDto)[] = [
        'title',
        'description',
        'images',
        'condition',
        'minBidIncrement',
        'reservePrice',
        'location',
        'shippingInfo',
        'videoUrl',
      ];
      for (const field of safeFields) {
        if (updateDto[field] !== undefined) {
          (auction as any)[field] = updateDto[field];
        }
      }
      if (updateDto.reservePrice === null && bidsCount === 0) {
        auction.reservePrice = null;
      }
      if (validatedEndTime) {
        auction.endTime = validatedEndTime;
      }

      if (updateDto.categoryId !== undefined) {
        if (updateDto.categoryId === null) {
          auction.category = null as any;
          auction.categoryId = null;
        } else {
          const resolvedCategory = await queryRunner.manager.findOneBy(Category, {
            id: updateDto.categoryId,
          });
          if (!resolvedCategory) {
            throw new NotFoundException('Category not found');
          }
          auction.category = resolvedCategory;
          auction.categoryId = updateDto.categoryId;
        }
      }

      saved = await queryRunner.manager.save(Auction, auction);
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    if (updateDto.images !== undefined && this.cloudinaryService) {
      const nextSet = new Set(Array.isArray(saved.images) ? saved.images : []);
      const removedImages = prevImages.filter((img) => !nextSet.has(img));
      await Promise.all(
        removedImages.map((img) => this.cloudinaryService!.deleteImageByUrl(img).catch(() => null)),
      );
    }

    // Reschedule BullMQ job only after DB commit succeeds
    if (
      endTimeChanged &&
      saved.auctionType !== AuctionType.MANUAL &&
      saved.status !== AuctionStatus.CANCELLED &&
      saved.status !== AuctionStatus.SOLD
    ) {
      await this.auctionsQueue.remove(`auction-${id}-${prevEndTimeMs}`).catch(() => null);
      await this.auctionsQueue.remove(`auction-${id}`).catch(() => null);
      const delay = new Date(saved.endTime).getTime() - Date.now();
      if (delay > 0) {
        await this.auctionsQueue.add(
          'endAuction',
          { auctionId: saved.id },
          { delay, jobId: `auction-${saved.id}-${new Date(saved.endTime).getTime()}` },
        );
      } else {
        // If the new end time is already in the past, end it immediately
        const ended = await this.endAuction(saved.id, { force: true });
        if (ended) {
          return ended;
        }
      }
    }

    return this.sanitizeAuction(saved, userId);
  }

  async remove(id: string, userId: string, userRole: string): Promise<void> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let imagesToDelete: string[] = [];
    let endTimeMs: number | null = null;

    try {
      const auction = await queryRunner.manager.findOne(Auction, {
        where: { id },
        lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        relations: ['creator'],
      });

      if (!auction) {
        throw new NotFoundException(`Auction with id "${id}" not found`);
      }

      if (auction.creator.id !== userId && userRole !== 'admin') {
        throw new ForbiddenException('You can only delete your own auctions');
      }

      if (userRole !== 'admin') {
        if (auction.status === AuctionStatus.SOLD) {
          throw new BadRequestException('Cannot delete an auction that has already been sold');
        }

        // Lock held on auctions row prevents concurrent placeBid from racing with this check
        const bidsCount = await queryRunner.manager.count(Bid, { where: { auction: { id } } });
        if (bidsCount > 0) {
          throw new BadRequestException(
            'Cannot delete an auction that already has bids placed. Please contact an admin if cancellation is needed.',
          );
        }
      }

      imagesToDelete = Array.isArray(auction.images) ? [...auction.images] : [];
      endTimeMs = auction.endTime ? new Date(auction.endTime).getTime() : null;

      await queryRunner.manager.remove(Auction, auction);
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    // Clean up scheduled jobs and images only after DB commit succeeds
    if (endTimeMs !== null) {
      await this.auctionsQueue.remove(`auction-${id}-${endTimeMs}`).catch(() => null);
    }
    await this.auctionsQueue.remove(`auction-${id}`).catch(() => null);
    await this.auctionsQueue.remove(`activate-auction-${id}`).catch(() => null);

    if (imagesToDelete.length > 0 && this.cloudinaryService) {
      await Promise.all(
        imagesToDelete.map((img) =>
          this.cloudinaryService!.deleteImageByUrl(img).catch(() => null),
        ),
      );
    }
  }

  async placeBid(
    auctionId: string,
    bidderId: string,
    amount: number,
    options: { idempotencyKey?: string } = {},
  ): Promise<Auction> {
    const { auction } = await this.placeBidWithMeta(auctionId, bidderId, amount, options);
    return auction;
  }

  async placeBidWithMeta(
    auctionId: string,
    bidderId: string,
    amount: number,
    options: { idempotencyKey?: string } = {},
  ): Promise<PlaceBidResult> {
    const bidStartNs = process.hrtime.bigint();
    const recordBidMetric = (outcome: 'placed' | 'replayed' | 'error') => {
      const durationMs = Number(process.hrtime.bigint() - bidStartNs) / 1_000_000;
      this.metricsService?.recordBid(outcome, durationMs);
    };

    if (
      typeof amount !== 'number' ||
      isNaN(amount) ||
      !isFinite(amount) ||
      amount <= 0 ||
      amount > 99_999_999.99
    ) {
      recordBidMetric('error');
      throw new BadRequestException('Bid amount must be between $0.01 and $99,999,999.99');
    }
    const normalizedAmount = Math.round(amount * 100) / 100;
    if (Math.abs(normalizedAmount - amount) > 1e-9) {
      throw new BadRequestException('Bid amount can have at most 2 decimal places');
    }
    amount = normalizedAmount;
    const amountCents = this.toCents(amount);
    const idempotencyKey = this.normalizeIdempotencyKey(options.idempotencyKey);
    const requestHash = idempotencyKey ? this.hashPlaceBidRequest(auctionId, amountCents) : null;

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    let outbidUserId: string | null = null;
    let sellerId: string | null = null;
    let auctionTitle = '';
    let prevEndTimeMs: number | null = null;
    let extendedEndTimeMs: number | null = null;

    let savedBidSummary: any = null;
    let committedPayload: any = null;
    try {
      const bidder = await queryRunner.manager.findOne(User, {
        where: { id: bidderId },
        select: ['id', 'name', 'avatarUrl', 'isActive'],
      });
      if (!bidder || !bidder.isActive) {
        throw new ForbiddenException('Your account is inactive or suspended');
      }

      // BUG FIX: Prevent N+1 memory exhaustion by avoiding fetching all bids
      const auction = await queryRunner.manager.findOne(Auction, {
        where: { id: auctionId },
        lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        relations: ['creator', 'category'],
      });

      if (!auction) throw new NotFoundException('Auction not found');

      // Re-check idempotency key AFTER acquiring the auction row lock so concurrent retries
      // serialize cleanly and return the committed result without placing a second bid.
      if (idempotencyKey && requestHash) {
        const now = new Date();
        await queryRunner.manager.delete(IdempotencyKey, {
          userId: bidderId,
          scope: PLACE_BID_IDEMPOTENCY_SCOPE,
          key: idempotencyKey,
          expiresAt: LessThanOrEqual(now),
        });
        const existingKey = await queryRunner.manager.findOne(IdempotencyKey, {
          where: {
            userId: bidderId,
            scope: PLACE_BID_IDEMPOTENCY_SCOPE,
            key: idempotencyKey,
          },
        });
        if (existingKey) {
          if (existingKey.requestHash !== requestHash) {
            throw new ConflictException(
              'Idempotency-Key was already used with a different bid request',
            );
          }
          await queryRunner.rollbackTransaction();
          recordBidMetric('replayed');
          return {
            auction: existingKey.responsePayload as unknown as Auction,
            replayed: true,
          };
        }
      }

      if (auction.status !== AuctionStatus.ACTIVE)
        throw new BadRequestException('Auction is not active');
      if (auction.auctionType === AuctionType.TIMED && auction.endTime <= new Date())
        throw new BadRequestException('Auction has already ended');
      if (auction.creator.id === bidderId)
        throw new BadRequestException('You cannot bid on your own auction');

      auctionTitle = auction.title;
      sellerId = auction.creator.id;

      const highestBid = await queryRunner.manager.findOne(Bid, {
        where: { auction: { id: auctionId } },
        order: { amount: 'DESC' },
        relations: ['bidder'],
      });

      const currentPriceCents = this.toCents(auction.currentPrice);
      const startingPriceCents = this.toCents(auction.startingPrice);
      const incrementCents = this.toCents(auction.minBidIncrement);
      const minBidCents =
        currentPriceCents === startingPriceCents && !highestBid
          ? currentPriceCents
          : currentPriceCents + incrementCents;

      if (amountCents < minBidCents) {
        throw new BadRequestException(`Bid must be at least $${(minBidCents / 100).toFixed(2)}`);
      }

      // Check for outbid
      if (highestBid && highestBid.bidder.id !== bidderId) {
        outbidUserId = highestBid.bidder.id;
      }

      const hasReserve = auction.reservePrice !== null && auction.reservePrice !== undefined;
      const reserveMet = hasReserve ? amountCents >= this.toCents(auction.reservePrice!) : true;
      auction.isReserveMet = reserveMet;

      const bid = queryRunner.manager.create(Bid, {
        amount,
        bidder: { id: bidderId },
        auction: { id: auctionId },
      });
      const savedBid = await queryRunner.manager.save(Bid, bid);
      savedBidSummary = {
        id: savedBid?.id,
        amount: savedBid?.amount ?? amount,
        createdAt: savedBid?.createdAt ?? new Date(),
        isWinningBid: false,
        bidder: {
          id: bidder.id,
          name: bidder.name,
          avatarUrl: bidder.avatarUrl ?? null,
        },
      };

      auction.currentPrice = amount;
      auction.bidsCount = (Number(auction.bidsCount) || 0) + 1;

      // If a different leader holds an active proxy bid, resolve automatic counter-bid atomically
      let finalBidAmount = amount;
      if (highestBid && highestBid.bidder?.id && highestBid.bidder.id !== bidderId) {
        const leaderProxy = await queryRunner.manager.findOne(ProxyBid, {
          where: {
            auctionId,
            bidderId: highestBid.bidder.id,
            isActive: true,
          },
        });
        if (leaderProxy) {
          const leaderMaxCents = this.toCents(leaderProxy.maxAmount);
          if (leaderMaxCents >= amountCents) {
            const counterCents =
              amountCents === leaderMaxCents
                ? leaderMaxCents
                : Math.min(leaderMaxCents, amountCents + incrementCents);
            const counterAmount = counterCents / 100;
            const autoBid = queryRunner.manager.create(Bid, {
              amount: counterAmount,
              bidder: { id: highestBid.bidder.id },
              auction: { id: auctionId },
            });
            const savedAutoBid = await queryRunner.manager.save(Bid, autoBid);
            auction.currentPrice = counterAmount;
            auction.bidsCount = (Number(auction.bidsCount) || 0) + 1;
            auction.isReserveMet = hasReserve
              ? counterCents >= this.toCents(auction.reservePrice!)
              : true;
            finalBidAmount = counterAmount;
            outbidUserId = bidderId;
            savedBidSummary = {
              id: savedAutoBid?.id,
              amount: savedAutoBid?.amount ?? counterAmount,
              createdAt: savedAutoBid?.createdAt ?? new Date(),
              isWinningBid: false,
              bidder: {
                id: highestBid.bidder.id,
                name: highestBid.bidder.name,
                avatarUrl: highestBid.bidder.avatarUrl ?? null,
              },
            };
          } else {
            leaderProxy.isActive = false;
            await queryRunner.manager.save(ProxyBid, leaderProxy);
          }
        }
      }

      const now = new Date();
      const extension = this.applyAntiSnipeExtension(auction, now);
      prevEndTimeMs = extension.prevEndTimeMs;
      extendedEndTimeMs = extension.extendedEndTimeMs;

      const savedAuction = await queryRunner.manager.save(Auction, auction);

      if (idempotencyKey && requestHash) {
        committedPayload = {
          ...this.sanitizeAuction(savedAuction),
          latestBid: savedBidSummary,
        };
        const record = queryRunner.manager.create(IdempotencyKey, {
          id: randomUUID(),
          userId: bidderId,
          scope: PLACE_BID_IDEMPOTENCY_SCOPE,
          key: idempotencyKey,
          auctionId,
          requestHash,
          responsePayload: JSON.parse(JSON.stringify(committedPayload)),
          expiresAt: new Date(Date.now() + IDEMPOTENCY_KEY_TTL_MS),
        });
        await queryRunner.manager.save(IdempotencyKey, record);
      }

      await enqueueOutboxEvent(queryRunner.manager, {
        aggregateType: OUTBOX_AGGREGATE_AUCTION,
        aggregateId: auctionId,
        eventType: OutboxEventType.BID_PLACED,
        payload: {
          auctionId,
          auctionTitle,
          sellerId,
          outbidUserId,
          amount: finalBidAmount,
          prevEndTimeMs,
          extendedEndTimeMs,
        },
      });

      await queryRunner.commitTransaction();
    } catch (error: any) {
      await queryRunner.rollbackTransaction();
      const pgCode = error?.driverError?.code || error?.code;
      if (pgCode === '23505' && idempotencyKey && requestHash) {
        const existingKey = await this.dataSource.getRepository(IdempotencyKey).findOne({
          where: {
            userId: bidderId,
            scope: PLACE_BID_IDEMPOTENCY_SCOPE,
            key: idempotencyKey,
          },
        });
        if (existingKey) {
          if (existingKey.requestHash !== requestHash) {
            recordBidMetric('error');
            throw new ConflictException(
              'Idempotency-Key was already used with a different bid request',
            );
          }
          recordBidMetric('replayed');
          return {
            auction: existingKey.responsePayload as unknown as Auction,
            replayed: true,
          };
        }
      }
      recordBidMetric('error');
      throw error;
    } finally {
      await queryRunner.release();
    }

    recordBidMetric('placed');
    // Opportunistic immediate drain after commit; failures are safely retried by OutboxProcessor
    await this.outboxRelayService?.processPendingEvents().catch(() => null);

    // BUG-02: Use findOneInternal so returning after bid doesn't inflate viewCount
    const sanitized = this.sanitizeAuction(await this.findOneInternal(auctionId));
    return {
      auction: {
        ...sanitized,
        latestBid: savedBidSummary,
      },
      replayed: false,
    };
  }

  async cleanupExpiredIdempotencyKeys(): Promise<number> {
    const result = await this.dataSource
      .getRepository(IdempotencyKey)
      .delete({ expiresAt: LessThanOrEqual(new Date()) });
    return result.affected ?? 0;
  }

  async getMyProxyBid(auctionId: string, bidderId: string) {
    const proxy = await this.dataSource.getRepository(ProxyBid).findOne({
      where: { auctionId, bidderId },
    });
    if (!proxy) return null;

    const highestBid = await this.dataSource.getRepository(Bid).findOne({
      where: { auction: { id: auctionId } },
      order: { amount: 'DESC', createdAt: 'DESC' },
      relations: ['bidder'],
    });

    return {
      auctionId: proxy.auctionId,
      maxAmount: Number(proxy.maxAmount),
      isActive: proxy.isActive,
      isLeading: highestBid?.bidder?.id === bidderId,
      updatedAt: proxy.updatedAt,
    };
  }

  async placeProxyBid(
    auctionId: string,
    bidderId: string,
    maxAmount: number,
  ): Promise<{ auction: Auction; bidPlaced: boolean; myProxyBid: any }> {
    if (
      typeof maxAmount !== 'number' ||
      isNaN(maxAmount) ||
      !isFinite(maxAmount) ||
      maxAmount <= 0 ||
      maxAmount > 99_999_999.99
    ) {
      throw new BadRequestException('Max bid amount must be between $0.01 and $99,999,999.99');
    }
    const normalizedMax = Math.round(maxAmount * 100) / 100;
    if (Math.abs(normalizedMax - maxAmount) > 1e-9) {
      throw new BadRequestException('Max bid amount can have at most 2 decimal places');
    }
    const maxAmountCents = this.toCents(normalizedMax);

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let bidPlaced = false;
    let savedBidSummary: any = null;
    let myProxyRecord: ProxyBid | null = null;
    let isLeading = false;

    try {
      const bidder = await queryRunner.manager.findOne(User, {
        where: { id: bidderId },
        select: ['id', 'name', 'avatarUrl', 'isActive'],
      });
      if (!bidder || !bidder.isActive) {
        throw new ForbiddenException('Your account is inactive or suspended');
      }

      const auction = await queryRunner.manager.findOne(Auction, {
        where: { id: auctionId },
        lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        relations: ['creator', 'category'],
      });

      if (!auction) throw new NotFoundException('Auction not found');
      if (auction.status !== AuctionStatus.ACTIVE) {
        throw new BadRequestException('Auction is not active');
      }
      if (auction.auctionType === AuctionType.TIMED && auction.endTime <= new Date()) {
        throw new BadRequestException('Auction has already ended');
      }
      if (auction.creator.id === bidderId) {
        throw new BadRequestException('You cannot bid on your own auction');
      }

      const highestBid = await queryRunner.manager.findOne(Bid, {
        where: { auction: { id: auctionId } },
        order: { amount: 'DESC', createdAt: 'DESC' },
        relations: ['bidder'],
      });

      const currentPriceCents = this.toCents(auction.currentPrice);
      const startingPriceCents = this.toCents(auction.startingPrice);
      const incrementCents = this.toCents(auction.minBidIncrement);
      const reservePriceCents =
        auction.reservePrice !== null && auction.reservePrice !== undefined
          ? this.toCents(auction.reservePrice)
          : null;
      const existingLeaderId = highestBid?.bidder?.id ?? null;

      const existingOwnProxy = await queryRunner.manager.findOne(ProxyBid, {
        where: { auctionId, bidderId },
      });

      if (existingLeaderId === bidderId) {
        if (maxAmountCents <= currentPriceCents) {
          throw new BadRequestException(
            `Max bid must exceed the current price of $${(currentPriceCents / 100).toFixed(2)}`,
          );
        }
        if (
          existingOwnProxy &&
          existingOwnProxy.isActive &&
          maxAmountCents <= this.toCents(existingOwnProxy.maxAmount)
        ) {
          throw new BadRequestException(
            `New max bid must exceed your existing max bid of $${Number(existingOwnProxy.maxAmount).toFixed(2)}`,
          );
        }
      } else {
        const minBidCents = !highestBid ? startingPriceCents : currentPriceCents + incrementCents;
        if (maxAmountCents < minBidCents) {
          throw new BadRequestException(
            `Max bid must be at least $${(minBidCents / 100).toFixed(2)}`,
          );
        }
      }

      // Upsert challenger's secret proxy bid (timestamp updates when max changes)
      if (existingOwnProxy) {
        existingOwnProxy.maxAmount = normalizedMax;
        existingOwnProxy.isActive = true;
        existingOwnProxy.updatedAt = new Date();
        myProxyRecord = await queryRunner.manager.save(ProxyBid, existingOwnProxy);
      } else {
        myProxyRecord = await queryRunner.manager.save(
          ProxyBid,
          queryRunner.manager.create(ProxyBid, {
            id: randomUUID(),
            auctionId,
            bidderId,
            maxAmount: normalizedMax,
            isActive: true,
          }),
        );
      }

      const competingProxy =
        existingLeaderId && existingLeaderId !== bidderId
          ? await queryRunner.manager.findOne(ProxyBid, {
              where: { auctionId, bidderId: existingLeaderId, isActive: true },
            })
          : null;

      const resolution = resolveProxyBid({
        startingPriceCents,
        currentPriceCents,
        incrementCents,
        reservePriceCents,
        hasExistingBids: Boolean(highestBid),
        existingLeaderId,
        existingLeaderMaxCents: competingProxy ? this.toCents(competingProxy.maxAmount) : null,
        challengerId: bidderId,
        challengerMaxCents: maxAmountCents,
      });

      if (resolution.deactivateCompetingProxy && competingProxy) {
        competingProxy.isActive = false;
        await queryRunner.manager.save(ProxyBid, competingProxy);
      }

      const bidderSummaryById = new Map<
        string,
        { id: string; name: string; avatarUrl: string | null }
      >([[bidder.id, { id: bidder.id, name: bidder.name, avatarUrl: bidder.avatarUrl ?? null }]]);
      if (highestBid?.bidder) {
        bidderSummaryById.set(highestBid.bidder.id, {
          id: highestBid.bidder.id,
          name: highestBid.bidder.name,
          avatarUrl: highestBid.bidder.avatarUrl ?? null,
        });
      }

      let lastSavedBid: Bid | null = null;
      for (const step of resolution.steps) {
        const stepAmount = step.amountCents / 100;
        const created = queryRunner.manager.create(Bid, {
          amount: stepAmount,
          bidder: { id: step.bidderId },
          auction: { id: auctionId },
        });
        lastSavedBid = await queryRunner.manager.save(Bid, created);
      }

      if (resolution.steps.length > 0 && lastSavedBid) {
        bidPlaced = true;
        const finalPrice = resolution.finalPriceCents / 100;
        auction.currentPrice = finalPrice;
        auction.bidsCount = (Number(auction.bidsCount) || 0) + resolution.steps.length;
        auction.isReserveMet =
          reservePriceCents !== null ? resolution.finalPriceCents >= reservePriceCents : true;

        const now = new Date();
        const extension = this.applyAntiSnipeExtension(auction, now);

        const lastStep = resolution.steps[resolution.steps.length - 1];
        savedBidSummary = {
          id: lastSavedBid.id,
          amount: lastSavedBid.amount ?? finalPrice,
          createdAt: lastSavedBid.createdAt ?? now,
          isWinningBid: false,
          bidder: bidderSummaryById.get(lastStep.bidderId) ?? {
            id: lastStep.bidderId,
            name: 'Bidder',
            avatarUrl: null,
          },
        };

        await queryRunner.manager.save(Auction, auction);

        await enqueueOutboxEvent(queryRunner.manager, {
          aggregateType: OUTBOX_AGGREGATE_AUCTION,
          aggregateId: auctionId,
          eventType: OutboxEventType.BID_PLACED,
          payload: {
            auctionId,
            auctionTitle: auction.title,
            sellerId: auction.creator.id,
            outbidUserId: resolution.outbidUserId,
            amount: finalPrice,
            prevEndTimeMs: extension.prevEndTimeMs,
            extendedEndTimeMs: extension.extendedEndTimeMs,
          },
        });
      }

      isLeading = resolution.winnerId === bidderId;
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    if (bidPlaced) {
      await this.outboxRelayService?.processPendingEvents().catch(() => null);
    }

    const sanitized = this.sanitizeAuction(await this.findOneInternal(auctionId));
    return {
      auction: {
        ...sanitized,
        ...(savedBidSummary ? { latestBid: savedBidSummary } : {}),
      },
      bidPlaced,
      myProxyBid: myProxyRecord
        ? {
            auctionId: myProxyRecord.auctionId,
            maxAmount: Number(myProxyRecord.maxAmount),
            isActive: myProxyRecord.isActive,
            isLeading,
            updatedAt: myProxyRecord.updatedAt,
          }
        : null,
    };
  }

  async endAuction(auctionId: string, options: { force?: boolean } = {}): Promise<Auction | null> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let savedAuction: Auction;
    let winnerId: string | null = null;
    let winnerAmount = 0;

    try {
      const auction = await queryRunner.manager.findOne(Auction, {
        where: { id: auctionId },
        lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        relations: ['creator', 'category'],
      });

      if (!auction) throw new NotFoundException('Auction not found');
      // Allow ending PENDING auctions too (edge case: very short start→end window)
      if (auction.status !== AuctionStatus.ACTIVE && auction.status !== AuctionStatus.PENDING) {
        await queryRunner.rollbackTransaction();
        return null;
      }

      // Guard against stale BullMQ jobs firing before an anti-snipe-extended endTime
      if (
        !options.force &&
        auction.auctionType === AuctionType.TIMED &&
        auction.endTime.getTime() > Date.now()
      ) {
        const remainingDelay = auction.endTime.getTime() - Date.now();
        await queryRunner.rollbackTransaction();
        await this.auctionsQueue
          .add(
            'endAuction',
            { auctionId: auction.id },
            { delay: remainingDelay, jobId: `auction-${auction.id}-${auction.endTime.getTime()}` },
          )
          .catch(() => null);
        return null;
      }

      const highestBid = await queryRunner.manager.findOne(Bid, {
        where: { auction: { id: auctionId } },
        order: { amount: 'DESC' },
        relations: ['bidder'],
      });

      if (highestBid) {
        const hasReserve = auction.reservePrice !== null && auction.reservePrice !== undefined;
        if (hasReserve && this.toCents(highestBid.amount) < this.toCents(auction.reservePrice!)) {
          auction.status = AuctionStatus.CANCELLED;
        } else {
          auction.status = AuctionStatus.SOLD;
          auction.paymentStatus = PaymentStatus.PENDING;
          auction.winnerId = highestBid.bidder.id;
          winnerId = highestBid.bidder.id;
          winnerAmount = Number(highestBid.amount);

          highestBid.isWinningBid = true;
          await queryRunner.manager.save(Bid, highestBid);

          // Update seller & winner counters atomically inside the same transaction,
          // sorted by user ID to prevent lock-order deadlocks on reciprocal closes.
          const statUpdates: Array<{ userId: string; field: 'totalSales' | 'totalPurchases' }> = [
            ...(auction.creator?.id
              ? [{ userId: auction.creator.id, field: 'totalSales' as const }]
              : []),
            { userId: winnerId, field: 'totalPurchases' as const },
          ].sort((a, b) => a.userId.localeCompare(b.userId));
          for (const update of statUpdates) {
            await queryRunner.manager.increment(User, { id: update.userId }, update.field, 1);
          }
        }
      } else {
        auction.status = AuctionStatus.CANCELLED;
      }

      savedAuction = await queryRunner.manager.save(Auction, auction);

      let losingBidderIds: string[] = [];
      if (typeof queryRunner.manager.createQueryBuilder === 'function') {
        const qb = queryRunner.manager
          .createQueryBuilder(Bid, 'bid')
          .select('DISTINCT bid.bidderId', 'bidderId')
          .where('bid.auctionId = :auctionId', { auctionId });
        if (winnerId) {
          qb.andWhere('bid.bidderId != :winnerId', { winnerId });
        }
        const rows: Array<{ bidderId: string }> = await qb.getRawMany();
        losingBidderIds = rows.map((row) => row.bidderId).filter(Boolean);
      }

      await enqueueOutboxEvent(queryRunner.manager, {
        aggregateType: OUTBOX_AGGREGATE_AUCTION,
        aggregateId: savedAuction.id,
        eventType: OutboxEventType.AUCTION_ENDED,
        payload: {
          auctionId: savedAuction.id,
          auctionTitle: savedAuction.title,
          sellerId: savedAuction.creator?.id ?? null,
          status: savedAuction.status,
          winnerId,
          winnerAmount,
          losingBidderIds,
        },
      });

      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    // Opportunistic immediate drain after commit; failures are safely retried by OutboxProcessor
    await this.outboxRelayService?.processPendingEvents().catch(() => null);

    return this.sanitizeAuction(savedAuction);
  }

  // FEAT-01: Activate a PENDING auction — called by BullMQ activateAuction job
  async activateAuction(auctionId: string): Promise<boolean> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const auction = await queryRunner.manager.findOne(Auction, {
        where: { id: auctionId },
        lock: { mode: 'pessimistic_write', tables: ['auctions'] },
      });
      if (!auction || auction.status !== AuctionStatus.PENDING) {
        await queryRunner.rollbackTransaction();
        return false;
      }

      const nowMs = Date.now();
      if (auction.startTime && new Date(auction.startTime).getTime() > nowMs) {
        const remainingDelay = new Date(auction.startTime).getTime() - nowMs;
        await queryRunner.rollbackTransaction();
        await this.auctionsQueue
          .add(
            'activateAuction',
            { auctionId: auction.id },
            { delay: remainingDelay, jobId: `activate-auction-${auction.id}` },
          )
          .catch(() => null);
        return false;
      }

      if (
        auction.auctionType === AuctionType.TIMED &&
        auction.endTime &&
        new Date(auction.endTime).getTime() <= nowMs
      ) {
        await queryRunner.rollbackTransaction();
        return false;
      }

      auction.status = AuctionStatus.ACTIVE;
      await queryRunner.manager.save(Auction, auction);
      await queryRunner.commitTransaction();
      return true;
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  // Manual auction end — seller triggers this explicitly
  async manualEndAuction(auctionId: string, userId: string): Promise<Auction | null> {
    const auction = await this.findOneInternal(auctionId);
    if (auction.creator.id !== userId) {
      throw new ForbiddenException('Only the seller can manually end this auction');
    }
    if (auction.auctionType !== AuctionType.MANUAL) {
      throw new BadRequestException('Only manual auctions can be ended manually');
    }
    if (auction.status !== AuctionStatus.ACTIVE) {
      throw new BadRequestException('Auction is not active');
    }
    // Cancel the BullMQ timed job if one exists
    await this.auctionsQueue
      .remove(`auction-${auctionId}-${new Date(auction.endTime).getTime()}`)
      .catch(() => null);
    await this.auctionsQueue.remove(`auction-${auctionId}`).catch(() => null);
    return this.endAuction(auctionId, { force: true });
  }

  async findMine(userId: string, limit: number = 4) {
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 4));
    const [items, total] = await this.auctionsRepository.findAndCount({
      where: { creator: { id: userId } },
      order: { createdAt: 'DESC' },
      take: safeLimit,
      relations: ['creator', 'category'],
    });

    return {
      data: items.map((item) => this.sanitizeAuction(item, userId)),
      total,
      limit: safeLimit,
    };
  }

  async markAsPaid(auctionId: string, userId: string): Promise<Auction> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let saved: Auction;
    try {
      const auction = await queryRunner.manager.findOne(Auction, {
        where: { id: auctionId },
        lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        relations: ['creator', 'category'],
      });

      if (!auction) {
        throw new NotFoundException(`Auction with id "${auctionId}" not found`);
      }
      if (auction.status !== AuctionStatus.SOLD) {
        throw new BadRequestException('Only sold auctions can be marked as paid');
      }
      if (auction.winnerId !== userId) {
        throw new ForbiddenException('Only the auction winner can confirm payment');
      }
      if (auction.paymentStatus === PaymentStatus.PAID) {
        throw new BadRequestException('This auction has already been marked as paid');
      }

      auction.paymentStatus = PaymentStatus.PAID;
      saved = await queryRunner.manager.save(Auction, auction);
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    // Notify the seller after DB commit with the persisted notification entity
    if (saved.creator?.id) {
      try {
        const notif = await this.notificationsService.create(
          saved.creator.id,
          NotificationType.PAYMENT_STATUS,
          `The winner has confirmed payment for "${saved.title}".`,
          saved.id,
        );
        this.notificationsGateway.sendNotificationToUser(saved.creator.id, notif);
      } catch {
        // notification failure must never break the payment flow
      }
    }

    return this.sanitizeAuction(saved, userId);
  }

  async buyNow(auctionId: string, buyerId: string): Promise<Auction> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let savedAuction: Auction;
    let prevEndTimeMs: number | null = null;
    let savedBidSummary: any = null;

    try {
      const buyer = await queryRunner.manager.findOne(User, {
        where: { id: buyerId },
        select: ['id', 'name', 'avatarUrl', 'isActive'],
      });
      if (!buyer || !buyer.isActive) {
        throw new ForbiddenException('Your account is inactive or suspended');
      }

      const auction = await queryRunner.manager.findOne(Auction, {
        where: { id: auctionId },
        lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        relations: ['creator', 'category'],
      });

      if (!auction) throw new NotFoundException('Auction not found');
      if (auction.status !== AuctionStatus.ACTIVE) {
        throw new BadRequestException('Auction is not active');
      }
      if (auction.auctionType === AuctionType.TIMED && auction.endTime <= new Date()) {
        throw new BadRequestException('Auction has already ended');
      }
      if (auction.creator.id === buyerId) {
        throw new BadRequestException('You cannot buy your own auction');
      }
      if (auction.buyNowPrice === null || auction.buyNowPrice === undefined) {
        throw new BadRequestException('Buy-It-Now is not enabled for this auction');
      }

      const buyNowCents = this.toCents(auction.buyNowPrice);
      const currentPriceCents = this.toCents(auction.currentPrice);
      if (currentPriceCents >= buyNowCents) {
        throw new BadRequestException(
          'Bidding has already reached or exceeded the Buy-It-Now price',
        );
      }

      const buyNowAmount = buyNowCents / 100;
      prevEndTimeMs = auction.endTime ? new Date(auction.endTime).getTime() : null;

      // Deactivate any pending auto-bids once instant purchase closes the auction
      if (typeof queryRunner.manager.update === 'function') {
        await queryRunner.manager.update(
          ProxyBid,
          { auctionId, isActive: true },
          { isActive: false },
        );
      }

      const winningBid = await queryRunner.manager.save(
        Bid,
        queryRunner.manager.create(Bid, {
          amount: buyNowAmount,
          bidder: { id: buyerId },
          auction: { id: auctionId },
          isWinningBid: true,
        }),
      );
      savedBidSummary = {
        id: winningBid?.id,
        amount: winningBid?.amount ?? buyNowAmount,
        createdAt: winningBid?.createdAt ?? new Date(),
        isWinningBid: true,
        bidder: {
          id: buyer.id,
          name: buyer.name,
          avatarUrl: buyer.avatarUrl ?? null,
        },
      };

      auction.currentPrice = buyNowAmount;
      auction.bidsCount = (Number(auction.bidsCount) || 0) + 1;
      auction.isReserveMet = true;
      auction.status = AuctionStatus.SOLD;
      auction.paymentStatus = PaymentStatus.PENDING;
      auction.winnerId = buyerId;

      const statUpdates: Array<{ userId: string; field: 'totalSales' | 'totalPurchases' }> = [
        ...(auction.creator?.id
          ? [{ userId: auction.creator.id, field: 'totalSales' as const }]
          : []),
        { userId: buyerId, field: 'totalPurchases' as const },
      ].sort((a, b) => a.userId.localeCompare(b.userId));
      for (const update of statUpdates) {
        await queryRunner.manager.increment(User, { id: update.userId }, update.field, 1);
      }

      savedAuction = await queryRunner.manager.save(Auction, auction);

      let losingBidderIds: string[] = [];
      if (typeof queryRunner.manager.createQueryBuilder === 'function') {
        const qb = queryRunner.manager
          .createQueryBuilder(Bid, 'bid')
          .select('DISTINCT bid.bidderId', 'bidderId')
          .where('bid.auctionId = :auctionId', { auctionId })
          .andWhere('bid.bidderId != :winnerId', { winnerId: buyerId });
        const rows: Array<{ bidderId: string }> = await qb.getRawMany();
        losingBidderIds = rows.map((row) => row.bidderId).filter(Boolean);
      }

      await enqueueOutboxEvent(queryRunner.manager, {
        aggregateType: OUTBOX_AGGREGATE_AUCTION,
        aggregateId: savedAuction.id,
        eventType: OutboxEventType.AUCTION_ENDED,
        payload: {
          auctionId: savedAuction.id,
          auctionTitle: savedAuction.title,
          sellerId: savedAuction.creator?.id ?? null,
          status: AuctionStatus.SOLD,
          winnerId: buyerId,
          winnerAmount: buyNowAmount,
          losingBidderIds,
        },
      });

      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    if (prevEndTimeMs !== null) {
      await this.auctionsQueue.remove(`auction-${auctionId}-${prevEndTimeMs}`).catch(() => null);
    }
    await this.auctionsQueue.remove(`auction-${auctionId}`).catch(() => null);
    await this.outboxRelayService?.processPendingEvents().catch(() => null);

    return {
      ...this.sanitizeAuction(savedAuction, buyerId),
      latestBid: savedBidSummary,
    };
  }

  /**
   * Reconciles overdue PENDING activations and overdue TIMED expirations
   * missed due to Redis restarts, worker downtime, or exhausted job retries.
   */
  async reconcileAuctions(): Promise<{ activated: Auction[]; ended: Auction[] }> {
    const now = new Date();
    const activated: Auction[] = [];
    const ended: Auction[] = [];

    const duePending = await this.auctionsRepository.find({
      where: {
        status: AuctionStatus.PENDING,
        startTime: LessThanOrEqual(now),
      },
      take: 100,
    });

    for (const pending of duePending) {
      try {
        const didActivate = await this.activateAuction(pending.id);
        if (didActivate) {
          const publicAuction = await this.findOnePublic(pending.id).catch(() => null);
          if (publicAuction) activated.push(publicAuction);
        }
      } catch (err: any) {
        new Logger(AuctionsService.name).warn(
          `Reconcile activateAuction failed for ${pending.id}: ${err.message}`,
        );
      }
    }

    const dueEnd = await this.auctionsRepository.find({
      where: {
        auctionType: AuctionType.TIMED,
        status: In([AuctionStatus.ACTIVE, AuctionStatus.PENDING]),
        endTime: LessThanOrEqual(now),
      },
      take: 100,
    });

    for (const overdue of dueEnd) {
      try {
        const endedAuction = await this.endAuction(overdue.id);
        if (endedAuction) ended.push(endedAuction);
      } catch (err: any) {
        new Logger(AuctionsService.name).warn(
          `Reconcile endAuction failed for ${overdue.id}: ${err.message}`,
        );
      }
    }

    return { activated, ended };
  }

  /**
   * Re-ensures BullMQ delayed jobs exist for future PENDING and ACTIVE timed auctions
   * (e.g. after Redis restart without AOF). BullMQ deduplicates by jobId.
   */
  async restoreScheduledJobs(): Promise<void> {
    const now = new Date();
    const futurePending = await this.auctionsRepository.find({
      where: {
        status: AuctionStatus.PENDING,
        startTime: MoreThan(now),
      },
      select: ['id', 'startTime'],
      take: 500,
    });

    for (const pending of futurePending) {
      const delay = Math.max(0, new Date(pending.startTime).getTime() - Date.now());
      await this.auctionsQueue
        .add(
          'activateAuction',
          { auctionId: pending.id },
          { delay, jobId: `activate-auction-${pending.id}` },
        )
        .catch(() => null);
    }

    const futureEnd = await this.auctionsRepository.find({
      where: {
        auctionType: AuctionType.TIMED,
        status: In([AuctionStatus.ACTIVE, AuctionStatus.PENDING]),
        endTime: MoreThan(now),
      },
      select: ['id', 'endTime'],
      take: 500,
    });

    for (const active of futureEnd) {
      const endMs = new Date(active.endTime).getTime();
      const delay = Math.max(0, endMs - Date.now());
      await this.auctionsQueue
        .add(
          'endAuction',
          { auctionId: active.id },
          { delay, jobId: `auction-${active.id}-${endMs}` },
        )
        .catch(() => null);
    }
  }
}
