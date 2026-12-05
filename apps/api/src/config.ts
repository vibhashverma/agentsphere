if (process.env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || !process.env.SECRET_ENC_KEY)) throw new Error('JWT_SECRET and SECRET_ENC_KEY are required in production');
export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://agent:agent@localhost:54330/agentsphere',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-change-me-dev-only-change-me',
  // 32-byte key, hex. Dev default is NOT a secret; production must override via env.
  secretKeyHex: process.env.SECRET_ENC_KEY ?? '0'.repeat(64),
  gatewayUrl: process.env.GATEWAY_URL ?? '',
  docServiceUrl: process.env.DOCSERVICE_URL ?? '',
  allowRegistration: process.env.ALLOW_REGISTRATION !== 'false',
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES ?? 2_000_000),
};
