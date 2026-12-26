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
import { Repository, DataSource, Brackets, LessThanOrEqual, MoreThan, In } from 'typeorm';
import { createHash, randomUUID } from 'crypto';
import type { Redis } from 'ioredis';
import { Auction, AuctionStatus, AuctionType, PaymentStatus } from './auction.entity';
import { Bid } from '../bids/bid.entity';
import { IdempotencyKey } from '../bids/idempotency-key.entity';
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
import { escapeLikePattern } from '../common/utils/sql.util';
import { sanitizeAuction as sanitizeAuctionPayload } from '../common/utils/auction-sanitizer.util';

const MAX_AUCTION_DURATION_MS = 365 * 24 * 60 * 60 * 1000;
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
    } = query;

    const qb = this.auctionsRepository
      .createQueryBuilder('auction')
      .leftJoinAndSelect('auction.creator', 'creator')
      .leftJoinAndSelect('auction.category', 'cat');

    const trimmedSearch = search?.trim();
    if (trimmedSearch) {
      const escapedSearch = escapeLikePattern(trimmedSearch);
      qb.andWhere(
        new Brackets((cb) => {
          cb.where('auction.title ILIKE :search', { search: `%${escapedSearch}%` }).orWhere(
            'auction.description ILIKE :search',
            { search: `%${escapedSearch}%` },
          );
        }),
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
      default:
        qb.orderBy('auction.createdAt', 'DESC');
        break;
    }

    const pageNumber = Math.max(1, Number(page) || 1);
    const limitNumber = Math.min(100, Math.max(1, Number(limit) || 12));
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
    if (
      typeof amount !== 'number' ||
      isNaN(amount) ||
      !isFinite(amount) ||
      amount <= 0 ||
      amount > 99_999_999.99
    ) {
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

      const now = new Date();
      if (auction.auctionType === AuctionType.TIMED) {
        const timeLeft = auction.endTime.getTime() - now.getTime();
        if (timeLeft > 0 && timeLeft < 30_000) {
          prevEndTimeMs = auction.endTime.getTime();
          const newEndTime = new Date(now.getTime() + 30_000);
          auction.endTime = newEndTime;
          extendedEndTimeMs = newEndTime.getTime();
        }
      }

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
            throw new ConflictException(
              'Idempotency-Key was already used with a different bid request',
            );
          }
          return {
            auction: existingKey.responsePayload as unknown as Auction,
            replayed: true,
          };
        }
      }
      throw error;
    } finally {
      await queryRunner.release();
    }

    // Reschedule BullMQ endAuction job only AFTER DB commit succeeds
    if (extendedEndTimeMs !== null) {
      if (prevEndTimeMs !== null) {
        await this.auctionsQueue.remove(`auction-${auctionId}-${prevEndTimeMs}`).catch(() => null);
      }
      await this.auctionsQueue.remove(`auction-${auctionId}`).catch(() => null);
      const delay = Math.max(0, extendedEndTimeMs - Date.now());
      await this.auctionsQueue
        .add(
          'endAuction',
          { auctionId },
          { delay, jobId: `auction-${auctionId}-${extendedEndTimeMs}` },
        )
        .catch((e) => new Logger(AuctionsService.name).error('Failed to add extended job:', e));
    }

    // Send notifications outside of transaction
    if (outbidUserId) {
      try {
        const notif = await this.notificationsService.create(
          outbidUserId,
          NotificationType.OUTBID,
          `You have been outbid on "${auctionTitle}".`,
          auctionId,
        );
        this.notificationsGateway.sendNotificationToUser(outbidUserId, notif);
      } catch {
        // Notification failure must never fail a committed bid
      }
    }

    if (sellerId) {
      try {
        const notifSeller = await this.notificationsService.create(
          sellerId,
          NotificationType.NEW_BID,
          `New bid of $${amount.toFixed(2)} placed on "${auctionTitle}".`,
          auctionId,
        );
        this.notificationsGateway.sendNotificationToUser(sellerId, notifSeller);
      } catch {
        // Notification failure must never fail a committed bid
      }
    }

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
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    // Notifications (non-critical, sent after commit)
    if (savedAuction.status === AuctionStatus.SOLD && winnerId) {
      try {
        const notifWinner = await this.notificationsService.create(
          winnerId,
          NotificationType.AUCTION_WON,
          `Congratulations! You won "${savedAuction.title}" for $${winnerAmount}.`,
          savedAuction.id,
        );
        this.notificationsGateway.sendNotificationToUser(winnerId, notifWinner);

        const notifSeller = await this.notificationsService.create(
          savedAuction.creator.id,
          NotificationType.AUCTION_WON,
          `Your item "${savedAuction.title}" has sold to a bidder for $${winnerAmount}.`,
          savedAuction.id,
        );
        this.notificationsGateway.sendNotificationToUser(savedAuction.creator.id, notifSeller);
      } catch {
        // Notification failure must not crash auction resolution
      }

      await this.notifyLosingBidders(savedAuction.id, savedAuction.title, winnerId);
    } else if (savedAuction.status === AuctionStatus.CANCELLED) {
      try {
        const notifSeller = await this.notificationsService.create(
          savedAuction.creator.id,
          NotificationType.AUCTION_ENDING, // Re-using type for ended
          `Your auction "${savedAuction.title}" ended without a winner.`,
          savedAuction.id,
        );
        this.notificationsGateway.sendNotificationToUser(savedAuction.creator.id, notifSeller);
      } catch {
        // Notification failure must not crash auction resolution
      }

      await this.notifyLosingBidders(savedAuction.id, savedAuction.title, null);
    }

    return this.sanitizeAuction(savedAuction);
  }

  private async notifyLosingBidders(
    auctionId: string,
    auctionTitle: string,
    winnerId: string | null,
  ): Promise<void> {
    if (typeof this.dataSource?.getRepository !== 'function') return;
    try {
      const qb = this.dataSource
        .getRepository(Bid)
        .createQueryBuilder('bid')
        .select('DISTINCT bid.bidderId', 'bidderId')
        .where('bid.auctionId = :auctionId', { auctionId });

      if (winnerId) {
        qb.andWhere('bid.bidderId != :winnerId', { winnerId });
      }

      const rows: Array<{ bidderId: string }> = await qb.getRawMany();
      for (const row of rows) {
        if (!row.bidderId) continue;
        const notif = await this.notificationsService.create(
          row.bidderId,
          NotificationType.AUCTION_LOST,
          `The auction "${auctionTitle}" has ended. You did not win this time.`,
          auctionId,
        );
        this.notificationsGateway.sendNotificationToUser(row.bidderId, notif);
      }
    } catch {
      // Non-critical notification failure
    }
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
