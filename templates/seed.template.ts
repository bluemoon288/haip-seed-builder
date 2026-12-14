import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, isNull } from 'drizzle-orm';
import {
  ROLE_DEFAULT_PERMISSIONS,
  SYSTEM_ROLE_LABELS,
  SYSTEM_ROLE_KEYS,
} from '@telivityhaip/shared/permissions-catalog';
import * as schema from './schema/index.js';
import { postgresOptionsFromEnv } from './postgres-options.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://haip:haip@localhost:5432/haip';

const property: typeof schema.properties.$inferInsert = {{PROPERTY}};
const roomTypes: (typeof schema.roomTypes.$inferInsert)[] = {{ROOM_TYPES}};
const rooms: (typeof schema.rooms.$inferInsert)[] = {{ROOMS}};
const roles = {{ROLES}} as const;
const customRoles = {{CUSTOM_ROLES}} as const;
const users: (typeof schema.users.$inferInsert)[] = {{USERS}};
const userRoles = {{USER_ROLES}} as const;
const guests: (typeof schema.guests.$inferInsert)[] = {{GUESTS}};
const cancellationPolicies: (typeof schema.cancellationPolicies.$inferInsert)[] = {{CANCELLATION_POLICIES}};
const bookings: (typeof schema.bookings.$inferInsert)[] = {{BOOKINGS}};
const reservations = {{RESERVATIONS}} as const;
const ratePlans: (typeof schema.ratePlans.$inferInsert)[] = {{RATE_PLANS}};
const services: (typeof schema.services.$inferInsert)[] = {{SERVICES}};
const housekeeping = {{HOUSEKEEPING}} as const;
const taxProfiles: (typeof schema.taxProfiles.$inferInsert)[] = {{TAX_PROFILES}};
const taxRules: (typeof schema.taxRules.$inferInsert)[] = {{TAX_RULES}};
const channels: (typeof schema.channelConnections.$inferInsert)[] = {{CHANNELS}};
const bookingEngine: Omit<typeof schema.bookingEngineConfig.$inferInsert, 'propertyId'> = {{BOOKING_ENGINE}};
const roleSeedIds = new Map(roles.map((role) => [role.key, role.id] as const));
const propertyRoles = customRoles.filter(
  (role) => !(SYSTEM_ROLE_KEYS as readonly string[]).includes(role.key),
);

function sid(prefix: string, index: number): string {
  const hex = prefix.padEnd(8, '0').slice(0, 8);
  const suffix = index.toString(16).padStart(12, '0');
  return `${hex}-0000-4000-a000-${suffix}`;
}

async function main() {
  const client = postgres(DATABASE_URL, postgresOptionsFromEnv());
  const db = drizzle(client, { schema });
  const existing = await db
    .select()
    .from(schema.properties)
    .where(eq(schema.properties.code, property.code))
    .limit(1);

  if (existing.length > 0) {
    console.log(`Property "${property.code}" already exists — skipping seed.`);
    await client.end();
    return;
  }

  const propertyId = property.id;
  await db.insert(schema.properties).values(property);
  if (roomTypes.length) await db.insert(schema.roomTypes).values([...roomTypes]);

  const roleDefs = SYSTEM_ROLE_KEYS.map((key) => ({
    key,
    name: SYSTEM_ROLE_LABELS[key] ?? key,
    perms: [...(ROLE_DEFAULT_PERMISSIONS[key] ?? [])],
  }));
  const roleIdByKey: Record<string, string> = {};
  const existingSystemRoles = await db
    .select({ id: schema.roles.id, key: schema.roles.key })
    .from(schema.roles)
    .where(isNull(schema.roles.propertyId));
  for (const row of existingSystemRoles) {
    if (!roleIdByKey[row.key]) roleIdByKey[row.key] = row.id;
  }

  const missingRoleRows = roleDefs.flatMap((role, index) => {
    if (roleIdByKey[role.key]) return [];
    const id = roleSeedIds.get(role.key) ?? sid('ee000001', index + 1);
    roleIdByKey[role.key] = id;
    return [{
      id,
      propertyId: null,
      key: role.key,
      name: role.name,
      description: `Built-in ${role.name} role`,
      isSystem: true,
    }];
  });
  if (missingRoleRows.length) await db.insert(schema.roles).values(missingRoleRows);
  const permissionRows = roleDefs.flatMap((role) =>
    role.perms.map((permissionKey) => ({
      propertyId,
      roleId: roleIdByKey[role.key]!,
      permissionKey,
    })),
  );
  if (permissionRows.length) await db.insert(schema.rolePermissions).values(permissionRows);

  if (propertyRoles.length) {
    const propertyRoleRows: (typeof schema.roles.$inferInsert)[] = propertyRoles.map((role) => ({
      ...role,
      propertyId,
      isSystem: false,
    }));
    await db.insert(schema.roles).values(propertyRoleRows);
    for (const role of propertyRoles) roleIdByKey[role.key] = role.id;
  }

  if (users.length) {
    await db.insert(schema.users).values([...users]);
    await db.insert(schema.userRoles).values(userRoles.map((assignment) => ({
      propertyId: assignment.propertyId,
      userId: assignment.userId,
      roleId: roleIdByKey[assignment.roleKey]!,
    })));
  }
  if (rooms.length) await db.insert(schema.rooms).values([...rooms]);
  if (cancellationPolicies.length) {
    await db.insert(schema.cancellationPolicies).values([...cancellationPolicies]);
  }
  if (ratePlans.length) await db.insert(schema.ratePlans).values([...ratePlans]);
  if (services.length) await db.insert(schema.services).values([...services]);
  if (guests.length) await db.insert(schema.guests).values([...guests]);
  if (bookings.length) await db.insert(schema.bookings).values([...bookings]);
  if (reservations.length) {
    await db.insert(schema.reservations).values(reservations.map((row) => ({
      id: row.id,
      propertyId: row.propertyId,
      bookingId: row.bookingId,
      guestId: row.guestId,
      arrivalDate: row.arrivalDate,
      departureDate: row.departureDate,
      nights: row.nights,
      roomTypeId: row.roomTypeId,
      roomId: row.roomId,
      status: row.status,
      ratePlanId: row.ratePlanId,
      totalAmount: row.totalAmount,
      currencyCode: row.currencyCode,
      adults: row.adults,
      children: row.children,
      checkedInAt: row.checkedIn
        ? new Date(`${row.arrivalDate}T15:30:00.000Z`)
        : null,
      checkedOutAt: row.checkedOut
        ? new Date(`${row.departureDate}T10:45:00.000Z`)
        : null,
      cancelledAt: row.cancelled ? new Date() : null,
      cancellationReason: row.cancelled ? 'Cancelled in hotel seed data' : null,
    })));
  }
  if (housekeeping.length) {
    await db.insert(schema.housekeepingTasks).values(housekeeping.map((task) => ({
      ...task,
      serviceDate: new Date(),
      maintenanceRequired: task.type === 'maintenance',
      maintenanceNotes: task.type === 'maintenance' ? task.maintenanceNotes : null,
    })));
  }
  if (channels.length) await db.insert(schema.channelConnections).values([...channels]);
  if (taxProfiles.length) await db.insert(schema.taxProfiles).values([...taxProfiles]);
  if (taxRules.length) await db.insert(schema.taxRules).values([...taxRules]);
  await db.insert(schema.bookingEngineConfig).values({
    propertyId,
    ...bookingEngine,
  });

  console.log(`Seed complete: ${property.name} (${property.code})`);
  await client.end();
}

main().catch((error: unknown) => {
  console.error('Seed failed:', error);
  process.exitCode = 1;
});
