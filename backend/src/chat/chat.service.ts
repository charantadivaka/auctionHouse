import { Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ChatMessage } from './chat.entity';
import { User } from '../users/user.entity';

export interface ChatSenderSummary {
  id: string;
  name: string;
  avatarUrl: string | null;
}

@Injectable()
export class ChatService {
  constructor(
    @InjectRepository(ChatMessage)
    private chatRepository: Repository<ChatMessage>,
    @Optional()
    @InjectRepository(User)
    private usersRepository?: Repository<User>,
  ) {}

  async getMessages(auctionId: string, limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const messages = await this.chatRepository.find({
      where: { auction: { id: auctionId } },
      relations: ['sender'],
      order: { createdAt: 'DESC' },
      take: safeLimit,
    });
    return messages.reverse().map((m) => ({
      ...m,
      sender: m.sender
        ? { id: m.sender.id, name: m.sender.name, avatarUrl: m.sender.avatarUrl }
        : null,
    }));
  }

  async saveMessage(
    auctionId: string,
    senderId: string,
    content: string,
    senderInfo?: { id: string; name: string; avatarUrl?: string | null },
  ): Promise<any> {
    const msg = this.chatRepository.create({
      auction: { id: auctionId } as any,
      sender: { id: senderId } as any,
      content: content.trim(),
    });
    const saved = await this.chatRepository.save(msg);

    let sender: ChatSenderSummary | null = null;
    if (senderInfo) {
      sender = {
        id: senderInfo.id,
        name: senderInfo.name,
        avatarUrl: senderInfo.avatarUrl ?? null,
      };
    } else if (this.usersRepository) {
      const user = await this.usersRepository.findOne({
        where: { id: senderId },
        select: ['id', 'name', 'avatarUrl'],
      });
      if (user) {
        sender = {
          id: user.id,
          name: user.name,
          avatarUrl: user.avatarUrl ?? null,
        };
      }
    }

    return {
      ...saved,
      sender,
    };
  }
}
