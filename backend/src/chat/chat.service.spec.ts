import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ChatService } from './chat.service';
import { ChatMessage } from './chat.entity';
import { User } from '../users/user.entity';

describe('ChatService (P1 message ordering)', () => {
  let service: ChatService;

  const chatRepo = {
    find: jest.fn(),
    create: jest.fn((x) => x),
    save: jest.fn(),
    findOne: jest.fn(),
  };

  const usersRepo = {
    findOne: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatService,
        { provide: getRepositoryToken(ChatMessage), useValue: chatRepo },
        { provide: getRepositoryToken(User), useValue: usersRepo },
      ],
    }).compile();

    service = module.get<ChatService>(ChatService);
  });

  it('should query newest messages DESC and reverse to chronological order', async () => {
    chatRepo.find.mockResolvedValue([
      { id: '2', content: 'newer', sender: { id: 'u2', name: 'Bob', avatarUrl: null } },
      { id: '1', content: 'older', sender: { id: 'u1', name: 'Alice', avatarUrl: null } },
    ]);

    const res = await service.getMessages('auction-1', 50);
    expect(chatRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({ order: { createdAt: 'DESC' }, take: 50 }),
    );
    expect(res.map((m) => m.id)).toEqual(['1', '2']);
  });

  it('should save message without post-insert re-query when senderInfo is provided', async () => {
    chatRepo.save.mockResolvedValue({
      id: 'msg-1',
      content: 'Hello',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });

    const res = await service.saveMessage('auction-1', 'u1', ' Hello ', {
      id: 'u1',
      name: 'Alice',
      avatarUrl: null,
    });

    expect(chatRepo.save).toHaveBeenCalled();
    expect(chatRepo.findOne).not.toHaveBeenCalled();
    expect(usersRepo.findOne).not.toHaveBeenCalled();
    expect(res.sender).toEqual({ id: 'u1', name: 'Alice', avatarUrl: null });
    expect(res.content).toBe('Hello');
  });

  it('should fall back to minimal user lookup when senderInfo is omitted', async () => {
    chatRepo.save.mockResolvedValue({
      id: 'msg-2',
      content: 'Fallback',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });
    usersRepo.findOne.mockResolvedValue({ id: 'u2', name: 'Bob', avatarUrl: 'https://cdn/b.png' });

    const res = await service.saveMessage('auction-1', 'u2', 'Fallback');

    expect(chatRepo.findOne).not.toHaveBeenCalled();
    expect(usersRepo.findOne).toHaveBeenCalledWith({
      where: { id: 'u2' },
      select: ['id', 'name', 'avatarUrl'],
    });
    expect(res.sender).toEqual({ id: 'u2', name: 'Bob', avatarUrl: 'https://cdn/b.png' });
  });
});
