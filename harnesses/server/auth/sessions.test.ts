import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sessionId } from "../../../server/models/auth.ts";
import type { AuthIdentity } from "../../../server/models/auth.ts";
import { createSessionStore } from "../../../server/infrastructure/auth/sessions.ts";
import { createMemoryStore } from "../../../server/infrastructure/store/memory.ts";

const IDENTITY: AuthIdentity = { subject: "user-42", name: "User 42", email: "u42@example.test", via: "session" };

void describe("session store", () => {
  void it("creates, reads and destroys a session", async () => {
    const now = 1_000;
    const sessions = createSessionStore({ store: createMemoryStore(), ttlSeconds: 60, now: () => now });
    const sid = await sessions.create({ identity: IDENTITY, idToken: "id-token" });
    const record = await sessions.get(sid);
    assert.equal(record?.identity.subject, "user-42");
    assert.equal(record?.idToken, "id-token");
    assert.equal(await sessions.destroy(sid), true);
    assert.equal(await sessions.get(sid), undefined);
    assert.equal(await sessions.destroy(sid), false);
  });

  void it("expires after the TTL and refreshes last-seen within it", async () => {
    let now = 1_000;
    const sessions = createSessionStore({ store: createMemoryStore(), ttlSeconds: 60, now: () => now });
    const sid = await sessions.create({ identity: IDENTITY, idToken: "id-token" });
    now += 30;
    const refreshed = await sessions.get(sid);
    assert.equal(refreshed?.lastSeenAt, 1_030);
    now += 61;
    assert.equal(await sessions.get(sid), undefined);
  });

  void it("generates distinct opaque identifiers", async () => {
    const sessions = createSessionStore({ store: createMemoryStore(), ttlSeconds: 60 });
    const first = await sessions.create({ identity: IDENTITY, idToken: "a" });
    const second = await sessions.create({ identity: IDENTITY, idToken: "b" });
    assert.notEqual(first, second);
    assert.match(first, /^[0-9a-f]{64}$/);
    assert.ok(sessionId(first) === first);
  });
});
