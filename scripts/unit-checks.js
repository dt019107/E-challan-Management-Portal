/**
 * Gravitas Unit-Check Suite: Validators & StorageManager State Transitions
 * Covers: Validators (plates, BH-series, challan numbers, phones) and
 * StorageManager lifecycle transitions (assign, split, court stay, pay).
 */
const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

function createContext() {
  const store = {};
  const ctx = {
    console,
    Date,
    Math,
    JSON,
    setTimeout,
    clearTimeout,
    window: { matchMedia: () => ({ matches: false }) },
    document: {
      querySelectorAll: () => [],
      getElementById: () => null,
      body: { appendChild: () => {} },
      createElement: () => ({
        className: "",
        id: "",
        setAttribute: () => {},
        appendChild: () => {},
        style: {},
        remove: () => {},
        classList: { add: () => {}, remove: () => {} },
        querySelector: () => ({ addEventListener: () => {} })
      })
    },
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; }
    }
  };
  vm.createContext(ctx);
  for (const file of ["js/data.js", "js/utils.js", "js/validators.js", "js/storage.js"]) {
    const code = fs.readFileSync(file, "utf8");
    vm.runInContext(
      code +
        "\n;globalThis.__exports = { Validators: typeof Validators !== 'undefined' ? Validators : undefined, StorageManager: typeof StorageManager !== 'undefined' ? StorageManager : undefined };",
      ctx,
      { filename: file }
    );
  }
  return ctx.__exports;
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

// --- 1. Validators Unit Checks ---
test("Validators.validateVehiclePlate accepts standard state and BH-series plates", () => {
  const { Validators } = createContext();
  const dl = Validators.validateVehiclePlate("dl 01 ab 1234");
  assert.strictEqual(dl.isValid, true);
  assert.strictEqual(dl.type, "STATE_SERIES");
  assert.strictEqual(dl.formatted, "DL-01-AB-1234");

  const bh = Validators.validateVehiclePlate("22BH1234AA");
  assert.strictEqual(bh.isValid, true);
  assert.strictEqual(bh.type, "BH_SERIES");
  assert.strictEqual(bh.formatted, "22-BH-1234-AA");
});

test("Validators.validateVehiclePlate rejects blank and malformed plates", () => {
  const { Validators } = createContext();
  assert.strictEqual(Validators.validateVehiclePlate("").isValid, false);
  assert.strictEqual(Validators.validateVehiclePlate("INVALID").isValid, false);
  assert.strictEqual(Validators.validateVehiclePlate("123").isValid, false);
});

test("Validators.validateChallanNumber validates length and format", () => {
  const { Validators } = createContext();
  const ok = Validators.validateChallanNumber("dl-884120");
  assert.strictEqual(ok.isValid, true);
  assert.strictEqual(ok.formatted, "DL-884120");
  assert.strictEqual(Validators.validateChallanNumber("123").isValid, false);
});

test("Validators.validatePhone validates 10-digit Indian mobile numbers", () => {
  const { Validators } = createContext();
  const ok = Validators.validatePhone("9876543210");
  assert.strictEqual(ok.isValid, true);
  assert.strictEqual(ok.formatted, "+91 98765 43210");
  assert.strictEqual(Validators.validatePhone("1234567890").isValid, false);
  assert.strictEqual(Validators.validatePhone("").isValid, true);
});

// --- 2. StorageManager State Transitions: Assign ---
test("StorageManager.assignChallan transitions unassigned -> assigned with audit history", () => {
  const { StorageManager } = createContext();
  StorageManager.init();
  const target = StorageManager.data.challans.find(c => c.status === "unassigned");
  assert(target, "Expected at least one unassigned challan in seed data");

  const updated = StorageManager.assignChallan(
    target.id,
    { partyType: "Driver", partyName: "Rajesh Kumar", partyId: "drv-01" },
    "Trip roster verified"
  );
  assert.strictEqual(updated.status, "assigned");
  assert.strictEqual(updated.responsibleParty, "Driver");
  assert.strictEqual(updated.responsiblePartyName, "Rajesh Kumar");
  assert(updated.responsibilityHistory.length >= 1, "Responsibility history should record assignment");
});

// --- 3. StorageManager State Transitions: Split ---
test("StorageManager.assignChallan supports Split liability with proportional shares", () => {
  const { StorageManager } = createContext();
  StorageManager.init();
  const target = StorageManager.data.challans.find(c => c.status === "unassigned" || c.status === "assigned");
  assert(target, "Expected an open challan");

  const splitDetails = {
    shares: [
      { partyType: "Driver", partyName: "Rajesh Kumar", percentage: 60, amount: Math.round(target.amount * 0.6) },
      { partyType: "Lessee", partyName: "BlueDart Logistics", percentage: 40, amount: Math.round(target.amount * 0.4) }
    ]
  };
  const updated = StorageManager.assignChallan(
    target.id,
    { partyType: "Split", partyName: "Split (60% Driver / 40% Lessee)", splitDetails },
    "Shared liability approved"
  );
  assert.strictEqual(updated.responsibleParty, "Split");
  assert.strictEqual(updated.splitDetails.shares.length, 2);
  const pctSum = updated.splitDetails.shares.reduce((s, x) => s + x.percentage, 0);
  assert.strictEqual(pctSum, 100);
});

// --- 4. StorageManager State Transitions: Court Stay & Unlock ---
test("StorageManager.createCourtCase locks payment and resolveCourtCase(COMPOUNDED) unlocks it", () => {
  const { StorageManager } = createContext();
  StorageManager.init();
  const target = StorageManager.data.challans.find(c => c.status === "assigned");
  assert(target, "Expected an assigned challan");

  const { challan } = StorageManager.createCourtCase(target.id, { caseNumber: "DLCT01-998877-2026" });
  assert.strictEqual(challan.status, "court");
  assert.strictEqual(StorageManager.isPaymentLockedByCourt(challan).locked, true);

  const blocked = StorageManager.recordPayment(challan.id, { outcome: "SUCCESS" });
  assert.strictEqual(blocked.success, false);
  assert.strictEqual(blocked.isCourtLocked, true);

  StorageManager.resolveCourtCase(challan.id, { outcome: "COMPOUNDED", compoundedAmount: 500, courtOrder: "ORDER-VC-123456" });
  assert.strictEqual(StorageManager.isPaymentLockedByCourt(challan).locked, false);
  assert.strictEqual(challan.status, "assigned");
});

// --- 5. StorageManager State Transitions: Pay (Pending -> Reconcile -> Paid, no double-pay) ---
test("StorageManager.recordPayment handles PENDING -> SUCCESS and blocks duplicate settlement", () => {
  const { StorageManager } = createContext();
  StorageManager.init();
  const target = StorageManager.data.challans.find(c => c.status === "assigned");
  assert(target, "Expected an assigned challan");

  const pendingRes = StorageManager.recordPayment(target.id, { outcome: "PENDING", method: "Net Banking" });
  assert.strictEqual(pendingRes.success, true);
  assert.strictEqual(pendingRes.pending, true);
  assert.strictEqual(target.paymentStatus, "Pending Confirmation");

  const paidRes = StorageManager.recordPayment(target.id, { outcome: "SUCCESS", method: "UPI" });
  assert.strictEqual(paidRes.success, true);
  assert.strictEqual(target.status, "paid");
  assert.strictEqual(target.paymentStatus, "Paid");

  const dupRes = StorageManager.recordPayment(target.id, { outcome: "SUCCESS", method: "UPI" });
  assert.strictEqual(dupRes.success, false);
  assert.strictEqual(dupRes.alreadyPaid, true);
});

console.log(`VERDICT: PASS — ${passed}/8 unit-check suites passed.`);
