import crypto from 'crypto';

export class PairingManager {
  private currentToken: string;

  constructor() {
    this.currentToken = crypto.randomBytes(16).toString('hex');
  }

  public getToken(): string {
    return this.currentToken;
  }

  public regenerateToken(): string {
    this.currentToken = crypto.randomBytes(16).toString('hex');
    return this.currentToken;
  }

  public isValidToken(token: unknown): boolean {
    if (typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) return false;
    // Constant-time comparison to prevent timing attacks
    if (token.length !== this.currentToken.length) return false;
    return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(this.currentToken));
  }

  public isLoopbackAddress(remoteAddress: string | undefined): boolean {
    if (!remoteAddress) return false;
    return remoteAddress === '127.0.0.1' || remoteAddress === '::ffff:127.0.0.1' || remoteAddress === '::1';
  }
}

