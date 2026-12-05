import argon2 from "argon2";
import { PrismaClient } from "@prisma/client";

if (
  process.env.NODE_ENV !== "development" ||
  process.env.ALLOW_DEMO_SEED !== "1"
) {
  throw new Error(
    "Development auth fixtures require NODE_ENV=development and ALLOW_DEMO_SEED=1.",
  );
}
if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set.");
}

const prisma = new PrismaClient();
const password = "Demo@1234";

const departments = [
  { id: "dept-packing", code: "PKG", name: "Packing" },
  { id: "dept-vi", code: "VI", name: "Visual Inspection" },
  { id: "dept-qa", code: "QA", name: "Quality Assurance" },
  { id: "dept-cr", code: "CR", name: "Cold Room" },
];

const groups = [
  {
    id: "group-admin",
    name: "System Administrators",
    role: "ADMIN",
    permissions: [
      "user.manage",
      "group.manage",
      "master.manage",
      "barcode.manage",
      "workflow.configure",
      "security.configure",
      "backup.manage",
      "audit.view",
      "audit.export",
      "report.view",
      "report.print",
      "report.export",
      "report.active-users",
      "movement.perform",
      "binder.create",
      "binder.view",
    ],
  },
  {
    id: "group-initiator",
    name: "Packaging Initiators / Operators",
    role: "INITIATOR",
    permissions: [
      "binder.view",
      "binder.create",
      "binder.edit",
      "movement.perform",
      "scan.use",
      "alert.ack",
      "report.view",
      "report.print",
      "sign.initiator",
    ],
  },
  {
    id: "group-hod",
    name: "Department Reviewers (HOD)",
    role: "HOD",
    permissions: [
      "binder.view",
      "report.view",
      "report.export",
      "report.print",
      "report.generate",
      "sign.review",
    ],
  },
  {
    id: "group-qa",
    name: "Quality Assurance Auditors",
    role: "QA",
    permissions: [
      "binder.view",
      "report.view",
      "report.export",
      "report.active-users",
      "audit.view",
      "audit.export",
      "sign.approval",
    ],
  },
];

const users = [
  {
    id: "u-admin1",
    userId: "admin1",
    fullName: "David Chen",
    departmentId: "dept-it",
    groupIds: ["group-admin"],
    meanings: [],
  },
  {
    id: "u-init1",
    userId: "init1",
    fullName: "Anita Shah",
    departmentId: "dept-packing",
    groupIds: ["group-initiator"],
    meanings: ["INITIATOR"],
  },
  {
    id: "u-init2",
    userId: "init2",
    fullName: "Raj Patel",
    departmentId: "dept-packing",
    groupIds: ["group-initiator"],
    meanings: ["INITIATOR"],
  },
  {
    id: "u-hod1",
    userId: "hod1",
    fullName: "Dr. Marcus Vance",
    departmentId: "dept-packing",
    groupIds: ["group-hod"],
    meanings: ["REVIEW"],
  },
  {
    id: "u-qa1",
    userId: "qa1",
    fullName: "Elena Rostova",
    departmentId: "dept-qa",
    groupIds: ["group-qa"],
    meanings: ["APPROVAL"],
  },
  {
    id: "u-multi1",
    userId: "multi1",
    fullName: "Sanjay Mehta",
    departmentId: "dept-packing",
    groupIds: ["group-initiator", "group-hod"],
    meanings: ["INITIATOR", "REVIEW"],
  },
  {
    id: "u-newuser1",
    userId: "newuser1",
    fullName: "Priya Nair",
    departmentId: "dept-packing",
    groupIds: ["group-initiator"],
    meanings: ["INITIATOR"],
    mustChangePassword: true,
  },
];

try {
  await prisma.$transaction(async (tx) => {
    if (await tx.appUser.count()) {
      throw new Error(
        "Auth fixture seed refused: AppUser already contains records.",
      );
    }

    await tx.department.createMany({ data: departments });
    for (const group of groups) {
      await tx.appGroup.create({
        data: {
          id: group.id,
          name: group.name,
          role: group.role,
          permissions: {
            create: group.permissions.map((permission) => ({ permission })),
          },
        },
      });
    }

    for (const user of users) {
      const passwordHash = await argon2.hash(password, {
        type: argon2.argon2id,
      });
      await tx.appUser.create({
        data: {
          id: user.id,
          userId: user.userId,
          userIdCanonical: user.userId.toLowerCase(),
          fullName: user.fullName,
          departmentId: user.departmentId,
          passwordHash,
          mustChangePassword: user.mustChangePassword ?? false,
          passwordHistory: {
            create: [{ id: `${user.id}-password-1`, passwordHash }],
          },
          groupMemberships: {
            create: user.groupIds.map((groupId) => ({ groupId })),
          },
          eSignMeanings: {
            create: user.meanings.map((meaning) => ({ meaning })),
          },
        },
      });
    }
  });
  console.info(
    `Seeded ${users.length} development auth users and ${groups.length} groups.`,
  );
} finally {
  await prisma.$disconnect();
}
