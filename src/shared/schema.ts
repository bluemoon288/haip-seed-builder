import { z } from "zod";

const text = z.string().trim();
const optionalText = text.default("");
const id = z.string().min(1);

export const propertySchema = z.object({
  id: id,
  name: text.min(1, "Hotelname ist erforderlich."),
  code: text.min(1, "Hotelcode ist erforderlich."),
  description: optionalText,
  address: optionalText,
  city: optionalText,
  state: optionalText,
  country: optionalText,
  postalCode: optionalText,
  phone: optionalText,
  email: z.union([z.email(), z.literal("")]).default(""),
  website: optionalText,
  currency: text.default("EUR"),
  timezone: text.default("Europe/Berlin"),
  stars: z.coerce.number().int().min(0).max(5).default(0),
  roomCount: z.coerce.number().int().min(0).default(0),
  checkIn: text.default("15:00"),
  checkOut: text.default("11:00"),
  nightAuditTime: text.default("02:00"),
});

export const roomTypeSchema = z.object({
  id,
  name: text.min(1, "Name ist erforderlich."),
  code: text.min(1, "Kürzel ist erforderlich."),
  description: optionalText,
  maxOccupancy: z.coerce.number().int().min(1).default(2),
  standardOccupancy: z.coerce.number().int().min(1).default(2),
  bedType: optionalText,
  bedCount: z.coerce.number().int().min(0).default(1),
  size: z.coerce.number().min(0).default(0),
  accessible: z.boolean().default(false),
  amenities: z.array(text).default([]),
});

export const roomSchema = z.object({
  id,
  number: text.min(1, "Zimmernummer ist erforderlich."),
  floor: optionalText,
  building: optionalText,
  roomTypeId: id,
  status: text.default("available"),
  accessible: z.boolean().default(false),
  maintenanceNote: optionalText,
});

export const userSchema = z.object({
  id,
  name: text.min(1, "Name ist erforderlich."),
  email: z.email("Bitte geben Sie eine gültige E-Mail-Adresse ein."),
  role: z.enum(["admin", "front_desk", "housekeeping", "housekeeping_manager", "night_auditor"]),
});

export const guestSchema = z.object({
  id,
  firstName: text.min(1, "Vorname ist erforderlich."),
  lastName: text.min(1, "Nachname ist erforderlich."),
  email: z.union([z.email(), z.literal("")]).default(""),
  phone: optionalText,
  vip: z.boolean().default(false),
  company: optionalText,
  loyaltyNumber: optionalText,
});

export const reservationSchema = z.object({
  id,
  guestId: id,
  roomId: id,
  roomTypeId: id,
  ratePlanId: id,
  arrival: text.min(1, "Anreise ist erforderlich."),
  departure: text.min(1, "Abreise ist erforderlich."),
  status: text.default("confirmed"),
  source: optionalText,
  amount: z.coerce.number().min(0).default(0),
});

export const ratePlanSchema = z.object({
  id,
  name: text.min(1, "Name ist erforderlich."),
  code: text.min(1, "Code ist erforderlich."),
  baseRate: z.coerce.number().min(0).default(0),
  currency: text.default("EUR"),
  mealPlan: optionalText,
  policy: optionalText,
});

export const serviceSchema = z.object({
  id,
  name: text.min(1, "Name ist erforderlich."),
  description: optionalText,
  price: z.coerce.number().min(0).default(0),
  currency: text.default("EUR"),
  active: z.boolean().default(true),
});

export const housekeepingSchema = z.object({
  id,
  taskType: text.min(1, "Aufgabentyp ist erforderlich."),
  priority: text.default("normal"),
  status: text.default("pending"),
  roomId: z.string().default(""),
  notes: optionalText,
});

export const taxProfileSchema = z.object({
  id,
  name: text.min(1, "Name ist erforderlich."),
  country: text.min(1, "Land ist erforderlich."),
  type: text.default("percentage"),
  rates: z.array(z.object({ name: text.min(1), rate: z.coerce.number().min(0) })).default([]),
});

export const channelSchema = z.object({
  id,
  name: text.min(1, "Name ist erforderlich."),
  code: text.min(1, "Code ist erforderlich."),
  active: z.boolean().default(true),
});

export const bookingEngineSchema = z.object({
  enabled: z.boolean().default(false),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#2563eb"),
  secondaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#0f172a"),
  depositPolicy: optionalText,
  autoConfirm: z.boolean().default(false),
});

export const hotelSchema = z.object({
  property: propertySchema,
  roomTypes: z.array(roomTypeSchema).default([]),
  rooms: z.array(roomSchema).default([]),
  users: z.array(userSchema).default([]),
  guests: z.array(guestSchema).default([]),
  reservations: z.array(reservationSchema).default([]),
  ratePlans: z.array(ratePlanSchema).default([]),
  services: z.array(serviceSchema).default([]),
  housekeeping: z.array(housekeepingSchema).default([]),
  taxProfiles: z.array(taxProfileSchema).default([]),
  channels: z.array(channelSchema).default([]),
  bookingEngine: bookingEngineSchema.default({
    enabled: false,
    primaryColor: "#2563eb",
    secondaryColor: "#0f172a",
    depositPolicy: "",
    autoConfirm: false,
  }),
});

export type Hotel = z.infer<typeof hotelSchema>;
export type Property = z.infer<typeof propertySchema>;
export type EntityCollection = Exclude<keyof Hotel, "property" | "bookingEngine">;
export type HotelEntity = Hotel[EntityCollection][number];

export const createEmptyHotel = (name = "Neues Hotel", code = "HOTEL"): Hotel => ({
  property: {
    id: crypto.randomUUID(),
    name,
    code,
    description: "",
    address: "",
    city: "",
    state: "",
    country: "Deutschland",
    postalCode: "",
    phone: "",
    email: "",
    website: "",
    currency: "EUR",
    timezone: "Europe/Berlin",
    stars: 0,
    roomCount: 0,
    checkIn: "15:00",
    checkOut: "11:00",
    nightAuditTime: "02:00",
  },
  roomTypes: [],
  rooms: [],
  users: [],
  guests: [],
  reservations: [],
  ratePlans: [],
  services: [],
  housekeeping: [],
  taxProfiles: [],
  channels: [],
  bookingEngine: {
    enabled: false,
    primaryColor: "#2563eb",
    secondaryColor: "#0f172a",
    depositPolicy: "",
    autoConfirm: false,
  },
});
