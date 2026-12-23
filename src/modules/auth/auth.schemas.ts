import { z } from "zod";

/** Lowercased, so one address cannot have two accounts that differ only in case. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .meta({ format: "email" })
  .pipe(z.email("Invalid email address").max(254));

export const newPasswordSchema = z
  .string()
  .min(8, "Password must have at least 8 characters")
  .max(128, "Password must have at most 128 characters");

export const registerBodySchema = z.object({
  email: emailSchema,
  name: z.string().trim().min(1, "name must not be empty").max(100),
  password: newPasswordSchema,
});

export const loginBodySchema = z.object({
  email: emailSchema,
  // No length rule beyond the maximum: a short password is simply a wrong one.
  password: z.string().min(1, "password must not be empty").max(128),
});

export const userSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
});

export type RegisterBody = z.infer<typeof registerBodySchema>;
export type LoginBody = z.infer<typeof loginBodySchema>;
export type PublicUser = z.infer<typeof userSchema>;
