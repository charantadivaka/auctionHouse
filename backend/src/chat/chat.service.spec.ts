import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ChatService } from './chat.service';
import { ChatMessage } from './chat.entity';

describe('ChatService (P1 message ordering)', () => {
  let service: ChatService;

  const chatRepo = {
    find: jest.fn(),
    create: jest.fn((x) => x),
    save: jest.fn(),
    findOne: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatService,
        { provide: getRepositoryToken(ChatMessage), useValue: chatRepo },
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
});
