export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://agent:agent@localhost:54330/agentsphere',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-change-me-dev-only-change-me',
  // 32-byte key, hex. Dev default is NOT a secret; production must override via env.
  secretKeyHex: process.env.SECRET_ENC_KEY ?? '0'.repeat(64),
  gatewayUrl: process.env.GATEWAY_URL ?? '',
  docServiceUrl: process.env.DOCSERVICE_URL ?? '',
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES ?? 2_000_000),
};
