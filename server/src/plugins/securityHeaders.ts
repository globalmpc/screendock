import type { FastifyInstance } from "fastify";
import fp from "fastify-plugin";

// The API only sends JSON, media and one plain error page: nothing it serves
// should ever run as a page, be framed, or be guessed into another type
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

async function securityHeadersPlugin(fastify: FastifyInstance): Promise<void> {
  fastify.addHook("onSend", async (_request, reply, payload) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      if (!reply.hasHeader(name)) reply.header(name, value);
    }
    return payload;
  });
}

export default fp(securityHeadersPlugin, { name: "security-headers" });
