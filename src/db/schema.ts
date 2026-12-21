import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    username: text('username').notNull().unique(),
    email: text('email').notNull().unique(),
    name: text('name').notNull(),
    role: text('role').notNull(), // student | rider | restaurant | admin | super_admin
    status: text('status').notNull().default('active'), // active | suspended
    passwordHash: text('password_hash').notNull(),
    restaurantId: text('restaurant_id'),
    campusZone: text('campus_zone'),
    availability: text('availability').notNull().default('online'),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('users_role_idx').on(t.role),
    check('users_role_chk', sql`${t.role} IN ('student','rider','restaurant','admin','super_admin')`),
    check('users_status_chk', sql`${t.status} IN ('active','suspended')`),
  ]
);

export const sessions = pgTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    ip: text('ip').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_expires_idx').on(t.expiresAt)]
);

export const pickupPoints = pgTable('pickup_points', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  zone: text('zone').notNull(),
  batchCode: text('batch_code').notNull(),
  active: boolean('active').notNull().default(true),
});

export const mealSlots = pgTable('meal_slots', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  deliveryWindow: text('delivery_window').notNull(),
  cutoffTime: text('cutoff_time').notNull().default('20:00'),
  active: boolean('active').notNull().default(true),
});

export const restaurants = pgTable('restaurants', {
  id: text('id').primaryKey(),
  swiggyRestaurantId: text('swiggy_restaurant_id').unique(),
  name: text('name').notNull(),
  cuisines: jsonb('cuisines').$type<string[]>().notNull().default([]),
  area: text('area'),
  kitchenAddress: text('kitchen_address'),
  fssaiNumber: text('fssai_number'),
  stagingBay: text('staging_bay'),
  packagingType: text('packaging_type'),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const campusMenuItems = pgTable(
  'campus_menu_items',
  {
    campusMenuId: text('campus_menu_id').primaryKey(),
    partnerId: text('partner_id').notNull().default('SWIGGY-DIRECT'),
    swiggyRestaurantId: text('swiggy_restaurant_id').notNull(),
    restaurantName: text('restaurant_name').notNull(),
    swiggyItemId: text('swiggy_item_id').notNull(),
    name: text('name').notNull(),
    category: text('category').notNull().default('Main Course'),
    description: text('description').notNull().default(''),
    isVeg: boolean('is_veg').notNull().default(true),
    originalSwiggyPriceInr: numeric('original_swiggy_price_inr', { precision: 10, scale: 2 }),
    campusPriceInr: numeric('campus_price_inr', { precision: 10, scale: 2 }).notNull(),
    imageUrl: text('image_url'),
    enabled: boolean('enabled').notNull().default(true),
    published: boolean('published').notNull().default(false),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('campus_menu_swiggy_pair_uidx').on(t.swiggyRestaurantId, t.swiggyItemId),
    index('campus_menu_pub_idx').on(t.enabled, t.published),
    check('campus_menu_price_pos', sql`${t.campusPriceInr} > 0 AND ${t.campusPriceInr} <= 5000`),
  ]
);

export const walletAccounts = pgTable(
  'wallet_accounts',
  {
    studentId: text('student_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    balanceInr: numeric('balance_inr', { precision: 10, scale: 2 }).notNull().default('0'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('wallet_non_negative', sql`${t.balanceInr} >= 0`)]
);

export const subscriptions = pgTable(
  'subscriptions',
  {
    subscriptionId: text('subscription_id').primaryKey(),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    plan: text('plan').notNull(), // trial-1 | 5-night | 15-day | monthly (legacy: 3-day | 6-day)
    status: text('status').notNull(), // active | paused | expired | cancelled
    mealsTotal: integer('meals_total').notNull(),
    mealsRemaining: integer('meals_remaining').notNull(),
    priceInr: numeric('price_inr', { precision: 10, scale: 2 }).notNull(),
    pricingVersion: integer('pricing_version').notNull().default(1),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    pausedUntil: text('paused_until'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('subscriptions_student_idx').on(t.studentId),
    check('subscriptions_status_chk', sql`${t.status} IN ('active','paused','expired','cancelled','replaced')`),
    check('subscriptions_credits_non_neg', sql`${t.mealsRemaining} >= 0`),
  ]
);

export const walletTransactions = pgTable(
  'wallet_transactions',
  {
    txId: text('tx_id').primaryKey(),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    subscriptionId: text('subscription_id'),
    type: text('type').notNull(),
    amountInr: numeric('amount_inr', { precision: 10, scale: 2 }).notNull(),
    creditsDelta: integer('credits_delta').notNull().default(0),
    paymentStatus: text('payment_status').notNull(),
    note: text('note').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('wallet_tx_student_idx').on(t.studentId), index('wallet_tx_created_idx').on(t.createdAt)]
);

export const orders = pgTable(
  'orders',
  {
    orderId: text('order_id').primaryKey(),
    studentId: text('student_id').notNull(),
    studentName: text('student_name').notNull(),
    subscriptionId: text('subscription_id').notNull(),
    restaurantId: text('restaurant_id').notNull(),
    dishId: text('dish_id').notNull(),
    dishName: text('dish_name').notNull(),
    isVeg: boolean('is_veg').notNull().default(true),
    mealDate: text('meal_date').notNull(),
    slotId: text('slot_id').notNull(),
    slotLabel: text('slot_label').notNull(),
    pickupPointId: text('pickup_point_id')
      .notNull()
      .references(() => pickupPoints.id),
    pickupPointName: text('pickup_point_name').notNull(),
    status: text('status').notNull(),
    paymentStatus: text('payment_status').notNull(),
    lockedAtCutoff: boolean('locked_at_cutoff').notNull().default(false),
    qrToken: text('qr_token').notNull().unique(),
    qrVerifiedAt: timestamp('qr_verified_at', { withTimezone: true }),
    verifiedByRiderId: text('verified_by_rider_id'),
    riderId: text('rider_id').notNull(),
    amountInr: numeric('amount_inr', { precision: 10, scale: 2 }).notNull(),
    addonType: text('addon_type').notNull().default('none'),
    addonPriceInr: numeric('addon_price_inr', { precision: 10, scale: 2 }).notNull().default('0'),
    pricingVersion: integer('pricing_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('orders_student_date_active_uidx')
      .on(t.studentId, t.mealDate)
      .where(sql`${t.status} <> 'cancelled'`),
    index('orders_meal_date_idx').on(t.mealDate),
    index('orders_rider_idx').on(t.riderId),
  ]
);

export const deliveryBatches = pgTable(
  'delivery_batches',
  {
    batchId: text('batch_id').primaryKey(),
    mealDate: text('meal_date').notNull(),
    restaurantId: text('restaurant_id').notNull(),
    restaurantPickup: text('restaurant_pickup').notNull(),
    pickupPointId: text('pickup_point_id')
      .notNull()
      .references(() => pickupPoints.id),
    pickupPointName: text('pickup_point_name').notNull(),
    orderIds: jsonb('order_ids').$type<string[]>().notNull().default([]),
    riderId: text('rider_id'),
    status: text('status').notNull().default('pending_assignment'),
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    pickedUpAt: timestamp('picked_up_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [
    index('batches_date_idx').on(t.mealDate),
    index('batches_rider_idx').on(t.riderId),
    uniqueIndex('batches_date_rest_pp_uidx').on(t.mealDate, t.restaurantId, t.pickupPointId),
  ]
);

export const partnerApplications = pgTable('partner_applications', {
  partnerId: text('partner_id').primaryKey(),
  swiggyRestaurantId: text('swiggy_restaurant_id').notNull().unique(),
  restaurantName: text('restaurant_name').notNull(),
  cuisines: jsonb('cuisines').$type<string[]>().notNull().default([]),
  area: text('area'),
  status: text('status').notNull(),
  contact: jsonb('contact').$type<Record<string, unknown>>().notNull().default({}),
  operatingSlots: jsonb('operating_slots').$type<Record<string, unknown>>().notNull().default({}),
  kitchenDispatch: jsonb('kitchen_dispatch').$type<Record<string, unknown>>().notNull().default({}),
  reviewNotes: text('review_notes'),
  rejectedReason: text('rejected_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
});

export const mcpShortlisted = pgTable('mcp_shortlisted', {
  swiggyRestaurantId: text('swiggy_restaurant_id').primaryKey(),
  name: text('name').notNull(),
  cuisines: jsonb('cuisines').$type<string[]>().notNull().default([]),
  area: text('area'),
  rating: text('rating'),
  sla: text('sla'),
  costForTwo: text('cost_for_two'),
  shortlistedAt: timestamp('shortlisted_at', { withTimezone: true }).notNull().defaultNow(),
});

export const mcpSearchHistory = pgTable('mcp_search_history', {
  id: text('id').primaryKey(),
  query: text('query').notNull(),
  cuisine: text('cuisine'),
  location: text('location'),
  addressId: text('address_id'),
  resultCount: integer('result_count').notNull().default(0),
  success: boolean('success').notNull().default(true),
  timestamp: timestamp('timestamp', { withTimezone: true }).notNull().defaultNow(),
});

export const mcpActivityLogs = pgTable('mcp_activity_logs', {
  id: text('id').primaryKey(),
  toolName: text('tool_name').notNull(),
  timestamp: timestamp('timestamp', { withTimezone: true }).notNull().defaultNow(),
  success: boolean('success').notNull(),
  durationMs: integer('duration_ms').notNull(),
  requestSummary: text('request_summary').notNull(),
  responseSummary: text('response_summary').notNull(),
  errorDetails: text('error_details'),
  httpStatus: integer('http_status'),
});

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    timestamp: timestamp('timestamp', { withTimezone: true }).notNull().defaultNow(),
    actor: text('actor').notNull(),
    action: text('action').notNull(),
    outcome: text('outcome').notNull(),
    ip: text('ip').notNull(),
    detail: text('detail').notNull(),
  },
  (t) => [index('audit_logs_ts_idx').on(t.timestamp)]
);

export const failedHandovers = pgTable('failed_handovers', {
  id: text('id').primaryKey(),
  timestamp: timestamp('timestamp', { withTimezone: true }).notNull().defaultNow(),
  riderId: text('rider_id').notNull(),
  pickupPointId: text('pickup_point_id'),
  reason: text('reason').notNull(),
  qrSnippet: text('qr_snippet').notNull(),
});

export const qrPasses = pgTable(
  'qr_passes',
  {
    passId: text('pass_id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.orderId, { onDelete: 'cascade' }),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    tokenCiphertext: text('token_ciphertext'),
    tokenPrefix: text('token_prefix').notNull(),
    mealDate: text('meal_date').notNull(),
    slotId: text('slot_id').notNull(),
    batchId: text('batch_id'),
    pickupPointId: text('pickup_point_id').notNull(),
    status: text('status').notNull().default('active'), // active | redeemed | expired | revoked
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull(),
    validUntil: timestamp('valid_until', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),
    redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
    redeemedByRiderId: text('redeemed_by_rider_id'),
  },
  (t) => [
    uniqueIndex('qr_passes_token_hash_uidx').on(t.tokenHash),
    uniqueIndex('qr_passes_one_active_per_order_uidx')
      .on(t.orderId)
      .where(sql`${t.status} = 'active'`),
    index('qr_passes_order_idx').on(t.orderId),
    index('qr_passes_student_idx').on(t.studentId),
    index('qr_passes_date_idx').on(t.mealDate),
    check('qr_passes_status_chk', sql`${t.status} IN ('active','redeemed','expired','revoked')`),
    check('qr_passes_redeemed_ts_chk', sql`${t.status} <> 'redeemed' OR ${t.redeemedAt} IS NOT NULL`),
  ]
);

export const deliveryEvents = pgTable(
  'delivery_events',
  {
    eventId: text('event_id').primaryKey(),
    orderId: text('order_id'),
    passId: text('pass_id'),
    studentId: text('student_id'),
    riderId: text('rider_id'),
    actorId: text('actor_id'),
    actorRole: text('actor_role'),
    batchId: text('batch_id'),
    pickupPointId: text('pickup_point_id'),
    mealDate: text('meal_date'),
    slotId: text('slot_id'),
    result: text('result').notNull(), // success | rejected | override | issued | revoked
    errorCode: text('error_code'),
    failureReason: text('failure_reason'),
    correlationId: text('correlation_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('delivery_events_order_idx').on(t.orderId),
    index('delivery_events_pass_idx').on(t.passId),
    index('delivery_events_rider_idx').on(t.riderId),
    index('delivery_events_created_idx').on(t.createdAt),
  ]
);

export const contactInquiries = pgTable('contact_inquiries', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  role: text('role').notNull(),
  message: text('message').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const mcpSyncedMenus = pgTable('mcp_synced_menus', {
  partnerId: text('partner_id').primaryKey(),
  swiggyRestaurantId: text('swiggy_restaurant_id').notNull(),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  lastPublishedAt: timestamp('last_published_at', { withTimezone: true }),
  syncHistory: jsonb('sync_history').$type<Array<Record<string, unknown>>>().notNull().default([]),
  importedItems: jsonb('imported_items').$type<Array<Record<string, unknown>>>().notNull().default([]),
  publishedItems: jsonb('published_items').$type<Array<Record<string, unknown>>>().notNull().default([]),
});

export const mcpTokens = pgTable('mcp_tokens', {
  id: text('id').primaryKey(), // 'default'
  accessToken: text('access_token').notNull(),
  refreshToken: text('refresh_token'),
  tokenType: text('token_type').notNull().default('Bearer'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  scope: text('scope'),
  obtainedAt: timestamp('obtained_at', { withTimezone: true }).notNull().defaultNow(),
  authMode: text('auth_mode').notNull(),
});

export const mcpOauthClients = pgTable('mcp_oauth_clients', {
  redirectUri: text('redirect_uri').primaryKey(),
  clientId: text('client_id').notNull(),
  clientSecret: text('client_secret'),
  registeredAt: timestamp('registered_at', { withTimezone: true }).notNull().defaultNow(),
});

export const mcpOauthStates = pgTable('mcp_oauth_states', {
  state: text('state').primaryKey(),
  codeVerifier: text('code_verifier').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

export const systemSettings = pgTable('system_settings', {
  id: text('id').primaryKey(), // 'default'
  campusName: text('campus_name').notNull(),
  cutoffTime: text('cutoff_time').notNull().default('20:00'),
  maxBatchCapacity: integer('max_batch_capacity').notNull().default(60),
  maintenanceMode: boolean('maintenance_mode').notNull().default(false),
  requirePartnerApprovalBeforeSync: boolean('require_partner_approval_before_sync').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const pricingVersions = pgTable('pricing_versions', {
  version: integer('version').primaryKey(),
  config: jsonb('config').$type<Record<string, unknown>>().notNull(),
  updatedBy: text('updated_by').notNull(),
  note: text('note').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
