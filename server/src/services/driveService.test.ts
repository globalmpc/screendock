import "../test/setupEnv.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyPermissionPlan,
  buildCompanyDomainPermissions,
  planPermissionChanges,
  shareFileWithCompanyDomains,
  shareWithCompanyOrWarn,
  type DomainPermission,
} from "./driveService.js";

test("domain permissions: one hidden reader grant per domain, never anyone", () => {
  const perms = buildCompanyDomainPermissions(["example.com", " B.io ", "example.com"]);
  assert.deepEqual(perms, [
    { role: "reader", type: "domain", domain: "example.com", allowFileDiscovery: false },
    { role: "reader", type: "domain", domain: "b.io", allowFileDiscovery: false },
  ]);
  for (const p of perms) assert.notEqual(p.type as string, "anyone");
  assert.deepEqual(buildCompanyDomainPermissions([]), []);
});

test("plan: link-open file gets the domain grant and loses the anyone grant", () => {
  const plan = planPermissionChanges(
    [
      { id: "owner-perm", type: "user", role: "owner" },
      { id: "anyoneWithLink", type: "anyone", role: "reader" },
    ],
    ["example.com"]
  );
  assert.deepEqual(plan, {
    add: [{ role: "reader", type: "domain", domain: "example.com", allowFileDiscovery: false }],
    remove: ["anyoneWithLink"],
    needsAttention: [],
  });
});

test("plan: already company-only (hidden reader grant) needs nothing", () => {
  const plan = planPermissionChanges(
    [
      { id: "o", type: "user", role: "owner" },
      {
        id: "d",
        type: "domain",
        role: "reader",
        domain: "EXAMPLE.com",
        allowFileDiscovery: false,
      },
    ],
    ["example.com"]
  );
  assert.deepEqual(plan, { add: [], remove: [], needsAttention: [] });
});

test("plan: adds only the missing domains, keeps unrelated grants", () => {
  const plan = planPermissionChanges(
    [
      { id: "d", type: "domain", role: "reader", domain: "example.com", allowFileDiscovery: false },
      { id: "u", type: "user", role: "reader" },
      { id: "x", type: "domain", role: "reader", domain: "partner.com", allowFileDiscovery: false },
    ],
    ["example.com", "b.io"]
  );
  assert.deepEqual(plan.add.map((p) => p.domain), ["b.io"]);
  assert.deepEqual(plan.remove, []);
  // The non-company domain grant is kept but reported
  assert.equal(plan.needsAttention.length, 1);
  assert.match(plan.needsAttention[0]!, /partner\.com/);
  for (const p of plan.add) assert.notEqual(p.type as string, "anyone");
});

test("plan: a writer, discoverable or unknown-discovery domain grant is replaced", () => {
  for (const wrong of [
    { role: "writer", allowFileDiscovery: false },
    { role: "commenter", allowFileDiscovery: false },
    { role: "reader", allowFileDiscovery: true },
    { role: "reader", allowFileDiscovery: null },
    { role: "reader" },
  ]) {
    const plan = planPermissionChanges(
      [{ id: "d", type: "domain", domain: "example.com", ...wrong }],
      ["example.com"]
    );
    assert.deepEqual(
      plan,
      {
        add: [{ role: "reader", type: "domain", domain: "example.com", allowFileDiscovery: false }],
        remove: ["d"],
        needsAttention: [],
      },
      JSON.stringify(wrong)
    );
  }
});

test("plan: one correct grant for a domain wins over a wrong duplicate", () => {
  const plan = planPermissionChanges(
    [
      { id: "ok", type: "domain", role: "reader", domain: "example.com", allowFileDiscovery: false },
      { id: "bad", type: "domain", role: "writer", domain: "example.com", allowFileDiscovery: true },
      { id: "any", type: "anyone", role: "reader" },
    ],
    ["example.com"]
  );
  assert.deepEqual(plan, { add: [], remove: ["any", "bad"], needsAttention: [] });
});

test("share: each domain is tried; failures are aggregated into one error", async () => {
  const tried: string[] = [];
  const create = async (_fileId: string, p: DomainPermission) => {
    tried.push(p.domain);
    assert.notEqual(p.type as string, "anyone");
    if (p.domain !== "b.io") throw new Error(`denied ${p.domain}`);
  };
  await assert.rejects(
    shareFileWithCompanyDomains("t", null, "file-1", ["example.com", "b.io", "c.io"], create),
    (err: Error) => {
      assert.match(err.message, /2 domain\(s\)/);
      assert.match(err.message, /example\.com: denied example\.com/);
      assert.match(err.message, /c\.io: denied c\.io/);
      assert.doesNotMatch(err.message, /b\.io:/);
      return true;
    }
  );
  assert.deepEqual(tried, ["example.com", "b.io", "c.io"]);

  // All succeed → resolves
  await shareFileWithCompanyDomains("t", null, "file-1", ["example.com"], async () => {});
});

test("shareWithCompanyOrWarn: a failure is logged with every failed domain, never an anyone grant", async () => {
  const created: DomainPermission[] = [];
  const warnings: unknown[][] = [];
  await shareWithCompanyOrWarn(
    "t",
    null,
    "file-1",
    (accessToken, refreshToken, fileId) =>
      shareFileWithCompanyDomains(
        accessToken,
        refreshToken,
        fileId,
        ["example.com", "b.io"],
        async (_id, p) => {
          created.push(p);
          throw new Error("quota");
        }
      ),
    (...args) => warnings.push(args)
  );
  assert.equal(warnings.length, 1);
  const text = warnings[0]!.map(String).join(" ");
  assert.match(text, /file-1/);
  assert.match(text, /example\.com: quota/);
  assert.match(text, /b\.io: quota/);
  assert.ok(created.every((p) => p.type === "domain"));
  assert.ok(!created.some((p) => (p.type as string) === "anyone"));
});

test("plan: non-company domain, user and group grants are never deleted; foreign domains are reported", () => {
  const plan = planPermissionChanges(
    [
      { id: "owner", type: "user", role: "owner" },
      { id: "u", type: "user", role: "writer" },
      { id: "g", type: "group", role: "reader" },
      { id: "p1", type: "domain", role: "writer", domain: "partner.com", allowFileDiscovery: true },
      { id: "p2", type: "domain", role: "reader", domain: "Other.io", allowFileDiscovery: false },
      { id: "any", type: "anyone", role: "reader" },
    ],
    ["example.com"]
  );
  assert.deepEqual(plan.remove, ["any"]);
  assert.deepEqual(plan.add.map((p) => p.domain), ["example.com"]);
  assert.equal(plan.needsAttention.length, 2);
  assert.match(plan.needsAttention[0]!, /partner\.com.*writer.*p1/);
  assert.match(plan.needsAttention[1]!, /Other\.io.*p2/);
  assert.ok(!plan.needsAttention.some((n) => /\b(u|g|owner)\)/.test(n)));
});

test("plan: inherited grants are not deleted (nor their domain re-added) but reported", () => {
  const inherited = { permissionDetails: [{ inherited: true }] };
  const plan = planPermissionChanges(
    [
      { id: "any-inh", type: "anyone", role: "reader", ...inherited },
      { id: "dom-inh", type: "domain", role: "writer", domain: "example.com", allowFileDiscovery: true, ...inherited },
      // Direct grants (inherited false / mixed-but-direct) are handled as usual
      { id: "any-direct", type: "anyone", role: "reader", permissionDetails: [{ inherited: false }] },
      { id: "b-wrong", type: "domain", role: "reader", domain: "b.io", allowFileDiscovery: true },
    ],
    ["example.com", "b.io"]
  );
  assert.deepEqual(plan.remove, ["any-direct", "b-wrong"]);
  assert.deepEqual(plan.add.map((p) => p.domain), ["b.io"]);
  assert.equal(plan.needsAttention.length, 2);
  assert.match(plan.needsAttention[0]!, /inherited anyone.*any-inh/);
  assert.match(plan.needsAttention[1]!, /inherited domain example\.com.*dom-inh/);
});

test("apply: each delete and create is attempted; failures are returned, order kept", async () => {
  const calls: string[] = [];
  const failing = {
    remove: async (_fileId: string, id: string) => {
      calls.push(`delete ${id}`);
      if (id === "bad-1") throw new Error("forbidden");
    },
    create: async (_fileId: string, p: DomainPermission) => {
      calls.push(`create ${p.domain}`);
      assert.notEqual(p.type as string, "anyone");
      if (p.domain === "example.com") throw new Error("quota");
    },
  };
  const failures = await applyPermissionPlan(
    "t",
    null,
    "file-1",
    {
      remove: ["bad-1", "bad-2"],
      add: buildCompanyDomainPermissions(["example.com", "b.io"]),
      needsAttention: [],
    },
    failing
  );
  // Every delete runs before any create, and nothing stops early
  assert.deepEqual(calls, ["delete bad-1", "delete bad-2", "create example.com", "create b.io"]);
  assert.deepEqual(failures, ["delete bad-1: forbidden", "add domain example.com: quota"]);

  const ok = await applyPermissionPlan(
    "t",
    null,
    "file-1",
    { remove: ["x"], add: buildCompanyDomainPermissions(["example.com"]), needsAttention: [] },
    { remove: async () => {}, create: async () => {} }
  );
  assert.deepEqual(ok, []);
});
