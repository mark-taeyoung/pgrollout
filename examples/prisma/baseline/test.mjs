import assert from "node:assert/strict";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/index.js";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

try {
  const users = await prisma.user.findMany({ orderBy: { id: "asc" } });
  assert.ok(users.length >= 2, "Expected seeded users");
  assert.equal(users[0]?.fullName, "Alice Example");

  const created = await prisma.user.create({
    data: {
      email: "baseline-user@example.com",
      fullName: "Baseline User",
    },
  });
  assert.equal(created.fullName, "Baseline User");
} finally {
  await prisma.$disconnect();
}
