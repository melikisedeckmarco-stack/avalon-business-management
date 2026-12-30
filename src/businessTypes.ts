import type { SyncStatus, UserAccount, UserRole } from './types.ts';
import type { BranchPriceOverride, PriceTier } from './utils/pricing.ts';

export type { BranchPriceOverride, PriceTier };

export type BusinessIndustry =
  | 'PHARMACY_DLDM'
  | 'STATIONERY'
  | 'HARDWARE'
  | 'ELECTRICAL_HARDWARE'
  | 'SALON'
  | 'RETAIL'
  | 'OTHER';

export type BusinessRoute =
  | 'BIZ_DASHBOARD'
  | 'POS'
  | 'PRODUCTS'
  | 'INVENTORY'
  | 'PURCHASES'
  | 'CUSTOMERS'
  | 'STAFF_SHIFTS'
  | 'BIZ_REPORTS'
  | 'BIZ_SETTINGS';

export type PaymentMethodPos =
  | 'CASH'
  | 'BANK'
  | 'MOBILE_MONEY'
  | 'LOYALTY'
  | 'CREDIT';

export interface Business {
  id: string;
  code: string;
  name: string;
  industry: BusinessIndustry;
  description: string;
  currency: 'TZS';
  allowNegativeStock: boolean;
  defaultTaxRatePct: number;
  loyaltyEnabled: boolean;
  loyaltyEarnTzsPerPoint: number;
  loyaltyRedeemTzsPerPoint: number;
  active: boolean;
  createdAt: string;
}

export interface BusinessBranch {
  id: string;
  businessId: string;
  code: string;
  name: string;
  region: string;
  address: string;
  phone: string;
  managerName: string;
  openingPosCashTzs: number;
  active: boolean;
  createdAt: string;
}

export type PosTerminalStatus = 'ACTIVE' | 'INACTIVE' | 'MAINTENANCE';

export interface PosTerminal {
  id: string;
  businessId: string;
  branchId: string;
  name: string;
  code: string;
  status: PosTerminalStatus;
  assignedCashierUserId: string | null;
  assignedCashierName?: string | null;
  currentShiftId: string | null;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProductCategory {
  id: string;
  businessId: string;
  name: string;
  parentCategoryId: string | null;
  colorHex: string;
  archived: boolean;
}

export interface ProductVariant {
  id: string;
  name: string;
  sku: string;
  barcode: string;
  costTzs: number;
  priceTzs: number;
  wholesalePriceTzs: number;
}

export interface ProductModifier {
  id: string;
  name: string;
  priceDeltaTzs: number;
}

export interface Product {
  id: string;
  businessId: string;
  categoryId: string;
  subcategory: string;
  name: string;
  sku: string;
  barcode: string;
  imageUrl: string;
  purchaseCostTzs: number;
  sellingPriceTzs: number;
  wholesalePriceTzs: number;
  minWholesaleQty?: number;
  branchPrices?: Record<string, BranchPriceOverride>;
  unitOfMeasure: string;
  variants: ProductVariant[];
  modifiers: ProductModifier[];
  taxable: boolean;
  taxRatePct: number;
  trackStock: boolean;
  minStockLevel: number;
  preferredSupplierId: string | null;
  expiryDate?: string | null;
  expiryAlertDays?: number;
  staffCommissionPct?: number;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BranchInventory {
  id: string;
  businessId: string;
  branchId: string;
  productId: string;
  variantId: string | null;
  quantityOnHand: number;
  updatedAt: string;
}

export type StockMovementType =
  | 'OPENING_STOCK'
  | 'SALE_DEDUCTION'
  | 'REFUND_RESTOCK'
  | 'PO_RECEIPT'
  | 'ADJUSTMENT'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  | 'STOCK_COUNT_VARIANCE';

export interface StockMovement {
  id: string;
  businessId: string;
  branchId: string;
  productId: string;
  variantId: string | null;
  productName: string;
  sku: string;
  type: StockMovementType;
  quantityDelta: number;
  balanceAfter: number;
  unitCostTzs: number;
  referenceId: string;
  referenceCode: string;
  reason: string;
  performedByUserId: string;
  performedByName: string;
  createdAt: string;
}

export type StockTransferStatus =
  | 'PENDING'
  | 'IN_TRANSIT'
  | 'RECEIVED'
  | 'CANCELLED';

export interface StockTransferItem {
  productId: string;
  variantId: string | null;
  productName: string;
  sku: string;
  quantity: number;
  unitCostTzs: number;
}

export interface StockTransfer {
  id: string;
  transferNumber: string;
  businessId: string;
  fromBranchId: string;
  toBranchId: string;
  status: StockTransferStatus;
  items: StockTransferItem[];
  notes: string;
  createdByUserId: string;
  createdByName: string;
  dispatchedByName?: string;
  receivedByName?: string;
  createdAt: string;
  dispatchedAt?: string;
  receivedAt?: string;
}

export interface StockCountItem {
  productId: string;
  variantId: string | null;
  productName: string;
  sku: string;
  expectedQty: number;
  countedQty: number;
  varianceQty: number;
  unitCostTzs: number;
  note?: string;
}

export interface StockCount {
  id: string;
  countNumber: string;
  businessId: string;
  branchId: string;
  scope: 'FULL' | 'PARTIAL';
  status: 'DRAFT' | 'CONFIRMED';
  items: StockCountItem[];
  notes: string;
  performedByUserId: string;
  performedByName: string;
  confirmedByName?: string;
  createdAt: string;
  confirmedAt?: string;
}

export interface Supplier {
  id: string;
  businessId: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  balanceOwedTzs: number;
  active: boolean;
  createdAt: string;
}

export type PurchaseOrderStatus =
  | 'DRAFT'
  | 'ORDERED'
  | 'PARTIAL'
  | 'RECEIVED'
  | 'CANCELLED';

export interface PurchaseOrderItem {
  id: string;
  productId: string;
  variantId: string | null;
  productName: string;
  sku: string;
  orderedQty: number;
  receivedQty: number;
  unitCostTzs: number;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  businessId: string;
  branchId: string;
  supplierId: string;
  supplierName: string;
  status: PurchaseOrderStatus;
  supplierInvoiceRef: string;
  items: PurchaseOrderItem[];
  totalCostTzs: number;
  receivedValueTzs: number;
  paidTzs: number;
  notes: string;
  createdByName: string;
  receivedByName?: string;
  createdAt: string;
  receivedAt?: string;
}

export interface SupplierPayment {
  id: string;
  businessId: string;
  branchId: string;
  supplierId: string;
  supplierName: string;
  purchaseOrderId?: string;
  amountTzs: number;
  method: 'CASH' | 'BANK' | 'MOBILE_MONEY';
  reference: string;
  notes: string;
  recordedByName: string;
  createdAt: string;
}

export interface Customer {
  id: string;
  businessId: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  loyaltyPoints: number;
  totalSpentTzs: number;
  visitCount: number;
  allowCreditSales: boolean;
  creditLimitTzs: number;
  creditBalanceTzs: number;
  creditDueDate?: string | null;
  lastCreditReminderAt?: string | null;
  discountPct: number;
  createdAt: string;
}

export interface CustomerCreditRepayment {
  id: string;
  businessId: string;
  customerId: string;
  customerName: string;
  amountTzs: number;
  balanceBeforeTzs: number;
  balanceAfterTzs: number;
  method: 'CASH' | 'BANK' | 'MOBILE_MONEY';
  reference: string;
  notes: string;
  paidInFull: boolean;
  recordedByUserId: string;
  recordedByName: string;
  createdAt: string;
}

export interface PosShiftMovement {
  id: string;
  type: 'CASH_IN' | 'CASH_OUT';
  amountTzs: number;
  reason: string;
  recordedByName: string;
  createdAt: string;
}

export interface PosShift {
  id: string;
  businessId: string;
  branchId: string;
  terminalId?: string | null;
  terminalName?: string;
  openedByUserId: string;
  openedByName: string;
  status: 'OPEN' | 'CLOSED';
  openingCashTzs: number;
  cashInTotalTzs: number;
  cashOutTotalTzs: number;
  cashSalesTzs: number;
  cashRefundsTzs: number;
  otherPaymentsTotalTzs: number;
  expectedCashTzs: number;
  actualCountedCashTzs?: number;
  varianceTzs?: number;
  varianceExplanation?: string;
  movements: PosShiftMovement[];
  openedAt: string;
  closedAt?: string;
  closedByName?: string;
}

export interface EmployeeAttendance {
  id: string;
  businessId: string;
  branchId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  shiftLabel: string;
  clockInAt: string;
  clockOutAt?: string;
  hoursWorked?: number;
  notes?: string;
}

export interface BusinessExpense {
  id: string;
  businessId: string;
  branchId: string;
  category: string;
  description: string;
  amountTzs: number;
  paymentMethod: 'CASH' | 'BANK' | 'MOBILE_MONEY';
  reference: string;
  recordedByName: string;
  expenseDate: string;
  createdAt: string;
}

export interface PosPaymentSplit {
  method: PaymentMethodPos;
  amountTzs: number;
  reference?: string;
  pointsUsed?: number;
}

export interface PosSaleLineModifier {
  id: string;
  name: string;
  priceDeltaTzs: number;
}

export interface PosSaleLineItem {
  id: string;
  productId: string;
  variantId: string | null;
  productName: string;
  sku: string;
  unitOfMeasure: string;
  quantity: number;
  unitPriceTzs: number;
  unitCostTzs: number;
  modifiers: PosSaleLineModifier[];
  discountType: 'NONE' | 'PERCENT' | 'FIXED';
  priceTier?: PriceTier;
  discountValue: number;
  discountAmountTzs: number;
  taxRatePct: number;
  taxAmountTzs: number;
  lineSubtotalTzs: number;
  lineTotalTzs: number;
  refundedQty: number;
  serviceStaffUserId?: string | null;
  serviceStaffName?: string | null;
  staffCommissionPct?: number;
  staffCommissionTzs?: number;
}

export interface PosSaleRefundItem {
  lineItemId: string;
  productId: string;
  variantId: string | null;
  productName: string;
  quantity: number;
  amountTzs: number;
}

export interface PosSaleRefund {
  id: string;
  refundNumber: string;
  refundedAt: string;
  refundedByUserId: string;
  refundedByName: string;
  reason: string;
  restockItems: boolean;
  refundAmountTzs: number;
  refundMethod: 'CASH' | 'BANK' | 'MOBILE_MONEY' | 'CREDIT';
  items: PosSaleRefundItem[];
}

export type PosSaleStatus =
  | 'HELD'
  | 'COMPLETED'
  | 'PARTIAL_REFUND'
  | 'REFUNDED'
  | 'CANCELLED';

export interface PosSale {
  id: string;
  idempotencyKey: string;
  receiptNumber: string;
  businessId: string;
  branchId: string;
  terminalId?: string | null;
  terminalName?: string;
  shiftId: string | null;
  cashierUserId: string;
  cashierName: string;
  customerId: string | null;
  customerName: string | null;
  ticketName: string;
  status: PosSaleStatus;
  priceTier?: PriceTier;
  items: PosSaleLineItem[];
  subtotalTzs: number;
  itemDiscountsTzs: number;
  receiptDiscountType: 'NONE' | 'PERCENT' | 'FIXED';
  receiptDiscountValue: number;
  receiptDiscountTzs: number;
  taxTotalTzs: number;
  totalTzs: number;
  totalCostTzs: number;
  totalStaffCommissionTzs?: number;
  grossProfitTzs: number;
  payments: PosPaymentSplit[];
  amountTenderedTzs: number;
  changeDueTzs: number;
  loyaltyPointsEarned: number;
  loyaltyPointsRedeemed: number;
  refunds: PosSaleRefund[];
  notes: string;
  cancelReason?: string;
  createdAt: string;
  completedAt?: string;
  syncStatus: SyncStatus;
  syncError?: string;
}

export type BusinessAuditAction =
  | 'BUSINESS_CREATED'
  | 'BUSINESS_UPDATED'
  | 'BUSINESS_DELETED'
  | 'STORE_CREATED'
  | 'STORE_UPDATED'
  | 'STORE_DELETED'
  | 'PRODUCT_CREATED'
  | 'PRODUCT_UPDATED'
  | 'PRODUCT_BULK_UPDATED'
  | 'PRODUCT_CSV_IMPORTED'
  | 'STOCK_ADJUSTED'
  | 'STOCK_COUNT_CONFIRMED'
  | 'STOCK_TRANSFER_CREATED'
  | 'STOCK_TRANSFER_DISPATCHED'
  | 'STOCK_TRANSFER_RECEIVED'
  | 'PO_CREATED'
  | 'PO_RECEIVED'
  | 'SUPPLIER_PAYMENT_RECORDED'
  | 'CUSTOMER_CREATED'
  | 'CUSTOMER_UPDATED'
  | 'CUSTOMER_CREDIT_REPAID'
  | 'CUSTOMER_CREDIT_REMINDER_SENT'
  | 'POS_SALE_COMPLETED'
  | 'POS_TICKET_HELD'
  | 'POS_TICKET_CANCELLED'
  | 'POS_SALE_REFUNDED'
  | 'POS_SHIFT_OPENED'
  | 'POS_SHIFT_MOVEMENT'
  | 'POS_SHIFT_CLOSED'
  | 'EXPENSE_RECORDED'
  | 'EMPLOYEE_CREATED'
  | 'EMPLOYEE_PERMISSIONS_UPDATED'
  | 'EMPLOYEE_CLOCK_EVENT'
  | 'TERMINAL_CREATED'
  | 'TERMINAL_UPDATED'
  | 'TERMINAL_STATUS_CHANGED'
  | 'TERMINAL_REASSIGNED'
  | 'POS_OFFLINE_SYNC'
  | 'DUPLICATE_SALE_PREVENTED'
  | 'PERMISSION_DENIED';

export interface BusinessAuditLog {
  id: string;
  timestamp: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  businessId: string;
  branchId: string;
  deviceId: string;
  action: BusinessAuditAction;
  summary: string;
  severity: 'INFO' | 'WARNING';
}

export interface BusinessAppState {
  businesses: Business[];
  branches: BusinessBranch[];
  terminals: PosTerminal[];
  categories: ProductCategory[];
  products: Product[];
  inventory: BranchInventory[];
  stockMovements: StockMovement[];
  stockTransfers: StockTransfer[];
  stockCounts: StockCount[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  supplierPayments: SupplierPayment[];
  customers: Customer[];
  creditRepayments?: CustomerCreditRepayment[];
  shifts: PosShift[];
  attendance: EmployeeAttendance[];
  expenses: BusinessExpense[];
  sales: PosSale[];
  employees: UserAccount[];
  auditLogs: BusinessAuditLog[];
  lastPosSyncAt: string | null;
}

export interface QueuedPosSalePayload {
  id: string;
  idempotencyKey: string;
  businessId: string;
  branchId: string;
  terminalId?: string | null;
  terminalName?: string;
  shiftId: string | null;
  customerId: string | null;
  ticketName: string;
  priceTier?: PriceTier;
  items: Array<{
    productId: string;
    variantId: string | null;
    quantity: number;
    modifiers?: Array<{ id: string; name: string; priceDeltaTzs: number }>;
    discountType?: 'NONE' | 'PERCENT' | 'FIXED';
    discountValue?: number;
    serviceStaffUserId?: string | null;
    staffCommissionPct?: number;
  }>;
  receiptDiscountType: 'NONE' | 'PERCENT' | 'FIXED';
  receiptDiscountValue: number;
  payments: PosPaymentSplit[];
  notes: string;
  createdAt: string;
  cashierUserId: string;
  cashierName: string;
  syncStatus: SyncStatus;
  syncError?: string;
}
