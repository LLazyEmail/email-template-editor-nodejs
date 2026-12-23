import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ForbiddenError, NotFoundError, UnauthorizedError } from "../../common/errors.js";
import type { User } from "../../storage/db.types.js";
import type { SessionRepository, UserRepository } from "../../storage/repositories.js";
import type { LoginBody, PublicUser, RegisterBody } from "./auth.schemas.js";
import { hashPassword, verifyPassword } from "./password.js";

export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export interface SignedIn {
  user: PublicUser;
  /** Goes into the session cookie and nowhere else; the database has only its hash. */
  token: string;
  expiresAt: Date;
}

export function toPublicUser({ id, email, name }: User): PublicUser {
  return { id, email, name };
}

// The token is 256 random bits, so a fast hash is enough (unlike for passwords).
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export class AuthService {
  /** Compared against when the email is unknown, so that login takes equally long. */
  private dummyHash: Promise<string> | undefined;

  constructor(
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly options: { registrationEnabled: boolean } = { registrationEnabled: true },
  ) {}

  async register({ email, name, password }: RegisterBody): Promise<SignedIn> {
    if (!this.options.registrationEnabled) {
      throw new ForbiddenError("Registration is turned off", "REGISTRATION_DISABLED");
    }
    const user: User = {
      id: randomUUID(),
      email,
      name,
      passwordHash: await hashPassword(password),
      createdAt: new Date().toISOString(),
    };
    await this.users.create(user);
    return this.startSession(user);
  }

  async login({ email, password }: LoginBody): Promise<SignedIn> {
    const user = await this.users.findByEmail(email);
    this.dummyHash ??= hashPassword(randomUUID());
    const matches = await verifyPassword(password, user?.passwordHash ?? (await this.dummyHash));
    if (!user || !matches) {
      throw new UnauthorizedError("Wrong email or password", "INVALID_CREDENTIALS");
    }
    return this.startSession(user);
  }

  async logout(token: string): Promise<void> {
    await this.sessions.delete(hashToken(token));
  }

  /** The signed-in user, or null for an unknown or expired token. */
  async userOf(token: string): Promise<User | null> {
    return this.sessions.findUser(hashToken(token));
  }

  /** For `npm run user:set-password`. Signs the user out everywhere. */
  async setPassword(email: string, password: string): Promise<void> {
    const user = await this.users.findByEmail(email);
    if (!user) throw new NotFoundError(`No account with the email ${email}`);
    await this.users.setPasswordHash(user.id, await hashPassword(password));
    await this.sessions.deleteAllOfUser(user.id);
  }

  private async startSession(user: User): Promise<SignedIn> {
    // A good moment to clean up: it happens often enough and needs no scheduler.
    await this.sessions.deleteExpired();
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + SESSION_LIFETIME_MS);
    await this.sessions.create({ tokenHash: hashToken(token), userId: user.id, expiresAt });
    return { user: toPublicUser(user), token, expiresAt };
  }
}
