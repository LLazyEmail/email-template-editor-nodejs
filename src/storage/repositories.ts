import type { SentEmail, Template } from "./db.types.js";

/**
 * Persistence ports. Services depend on these interfaces only; `pg-repositories.ts` implements
 * them on Postgres. Each call reads or writes one aggregate (a template, a log entry), never the
 * whole database.
 */
export interface TemplateRepository {
  /** All templates, most recently changed first (later-created first on equal timestamps). */
  list(): Promise<Template[]>;
  /** The template with `id`, or NotFoundError. */
  get(id: string): Promise<Template>;
  create(template: Template): Promise<void>;
  /**
   * Loads the template, runs `mutate` on it and saves the result in one transaction.
   * The row is locked meanwhile, so concurrent updates of one template never lose writes.
   * The value returned by `mutate` is passed through. If `mutate` throws, nothing is written.
   * NotFoundError if there is no such template.
   */
  update<T>(id: string, mutate: (template: Template) => T | Promise<T>): Promise<T>;
  /** NotFoundError if there is no such template. */
  delete(id: string): Promise<void>;
}

/** A sent-email log entry without its HTML snapshot. */
export type SentEmailSummary = Omit<SentEmail, "html">;

export interface SentEmailRepository {
  add(entry: SentEmail): Promise<void>;
  /** Entries without html, newest first (later entry first on equal timestamps). */
  list(): Promise<SentEmailSummary[]>;
  /** The entry with its html, or NotFoundError. */
  get(id: string): Promise<SentEmail>;
}
