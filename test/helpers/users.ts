import type { Express } from "express";
import request from "supertest";
import { SESSION_COOKIE } from "../../src/modules/auth/session.js";
import { hashToken } from "../../src/modules/auth/auth.service.js";
import type { Repositories } from "../../src/storage/repositories.js";

/** Ada is the admin of WORKSPACE_ID; Eve has an account but is in no workspace. */
export const ADA = {
  id: "00000000-0000-4000-8000-00000000000a",
  email: "ada@example.com",
  name: "Ada",
};
export const EVE = {
  id: "00000000-0000-4000-8000-00000000000e",
  email: "eve@example.com",
  name: "Eve",
};
export const WORKSPACE_ID = "00000000-0000-4000-8000-0000000000aa";

type TestUser = typeof ADA;

const tokenOf = (user: TestUser) => `token-of-${user.name}`;

/** Inserts the user with an open session. No real password hash: hashing on every test is slow. */
export async function seedUser(repos: Repositories, user: TestUser): Promise<void> {
  await repos.users.create({
    ...user,
    passwordHash: "not-a-password",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await repos.sessions.create({
    tokenHash: hashToken(tokenOf(user)),
    userId: user.id,
    expiresAt: new Date(Date.now() + 60_000),
  });
}

/** Ada with her workspace, and Eve. */
export async function seedWorkspace(repos: Repositories): Promise<void> {
  await seedUser(repos, ADA);
  await seedUser(repos, EVE);
  await repos.workspaces.create(
    { id: WORKSPACE_ID, name: "Kitchen", createdAt: "2026-01-01T00:00:00.000Z" },
    ADA.id,
  );
}

/** Supertest with the user's session cookie on every request (Ada's by default). */
export function as(app: Express, user: TestUser = ADA) {
  return request.agent(app).set("Cookie", `${SESSION_COOKIE}=${tokenOf(user)}`);
}
