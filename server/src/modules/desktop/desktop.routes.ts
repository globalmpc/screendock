import type { FastifyError, FastifyInstance } from "fastify";
import {
  authorizeCallbackHandler,
  authorizeHandler,
  createVideoHandler,
  desktopError,
  exchangeOpenCodeHandler,
  mintOpenCodeHandler,
  revokeHandler,
  tokenHandler,
  uploadVideoFileHandler,
  videoStatusHandler,
  type AuthorizeQuery,
  type CallbackQuery,
  type OpenCodeBody,
  type OpenCodeExchangeBody,
  type RevokeBody,
  type TokenBody,
} from "./desktop.controller.js";

const CREATE_VIDEO_URL = "/api/desktop/videos";
const UPLOAD_URL = "/api/desktop/videos/:id/file";
const OPEN_EXCHANGE_URL = "/api/desktop/open-codes/exchange";

// Desktop namespace (contract §2.2). Encapsulated, so the envelope error
// handler below applies to these routes only.
export default async function desktopRoutes(
  fastify: FastifyInstance
): Promise<void> {
  fastify.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode ?? 500;
    // Unparseable or wrong-type create bodies fail before the handler runs
    if (status >= 400 && status < 500 && request.routeOptions.url === CREATE_VIDEO_URL) {
      return desktopError(reply, 400, "VALIDATION_FAILED", "Invalid video details");
    }
    // An unparseable exchange body is just another bad code
    if (status >= 400 && status < 500 && request.routeOptions.url === OPEN_EXCHANGE_URL) {
      return desktopError(reply, 400, "OPEN_CODE_INVALID", "This link expired or was already used");
    }
    // Fastify's own refusals on the upload route (413 only if a limit is hit)
    if (request.routeOptions.url === UPLOAD_URL) {
      if (status === 415) {
        return desktopError(reply, 415, "UNSUPPORTED_MEDIA", "Only video/mp4 is accepted");
      }
      if (status === 413) {
        return desktopError(reply, 413, "FILE_TOO_LARGE", "Video is too large");
      }
    }
    if (status >= 400 && status < 500) {
      return desktopError(reply, status, "INVALID_REQUEST", "Invalid request");
    }
    request.log.error({ errName: error.name }, "Desktop route failed");
    return desktopError(reply, 500, "SERVER_ERROR", "Internal server error");
  });

  fastify.get<{ Querystring: AuthorizeQuery }>(
    "/api/desktop/authorize",
    authorizeHandler
  );

  fastify.get<{ Querystring: CallbackQuery }>(
    "/api/desktop/authorize/callback",
    authorizeCallbackHandler
  );

  fastify.post<{ Body: TokenBody }>("/api/desktop/token", tokenHandler);

  fastify.post<{ Body: RevokeBody }>("/api/desktop/revoke", revokeHandler);

  // onRequest, so a caller without a valid token gets 401 before its body
  // is parsed
  fastify.post(
    CREATE_VIDEO_URL,
    { onRequest: [fastify.authenticateDesktop] },
    createVideoHandler
  );

  fastify.post<{ Body: OpenCodeBody | undefined }>(
    "/api/desktop/open-codes",
    { onRequest: [fastify.authenticateDesktop] },
    mintOpenCodeHandler
  );

  fastify.post<{ Body: OpenCodeExchangeBody | undefined }>(
    OPEN_EXCHANGE_URL,
    exchangeOpenCodeHandler
  );

  fastify.get<{ Params: { id: string } }>(
    "/api/desktop/videos/:id/status",
    { onRequest: [fastify.authenticateDesktop] },
    videoStatusHandler
  );

  // Own scope: the upload takes any content type as a raw stream (the handler
  // checks for video/mp4 in contract order), and the other routes' parsers
  // and 10 MB body limit stay as they are
  await fastify.register(async (upload) => {
    upload.removeAllContentTypeParsers();
    // A custom parser is not subject to bodyLimit: nothing is buffered
    upload.addContentTypeParser("*", (_request, payload, done) => done(null, payload));
    // A refusal leaves a multi-GB body unread: don't keep the connection open
    // to drain it, whichever hook or handler refused
    upload.addHook("onSend", async (request, reply, payload) => {
      if (!request.raw.complete) reply.header("Connection", "close");
      return payload;
    });
    upload.put<{ Params: { id: string } }>(
      UPLOAD_URL,
      { onRequest: [upload.authenticateDesktop] },
      uploadVideoFileHandler
    );
  });
}
