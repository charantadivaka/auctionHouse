import { io, Socket } from 'socket.io-client';
import Cookies from 'js-cookie';

const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

class SocketManager {
  private static instance: SocketManager;
  private auctionsSocket: Socket | null = null;
  private notificationsSocket: Socket | null = null;
  private chatSocket: Socket | null = null;

  private constructor() {}

  public static getInstance(): SocketManager {
    if (!SocketManager.instance) {
      SocketManager.instance = new SocketManager();
    }
    return SocketManager.instance;
  }

  private getAuthHeader(): string {
    const token = Cookies.get('token');
    return token ? `Bearer ${token}` : '';
  }

  private createSocket(namespace: string = ''): Socket {
    return io(`${SOCKET_URL}${namespace}`, {
      auth: (cb) => {
        cb({ token: this.getAuthHeader() });
      },
      extraHeaders: {
        Authorization: this.getAuthHeader(),
      },
      withCredentials: true,
    });
  }

  private reconnectSocket(socket: Socket | null) {
    if (!socket) return;
    const authHeader = this.getAuthHeader();

    if (typeof socket.auth === 'object' && socket.auth !== null) {
      socket.auth = { ...socket.auth, token: authHeader };
    }
    if (socket.io?.opts) {
      socket.io.opts.extraHeaders = {
        ...(socket.io.opts.extraHeaders || {}),
        Authorization: authHeader,
      };
    }

    if (socket.connected || socket.active) {
      socket.disconnect();
    }
    socket.connect();
  }

  public getAuctionsSocket(): Socket {
    if (!this.auctionsSocket) {
      this.auctionsSocket = this.createSocket('');
    }
    return this.auctionsSocket;
  }

  public getNotificationsSocket(): Socket {
    if (!this.notificationsSocket) {
      this.notificationsSocket = this.createSocket('/notifications');
    }
    return this.notificationsSocket;
  }

  public getChatSocket(): Socket {
    if (!this.chatSocket) {
      this.chatSocket = this.createSocket('/chat');
    }
    return this.chatSocket;
  }

  public disconnectAll() {
    if (this.auctionsSocket) {
      this.auctionsSocket.disconnect();
      this.auctionsSocket = null;
    }
    if (this.notificationsSocket) {
      this.notificationsSocket.disconnect();
      this.notificationsSocket = null;
    }
    if (this.chatSocket) {
      this.chatSocket.disconnect();
      this.chatSocket = null;
    }
  }

  public reconnectAll() {
    // Reconnect active sockets in-place so existing event listeners remain attached
    this.reconnectSocket(this.auctionsSocket);
    this.reconnectSocket(this.notificationsSocket);
    this.reconnectSocket(this.chatSocket);
  }
}

// BUG-10: Only instantiate in browser to avoid SSR crash
// BUG-27: Use NEXT_PUBLIC_API_URL as fallback for NEXT_PUBLIC_SOCKET_URL (same server)
let _socketManager: SocketManager | null = null;

export const socketManager = {
  get instance(): SocketManager {
    if (typeof window === 'undefined') {
      throw new Error('SocketManager cannot be used on the server side');
    }
    if (!_socketManager) {
      _socketManager = SocketManager.getInstance();
    }
    return _socketManager;
  },
  getAuctionsSocket: () => socketManager.instance.getAuctionsSocket(),
  getNotificationsSocket: () => socketManager.instance.getNotificationsSocket(),
  getChatSocket: () => socketManager.instance.getChatSocket(),
  disconnectAll: () => {
    if (typeof window !== 'undefined' && _socketManager) {
      _socketManager.disconnectAll();
    }
  },
  reconnectAll: () => {
    if (typeof window !== 'undefined') {
      socketManager.instance.reconnectAll();
    }
  },
};

