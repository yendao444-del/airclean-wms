export interface Product {
  id: number;
  sku: string;
  barcode?: string;
  name: string;
  description?: string;
  categoryId?: number;
  category?: Category;
  price: number;
  cost: number;
  stock: number;
  minStock: number;
  maxStock?: number;
  unit: string;
  weight?: number;
  images?: string;
  variants?: string;
  isCombo?: boolean;
  comboItems?: string; // JSON: [{sku: string, quantity: number}]
  status: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ComboProduct {
  id: number;
  sku: string;
  name: string;
  price: number;
  cost: number;
  stock: number;
  items: string; // JSON: [{productId, variantIndex, quantity, sku, productName, variantName}]
  status: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Category {
  id: number;
  name: string;
  description?: string;
  parentId?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ActivityLog {
  id: number;
  module: string;
  action: string;
  recordId?: number;
  recordName?: string;
  changes?: any; // Can be object (will be stringified) or string
  description: string;
  userName: string;
  userId?: number;
  timestamp: Date;
  severity: string;
  ipAddress?: string;
  deviceInfo?: string;
}

export interface ActivityLogFilters {
  module?: string;
  action?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}

export interface ActivityLogStats {
  total: number;
  byModule: { module: string; _count: number }[];
  byAction: { action: string; _count: number }[];
  recent: ActivityLog[];
}

export interface DatabaseImportStats {
  categories: number;
  products: number;
  suppliers: number;
  purchases: number;
  customers: number;
  orders: number;
  expenses: number;
}

export interface StockMutationPayload {
  sku: string;
  quantity: number;
  isAdd?: boolean;
  allowMissing?: boolean;
  logContext: {
    type: string;
    referenceType: "XUAT" | "HOAN" | "CAN_BANG" | "MANUAL_ADJUST";
    reference: string;
    note: string;
    createdBy?: string;
  };
}

export interface AttendanceDevice {
  id: number;
  deviceId: string;
  deviceCode: string;
  machineName: string;
  requesterUserId?: number | null;
  requesterName?: string | null;
  keyFingerprint?: string | null;
  keyProvider?: string | null;
  tpmAvailable?: boolean;
  macAddress?: string | null;
  publicIp?: string | null;
  networkName?: string | null;
  networkVerified?: boolean;
  appVersion?: string | null;
  platform?: string | null;
  status: 'unregistered' | 'approved' | 'rejected' | 'revoked' | string;
  firstSeenAt: string | Date;
  lastSeenAt: string | Date;
  approvedAt?: string | Date | null;
  approvedByName?: string | null;
  rejectedAt?: string | Date | null;
  revokedAt?: string | Date | null;
}

export interface AttendanceDeviceAccessLog {
  id: number;
  attendanceDeviceId?: number | null;
  deviceId: string;
  deviceCode: string;
  machineName: string;
  userId?: number | null;
  userName?: string | null;
  eventType: string;
  publicIp?: string | null;
  localIp?: string | null;
  macAddress?: string | null;
  networkName?: string | null;
  networkVerified: boolean;
  appVersion?: string | null;
  platform?: string | null;
  occurredAt: string | Date;
}

export interface AttendanceApprovedNetwork {
  id: string;
  name: string;
  publicIps: string[];
  enabled: boolean;
}

export interface AnnouncementRecipientState {
  deliveredAt?: string;
  readAt?: string | null;
  acknowledgedAt?: string | null;
  snoozedUntil?: string | null;
  acknowledgementRequired?: boolean;
}

export interface Announcement {
  id: number;
  source?: "announcement" | "personal";
  eventKey?: string | null;
  title: string;
  summary: string;
  content: string;
  category: string;
  severity: string;
  status: string;
  audienceRoles?: string | null;
  effectiveAt?: string | null;
  publishedAt: string;
  expiresAt?: string | null;
  requireAcknowledgement: boolean;
  version: number;
  policyCode?: string | null;
  issuer?: string | null;
  createdByName?: string | null;
  metadata?: Record<string, unknown> | null;
  recipient?: AnnouncementRecipientState | null;
}

export interface AnnouncementRecipientAudit {
  id: number;
  username: string;
  fullName: string;
  role: string;
  required?: boolean;
  deliveredAt?: string | null;
  readAt?: string | null;
  acknowledgedAt?: string | null;
}

export interface AttendanceRewardMonthlySummary {
  periodKey: string;
  scheduledDays: number;
  completedDays: number;
  onTimeDays: number;
  lateDays: number;
  absentDays: number;
  targetDays: number;
  requiredRate: number;
  onTimeRate: number;
  eligibleEmployee: boolean;
  ineligibleReason?: string | null;
  qualified: boolean;
  rewardAmount: number;
  qualifiedAt?: string | null;
  complete: boolean;
}

export interface AttendanceRewardSummary {
  employeeId: number;
  periodKey: string;
  enabled: boolean;
  currentStreak: number;
  currentStreakStartDate?: string | null;
  bestStreak: number;
  badgeUnlocked: boolean;
  badgeStreakDays: number;
  waiver: {
    eligible: boolean;
    earnedAt?: string | null;
    upgraded: boolean;
    upgradedAt?: string | null;
    used: boolean;
    usedAt?: string | null;
    revoked?: boolean;
    available: boolean;
    streakDays: number;
    lateMaxMinutes: number;
    baseLateMaxMinutes: number;
    upgradeStreakDays: number;
    upgradeLateMaxMinutes: number;
    maxPerPeriod: number;
  };
  monthly: AttendanceRewardMonthlySummary;
  statuses: Record<string, { status: string; sessions: Array<{ session: string; status: string; logId?: number | string; timestamp?: string }> }>;
  evaluatedAt: string;
}

export interface StockMutationResult {
  success: boolean;
  skipped?: boolean;
  data?: Product;
  error?: string;
}

export interface ElectronAPI {
  support: {
    captureScreenshot: () => Promise<{
      success: boolean;
      data?: { dataUrl: string };
      error?: string;
    }>;
    getDesktopSource: () => Promise<{
      success: boolean;
      data?: { sourceId: string };
      error?: string;
    }>;
    reportIssue: (data: {
      description?: string;
      module?: string;
      route?: string;
      errorMessage?: string;
      employeeName?: string;
      screenshotBase64?: string;
      videoBase64?: string;
    }) => Promise<{
      success: boolean;
      data?: { reportId: string; queued: boolean; queueId?: string };
      warning?: string;
      error?: string;
    }>;
    syncQueue: () => Promise<{
      success: boolean;
      data?: { sent: number; pending: number };
      error?: string;
    }>;
    getBotConfig?: () => Promise<{
      success: boolean;
      data?: {
        configured: boolean;
        tokenMasked: string;
        chatId: string;
        updatedAt: string | null;
        updatedBy: string;
        envOverride: boolean;
        pendingReports: number;
      };
      error?: string;
    }>;
    saveBotConfig?: (data: { token?: string; chatId: string }) => Promise<{
      success: boolean;
      data?: { sent: number; pending: number };
      error?: string;
    }>;
    testBotConfig?: () => Promise<{ success: boolean; error?: string }>;
  };
  mobileScanTest: {
    start: () => Promise<{ success: boolean; url: string; token: string; address: string; secure: boolean }>;
    stop: () => Promise<{ success: boolean }>;
    onReceived: (callback: (data: { code: string; employee: string; deviceId: string; status: 'success' | 'fail'; message: string; at: string }) => void) => () => void;
    onDevice: (callback: (data: { deviceId: string; employee?: string; connected: boolean }) => void) => () => void;
  };
  mobileEvidenceTest: {
    start: (session: { employee: string; tasks: Array<{ id: string; title: string; category: string; dueTime: string; requiredCount: number }> }) => Promise<{ success: boolean; url: string; address: string; secure: boolean; expiresAt: number; employee: string; tasks: Array<{ id: string; title: string; category: string; dueTime: string; requiredCount: number }> }>;
    stop: () => Promise<{ success: boolean }>;
    onReceived: (callback: (data: { id: string; taskId: string; taskTitle: string; requiredCount: number; name: string; mimeType: string; size: number; dataUrl: string; at: string }) => void) => () => void;
  };
  products: {
    getAll: () => Promise<{
      success: boolean;
      data?: Product[];
      error?: string;
    }>;
    getForAdmin?: () => Promise<{
      success: boolean;
      data?: Product[];
      error?: string;
    }>;
    getCatalogForPurchase?: () => Promise<{
      success: boolean;
      data?: Product[];
      error?: string;
    }>;
    getCatalogForSale?: () => Promise<{
      success: boolean;
      data?: Product[];
      error?: string;
    }>;
    getPackingCatalog?: () => Promise<{
      success: boolean;
      data?: Array<Pick<Product, 'sku' | 'name' | 'variants'>>;
      error?: string;
    }>;
    getForStockAlerts?: () => Promise<{
      success: boolean;
      data?: Product[];
      error?: string;
    }>;
    getInventoryCatalog?: () => Promise<{
      success: boolean;
      data?: Product[];
      error?: string;
    }>;
    getById: (
      id: number,
    ) => Promise<{ success: boolean; data?: Product; error?: string }>;
    create: (
      data: Partial<Product>,
    ) => Promise<{ success: boolean; data?: Product; error?: string }>;
    update: (
      id: number,
      data: Partial<Product> & {
        expectedUpdatedAt?: string;
        comboUpdates?: Array<{ id: number; sku: string; name: string; price: number; quantity?: number }>;
      },
    ) => Promise<{ success: boolean; data?: Product; error?: string; conflict?: boolean }>;
    delete: (id: number) => Promise<{ success: boolean; error?: string }>;
    getTopSelling?: (args?: {
      limit?: number;
    }) => Promise<{
      success: boolean;
      data?: Array<{
        productId: number | string;
        productName: string;
        soldQty: number;
      }>;
      error?: string;
    }>;
    getStockCheckActivity?: () => Promise<{
      success: boolean;
      data?: Array<{ productId: number | string; lastSaleAt: string }>;
      error?: string;
    }>;
    onStockChanged?: (callback: (data: any) => void) => () => void;
  };
  packagePacking: {
    inventory: () => Promise<{ success: boolean; data?: import('./packagePacking').PackingLot[]; error?: string }>;
    list: (payload: { workDate: string }) => Promise<{ success: boolean; data?: import('./packagePacking').PackingAssignment[]; error?: string }>;
    create: (payload: { workDate: string; requestKey: string; code: string; packerId?: number; packerIds?: number[]; requestedQty: number; components: Array<{ sku: string; quantity: number }> }) => Promise<{ success: boolean; data?: import('./packagePacking').PackingAssignment | import('./packagePacking').PackingAssignment[]; error?: string }>;
    update: (payload: { workDate: string; id: string; revision: number; action: 'draft' | 'submit' | 'accept' | 'return' | 'delete' | 'edit'; quantity?: number | null; requestedQty?: number; code?: string; components?: Array<{ sku: string; name?: string; unit?: string; quantity: number }>; packerId?: number }) => Promise<{ success: boolean; data?: import('./packagePacking').PackingAssignment; error?: string }>;
    suggestions: (payload: { days: number }) => Promise<{ success: boolean; data?: import('./packagePacking').PackingSuggestionResult; error?: string }>;
  };
  packingPlan: {
    get: () => Promise<{ success: boolean; data?: import('./packagePacking').PackingPlan; error?: string }>;
    update: (payload: { key: string; components: Array<{ sku: string; quantity: number }>; label?: string; target?: number | null; owner?: string | null }) => Promise<{ success: boolean; data?: import('./packagePacking').PackingPlanEntry; error?: string }>;
    assign: (payload: { assignments: Array<{ key: string; components: Array<{ sku: string; quantity: number }>; label?: string; owner: string | null; target?: number | null }> }) => Promise<{ success: boolean; data?: { assigned: number }; error?: string }>;
  };
  packedComboCheck: {
    history: (filters?: { startDate?: string; endDate?: string; packerUsername?: string; pattern?: string }) => Promise<{ success: boolean; data?: import('./packagePacking').PackedComboHistoryEntry[]; error?: string }>;
    get: () => Promise<{ success: boolean; data?: import('./packagePacking').PackedComboChecklist; error?: string }>;
    saveDraft: (payload: { items: import('./packagePacking').PackedComboCountInput[] }) => Promise<{ success: boolean; data?: { saved: number }; error?: string }>;
    /** mode "row": one pattern from the table, any time; default "full": every pattern of packerUsername. */
    submit: (payload: { mode?: 'row' | 'full' | 'spot'; packerUsername?: string; idempotencyKey: string; items: import('./packagePacking').PackedComboCountInput[] }) => Promise<{ success: boolean; data?: { items: unknown[]; addedLots?: string[]; late?: boolean; onBehalf?: boolean; duplicate?: boolean }; error?: string }>;
    saveConfig: (payload: import('./packagePacking').PackedComboCheckSettings) => Promise<{ success: boolean; data?: unknown; error?: string }>;
  };
  prepack: {
    list: (filters?: { status?: string; evidenceStartDate?: string; evidenceEndDate?: string; workDateKey?: string }) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    saveDraft: (data: { batchId: number; workDateKey: string; quantity: number | null }) => Promise<{ success: boolean; data?: any; error?: string }>;
    history: (filters?: { startDate?: string; endDate?: string; packerUsername?: string }) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    create: (data: any) => Promise<{ success: boolean; data?: any; createdCount?: number; skippedCount?: number; error?: string }>;
    updateTarget: (data: any) => Promise<{ success: boolean; data?: any; error?: string }>;
    deleteTarget: (batchId: number) => Promise<{ success: boolean; error?: string }>;
    reportActual: (data: { reports: Array<{ batchId: number; reportedQty: number }> }) => Promise<{ success: boolean; data?: any; error?: string }>;
    submitEvidence: (data: any) => Promise<{ success: boolean; data?: any; error?: string }>;
    accept: (data: any) => Promise<{ success: boolean; data?: any; error?: string }>;
    issue: (data: any) => Promise<{ success: boolean; data?: any; error?: string }>;
    getEvidenceUrl: (
      batchId: number,
      evidenceId: number,
    ) => Promise<{ success: boolean; data?: { url: string }; error?: string }>;
    startMobileEvidence: (batchId?: number) => Promise<{ success: boolean; url?: string; secure?: boolean; connecting?: boolean; employee?: string; productName?: string; expiresAt?: number; address?: string; error?: string }>;
    stopMobileEvidence: () => Promise<{ success: boolean; error?: string }>;
    onMobileEvidenceUpdated: (callback: (data: { batchId: number; submittedAt: string }) => void) => () => void;
    onMobileEvidenceUrlUpdated: (callback: (data: { url: string; secure: boolean; connecting: boolean; error?: string }) => void) => () => void;
  };
  categories: {
    getAll: () => Promise<{
      success: boolean;
      data?: Category[];
      error?: string;
    }>;
    create: (
      data: Partial<Category>,
    ) => Promise<{ success: boolean; data?: Category; error?: string }>;
    update: (
      id: number,
      data: Partial<Category>,
    ) => Promise<{ success: boolean; data?: Category; error?: string }>;
    delete: (id: number) => Promise<{ success: boolean; error?: string }>;
  };

  activityLog: {
    getAll: (
      filters?: ActivityLogFilters,
    ) => Promise<{ success: boolean; data?: ActivityLog[]; error?: string }>;
    create: (
      data: Partial<ActivityLog>,
    ) => Promise<{ success: boolean; data?: ActivityLog; error?: string }>;
    getByRecord: (params: {
      module: string;
      recordId: number;
    }) => Promise<{ success: boolean; data?: ActivityLog[]; error?: string }>;
    getStats: () => Promise<{
      success: boolean;
      data?: ActivityLogStats;
      error?: string;
    }>;
  };
  dashboard: {
    getSummary: (filters: {
      from: string;
      to: string;
      prevFrom: string;
      prevTo: string;
      chartFrom: string;
      chartTo: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
  };
  orders: {
    getUnified: (args: any) => Promise<{
      success: boolean;
      data?: any;
      error?: string;
    }>;
    getSummary: (args: any) => Promise<{
      success: boolean;
      data?: any;
      error?: string;
    }>;
    getDailyStats: (args: any) => Promise<{
      success: boolean;
      data?: Array<{ date: string; revenue: number; orders: number }>;
      error?: string;
    }>;
    getProductDetails: (args: any) => Promise<{
      success: boolean;
      data?: any[];
      error?: string;
    }>;
  };
  purchases: {
    getAll: (filters?: {
      since?: string;
      limit?: number;
    }) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    getVatPenaltyReadModel?: (filters?: { since?: string }) => Promise<{
      success: boolean;
      data?: any[];
      error?: string;
    }>;
    getVatAlertSummary: () => Promise<{
      success: boolean;
      data?: any[];
      error?: string;
    }>;
    getMyVatPenaltyAlerts: () => Promise<{
      success: boolean;
      data?: Array<{
        id: number;
        poNumber: string;
        supplierName: string;
        purchaseDate: string;
        fineDate: string;
        fineAmount: number;
      }>;
      error?: string;
    }>;
    create: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    update: (
      id: number,
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    repairMissingPrices: (
      purchaseId: number,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    delete: (id: number) => Promise<{ success: boolean; error?: string }>;
    uploadVATInvoice: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    uploadCompanyVATInvoice: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    setCompanyVatStatus: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    deleteCompanyVATInvoice: (data: {
      purchaseId: number;
      companyGroup: string;
    }) => Promise<{ success: boolean; error?: string }>;
    uploadVatGroupInvoice: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    uploadImportReceipt: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    deleteImportReceipt: (
      id: number,
    ) => Promise<{ success: boolean; error?: string }>;
    deleteVatInvoice: (
      id: number,
    ) => Promise<{ success: boolean; error?: string }>;
    createVatGroup: (data: {
      purchaseIds: number[];
      purchaseRevisions: Record<string, Date | string | undefined>;
      note?: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    removeVatGroup: (data: {
      purchaseId: number;
      expectedUpdatedAt: Date | string | undefined;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    markAsThht: (
      purchaseId: number,
      revert?: boolean,
      expectedUpdatedAt?: Date | string,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    getImportReceiptFileData: (
      purchaseId: number,
    ) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    getImportReceiptPreviewData: (
      purchaseId: number,
    ) => Promise<{
      success: boolean;
      data?: { driveUrls: string[]; localFiles: any[] };
      error?: string;
    }>;
  };
  handlingUnits: {
    getShiftCheckHistory: (data: { from?: string; to?: string }) => Promise<{
      success: boolean;
      data?: { records: import('../components/ShiftCheckHistory').ShiftCheckRecord[]; total: number; truncated: boolean };
      error?: string;
    }>;
    getCheckHistory: (options: { sku: string }) => Promise<{ success: boolean; data?: import('../lib/handlingUnitHistory').HandlingUnitHistoryEntry[]; error?: string }>;
    getReconciliation: (sku: string) => Promise<{ success: boolean; data?: import('./handlingUnitReconciliation').ReconciliationPreview; error?: string }>;
    confirmReconciliation: (data: import('./handlingUnitReconciliation').ReconciliationPayload) => Promise<{ success: boolean; data?: { duplicate?: boolean }; error?: string }>;
    getWorkspace: (options?: { purpose?: 'stock-check' }) => Promise<{
      success: boolean;
      data?: {
        catalog: any[];
        register: any[];
        packagingSpecs?: any[];
        qrLabels?: any[];
        suppliers?: any[];
        recentTransactions?: any[];
        packedInventory?: import('./packagePacking').PackingLot[];
        hiddenSkus?: string[];
      };
      error?: string;
    }>;
    createUnits: (
      records: any[],
    ) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    issueQrLabels: (data: {
      sku: string;
      packagingName: string;
      baseUnit: string;
      conversionFactor: number;
      quantity: number;
      supplierId: number;
      location: { zone: string; rack?: string };
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    resolveQrLabel: (
      code: string,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    exportLabelsPdf: (data?: { fileName?: string; labelSize?: "A6" | "A7" }) => Promise<{
      success: boolean;
      data?: { path: string };
      error?: string;
    }>;
    markQrLabelsPrinted: (
      codes: string[],
    ) => Promise<{ success: boolean; data?: { count: number }; error?: string }>;
    markQrLabelsReceived: (
      codes: string[],
    ) => Promise<{ success: boolean; data?: { count: number; codes: string[] }; error?: string }>;
    quickReceive: (data: any) => Promise<{
      success: boolean;
      duplicate?: boolean;
      data?: { purchases: any[]; unitCodes: string[] };
      error?: string;
    }>;
    splitUnit: (data: {
      code: string;
      childQuantities: number[];
      packagingName?: string;
      location?: { zone?: string; rack?: string };
      expectedRemainingQuantity: number;
      idempotencyKey: string;
    }) => Promise<{
      success: boolean;
      duplicate?: boolean;
      data?: { parent: any; children: any[]; childCodes: string[] };
      error?: string;
    }>;
    saveRegister: (
      records: any[],
    ) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    unsealUnit: (data: {
      code: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    sealUnit: (data: {
      code: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    pickUnit: (data: {
      code: string;
      quantity: number;
      destination?: "PACKING" | "LOOSE" | "OUTBOUND" | "QUARANTINE";
      note?: string;
      idempotencyKey?: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    mergeReturnUnit: (data: {
      sourceCode: string;
      targetCode: string;
      quantity: number;
      allowLooseRepack?: boolean;
      idempotencyKey: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    requestFinalCheck: (data: {
      code: string;
      idempotencyKey?: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    finalizePick: (data: {
      code: string;
      actualQuantity: number;
      expectedQuantity?: number;
      destination?: "PACKING" | "LOOSE" | "OUTBOUND" | "QUARANTINE";
      note?: string;
      idempotencyKey?: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    finalizeShiftCheck: (data: {
      items: Array<{
        code: string;
        expectedQuantity: number;
        expectedUpdatedAt?: string;
        actualQuantity: number;
        reason?: string;
        note?: string;
      }>;
      shift?: "midday" | "evening";
      idempotencyKey?: string;
      fullChecklist?: boolean;
      snapshotAt?: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    setHiddenSkus: (data: { skus: string[]; hidden: boolean }) => Promise<{ success: boolean; data?: { hiddenSkus: string[] }; error?: string }>;
    setShiftCheckThreshold: (data: { productId: number; percent: number }) => Promise<{ success: boolean; data?: any; error?: string }>;
    setShiftCheckScope: (data: {
      productIds: number[] | null;
      shiftMode?: "morning" | "afternoon" | "both";
      fineAmount?: number;
      minThresholdPercent?: number;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    moveUnit: (data: {
      code: string;
      location: any;
      note?: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    updateUnit: (data: {
      code: string;
      packagingName: string;
      initialQuantity: number;
      remainingQuantity: number;
      expectedRemainingQuantity?: number;
      location: { zone?: string; rack?: string };
      note?: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    deleteUnit: (data: {
      code: string;
      reason?: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    getTelegramStatus: () => Promise<{
      success: boolean;
      data?: {
        isRunning: boolean;
        isPollingOwner: boolean;
        pollingOwner: string;
        nodeLabel: string;
        nodeRole: "production" | "development";
        nodePriority: number;
        tokenConfigured: boolean;
        takeoverTimeoutSeconds: number;
        botUsername: string;
        defaultChatId: string;
        groupChatId: string | null;
        groupTitle: string;
        isGroupConnected: boolean;
        lastPollAt: string | null;
        lastError: string | null;
      };
      error?: string;
    }>;
    sendTelegramTest: (data: {
      text: string;
      chatId?: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    onChanged: (callback: (data: any) => void) => () => void;
  };
  suppliers: {
    getAll: () => Promise<{ success: boolean; data?: any[]; error?: string }>;
    create: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    update: (
      id: number,
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    delete: (id: number) => Promise<{ success: boolean; error?: string }>;
    deactivate: (
      id: number,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    reactivate: (
      id: number,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
  };
  goodsCompanies: {
    getAll: () => Promise<{ success: boolean; data?: any[]; error?: string }>;
    create: (data: {
      name: string;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    update: (
      id: string,
      data: { name: string },
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    delete: (id: string) => Promise<{ success: boolean; error?: string }>;
    setProductCompany: (data: {
      productId: number;
      companyId?: string | null;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
  };
  database: {
    exportAll: () => Promise<{
      success: boolean;
      data?: string;
      error?: string;
    }>;
    importAll: () => Promise<{
      success: boolean;
      data?: DatabaseImportStats;
      error?: string;
    }>;
  };
  system: {
    backup: () => Promise<{
      success: boolean;
      data?: { path: string; size: number; filename: string };
      error?: string;
    }>;
    listBackups: () => Promise<{
      success: boolean;
      data?: Array<{
        filename: string;
        path: string;
        size: number;
        createdAt: Date;
        modifiedAt: Date;
      }>;
      error?: string;
    }>;
    restore: (
      backupPath: string,
    ) => Promise<{
      success: boolean;
      data?: {
        restoreDir: string;
        filesRestored: number;
        safetyBackup: string;
        message: string;
      };
      error?: string;
    }>;
    browseAndRestore: () => Promise<{
      success: boolean;
      data?: { filePath: string; message: string };
      error?: string;
    }>;
    inspectBackup: (
      backupPath: string,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    deleteBackup: (
      backupPath: string,
    ) => Promise<{ success: boolean; error?: string }>;
      getInfo: (options?: { includeAttendanceDevice?: boolean }) => Promise<{
      success: boolean;
      data?: {
        dbStatus: string;
        machineName: string;
        environment: string;
        platform: string;
        appVersion: string;
        nodeVersion: string;
        electronVersion: string;
        attendanceDevice?: AttendanceDevice;
      };
      error?: string;
    }>;
  };
  attendanceDevices: {
    current: () => Promise<{
      success: boolean;
      data?: {
        registryAvailable: boolean;
        allowed: boolean;
        status?: string;
        deviceCode?: string;
        machineName?: string;
      };
      error?: string;
    }>;
    list: () => Promise<{
      success: boolean;
      data?: {
        phase: 'enforce';
        enforcementEnabled: boolean;
        registryAvailable?: boolean;
        counts: {
          total: number;
          unregistered: number;
          approved: number;
          revoked: number;
          warnings: number;
          online: number;
        };
        devices: AttendanceDevice[];
      };
      error?: string;
    }>;
    history: (params: { deviceId: string; limit?: number }) => Promise<{
      success: boolean;
      data?: { schemaAvailable: boolean; history: AttendanceDeviceAccessLog[] };
      error?: string;
    }>;
    getNetworkConfig: () => Promise<{
      success: boolean;
      data?: AttendanceApprovedNetwork[];
      error?: string;
    }>;
    saveNetworkConfig: (networks: AttendanceApprovedNetwork[]) => Promise<{
      success: boolean;
      data?: AttendanceApprovedNetwork[];
      error?: string;
    }>;
    approve: (id: number) => Promise<{ success: boolean; data?: AttendanceDevice; error?: string }>;
    reject: (id: number) => Promise<{ success: boolean; data?: AttendanceDevice; error?: string }>;
    revoke: (id: number) => Promise<{ success: boolean; data?: AttendanceDevice; error?: string }>;
  };
  dailyTasks: {
    list: (
      filters?: any,
    ) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    create: (
      taskData: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    createAssignments: (
      taskData: any,
      assignees: string[],
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    update: (
      id: number,
      updates: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    updateStatus: (
      id: number,
      status: string,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    archive: (
      id: number,
      reason?: string,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    deleteAssignment: (
      id: number,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    startMobileEvidence: (options?: { targetUsername?: string }) => Promise<{
      success: boolean;
      url?: string;
      secure?: boolean;
      connecting?: boolean;
      address?: string;
      employee?: string;
      operatedBy?: string | null;
      taskCount?: number;
      expiresAt?: number;
      error?: string;
    }>;
    stopMobileEvidence: () => Promise<{ success: boolean; error?: string }>;
    onMobileEvidenceUpdated: (
      callback: (data: { taskId: number; submittedAt: string }) => void,
    ) => () => void;
    onMobileEvidenceUrlUpdated: (
      callback: (data: { url: string; secure: boolean; connecting: boolean }) => void,
    ) => () => void;
    reviewEvidence: (
      taskId: number,
      approved: boolean,
      reviewContext?: { submittedAt?: string; evidenceKeys?: string[]; rejectionReason?: string },
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    requestAssignmentCompletion: (
      taskId: number,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    completeRegularTask: (
      taskId: number,
      payload: { verifier: string; assignee?: string },
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    addNote: (
      taskId: number,
      note: string,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    reopen: (
      taskId: number,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    completeAssignment: (
      taskId: number,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    saveCategories: (
      categories: any[],
      expectedCategories: any[] | null,
    ) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    getEvidenceImageUrl: (
      taskId: number,
      storagePath?: string,
    ) => Promise<{ success: boolean; data?: { url: string }; error?: string }>;
    getR2EvidenceImageUrl: (
      taskId: number,
      r2Key: string,
      mimeType?: string,
    ) => Promise<{ success: boolean; data?: { url: string }; error?: string }>;
    getR2EvidenceImageUrls: (
      taskId: number,
      images: Array<{ r2Key: string; mimeType?: string }>,
      requestId?: string,
    ) => Promise<{
      success: boolean;
      data?: {
        results: Array<{
          r2Key: string;
          success: boolean;
          data?: { bytes: ArrayBuffer; mimeType: string };
          error?: string;
        }>;
      };
      error?: string;
    }>;
    onR2EvidenceImageLoaded: (callback: (payload: {
      requestId: string;
      result: {
        r2Key: string;
        success: boolean;
        data?: { bytes: ArrayBuffer; mimeType: string };
        error?: string;
      };
    }) => void) => () => void;
    getDriveEvidenceImageUrl: (
      taskId: number,
      driveUrl: string,
      mimeType?: string,
    ) => Promise<{ success: boolean; data?: { url: string }; error?: string }>;
    getDriveEvidenceImageUrls: (
      taskId: number,
      images: Array<{ driveUrl: string; mimeType?: string }>,
      requestId?: string,
    ) => Promise<{
      success: boolean;
      data?: {
        results: Array<{
          driveUrl: string;
          success: boolean;
          data?: { url: string };
          error?: string;
        }>;
      };
      error?: string;
    }>;
    onDriveEvidenceImageLoaded: (
      callback: (data: {
        requestId: string;
        result: {
          driveUrl: string;
          success: boolean;
          data?: { url: string };
          error?: string;
        };
      }) => void,
    ) => () => void;
    listEvidencePenalties: (options?: {
      startDate?: string;
      endDate?: string;
    }) => Promise<{
      success: boolean;
      data?: any[];
      error?: string;
    }>;
    delete: (id: number) => Promise<{ success: boolean; error?: string }>;
    getStats: (
      filters?: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    resetDaily: () => Promise<{
      success: boolean;
      data?: {
        reset: boolean;
        dayChanged?: boolean;
        resetCount?: number;
        recurringAssignmentsCreated?: number;
        deadlineNormalized?: number;
        message: string;
      };
      error?: string;
    }>;
  };
  ecommerceExports: {
    getOperationalCounts: () => Promise<{
      success: boolean;
      data?: { total: number; pending: number; completed: number; mismatch: number; overdue: number; cancelled: number };
      error?: string;
    }>;
    getAll: (filters?: {
      since?: string;
      until?: string;
      sinceField?: string;
      limit?: number;
      search?: string;
      statusIn?: string[];
      statusNotIn?: string[];
      operationalState?: 'active' | 'overdue';
      compact?: boolean;
      skip?: number;
    }) => Promise<{
      success: boolean;
      data?: any[];
      hasMore?: boolean;
      error?: string;
    }>;
    findByScanCode: (code: string) => Promise<{
      success: boolean;
      data?: any | null;
      /** Every order of a marketplace merged parcel sharing the scanned tracking number. */
      group?: any[];
      error?: string;
    }>;
    getPackingReadModel?: (filters?: {
      since?: string;
      until?: string;
    }) => Promise<{
      success: boolean;
      data?: Array<{
        id: string;
        timestamp: string;
        orderNumber: string;
        platform: 'Shopee' | 'TikTok' | 'Web';
        customerName: string;
        packer: string;
        items: Array<{
          sku: string;
          productName: string;
          variant?: string;
          quantity: number;
          packingSourceSku?: string;
          packingUnits?: number;
        }>;
        totalSKU: number;
        status: 'completed' | 'issue';
      }>;
      revision?: string;
      cached?: boolean;
      error?: string;
    }>;
    getPackingPayrollSummary?: (filters?: {
      since?: string;
      until?: string;
      commission?: any;
    }) => Promise<{
      success: boolean;
      data?: Array<{
        id: string;
        timestamp: string;
        orderNumber: string;
        platform: 'Shopee' | 'TikTok' | 'Web';
        customerName: string;
        packer: string;
        orderCount?: number;
        items: Array<{
          sku: string;
          productName: string;
          quantity: number;
          packingLevel?: string;
          packingUnits?: number;
          packingUnitPrice?: number;
          packingIncome?: number;
        }>;
        totalSKU: number;
        status: 'completed' | 'issue';
      }>;
      revision?: string;
      cached?: boolean;
      error?: string;
    }>;
    getPackingRevision: (filters?: {
      since?: string;
      until?: string;
    }) => Promise<{
      success: boolean;
      data?: {
        count: number;
        latestId: number;
        updatedAt: string | null;
        revision: string;
      };
      error?: string;
    }>;
    create: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    update: (
      id: number,
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    completePickup: (
      id: number,
      data: {
        updatedAt?: string | Date;
        pickedBy?: string;
      },
    ) => Promise<{
      success: boolean;
      skipped?: boolean;
      reason?: string;
      data?: any;
      error?: string;
    }>;
    completePickupGroup: (
      trackingCode: string,
      data: { pickedBy?: string },
    ) => Promise<{
      success: boolean;
      data?: {
        trackingNumber: string;
        total: number;
        completed: any[];
        alreadyCompleted: any[];
      };
      error?: string;
    }>;
    resolveMismatch: (
      id: number,
      data: {
        action: 'cancel' | 'pickup';
        updatedAt?: string | Date;
        pickedBy?: string;
      },
    ) => Promise<{
      success: boolean;
      skipped?: boolean;
      reason?: string;
      data?: any;
      error?: string;
    }>;
    saveTelegramSettings: (data: {
      chatId?: string;
      apiToken?: string;
    }) => Promise<{ success: boolean; error?: string }>;
    nextTelegramOrderCounter: () => Promise<{
      success: boolean;
      data?: { date: string; counter: number };
      error?: string;
    }>;
    delete: (id: number) => Promise<{ success: boolean; error?: string }>;
    bulkDelete: (
      ids: number[],
    ) => Promise<{ success: boolean; data?: number; error?: string }>;
    deleteCancelled: () => Promise<{
      success: boolean;
      data?: number;
      error?: string;
    }>;
    deleteAll: () => Promise<{
      success: boolean;
      data?: number;
      error?: string;
    }>;
    getCompletedKeys: () => Promise<{
      success: boolean;
      data?: string[];
      error?: string;
    }>;
    checkExistingKeys: (data: {
      orderNumbers?: string[];
      ecommerceExportCodes?: string[];
    }) => Promise<{
      success: boolean;
      data?: { orderNumbers: string[]; ecommerceExportCodes: string[] };
      error?: string;
    }>;
    syncOrderPlacedAt: (
      records: Array<{ orderNumber: string; orderPlacedAt: string }>,
    ) => Promise<{
      success: boolean;
      data?: { ecommerceExports: number; orders: number };
      error?: string;
    }>;
    lookupSkusByProductNames: (productNames: string[]) => Promise<{
      success: boolean;
      data?: Record<string, string>;
      error?: string;
    }>;
    importSnapshot: (payload: {
      platform: "Shopee" | "TikTok";
      fileNames: string[];
      records: any[];
      allowEmptySnapshot?: boolean;
      reconcileMissing?: boolean;
      excludedOrderNumbers?: string[];
      snapshotKind?: "pending" | "shipping" | "unknown";
    }) => Promise<{
      success: boolean;
      data?: {
        batchId: number;
        imported: number;
        created: number;
        updated: number;
        skippedCompleted: number;
        skippedCancelled?: number;
        skippedUntracked?: number;
        shippingConfirmed?: number;
        mismatch: number;
        reconcileSkippedReason?: string | null;
      };
      error?: string;
    }>;
    getPackersByOrderNumbers: (
      orderNumbers: string[],
    ) => Promise<{
      success: boolean;
      data?: Record<string, string>;
      error?: string;
    }>;
    bulkCreate: (
      records: any[],
    ) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    selectFolder: () => Promise<{
      success: boolean;
      data?: string;
      error?: string;
    }>;
    loadExcelFiles: (
      folderPath: string,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    selectAndWatch: () => Promise<{
      success: boolean;
      data?: any;
      error?: string;
    }>;
    startWatch: (
      folderPath: string,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    stopWatch: () => Promise<{ success: boolean; error?: string }>;
    onNewFile: (
      callback: (data: { name: string; base64: string; path: string }) => void,
    ) => () => void;
  };
  carrierComplaints: {
    getConfig: () => Promise<{ success: boolean; data?: any; error?: string }>;
    saveConfig: (config: any) => Promise<{ success: boolean; data?: any; error?: string }>;
    reconcile: (data: { orders: any[] }) => Promise<{ success: boolean; data?: any; error?: string }>;
    getHistory: () => Promise<{ success: boolean; data?: any[]; error?: string }>;
    send: (data: any) => Promise<{ success: boolean; data?: any; message?: string; error?: string; reauthRequired?: boolean }>;
  };
  marketplaceOrders: {
    getAll: (filters?: {
      since?: string;
      search?: string;
      limit?: number;
    }) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    delete: (data: {
      id: number;
      userName?: string;
    }) => Promise<{ success: boolean; error?: string }>;
  };
  exportOrders: {
    getAll: (filters?: {
      since?: string;
      search?: string;
      limit?: number;
    }) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    saveWithStock: (data: {
      id?: number;
      idempotencyKey: string;
      customer: string;
      exportDate: string;
      status: string;
      notes?: string;
      items: Array<{
        sku: string;
        productName: string;
        color?: string;
        quantity: number;
        unitPrice: number;
      }>;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    create: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    update: (
      id: number,
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    delete: (
      id: number,
      options?: { idempotencyKey?: string },
    ) => Promise<{ success: boolean; error?: string }>;
    adjustStock: (data: StockMutationPayload) => Promise<StockMutationResult>;
  };
  posOrder: {
    create: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    getAll: (
      filters?: any,
    ) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    getById: (
      id: number,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    getBySkus: (
      skus: string[],
    ) => Promise<{ success: boolean; data?: any[]; error?: string }>;
  };
  returns: {
    getAll: (filters?: {
      since?: string;
      sinceField?: 'createdAt' | 'returnDate';
      compact?: boolean;
    }) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    create: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    update: (
      id: number,
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    updateWorkflow: (
      id: number,
      field: 'packer' | 'status' | 'faultParty',
      value: string | null,
      expectedUpdatedAt?: string | Date,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    updateWorkflowBulk: (
      updates: Array<{
        id: number;
        field: 'packer' | 'status' | 'faultParty';
        value: string | null;
        expectedUpdatedAt?: string | Date;
      }>,
    ) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    saveStatusList: (
      statuses: any[],
      expectedStatuses: any[] | null,
    ) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    addProcessNote: (
      id: number,
      note: string,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    delete: (id: number) => Promise<{ success: boolean; error?: string }>;
    bulkCreate: (
      records: any[],
    ) => Promise<{ success: boolean; data?: any[]; createdCount?: number; duplicateCount?: number; error?: string }>;
  };
  refunds: {
    getAll: (filters?: {
      since?: string;
      sinceField?: 'createdAt' | 'refundDate';
      limit?: number;
      compact?: boolean;
    }) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    create: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    update: (
      id: number,
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    updateStatus: (
      id: number,
      status: 'processing' | 'received' | 'lost',
      expectedUpdatedAt?: string | Date,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    delete: (id: number) => Promise<{ success: boolean; error?: string }>;
    bulkDelete: (
      ids: number[],
    ) => Promise<{ success: boolean; data?: number; error?: string }>;
    bulkCreate: (
      records: any[],
    ) => Promise<{ success: boolean; data?: any[]; createdCount?: number; duplicateCount?: number; error?: string }>;
    importFromFolder: () => Promise<{
      success: boolean;
      data?: any[];
      error?: string;
      folderPath?: string;
      fileResults?: any[];
      totalFiles?: number;
      totalRows?: number;
    }>;
    adjustStock: (data: StockMutationPayload) => Promise<StockMutationResult>;
    completeAndRestore: (data: {
      refundId: number;
      items?: Array<{
        sku?: string;
        variantSku?: string;
        quantity?: number;
        qty?: number;
        name?: string;
        productName?: string;
      }>;
      notes?: string;
      isCustom?: boolean;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
  };
  stockBalance: {
    getAll: (filters?: {
      limit?: number;
    }) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    apply: (data: {
      idempotencyKey: string;
      adjustments: StockMutationPayload[];
      record: any;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    create: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    adjustStock: (data: StockMutationPayload) => Promise<StockMutationResult>;
  };
  inventory: {
    manualAdjust: (data: StockMutationPayload) => Promise<StockMutationResult>;
  };
  offlineQueue: {
    status: () => Promise<{ success: boolean; pendingCount: number }>;
    sync: () => Promise<{
      success: boolean;
      synced: number;
      failed: number;
      remaining?: number;
      errors?: Array<{ file: string; error: string }>;
    }>;
  };
  inventoryLogs: {
    getAll: (filters?: {
      sku?: string;
      type?: string;
      referenceType?: string;
      search?: string;
      startDate?: string;
      endDate?: string;
      limit?: number;
    }) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    getBySku: (params: {
      sku: string;
      limit?: number;
    }) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    getBySkus: (params: {
      skus: string[];
      limit?: number;
    }) => Promise<{ success: boolean; data?: any[]; error?: string }>;
  };
  pickup: {
    sendTelegram: (data: {
      message: string;
    }) => Promise<{ success: boolean; error?: string }>;
    selectAndWatch: () => Promise<{
      success: boolean;
      data?: { folderPath: string; existingFiles: number };
      error?: string;
    }>;
    startWatch: (
      folderPath: string,
    ) => Promise<{
      success: boolean;
      data?: { folderPath: string; existingFiles: number };
      error?: string;
    }>;
    readFolderFiles: (
      folderPath: string,
    ) => Promise<{
      success: boolean;
      data?: { name: string; base64: string }[];
      error?: string;
    }>;
    stopWatch: () => Promise<{ success: boolean; error?: string }>;
    onNewFile: (
      callback: (data: { name: string; base64: string; path: string }) => void,
    ) => () => void;
  };
  appConfig: {
    get: (
      key: string,
    ) => Promise<{ success: boolean; data?: any; updatedAt?: string | null; error?: string }>;
    set: (
      key: string,
      value: any,
    ) => Promise<{ success: boolean; data?: any; updatedAt?: string | null; error?: string }>;
  };
  policies: {
    getCurrent: () => Promise<{ success: boolean; data?: any; error?: string }>;
  };
  attendance: {
    confirmPayslip: (data: { periodKey: string; finalSalary: number }) => Promise<{
      success: boolean;
      data?: { key: string; confirmation: PayslipConfirmation; payslipConfirmations: Record<string, PayslipConfirmation>; unchanged?: boolean };
      error?: string;
    }>;
    getPayslipReconfirmNotices?: () => Promise<{
      success: boolean;
      data?: Array<{ periodKey: string; confirmedSalary: number; finalSalary: number; confirmedAt: string | null }>;
      error?: string;
    }>;
    updateBonusDecision: (data: {
      empId: number;
      periodKey: string;
      lineKey?: string;
      lineKeys?: string[];
      op: 'pay' | 'hold' | 'deduct' | 'release' | 'forfeit';
      reason?: string;
      deadline?: string;
      lineInfo?: Record<string, { amount: number; label?: string }>;
    }) => Promise<{ success: boolean; data?: { payrollOverrides: Record<string, any> }; error?: string }>;
    getPackingIncomeSettings: (data: { periodKey: string }) => ReturnType<ElectronAPI['attendance']['getSalesBonusSettings']>;
    updatePackingIncomeSettings: (data: { periodKey: string; employeeIds: number[]; expectedRevision: string }) => ReturnType<ElectronAPI['attendance']['updateSalesBonusSettings']>;
    getPayrollIncomeSettings: (data: { periodKey: string }) => Promise<{ success: boolean; data?: PayrollIncomeSettings; error?: string }>;
    updatePayrollIncomeSettings: (data: {
      periodKey: string;
      expectedRevision: string;
      recipients: Array<Pick<PayrollIncomeRecipient, 'id' | 'packing' | 'sales'>>;
    }) => ReturnType<ElectronAPI['attendance']['getPayrollIncomeSettings']>;
    getSalesBonusSettings: (data: { periodKey: string }) => Promise<{
      success: boolean;
      data?: { periodKey: string; employees: Array<{ id: number; name: string; username: string }>; employeeIds: number[]; revision: string; payrollOverrides: Record<string, any> };
      error?: string;
    }>;
    updateSalesBonusSettings: (data: { periodKey: string; employeeIds: number[]; expectedRevision: string }) => Promise<{
      success: boolean;
      data?: { periodKey: string; employeeIds: number[]; revision: string; payrollOverrides: Record<string, any>; unchanged?: boolean };
      error?: string;
    }>;
    getSalesBonusSummary: (filters: { from: string; to: string }) => Promise<{
      success: boolean;
      data?: {
        rate: number;
        effectiveAt: string;
        requestedFrom: string;
        requestedTo: string;
        calculationFrom: string | null;
        grossRevenue: number;
        excludedRevenue: number;
        returnRevenue: number;
        returnCount: number;
        refundRevenue: number;
        refundCount: number;
        eligibleRevenue: number;
        completedOrderCount: number;
        excludedOrderCount: number;
        bonusAmount: number;
      };
      error?: string;
    }>;
    getRewardSummary: (periodKey?: string) => Promise<{
      success: boolean;
      data?: {
        config: {
          enabled: boolean;
          badgeStreakDays: number;
          waiverStreakDays: number;
          waiverLateMaxMinutes: number;
          waiverUpgradeStreakDays: number;
          waiverUpgradeLateMaxMinutes: number;
          waiverMaxPerPeriod: number;
          monthlyRequiredDays: number;
          standardWorkDays: number;
          monthlyRewardAmount: number;
          graceMinutes: number;
        };
        periodKey: string;
        summaries: AttendanceRewardSummary[];
      };
      error?: string;
    }>;
    updateLeaveStatus: (data: {
      empId: number;
      date: string;
      sessions: Array<"morning" | "afternoon">;
      status: "paid" | "unpaid" | "exempt" | "clear";
      note?: string;
    }) => Promise<{
      success: boolean;
      data?: {
        leaveRecords?: any[];
        extraFines?: any[];
        fineWaivers?: any[];
        fineAuditLog?: any[];
        removedFineCount?: number;
      };
      error?: string;
    }>;
    saveFundTransaction: (data: {
      action: "create" | "edit" | "delete";
      id: string;
      type?: "in" | "out";
      note?: string;
      amount?: number;
    }) => Promise<{
      success: boolean;
      data?: { extraFundTx: any[]; fundAuditLog: any[] };
      error?: string;
    }>;
    updateWorkSchedule: (data: {
      empId: number;
      date: string;
      action: "save" | "clear";
      session?: "morning" | "afternoon" | "off";
      note?: string;
    }) => Promise<{
      success: boolean;
      data?: { workSchedules?: any[] };
      error?: string;
    }>;
    updatePayrollOverride: (data: {
      empId: number;
      periodKey: string;
      patch?: {
        extraShifts?: number;
        extraAdjust?: number;
        adjustNote?: string;
      };
      clear?: boolean;
    }) => Promise<{
      success: boolean;
      data?: {
        overrideKey: string;
        override: {
          salesBonusEligible?: boolean;
          packingIncomeEligible?: boolean;
           incomeRecipients?: { packing?: boolean; sales?: boolean };
          extraShifts?: number;
          extraAdjust?: number;
          adjustNote?: string;
          updatedAt?: string;
          updatedBy?: string;
        } | null;
      };
      error?: string;
    }>;
    updatePayrollLock: (data: {
      action: "lock" | "unlock";
      lock?: any;
       expectedIncomeRecipientsRevision?: string;
      start?: string;
      end?: string;
    }) => Promise<{
      success: boolean;
      data?: { lockedPeriods: any[] };
      error?: string;
    }>;
    updatePackingCommission: (data: {
      commission: {
        rates: Record<string, number>;
        skuLevels: Record<string, string>;
        customLevels?: Array<{ key: string; label: string; unit: string }>;
        saleDates?: string[];
        saleMultiplier?: number;
        saleEffectiveAt?: string;
      };
    }) => Promise<{
      success: boolean;
      data?: any;
      notification?: {
        created: boolean;
        announcementId?: number;
        recipientCount: number;
        error?: string;
      };
      error?: string;
    }>;
    createFine: (data: {
      fine: any;
      audit?: any;
    }) => Promise<{
      success: boolean;
      data?: { extraFines: any[]; fineOverrides: Record<string, any>; fineAuditLog: any[] };
      error?: string;
    }>;
    bulkDeleteFines: (data: {
      from: string;
      to: string;
      items: Array<{ kind: 'manual' | 'system'; fine: any; fineId?: string; overrideKey?: string }>;
    }) => Promise<{
      success: boolean;
      data?: { batchId: string; deleted: Array<{
        kind: 'manual' | 'system'; fineId: string; overrideKey: string;
        deletedFine: any; disabledFine: any; audit: any;
      }> };
      error?: string;
    }>;
    deleteFine: (data: {
      kind: "manual" | "system";
      fine: any;
      fineId?: string;
      overrideKey?: string;
      audit?: any;
    }) => Promise<{
      success: boolean;
      data?: { extraFines: any[]; fineOverrides: Record<string, any>; fineAuditLog: any[] };
      error?: string;
    }>;
    updateFine: (data: {
      kind: "manual" | "system";
      fine: any;
      fineId?: string;
      overrideKey?: string;
      audit?: any;
    }) => Promise<{
      success: boolean;
      data?: { extraFines: any[]; fineOverrides: Record<string, any>; fineAuditLog: any[] };
      error?: string;
    }>;
    getPayslipQrImage: (data: { url: string }) => Promise<{
      success: boolean;
      data?: { dataUrl: string };
      error?: string;
    }>;
    sendPayslipEmail: (data: {
      to: string;
      employeeName: string;
      period: string;
      fileName: string;
      pdfBytes?: Uint8Array;
      pdfBase64?: string;
    }) => Promise<{
      success: boolean;
      reauthRequired?: boolean;
      data?: { id?: string };
      error?: string;
    }>;
  };
  stockCheck: {
    getSessions: (options?: { maintenance?: boolean }) => Promise<{
      success: boolean;
      data?: any[];
      error?: string;
    }>;
    ensureDailySession: (data: {
      items: any[];
    }) => Promise<{
      success: boolean;
      session?: any;
      data?: any[];
      error?: string;
    }>;
    createFullSession: (data: {
      items: any[];
      assignedTo: string;
    }) => Promise<{
      success: boolean;
      session?: any;
      created?: boolean;
      error?: string;
    }>;
    cancelSession: (data: {
      sessionId: string;
      reason?: string;
    }) => Promise<{
      success: boolean;
      session?: any;
      error?: string;
    }>;
    rejectSession: (data: {
      sessionId: string;
      reason: string;
    }) => Promise<{
      success: boolean;
      session?: any;
      penaltyAmount?: number;
      alreadyRejected?: boolean;
      error?: string;
    }>;
    createInspectionSession: (data: {
      skus: string[];
      assignedTo: string;
      reason: string;
    }) => Promise<{
      success: boolean;
      session?: any;
      error?: string;
    }>;
    createRecheckSession: (data: {
      sourceSessionId: string;
      scope: "mismatch" | "all";
      skus: string[];
      assignedTo: string;
      reason: string;
    }) => Promise<{
      success: boolean;
      session?: any;
      data?: any[];
      error?: string;
    }>;
    adminSaveSessions: (
      sessions: any[],
    ) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    updateCount: (data: {
      sessionId: string;
      sku: string;
      actualStock: number;
    }) => Promise<{
      success: boolean;
      status?: string;
      item?: any;
      error?: string;
    }>;
    retryCount: (data: {
      sessionId: string;
      sku: string;
    }) => Promise<{
      success: boolean;
      status?: string;
      item?: any;
      code?: string;
      error?: string;
    }>;
    updateNote: (data: {
      sessionId: string;
      sku: string;
      note: string;
    }) => Promise<{ success: boolean; item?: any; error?: string }>;
    getReconciliationLogs: (data: {
      sessionId: string;
      sku: string;
      page?: number;
    }) => Promise<{
      success: boolean;
      data?: {
        logs: Array<{
          id: number;
          sku: string;
          type: string;
          referenceType?: string | null;
          reference?: string | null;
          quantity: number;
          createdAt: string;
        }>;
        total: number;
        page: number;
        pageSize: number;
      };
      error?: string;
    }>;
    balanceItems: (data: {
      sessionId: string;
      reference: string;
      date?: string;
      items: Array<{ sku: string }>;
      historyNotes?: string;
      logPrefix?: string;
    }) => Promise<{
      success: boolean;
      duplicate?: boolean;
      adjustedCount?: number;
      matchedCount?: number;
      data?: { sessions?: any[]; stockBalance?: any };
      error?: string;
    }>;
    balanceItem: (data: {
      sessionId: string;
      sku: string;
      note?: string;
      reference?: string;
      unitAdjustments?: Array<{
        code: string;
        expectedQuantity?: number;
        actualQuantity: number;
      }>;
    }) => Promise<{
      success: boolean;
      status?: string;
      item?: any;
      session?: any;
      units?: Array<{
        code: string;
        remainingQuantity: number;
        status: "sealed" | "opened" | "empty";
      }>;
      error?: string;
    }>;
    submitSession: (data: {
      sessionId: string;
    }) => Promise<{
      success: boolean;
      status?: "completed" | "already_completed";
      session?: any;
      code?: string;
      error?: string;
    }>;
  };
  dailyExpenses: {
    getAll: (filters?: {
      startDate?: string;
      endDate?: string;
    }) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    upsert: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    delete: (id: number) => Promise<{ success: boolean; error?: string }>;
  };
  users: {
    getAll: (includeArchived?: boolean) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    setArchived: (id: number, archived?: boolean) => Promise<{ success: boolean; archived?: boolean; error?: string }>;
    create: (
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    update: (
      id: number,
      data: any,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    updateProfile: (data: {
      fullName: string;
      avatar?: string | null;
    }) => Promise<{ success: boolean; data?: any; error?: string }>;
    changePassword: (data: {
      userId: number;
      oldPassword: string;
      newPassword: string;
    }) => Promise<{ success: boolean; error?: string }>;
    resetPassword: (data: {
      userId: number;
      newPassword: string;
    }) => Promise<{ success: boolean; error?: string }>;
    forcePasswordChange: (
      userId: number,
    ) => Promise<{ success: boolean; error?: string }>;
    delete: (id: number) => Promise<{ success: boolean; error?: string }>;
    login: (
      username: string,
      password: string,
      rememberMe?: boolean,
    ) => Promise<{
      success: boolean;
      data?: any;
      rememberToken?: string | null;
      error?: string;
    }>;
    requestPasswordReset: (email: string) => Promise<{ success: boolean; error?: string }>;
    completePasswordReset: (
      email: string,
      code: string,
      newPassword: string,
    ) => Promise<{ success: boolean; error?: string }>;
    logout: (rememberToken?: string) => Promise<{ success: boolean }>;
    restoreSession: (
      rememberToken?: string,
    ) => Promise<{ success: boolean; data?: any }>;
    getCurrentSession: () => Promise<{ success: boolean; data?: any }>;
    startRolePreview: (userId: number) => Promise<{ success: boolean; data?: any; error?: string }>;
    stopRolePreview: () => Promise<{ success: boolean; data?: any; error?: string; loggedOut?: boolean }>;
    ensureAdmin: () => Promise<{ success: boolean; error?: string }>;
    heartbeat: () => Promise<{ success: boolean }>;
  };
  notifications: {
    list: () => Promise<{ success: boolean; data?: Announcement[]; error?: string }>;
    getRecipients: (announcementId: number) => Promise<{ success: boolean; data?: AnnouncementRecipientAudit[]; error?: string }>;
    publish: (announcementId: number, userIds: number[]) => Promise<{ success: boolean; data?: { userIds: number[]; publishedAt: string }; error?: string }>;
    markRead: (announcementId: number) => Promise<{ success: boolean; error?: string }>;
    acknowledge: (announcementId: number) => Promise<{ success: boolean; error?: string }>;
    snooze: (announcementId: number) => Promise<{ success: boolean; data?: { snoozedUntil: string }; error?: string }>;
    onChanged: (callback: (data: { userId: number }) => void) => () => void;
  };
  combos: {
    getPackingComponents: () => Promise<{ success: boolean; data?: any[]; error?: string }>;
    getAll: () => Promise<{
      success: boolean;
      data?: ComboProduct[];
      error?: string;
    }>;
    getById: (
      id: number,
    ) => Promise<{ success: boolean; data?: ComboProduct; error?: string }>;
    create: (
      data: Partial<ComboProduct>,
    ) => Promise<{ success: boolean; data?: ComboProduct; error?: string }>;
    update: (
      id: number,
      data: Partial<ComboProduct>,
    ) => Promise<{ success: boolean; data?: ComboProduct; error?: string }>;
    delete: (id: number) => Promise<{ success: boolean; error?: string }>;
  };
  update: {
    getCurrentVersion: () => Promise<{
      success: boolean;
      data?: string;
      error?: string;
    }>;
    check: () => Promise<{
      success: boolean;
      data?: {
        currentVersion: string;
        latestVersion: string;
        hasUpdate: boolean;
        releaseNotes: string;
        publishedAt: string;
        downloadUrl: string | null;
        downloadSize: number;
      };
      error?: string;
    }>;
    download: (
      downloadUrl: string,
    ) => Promise<{
      success: boolean;
      data?: { version: string };
      error?: string;
    }>;
    restoreVersion: (
      version: string,
    ) => Promise<{
      success: boolean;
      data?: { version: string };
      error?: string;
    }>;
    restart: () => Promise<void>;
    getHistory: () => Promise<{
      success: boolean;
      data?: Array<{
        id: number;
        fromVersion: string;
        toVersion: string;
        updatedAt: string;
        machine?: string;
        notes?: string;
      }>;
      error?: string;
    }>;
  };
  shell: {
    openExternal: (
      url: string,
    ) => Promise<{ success: boolean; error?: string }>;
  };
  googleDrive: {
    reauthenticate: () => Promise<{ success: boolean; error?: string }>;
  };
  einvoice: {
    getAll: (filters?: {
      limit?: number;
    }) => Promise<{ success: boolean; data?: any[]; error?: string }>;
    bulkImport: (
      orders: any[],
    ) => Promise<{
      success: boolean;
      data?: { imported: number; duplicated: number; duplicateIds: string[] };
      error?: string;
    }>;
    issueInvoices: (
      orderIds: string[],
    ) => Promise<{
      success: boolean;
      data?: {
        issued: any[];
        issuedCount: number;
        skippedCount: number;
        batchId: string;
        errorLog?: any[];
        errorCount?: number;
      };
      error?: string;
    }>;
    exportExcel: (
      filters?: any,
    ) => Promise<{
      success: boolean;
      data?: { filePath: string; count: number };
      error?: string;
    }>;
    getStats: () => Promise<{
      success: boolean;
      data?: {
        total: number;
        issued: number;
        pending: number;
        totalIssuedAmount: number;
      };
      error?: string;
    }>;
    delete: (id: number) => Promise<{ success: boolean; error?: string }>;
    bulkDelete: (
      orderIds: string[],
    ) => Promise<{
      success: boolean;
      data?: { deleted: number };
      error?: string;
    }>;
    getOriginalInvoice: (
      orderId: string,
    ) => Promise<{ success: boolean; data?: any; error?: string }>;
    adjustInvoice: (data: {
      orderId: string;
      adjustmentType: string;
      reason?: string;
      partialItems?: any[];
    }) => Promise<{
      success: boolean;
      data?: {
        originalInvoice: string;
        newInvoice: string;
        adjustmentType: string;
        reason: string;
        chainNumber?: number;
        totalAdjusted?: number;
        remaining?: number;
      };
      error?: string;
    }>;
    getInvoiceChain: (
      orderId: string,
    ) => Promise<{
      success: boolean;
      data?: {
        original: any;
        adjustments: any[];
        totalAdjusted: number;
        remaining: number;
        chainLength: number;
      };
      error?: string;
    }>;
  };
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}

export type PayrollIncomeRecipient = {
  id: number;
  username: string;
  name: string;
  type: 'Official' | 'Seasonal';
  packing: boolean;
  sales: boolean;
};

export type PayrollIncomeSettings = {
  periodKey: string;
  employees: PayrollIncomeRecipient[];
  revision: string;
  locked: boolean;
};

export type PayslipConfirmation = { empId: number; username: string; periodKey: string; finalSalary: number; lockedAt: string; confirmedAt: string };
