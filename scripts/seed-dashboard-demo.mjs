// Dev-only demo data seeder for dashboard design fixtures.
// Bulk-inserts realistic binders/trays/movement history/excursions so the
// per-role dashboards have dense data to design against.
// Run: node scripts/seed-dashboard-demo.mjs
// Idempotent-ish: skips if seed binders already exist.

import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";

const env = readFileSync(new URL("../.env", import.meta.url), "utf8");
const raw = env.split(/\r?\n/).find((l) => l.startsWith("DATABASE_URL="));
const url = raw.slice("DATABASE_URL=".length).trim().replace("@db:", "@127.0.0.1:");
const prisma = new PrismaClient({ datasources: { db: { url } } });

// --- deterministic RNG so re-runs look the same -----------------------------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261207);
const ri = (min, max) => Math.floor(rand() * (max - min + 1)) + min;
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const chance = (p) => rand() < p;

const HOUR = 3600_000, MIN = 60_000;
const now = Date.now();

// --- reference data ----------------------------------------------------------
const stages = await prisma.workflowStage.findMany({ orderBy: { order: "asc" } });
const stageById = new Map(stages.map((s) => [s.id, s]));
const crLocations = await prisma.location.findMany({ where: { code: { startsWith: "CR-" } } });
const areas = await prisma.location.findMany({ where: { type: "AREA" } });
const vr = areas[0];
const racks = await prisma.rack.findMany({ where: { active: true } });
const departments = (await prisma.department.findMany())
  .filter((d) => !/cold/i.test(d.name));
const users = await prisma.appUser.findMany({
  where: { userId: { in: ["init1", "init2", "hod1", "qa1", "admin1", "multi1", "newuser1"] } },
});

const STAGE_RECEIVED = "stage-5198";
const STAGE_FILLING = "filling-complete";
const STAGE_COLD = "cold-room";
const STAGE_CORRIDOR = "corridor";
const STAGE_VI = "visual-inspection";
const STAGE_PACKING = "packing";
const STAGE_PACKED = "packed";

const PRODUCTS = [
  { name: "Ceftriaxone", strength: "1g", code: "CTX" },
  { name: "Paracetamol", strength: "500mg", code: "PCM" },
  { name: "Insulin Glargine", strength: "100IU/ml", code: "INS" },
  { name: "Omeprazole", strength: "20mg", code: "OME" },
  { name: "Dexamethasone", strength: "4mg", code: "DEX" },
  { name: "TestMab", strength: "100mg", code: "TMB" },
];

const REMARKS = {
  received: ["Batch received from filling suite", "Tray labels issued at receipt", "Goods receipt completed"],
  filling: ["Filling complete — vials capped", "Filling line clearance done", "Move to cold room staging"],
  coldIn: ["Load tray into cold room storage", "Rack placement confirmed", "Cold room put-away"],
  coldOut: ["Take tray out for visual inspection", "Pull sample for inspection", "Excursion for lab testing"],
  corridor: ["Corridor staging pending next step", "Held in corridor for scheduling"],
  vi: ["Visual inspection in progress", "Move to inspection station", "Return from inspection"],
  viBack: ["Return tray to cold room after inspection", "Post-inspection cold storage"],
  packing: ["Move to packing line", "Secondary packaging started"],
  packed: ["Batch packed and staged for dispatch", "Secondary pack complete"],
};

const actor = () => pick(users).userId;
const stageName = (id) => stageById.get(id)?.name ?? id;
const locName = (loc) => loc?.name ?? null;

function inspectionFor(quantity, progress) {
  // progress: 0 early, 1 in cold room, 2 inspected-ish, 3 packing, 4 packed
  if (progress >= 3) return { inspected: quantity, uninspected: 0 };
  if (progress === 2) {
    const inspected = Math.floor(quantity * (0.6 + rand() * 0.4));
    return { inspected, uninspected: quantity - inspected };
  }
  if (progress === 1 && chance(0.3)) {
    const inspected = Math.min(ri(60, 95), quantity);
    return { inspected, uninspected: quantity - inspected };
  }
  return { inspected: 0, uninspected: quantity };
}

const statusOf = (i, u) => (i === 0 ? "UNINSPECTED" : u === 0 ? "INSPECTED" : "PARTIALLY_INSPECTED");

// --- event builder ------------------------------------------------------------
// Each tray gets a leg sequence; every leg boundary emits STAGE_EXIT+STAGE_ENTER,
// plus LOAD/UNLOAD when crossing the cold-room location boundary.
function buildTrayJourney(tray, binder, progress) {
  const events = [];
  const excursions = [];
  let t = binder.receivedAt + ri(2, 30) * MIN;
  let stage = STAGE_RECEIVED;
  let loc = vr;
  let outsideSince = null; // {unloadEventId, at}
  let legStart = t;

  const push = (type, at, extra = {}) => {
    const ev = {
      id: randomUUID(),
      binderId: binder.id,
      trayId: tray.id,
      type,
      at: new Date(at),
      actorUserId: actor(),
      remarks: extra.remarks ?? "",
      stageId: extra.stageId ?? stage,
      locationId: extra.locationId ?? loc?.id ?? null,
      locationName: extra.locationName ?? locName(loc),
      rackId: extra.rackId ?? null,
      quantitySnapshot: extra.snap ? tray.quantity : null,
      inspectedVialCountSnapshot: extra.snap ? tray.inspectedVialCount : null,
      uninspectedVialCountSnapshot: extra.snap ? tray.uninspectedVialCount : null,
      inspectionStatusSnapshot: extra.snap ? tray.inspectionStatus : null,
      dilutionVialCount: extra.dilution ?? null,
      durationMs: extra.durationMs ?? null,
      fromSnapshot: extra.from ?? null,
      toSnapshot: extra.to ?? null,
    };
    events.push(ev);
    return ev;
  };

  const transition = (toStage, toLoc, remarkPool, gapMin) => {
    const at = t + gapMin * MIN;
    const fromName = stageName(stage);
    const toName = stageName(toStage);
    const enteringCold = toStage === STAGE_COLD;
    const leavingCold = stage === STAGE_COLD;

    push("STAGE_EXIT", at, {
      stageId: stage, remarks: pick(remarkPool), durationMs: BigInt(Math.max(0, at - legStart)),
      from: fromName, to: toName,
    });
    push("STAGE_ENTER", at, {
      stageId: toStage, remarks: pick(remarkPool), from: fromName, to: toName,
    });
    if (enteringCold) {
      const rack = chance(0.8) ? pick(racks) : null;
      const load = push("LOAD", at, {
        stageId: toStage, locationId: toLoc.id, locationName: toLoc.name, rackId: rack?.id ?? null,
        remarks: pick(REMARKS.coldIn), snap: true, from: locName(loc), to: toLoc.name,
      });
      if (outsideSince) {
        excursions.push({
          id: randomUUID(),
          trayId: tray.id,
          startEventId: outsideSince.event.id,
          endEventId: load.id,
          startedAt: outsideSince.event.at,
          endedAt: load.at,
        });
        outsideSince = null;
      }
      loc = toLoc;
    } else if (leavingCold) {
      push("UNLOAD", at + 3000, {
        stageId: stage, locationId: loc.id, locationName: loc.name,
        remarks: pick(REMARKS.coldOut), snap: true,
        from: locName(loc), to: locName(toLoc),
      });
      // open excursion if tray left CR-* location
      const unloadIdx = events.length - 1;
      outsideSince = { event: events[unloadIdx], at: at + 3000 };
      loc = toLoc;
    } else {
      loc = toLoc;
    }
    stage = toStage;
    t = at;
    legStart = at;
  };

  // initial per-tray stage entry (mirrors "tray labels issued" event)
  push("STAGE_ENTER", t, {
    stageId: STAGE_RECEIVED, remarks: "Tray-level tracking started when tray labels were issued",
    from: null, to: stageName(STAGE_RECEIVED),
  });
  legStart = t;

  // --- build the leg path depending on progress ---
  const cr = pick(crLocations);
  const path = [];
  if (progress === 0) {
    path.push([STAGE_FILLING, vr, 20]); // ends in filling-complete
  } else {
    path.push([STAGE_FILLING, vr, ri(30, 240)]);
    path.push([STAGE_COLD, cr, ri(60, 600)]);
    if (progress >= 2) {
      // excursion legs outside cold room
      const outsideLegs = progress >= 3
        ? [[STAGE_CORRIDOR, vr, ri(15, 60)], [STAGE_VI, vr, ri(45, 300)], [STAGE_CORRIDOR, vr, ri(10, 40)]]
        : chance(0.4)
          ? [[STAGE_CORRIDOR, vr, ri(20, 120)]]
          : [[STAGE_CORRIDOR, vr, ri(20, 120)], [STAGE_VI, vr, ri(60, 400)]];
      for (const leg of outsideLegs) path.push(leg);
      if (progress === 2) {
        // stays outside — open excursion
      } else {
        path.push([STAGE_COLD, cr, ri(30, 120)]); // return closes excursion
        if (progress >= 3) path.push([STAGE_PACKING, vr, ri(60, 300)]);
        if (progress >= 4) path.push([STAGE_PACKED, vr, ri(30, 240)]);
      }
    }
  }

  const totalGap = path.reduce((s, [, , g]) => s + g, 0);
  const avail = now - 5 * MIN - t;
  const scale = totalGap > 0 && avail < totalGap * MIN ? Math.max(avail / (totalGap * MIN), 0.02) : 1;
  for (const [toStage, toLoc, gap] of path) {
    transition(toStage, toLoc, REMARKS[toStage === STAGE_COLD ? "coldIn" : toStage] ?? REMARKS.filling, Math.max(1, Math.round(gap * scale)));
  }

  // If tray is currently outside CR and excursion open → leave it open.
  if (outsideSince) {
    excursions.push({
      id: randomUUID(),
      trayId: tray.id,
      startEventId: outsideSince.event.id,
      endEventId: null,
      startedAt: outsideSince.event.at,
      endedAt: null,
    });
  }

  return { events, excursions, finalStage: stage, finalLoc: loc, finalRack: loc?.type === "COLD_ROOM" ? racks[0] : null };
}

// --- main ----------------------------------------------------------------------
const existing = await prisma.binder.count({ where: { id: { startsWith: "bnd-seed-" } } });
if (existing > 0) {
  console.log(`Seed binders already exist (${existing}). Delete them first to reseed.`);
  process.exit(0);
}

const BINDER_COUNT = 12;
const allBinders = [];
const allTrays = [];
const allEvents = [];
const allExcursions = [];

for (let i = 0; i < BINDER_COUNT; i++) {
  const product = PRODUCTS[i % PRODUCTS.length];
  const seq = String(1000 + i);
  const lotNo = `LOT-${product.code}-${seq}`;
  const batchNo = `BAT-2026-${seq}`;
  // Half the binders are "today" batches → dense today activity
  const receivedAt = i < 5
    ? now - ri(2, 9) * HOUR                       // today, early hours
    : now - ri(1, 6) * 24 * HOUR - ri(0, 12) * HOUR; // past days
  const binderId = `bnd-seed-${String(i + 1).padStart(3, "0")}`;
  const trayCount = ri(4, 9);
  const dept = pick(departments);

  const binder = {
    id: binderId,
    productName: product.name,
    strength: product.strength,
    productCode: product.code,
    lotNo,
    lotNoCanonical: lotNo.toLowerCase(),
    batchNo,
    batchNoCanonical: batchNo.toLowerCase(),
    batchSize: String(pick([300, 500, 800, 1000, 1500])),
    trayCount,
    holdLimitMinutes: chance(0.3) ? pick([120, 240, 480]) : null,
    departmentId: dept.id,
    receivedFromFillingAt: new Date(receivedAt),
    stageId: STAGE_RECEIVED,
    locationId: vr.id,
    createdBy: pick(users).userId,
    createdAt: new Date(receivedAt),
  };
  allBinders.push(binder);

  // binder-level RECEIVED + initial STAGE_ENTER
  allEvents.push({
    id: randomUUID(), binderId, trayId: null,
    type: "RECEIVED", stageId: STAGE_RECEIVED,
    locationId: vr.id, locationName: vr.name,
    remarks: pick(REMARKS.received), at: new Date(receivedAt),
    actorUserId: binder.createdBy, toSnapshot: stageName(STAGE_RECEIVED),
  });
  allEvents.push({
    id: randomUUID(), binderId, trayId: null,
    type: "STAGE_ENTER", stageId: STAGE_RECEIVED,
    locationId: vr.id, locationName: vr.name,
    remarks: pick(REMARKS.received), at: new Date(receivedAt + 2000),
    actorUserId: binder.createdBy, toSnapshot: stageName(STAGE_RECEIVED),
  });

  // per-tray journeys — distribute progress
  const progressPlan = [];
  for (let j = 0; j < trayCount; j++) {
    const r = rand();
    progressPlan.push(r < 0.18 ? 0 : r < 0.45 ? 1 : r < 0.68 ? 2 : r < 0.85 ? 3 : r < 0.95 ? 4 : 5);
  }

  let maxProgress = 0;
  for (let j = 0; j < trayCount; j++) {
    const trayId = `${binderId}-tray-${String(j + 1).padStart(4, "0")}`;
    const quantity = pick([50, 100, 100, 100, 200]);
    const progress = progressPlan[j];
    maxProgress = Math.max(maxProgress, progress);
    const insp = inspectionFor(quantity, progress);
    const tray = {
      id: trayId, binderId, trayNumber: j + 1,
      quantity: String(quantity),
      creationDate: new Date(receivedAt + ri(1, 30) * MIN),
      expirationDate: new Date(receivedAt + 540 * 24 * HOUR),
      inspectedVialCount: insp.inspected,
      uninspectedVialCount: insp.uninspected,
      inspectionStatus: statusOf(insp.inspected, insp.uninspected),
      stageId: STAGE_RECEIVED, locationId: vr.id,
    };
    allTrays.push({ tray, progress });
  }

  // second pass: build journeys (need tray objects finalized)
  for (const { tray, progress } of allTrays.filter((x) => x.tray.binderId === binderId)) {
    const journey = buildTrayJourney(tray, { ...binder, receivedAt }, progress);
    tray.stageId = journey.finalStage;
    tray.locationId = journey.finalLoc?.id ?? null;
    tray.rackId = journey.finalLoc?.type === "COLD_ROOM" ? pick(racks).id : null;
    tray.updatedAt = new Date(now - ri(0, 300) * MIN);
    allEvents.push(...journey.events);
    allExcursions.push(...journey.excursions);
    // snapshot fields were captured before inspection counts set? fix: they were set above already
  }

  // binder final stage = highest-progress tray stage
  const finalStage = [...allTrays.filter((x) => x.tray.binderId === binderId)]
    .sort((a, b) => b.progress - a.progress)[0]?.tray.stageId ?? STAGE_RECEIVED;
  binder.stageId = finalStage;
  binder.locationId = finalStage === STAGE_COLD ? crLocations[0].id : vr.id;
  binder.coldRoomId = finalStage === STAGE_COLD ? crLocations[0].id : null;
  binder.rackId = finalStage === STAGE_COLD ? racks[0]?.id ?? null : null;
}

// --- insert --------------------------------------------------------------------
console.log(`Inserting ${allBinders.length} binders, ${allTrays.length} trays, ${allEvents.length} events, ${allExcursions.length} excursions...`);

for (const b of allBinders) await prisma.binder.create({ data: b });
for (const { tray } of allTrays) await prisma.productTray.create({ data: tray });

const CHUNK = 500;
for (let i = 0; i < allEvents.length; i += CHUNK) {
  await prisma.movementEvent.createMany({ data: allEvents.slice(i, i + CHUNK) });
}
for (let i = 0; i < allExcursions.length; i += CHUNK) {
  await prisma.coldRoomExcursion.createMany({ data: allExcursions.slice(i, i + CHUNK) });
}

// --- report --------------------------------------------------------------------
const today = new Date(); today.setHours(0, 0, 0, 0);
const [evToday, evTotal, openExc, traysTotal] = await Promise.all([
  prisma.movementEvent.count({ where: { at: { gte: today } } }),
  prisma.movementEvent.count(),
  prisma.coldRoomExcursion.count({ where: { endedAt: null } }),
  prisma.productTray.count(),
]);
console.log(`Done. events today=${evToday} total=${evTotal} | trays=${traysTotal} | open excursions=${openExc}`);
await prisma.$disconnect();
