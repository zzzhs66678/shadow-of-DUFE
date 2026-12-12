import { Algorithm, hash, verify } from "@node-rs/argon2";
import { createWorkQueue } from "./work-queue.mjs";

const ARGON2ID_OPTIONS = Object.freeze({
  algorithm: Algorithm.Argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
});

export function createPasswordService() {
  const run = createWorkQueue({ concurrency: 2, maxWaiting: 48, maxWaitMs: 3_000 });
  function busy() {
    const error = new Error("Password service busy");
    error.code = "AUTH_PASSWORD_BUSY";
    throw error;
  }
  return {
    hash(password) {
      return run(() => hash(password, ARGON2ID_OPTIONS), busy);
    },
    verify(passwordHash, password) {
      return run(() => verify(passwordHash, password), busy);
    },
  };
}
