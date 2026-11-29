/**
 * Gravitas Deterministic Verification Suite for ChallanOS
 * Verifies Utils.escapeHTML, StorageManager localStorage schema resilience,
 * quota error handling, monotonic IDs, and state-transition invariants.
 */
const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

function createContext(storageImpl) {
  const ctx = {
    console,
    Date,
    Math,
    JSON,
    window: { matchMedia: () => ({ matches: false }) },
    setTimeout,
    clearTimeout,
    document: {
      querySelectorAll: () => [],
      getElementById: () => null,
      body: { appendChild: () => {} },
      createElement: () => ({ className: "", id: "", setAttribute: () => {}, appendChild: () => {}, style: {}, remove: () => {}, classList: { add: () => {}, remove: () => {} }, querySelector: () => ({ addEventListener: () => {} }) })
    },
    localStorage: storageImpl
  };
  vm.createContext(ctx);
  for (const file of ["js/data.js", "js/utils.js", "js/storage.js"]) {
    const code = fs.readFileSync(file, "utf8");
    vm.runInContext(code + "\n;globalThis.__exports = { Utils: typeof Utils !== 'undefined' ? Utils : undefined, StorageManager: typeof StorageManager !== 'undefined' ? StorageManager : undefined };", ctx, { filename: file });
  }
  return ctx;
}

function makeMockStorage(initial = {}) {
  const store = { ...initial };
  return {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    _store: store
  };
}

// 1. XSS escaping check
{
  const ctx = createContext(makeMockStorage());
  const { Utils } = ctx.__exports;
  const escaped = Utils.escapeHTML(`<script>alert("x" & 'y')</script>`);
  assert.strictEqual(escaped, "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;");
}

// 2. Corrupted / partial localStorage schema recovery
for (const badValue of ["{not-json", "null", "[]", JSON.stringify({ challans: "bad" })]) {
  const ctx = createContext(makeMockStorage({ challanos_app_state_v1: badValue }));
  const { StorageManager } = ctx.__exports;
  StorageManager.init();
  assert(Array.isArray(StorageManager.data.challans) && StorageManager.data.challans.length > 0, `Expected re-seeded challans for input: ${badValue}`);
  assert(Array.isArray(StorageManager.data.vehicles) && StorageManager.data.vehicles.length > 0, `Expected re-seeded vehicles for input: ${badValue}`);
}

// 3. QuotaExceededError handling in persist()
{
  const storage = makeMockStorage();
  const ctx = createContext(storage);
  const { StorageManager } = ctx.__exports;
  StorageManager.init();
  storage.setItem = () => { throw new Error("QuotaExceededError"); };
  const ok = StorageManager.persist();
  assert.strictEqual(ok, false, "persist() should return false on storage write error");
}

// 4. Duplicate payment guard & monotonic IDs
{
  const ctx = createContext(makeMockStorage());
  const { StorageManager } = ctx.__exports;
  StorageManager.init();

  const id1 = StorageManager.nextId("pmt");
  const id2 = StorageManager.nextId("pmt");
  assert.notStrictEqual(id1, id2, "nextId must not collide in the same millisecond");

  const target = StorageManager.data.challans.find(c => c.status === "assigned" || c.status === "unassigned");
  assert(target, "Need an unpaid, non-disputed, non-court challan");
  const veh = StorageManager.getVehicleById(target.vehicleId);
  const openBefore = veh ? veh.openChallans : 0;

  const first = StorageManager.recordPayment(target.id, { outcome: "SUCCESS", method: "UPI" });
  assert.strictEqual(first.success, true);
  assert.strictEqual(target.status, "paid");

  const second = StorageManager.recordPayment(target.id, { outcome: "SUCCESS", method: "UPI" });
  assert.strictEqual(second.success, false);
  assert.strictEqual(second.alreadyPaid, true);
  if (veh) {
    assert.strictEqual(veh.openChallans, Math.max(0, openBefore - 1), "Vehicle openChallans must not double-decrement");
  }
}

// 5. Disputed and court challans must block direct payment
{
  const ctx = createContext(makeMockStorage());
  const { StorageManager } = ctx.__exports;
  StorageManager.init();

  const openChallan = StorageManager.data.challans.find(c => c.status === "assigned");
  assert(openChallan, "Need an assigned challan");
  StorageManager.raiseDispute(openChallan.id, { reason: "Calibration dispute" });
  const disputedPay = StorageManager.recordPayment(openChallan.id, { outcome: "SUCCESS" });
  assert.strictEqual(disputedPay.success, false);
  assert.strictEqual(disputedPay.isDisputed, true);

  const courtChallan = StorageManager.data.challans.find(c => c.status === "court");
  if (courtChallan && StorageManager.isPaymentLockedByCourt(courtChallan).locked) {
    const courtPay = StorageManager.recordPayment(courtChallan.id, { outcome: "SUCCESS" });
    assert.strictEqual(courtPay.success, false);
    assert.strictEqual(courtPay.isCourtLocked, true);
  }
}

console.log("VERDICT: PASS — All 5 Gravitas invariant suites passed.");
