export type OnboardingStatus =
  | 'Discovered'
  | 'Shortlisted'
  | 'Contacted'
  | 'Verification Pending'
  | 'Approved'
  | 'Rejected';

export interface McpToolSchema {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpActivityLog {
  id: string;
  toolName: string;
  timestamp: string;
  success: boolean;
  durationMs: number;
  requestSummary: string;
  responseSummary: string;
  errorDetails?: string;
  httpStatus?: number;
}

export interface SwiggyAddress {
  id: string;
  label?: string;
  addressLine?: string;
  area?: string;
  city?: string;
  lat?: number;
  lng?: number;
  raw?: unknown;
}

export interface SwiggyRestaurantSummary {
  swiggyRestaurantId: string;
  name: string;
  cuisines: string[];
  area?: string;
  locality?: string;
  rating?: string;
  totalRatings?: string;
  sla?: string;
  costForTwo?: string;
  isVeg?: boolean;
  availabilityStatus?: string;
  imageUrl?: string;
  raw?: unknown;
}

export interface SwiggyMenuVariant {
  name: string;
  priceInr?: number;
  isDefault?: boolean;
}

export interface SwiggyMenuItem {
  swiggyItemId: string;
  name: string;
  category: string;
  description?: string;
  isVeg?: boolean;
  priceInr?: number;
  inStock?: boolean;
  imageUrl?: string;
  variants: SwiggyMenuVariant[];
  raw?: unknown;
}

export interface SwiggyMenuResult {
  restaurant: SwiggyRestaurantSummary;
  categories: string[];
  items: SwiggyMenuItem[];
  nextCursor?: string | null;
  hasMore: boolean;
  totalCount?: number;
  rawSummary?: string;
}

export interface ShortlistedRestaurant {
  swiggyRestaurantId: string;
  name: string;
  cuisines: string[];
  area?: string;
  rating?: string;
  sla?: string;
  costForTwo?: string;
  shortlistedAt: string;
}

export interface SearchHistoryEntry {
  id: string;
  query: string;
  cuisine?: string;
  location?: string;
  addressId?: string;
  resultCount: number;
  success: boolean;
  timestamp: string;
}

export interface PartnerContact {
  ownerName: string;
  phone: string;
  email: string;
  managerName?: string;
}

export interface PartnerOperatingSlots {
  dinnerPrepStart: string;
  cutoffTime: string;
  dispatchWindow: string;
  maxBatchCapacity: number;
}

export interface PartnerKitchenDispatch {
  kitchenAddress: string;
  fssaiNumber: string;
  packagingType: string;
  stagingBay: string;
  notes?: string;
}

export interface CampusPartnerApplication {
  partnerId: string;
  swiggyRestaurantId: string;
  restaurantName: string;
  cuisines: string[];
  area?: string;
  status: OnboardingStatus;
  contact: PartnerContact;
  operatingSlots: PartnerOperatingSlots;
  kitchenDispatch: PartnerKitchenDispatch;
  reviewNotes?: string;
  rejectedReason?: string;
  createdAt: string;
  updatedAt: string;
  approvedAt?: string;
}

export interface SyncedMenuItem extends SwiggyMenuItem {
  selectedForCampus: boolean;
  approvedForCampus: boolean;
  campusPriceInr?: number;
}

export interface MenuSyncHistoryEntry {
  syncedAt: string;
  itemCount: number;
  success: boolean;
  error?: string;
}

export interface PartnerMenuSyncRecord {
  partnerId: string;
  swiggyRestaurantId: string;
  lastSyncedAt?: string;
  lastPublishedAt?: string;
  syncHistory: MenuSyncHistoryEntry[];
  importedItems: SyncedMenuItem[];
  publishedItems: SyncedMenuItem[];
}

export interface CampusDbState {
  shortlisted: ShortlistedRestaurant[];
  searchHistory: SearchHistoryEntry[];
  partners: CampusPartnerApplication[];
  syncedMenus: Record<string, PartnerMenuSyncRecord>;
  activityLogs: McpActivityLog[];
}

export interface OAuthTokenBundle {
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  expiresAt?: number;
  scope?: string;
  obtainedAt: string;
  authMode: 'oauth2_pkce' | 'env_token' | 'manual_token';
}

export interface OAuthClientRegistration {
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  registeredAt: string;
}
