export function bearerToken(request: {
  headers: { authorization?: string };
}): string | undefined {
  return request.headers.authorization?.replace("Bearer ", "");
}

export function serverBaseUrl(): string {
  return (
    process.env.SERVER_URL ||
    process.env.API_URL ||
    `http://localhost:${process.env.SERVER_PORT || 4000}`
  );
}
