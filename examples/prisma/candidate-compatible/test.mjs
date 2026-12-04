import assert from "node:assert/strict";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/index.js";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

try {
  const users = await prisma.user.findMany({ orderBy: { id: "asc" } });
  assert.ok(users.length >= 2, "Expected seeded users");
  assert.equal(users[0]?.displayName, "Alice Example");

  const created = await prisma.user.create({
    data: {
      email: "candidate-user@example.com",
      fullName: "Candidate User",
      displayName: "Candidate",
    },
  });
  assert.equal(created.displayName, "Candidate");
} finally {
  await prisma.$disconnect();
}
