import type { FastifyReply } from "fastify";
import type { ZodSchema } from "zod";

export function validate<T>(
  schema: ZodSchema<T>,
  data: unknown,
  reply: FastifyReply
): T | null {
  const result = schema.safeParse(data);
  if (!result.success) {
    reply.status(400).send({
      success: false,
      data: null,
      error: result.error.errors.map((issue) => issue.message).join(", "),
    });
    return null;
  }
  return result.data;
}
