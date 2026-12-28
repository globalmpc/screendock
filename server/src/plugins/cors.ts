import type { FastifyInstance } from "fastify";
import fastifyCors from "@fastify/cors";
import fp from "fastify-plugin";
import { env } from "../config/env.js";

async function corsPlugin(fastify: FastifyInstance): Promise<void> {
  await fastify.register(fastifyCors, {
    origin: env.NODE_ENV === "development"
      ? [env.CLIENT_URL, "http://localhost:3000"]
      : [env.CLIENT_URL],
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Requested-With",
      "Accept",
      "Origin",
      // Share pass for PASSWORD videos (see lib/streamUrl.ts)
      "X-Share-Pass",
      // The password a viewer types for a PASSWORD video
      "X-Share-Password",
    ],
    exposedHeaders: ["Content-Range", "X-Content-Range"],
    credentials: true,
    maxAge: 86400,
  });
}

export default fp(corsPlugin, {
  name: "cors",
});
