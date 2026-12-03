import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

export type EncryptedSecret = {
  version: 1;
  iv: string;
  tag: string;
  ciphertext: string;
};

function encryptionKey(hmacKey: Buffer): Buffer {
  return createHmac("sha256", hmacKey)
    .update("pharma-product-tracker:idempotency-response-encryption:v1", "utf8")
    .digest();
}

export function encryptIdempotentSecret(secret: string, hmacKey: Buffer): EncryptedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(hmacKey), iv);
  cipher.setAAD(Buffer.from("idempotency-response:v1", "utf8"));
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return {
    version: 1,
    iv: iv.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
  };
}

export function decryptIdempotentSecret(envelope: EncryptedSecret, hmacKey: Buffer): string {
  if (envelope.version !== 1) {
    throw new Error("Unsupported encrypted idempotency response version.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(hmacKey),
    Buffer.from(envelope.iv, "base64url"),
  );
  decipher.setAAD(Buffer.from("idempotency-response:v1", "utf8"));
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
