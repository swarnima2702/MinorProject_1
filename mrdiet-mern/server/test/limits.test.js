/** Login brute-force limit: per IP + email, so other accounts aren't affected. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

process.env.TEST_AUTH_RATE_LIMIT = "3";
const { api, setup, signup, teardown } = await import("./helpers.js");

before(setup);
after(teardown);

test("a password-guessing run is stopped, other people can still log in", async () => {
  await signup("victim@example.com"); // 1 attempt on the signup key, not the login key
  for (let i = 0; i < 3; i++) {
    await api().post("/api/auth/login").send({ email: "victim@example.com", password: `guess${i}` }).expect(401);
  }
  const blocked = await api().post("/api/auth/login").send({ email: "victim@example.com", password: "secret12" }).expect(429);
  assert.match(blocked.body.message, /Too many attempts/);

  await signup("someone@example.com");
  await api().post("/api/auth/login").send({ email: "someone@example.com", password: "secret12" }).expect(200);
});
