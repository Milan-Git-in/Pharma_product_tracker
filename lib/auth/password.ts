import { argon2id, hash, verify, type HashOptions } from "argon2";

const ARGON2ID_OPTIONS: HashOptions = {
  type: argon2id,
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 1,
  hashLength: 32,
};

export async function hashPasswordArgon2id(password: string): Promise<string> {
  return hash(password, ARGON2ID_OPTIONS);
}

export async function verifyPasswordArgon2id(password: string, encodedHash: string): Promise<boolean> {
  if (!encodedHash.startsWith("$argon2id$")) {
    return false;
  }
  return verify(encodedHash, password);
}
