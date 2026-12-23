import { z } from "zod";
import { loginBodySchema, registerBodySchema, userSchema } from "./modules/auth/auth.schemas.js";
import { SESSION_COOKIE } from "./modules/auth/session.js";
import {
  createElementBodySchema,
  updateElementBodySchema,
} from "./modules/elements/elements.schemas.js";
import {
  sendEmailBodySchema,
  sentEmailSchema,
  sentEmailSummarySchema,
} from "./modules/sent-emails/sent-emails.schemas.js";
import {
  TEMPLATE_ID_PATTERN,
  createTemplateBodySchema,
  templateSummarySchema,
  updateTemplateBodySchema,
} from "./modules/templates/templates.schemas.js";
import {
  addNodeBodySchema,
  saveTreeBodySchema,
  treeNodeSchema,
  updateNodeBodySchema,
} from "./modules/tree/tree.schemas.js";
import {
  addMemberBodySchema,
  createWorkspaceBodySchema,
  updateWorkspaceBodySchema,
  workspaceMemberSchema,
  workspaceSchema,
} from "./modules/workspaces/workspaces.schemas.js";

/**
 * OpenAPI 3.1 description of the REST API, built from the same zod schemas the routers validate
 * with, so the contract cannot drift from the code. Served at GET /openapi.json and committed as
 * openapi.json (`npm run openapi`); a test fails when the committed file is out of date.
 */

const elementSchema = z.object({ key: z.string(), title: z.string(), value: z.string() });

const generateResponseSchema = z.object({
  url: z
    .string()
    .describe("Absolute URL of the template's HTML (GET /generated/{templateId}.html)"),
});

const errorResponseSchema = z.object({
  error: z.object({
    code: z.string().describe("Machine-readable code, e.g. VALIDATION_ERROR, NOT_FOUND"),
    message: z.string(),
    details: z.unknown().optional().describe("Validation issues for VALIDATION_ERROR"),
    requestId: z.string().optional().describe("Same as the X-Request-Id response header"),
  }),
});

const healthSchema = z.object({ status: z.literal("ok") });

/** Named schemas; each becomes #/components/schemas/<name>. */
const components = {
  RegisterBody: registerBodySchema,
  LoginBody: loginBodySchema,
  User: userSchema,
  Workspace: workspaceSchema,
  CreateWorkspaceBody: createWorkspaceBodySchema,
  UpdateWorkspaceBody: updateWorkspaceBodySchema,
  WorkspaceMember: workspaceMemberSchema,
  AddMemberBody: addMemberBodySchema,
  TemplateSummary: templateSummarySchema,
  CreateTemplateBody: createTemplateBodySchema,
  UpdateTemplateBody: updateTemplateBodySchema,
  TreeNode: treeNodeSchema,
  Element: elementSchema,
  SaveTreeBody: saveTreeBodySchema,
  AddNodeBody: addNodeBodySchema,
  UpdateNodeBody: updateNodeBodySchema,
  CreateElementBody: createElementBodySchema,
  UpdateElementBody: updateElementBodySchema,
  GenerateResponse: generateResponseSchema,
  SendEmailBody: sendEmailBodySchema,
  SentEmailSummary: sentEmailSummarySchema,
  SentEmail: sentEmailSchema,
  ErrorResponse: errorResponseSchema,
  Health: healthSchema,
} satisfies Record<string, z.ZodType>;

type SchemaName = keyof typeof components;

const ref = (name: SchemaName) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: object) => ({ content: { "application/json": { schema } } });

const ERROR_TEXT = {
  400: "Invalid request (VALIDATION_ERROR, INVALID_JSON)",
  401: "Not signed in (UNAUTHORIZED)",
  403: "Not allowed (FORBIDDEN), or the page's origin is not (ORIGIN_NOT_ALLOWED)",
  404: "Not found (NOT_FOUND): the workspace, template, key or id in the path; also when the caller is not a member of the workspace",
  409: "Already exists (CONFLICT)",
  413: "Body too large (PAYLOAD_TOO_LARGE)",
  422: "Template tree is empty (TREE_EMPTY)",
  429: "Too many attempts (TOO_MANY_REQUESTS)",
} as const;

const errors = (...statuses: (keyof typeof ERROR_TEXT)[]) =>
  Object.fromEntries(
    statuses.map((status) => [
      String(status),
      { description: ERROR_TEXT[status], ...json(ref("ErrorResponse")) },
    ]),
  );

/** One response with its own explanation, where ERROR_TEXT is too general. */
const error = (status: keyof typeof ERROR_TEXT, description: string) => ({
  [String(status)]: { description, ...json(ref("ErrorResponse")) },
});

/** Overrides the document's default: no session needed. */
const PUBLIC = { security: [] };

const body = (name: SchemaName) => ({ required: true, ...json(ref(name)) });
const noContent = { "204": { description: "Done" } };

const pathParam = (name: string, description: string, schema: object) => ({
  name,
  in: "path",
  required: true,
  description,
  schema: { type: "string", ...schema },
});

const keyParam = (what: string) => pathParam("key", `${what} key, URL-encoded`, { minLength: 1 });
const idParam = (what: string) => pathParam("id", `${what} id`, { minLength: 1 });
const templateIdParam = pathParam("templateId", "Template id", {
  pattern: TEMPLATE_ID_PATTERN.source,
});
const uuidParam = (name: string, description: string) =>
  pathParam(name, description, { format: "uuid" });
const workspaceIdParam = uuidParam("workspaceId", "Workspace id");
const arrayOf = (name: SchemaName) => ({ type: "array", items: ref(name) });

function componentSchemas(): Record<string, unknown> {
  const registry = z.registry<{ id: string }>();
  for (const [id, schema] of Object.entries(components)) registry.add(schema, { id });

  const { schemas } = z.toJSONSchema(registry, {
    // Request bodies are the main use; fields with defaults (value: "") are optional on input.
    io: "input",
    uri: (id) => `#/components/schemas/${id}`,
  });

  // OpenAPI component schemas do not carry their own $schema / $id.
  return Object.fromEntries(
    Object.entries(schemas).map(([id, schema]) => {
      const rest: Record<string, unknown> = { ...schema };
      delete rest.$schema;
      delete rest.$id;
      return [id, rest];
    }),
  );
}

export function buildOpenApiDocument() {
  return {
    openapi: "3.1.0",
    info: {
      title: "Email template editor API",
      version: "4.0.0",
      description:
        "Stores email templates (each with its own tree and library of reusable elements), renders a tree into one HTML email and keeps a log of sent emails. Templates and sent emails belong to a workspace and only its members have access. Sign in with POST /auth/login; the session is an HttpOnly cookie. Errors always have the ErrorResponse shape.",
    },
    servers: [{ url: "http://localhost:9000", description: "Local development" }],
    security: [{ session: [] }],
    paths: {
      "/health": {
        get: {
          ...PUBLIC,
          summary: "Liveness check",
          responses: { "200": { description: "Up", ...json(ref("Health")) } },
        },
      },
      "/openapi.json": {
        get: {
          ...PUBLIC,
          summary: "This document",
          responses: { "200": { description: "OpenAPI 3.1 document" } },
        },
      },
      "/auth/register": {
        post: {
          ...PUBLIC,
          summary: "Create an account and sign in (sets the session cookie)",
          requestBody: body("RegisterBody"),
          responses: {
            "201": { description: "The new user", ...json(ref("User")) },
            ...errors(400),
            ...error(403, "Registration is turned off (REGISTRATION_DISABLED)"),
            ...error(409, "The email already has an account (CONFLICT)"),
            ...errors(429),
          },
        },
      },
      "/auth/login": {
        post: {
          ...PUBLIC,
          summary: "Sign in (sets the session cookie)",
          requestBody: body("LoginBody"),
          responses: {
            "200": { description: "The signed-in user", ...json(ref("User")) },
            ...errors(400),
            ...error(401, "Wrong email or password (INVALID_CREDENTIALS)"),
            ...errors(403, 429),
          },
        },
      },
      "/auth/logout": {
        post: {
          ...PUBLIC,
          summary: "Sign out: ends the session and clears the cookie",
          responses: { ...noContent, ...errors(403) },
        },
      },
      "/auth/me": {
        get: {
          summary: "The signed-in user",
          responses: {
            "200": { description: "The signed-in user", ...json(ref("User")) },
            ...errors(401),
          },
        },
      },
      "/workspaces": {
        get: {
          summary: "List the caller's workspaces with their role in each",
          responses: {
            "200": { description: "Workspaces", ...json(arrayOf("Workspace")) },
            ...errors(401),
          },
        },
        post: {
          summary: "Create a workspace; the caller becomes its admin",
          requestBody: body("CreateWorkspaceBody"),
          responses: {
            "201": { description: "The new workspace", ...json(ref("Workspace")) },
            ...errors(400, 401, 403),
          },
        },
      },
      "/workspaces/{workspaceId}": {
        parameters: [workspaceIdParam],
        patch: {
          summary: "Rename a workspace (admin)",
          requestBody: body("UpdateWorkspaceBody"),
          responses: { ...noContent, ...errors(400, 401, 403, 404) },
        },
        delete: {
          summary: "Delete a workspace with its templates and sent emails (admin)",
          responses: { ...noContent, ...errors(400, 401, 403, 404) },
        },
      },
      "/workspaces/{workspaceId}/members": {
        parameters: [workspaceIdParam],
        get: {
          summary: "List the members, the admin first",
          responses: {
            "200": { description: "Members", ...json(arrayOf("WorkspaceMember")) },
            ...errors(400, 401, 404),
          },
        },
        post: {
          summary: "Add a registered user as a member (admin)",
          requestBody: body("AddMemberBody"),
          responses: {
            "201": { description: "The new member", ...json(ref("WorkspaceMember")) },
            ...errors(400, 401, 403),
            ...error(404, "No such workspace (NOT_FOUND), or no such account (USER_NOT_FOUND)"),
            ...error(409, "Already a member (CONFLICT)"),
            ...errors(429),
          },
        },
      },
      "/workspaces/{workspaceId}/members/{userId}": {
        parameters: [workspaceIdParam, uuidParam("userId", "User id of the member")],
        delete: {
          summary: "Remove a member (admin), or leave the workspace (the member themselves)",
          responses: {
            ...noContent,
            ...errors(400, 401, 403, 404),
            ...error(409, "The admin cannot be removed (LAST_ADMIN)"),
          },
        },
      },
      "/workspaces/{workspaceId}/templates": {
        parameters: [workspaceIdParam],
        get: {
          summary: "List templates, most recently changed first",
          responses: {
            "200": { description: "Template summaries", ...json(arrayOf("TemplateSummary")) },
            ...errors(400, 401, 404),
          },
        },
        post: {
          summary: "Create an empty template",
          requestBody: body("CreateTemplateBody"),
          responses: {
            "201": { description: "The new template", ...json(ref("TemplateSummary")) },
            ...errors(400, 401, 403, 404, 413),
          },
        },
      },
      "/templates/{templateId}": {
        parameters: [templateIdParam],
        get: {
          summary: "Get a template's name and timestamps",
          responses: {
            "200": { description: "Template summary", ...json(ref("TemplateSummary")) },
            ...errors(400, 401, 404),
          },
        },
        patch: {
          summary: "Rename a template",
          requestBody: body("UpdateTemplateBody"),
          responses: { ...noContent, ...errors(400, 401, 403, 404) },
        },
        delete: {
          summary: "Delete a template (sent-email log entries are kept)",
          responses: { ...noContent, ...errors(400, 401, 403, 404) },
        },
      },
      "/templates/{templateId}/tree": {
        parameters: [templateIdParam],
        get: {
          summary: "Get the template's whole tree",
          responses: {
            "200": { description: "Root nodes", ...json(arrayOf("TreeNode")) },
            ...errors(400, 401, 404),
          },
        },
        put: {
          summary: "Replace the template's whole tree",
          requestBody: body("SaveTreeBody"),
          responses: { ...noContent, ...errors(400, 401, 403, 404, 409, 413) },
        },
      },
      "/templates/{templateId}/tree/nodes": {
        parameters: [templateIdParam],
        post: {
          summary: "Add a node under a parent",
          requestBody: body("AddNodeBody"),
          responses: {
            "201": { description: "The added node", ...json(ref("TreeNode")) },
            ...errors(400, 401, 403, 404, 409, 413),
          },
        },
      },
      "/templates/{templateId}/tree/nodes/{key}": {
        parameters: [templateIdParam, keyParam("Tree node")],
        patch: {
          summary: "Change a node's title and/or value",
          requestBody: body("UpdateNodeBody"),
          responses: { ...noContent, ...errors(400, 401, 403, 404) },
        },
        delete: {
          summary: "Delete a node and its children",
          responses: { ...noContent, ...errors(400, 401, 403, 404) },
        },
      },
      "/templates/{templateId}/elements": {
        parameters: [templateIdParam],
        get: {
          summary: "List the template's library elements",
          responses: {
            "200": { description: "All elements", ...json(arrayOf("Element")) },
            ...errors(400, 401, 404),
          },
        },
        post: {
          summary: "Add a library element",
          requestBody: body("CreateElementBody"),
          responses: {
            "201": { description: "The added element", ...json(ref("Element")) },
            ...errors(400, 401, 403, 404, 409, 413),
          },
        },
      },
      "/templates/{templateId}/elements/{key}": {
        parameters: [templateIdParam, keyParam("Element")],
        patch: {
          summary: "Change an element's title and/or value",
          requestBody: body("UpdateElementBody"),
          responses: { ...noContent, ...errors(400, 401, 403, 404) },
        },
        delete: {
          summary: "Delete an element",
          responses: { ...noContent, ...errors(400, 401, 403, 404) },
        },
      },
      "/templates/{templateId}/generate": {
        parameters: [templateIdParam],
        post: {
          summary: "Check that the tree renders and return the URL of its HTML",
          responses: {
            "200": { description: "Link to the HTML", ...json(ref("GenerateResponse")) },
            ...errors(400, 401, 403, 404, 422),
          },
        },
      },
      "/generated/{templateId}.html": {
        parameters: [templateIdParam],
        get: {
          ...PUBLIC,
          summary:
            "The template rendered to HTML (its current tree, rendered on every request). Anyone with the link can open it",
          responses: {
            "200": {
              description: "The email as an HTML document",
              content: { "text/html": { schema: { type: "string" } } },
            },
            ...errors(400, 404, 422),
          },
        },
      },
      "/templates/{templateId}/send": {
        parameters: [templateIdParam],
        post: {
          summary: "Render the template and log it as sent (no email is delivered yet)",
          requestBody: body("SendEmailBody"),
          responses: {
            "201": { description: "The log entry", ...json(ref("SentEmailSummary")) },
            ...errors(400, 401, 403, 404, 413, 422),
          },
        },
      },
      "/workspaces/{workspaceId}/sent-emails": {
        parameters: [workspaceIdParam],
        get: {
          summary: "List logged sends, newest first",
          responses: {
            "200": {
              description: "Log entries without HTML",
              ...json(arrayOf("SentEmailSummary")),
            },
            ...errors(400, 401, 404),
          },
        },
      },
      "/sent-emails/{id}": {
        parameters: [idParam("Sent email")],
        get: {
          summary: "Get a logged send with its HTML snapshot",
          responses: {
            "200": { description: "The log entry", ...json(ref("SentEmail")) },
            ...errors(400, 401, 404),
          },
        },
      },
    },
    components: {
      schemas: componentSchemas(),
      securitySchemes: { session: { type: "apiKey", in: "cookie", name: SESSION_COOKIE } },
    },
  };
}
