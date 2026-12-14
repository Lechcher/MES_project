/**
 * Shopify commerce GraphQL operations.
 *
 * Documents only — the fetch/execute layer lives in `./use-api` and
 * `../client`, exactly like the other modules' query files.
 */

const SHOPTIFY_STORE_FIELDS = /* GraphQL */ `
  id
  name
  shopDomain
  currency
  scopes
  managedGroups
  ianaTimezone
  countryCode
  primaryDomain
  contactEmail
  planName
  profileSyncedAt
  webhookCheckedAt
  webhookCallbackUrl
  webhookMissingTopics
  webhookStaleCount
  isActive
  lastSyncAt
  createdAt
  updatedAt
`;

const SHOPTIFY_STORE_HEALTH_FIELDS = /* GraphQL */ `
  storeId
  checkedAt
  tokenValid
  shopName
  currency
  grantedScopes
  missingScopes
  callbackUrl
  registeredTopics
  missingTopics
  staleCount
  duplicateCount
  lastSyncAt
`;

const SHOPTIFY_FULFILLMENT_FIELDS = /* GraphQL */ `
  id
  shopifyFulfillmentId
  trackingCompany
  trackingNumber
  trackingUrl
  shipmentStatus
  createdAt
`;

const SHOPTIFY_REFUND_FIELDS = /* GraphQL */ `
  id
  shopifyRefundId
  amount
  currency
  reason
  createdAt
`;

const SHOPTIFY_ORDER_FIELDS = /* GraphQL */ `
  id
  storeId
  storeName
  shopifyOrderId
  orderNumber
  customerEmail
  customerPhone
  shippingAddress
  financialStatus
  fulfillmentStatus
  orderStatus
  paymentStatus
  returnStatus
  totalPrice
  currency
  presentmentCurrency
  presentmentTotal
  cancelledAt
  closedAt
  tags
  note
  hasException
  exceptionReason
  netProfit
  shopifyCreatedAt
  createdAt
  updatedAt
  fulfillments {
    ${SHOPTIFY_FULFILLMENT_FIELDS}
  }
  refunds {
    ${SHOPTIFY_REFUND_FIELDS}
  }
`;

const SHOPTIFY_VARIANT_FIELDS = /* GraphQL */ `
  id
  productId
  storeId
  storeName
  shopifyVariantId
  sku
  masterSku
  price
  costOfGoods
  availableQuantity
  minStockLevel
  isLowStock
`;

const SHOPTIFY_PAGE_INFO = /* GraphQL */ `
  offset
  limit
  totalCount
  hasNextPage
`;

export const SHOPTIFY_STORES_QUERY = /* GraphQL */ `
  query ShoptifyStores {
    shoptifyStores {
      ${SHOPTIFY_STORE_FIELDS}
    }
  }
`;

export const SHOPTIFY_ORDERS_QUERY = /* GraphQL */ `
  query ShoptifyOrders($filter: ShoptifyOrderFilter, $offset: Int, $limit: Int) {
    shoptifyOrders(filter: $filter, offset: $offset, limit: $limit) {
      nodes {
        ${SHOPTIFY_ORDER_FIELDS}
      }
      pageInfo {
        ${SHOPTIFY_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_ORDER_QUERY = /* GraphQL */ `
  query ShoptifyOrder($id: ID!) {
    shoptifyOrder(id: $id) {
      ${SHOPTIFY_ORDER_FIELDS}
    }
  }
`;

export const SHOPTIFY_ORDER_DETAIL_QUERY = /* GraphQL */ `
  query ShoptifyOrderDetail($orderId: ID!) {
    shoptifyOrderDetail(orderId: $orderId) {
      id
      storeId
      shopifyOrderId
      orderNumber
      orderStatus
      paymentStatus
      fulfillmentStatus
      returnStatus
      currency
      presentmentCurrency
      subtotal
      discountTotal
      shipping
      tax
      total
      refunded
      outstanding
      presentmentTotal
      customerName
      customerEmail
      customerPhone
      shippingAddress
      billingAddress
      tags
      note
      lineItems {
        id
        title
        sku
        quantity
        originalUnitPrice
        discountedTotal
        currency
      }
      fulfillments {
        id
        status
        displayStatus
        trackingCompany
        trackingNumber
        trackingUrl
        totalQuantity
        createdAt
      }
      refunds {
        id
        amount
        currency
        note
        createdAt
      }
      returns {
        id
        name
        status
        totalQuantity
        createdAt
      }
      risk {
        recommendation
        level
      }
      events {
        id
        action
        message
        createdAt
      }
      fulfillmentGroups {
        id
        status
        lineItems {
          id
          sku
          productTitle
          remainingQuantity
          totalQuantity
        }
      }
      shopifyCreatedAt
      cancelledAt
      closedAt
    }
  }
`;

export const SHOPTIFY_PRODUCTS_QUERY = /* GraphQL */ `
  query ShoptifyProducts($filter: ShoptifyProductFilter, $offset: Int, $limit: Int) {
    shoptifyProducts(filter: $filter, offset: $offset, limit: $limit) {
      nodes {
        id
        storeId
        shopifyProductId
        title
        status
        updatedAt
        variants {
          ${SHOPTIFY_VARIANT_FIELDS}
        }
      }
      pageInfo {
        ${SHOPTIFY_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_CUSTOMERS_QUERY = /* GraphQL */ `
  query ShoptifyCustomers($filter: ShoptifyCustomerFilter, $offset: Int, $limit: Int) {
    shoptifyCustomers(filter: $filter, offset: $offset, limit: $limit) {
      nodes {
        id
        email
        phone
        displayName
        locale
        state
        lastOrderAt
        totalOrdersCount
        totalSpent
        isBlacklisted
        isHighRisk
        notes
      }
      pageInfo {
        ${SHOPTIFY_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_PAYOUTS_QUERY = /* GraphQL */ `
  query ShoptifyPayouts($storeId: ID, $offset: Int, $limit: Int) {
    shoptifyPayouts(storeId: $storeId, offset: $offset, limit: $limit) {
      nodes {
        id
        storeId
        storeName
        shopifyPayoutId
        amount
        currency
        status
        payoutDate
        createdAt
      }
      pageInfo {
        ${SHOPTIFY_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_RULES_QUERY = /* GraphQL */ `
  query ShoptifyAutomationRules($storeId: ID) {
    shoptifyAutomationRules(storeId: $storeId) {
      id
      name
      storeId
      storeName
      triggerEvent
      conditions
      actions
      isActive
      createdAt
      updatedAt
    }
  }
`;

export const SHOPTIFY_BEGIN_OAUTH_MUTATION = /* GraphQL */ `
  mutation ShoptifyBeginOAuth($shopDomain: String!) {
    shoptifyBeginOAuth(shopDomain: $shopDomain) {
      redirectUrl
    }
  }
`;

export const SHOPTIFY_CONNECT_STORE_MUTATION = /* GraphQL */ `
  mutation ShoptifyConnectStore($input: ShoptifyConnectStoreInput!) {
    shoptifyConnectStore(input: $input) {
      ${SHOPTIFY_STORE_FIELDS}
    }
  }
`;

export const SHOPTIFY_STORE_HEALTH_QUERY = /* GraphQL */ `
  query ShoptifyStoreHealth($storeId: ID!) {
    shoptifyStoreHealth(storeId: $storeId) {
      ${SHOPTIFY_STORE_HEALTH_FIELDS}
    }
  }
`;

export const SHOPTIFY_REFRESH_STORE_MUTATION = /* GraphQL */ `
  mutation ShoptifyRefreshStore($storeId: ID!) {
    shoptifyRefreshStore(storeId: $storeId) {
      ${SHOPTIFY_STORE_FIELDS}
    }
  }
`;

export const SHOPTIFY_REPAIR_STORE_WEBHOOKS_MUTATION = /* GraphQL */ `
  mutation ShoptifyRepairStoreWebhooks($storeId: ID!) {
    shoptifyRepairStoreWebhooks(storeId: $storeId) {
      storeId
      created
      removed
      failed {
        topic
        message
      }
      health {
        ${SHOPTIFY_STORE_HEALTH_FIELDS}
      }
    }
  }
`;

export const SHOPTIFY_DEACTIVATE_STORE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDeactivateStore($storeId: ID!) {
    shoptifyDeactivateStore(storeId: $storeId) {
      ${SHOPTIFY_STORE_FIELDS}
    }
  }
`;

export const SHOPTIFY_RESTORE_STORE_MUTATION = /* GraphQL */ `
  mutation ShoptifyRestoreStore($storeId: ID!) {
    shoptifyRestoreStore(storeId: $storeId) {
      ${SHOPTIFY_STORE_FIELDS}
    }
  }
`;

export const SHOPTIFY_DELETE_STORE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDeleteStore($input: ShoptifyDeleteStoreInput!) {
    shoptifyDeleteStore(input: $input) {
      storeId
      shopDomain
      webhookCleanupFailed
      removed {
        orders
        fulfillments
        refunds
        products
        variants
        payouts
        orderExpenses
        rules
        sessions
        customerProfiles
      }
    }
  }
`;

export const SHOPTIFY_UPDATE_ORDER_FLAGS_MUTATION = /* GraphQL */ `
  mutation ShoptifyUpdateOrderFlags($input: ShoptifyOrderFlagsInput!) {
    shoptifyUpdateOrderFlags(input: $input) {
      id
      tags
      note
      hasException
      exceptionReason
    }
  }
`;

export const SHOPTIFY_BULK_FULFILL_MUTATION = /* GraphQL */ `
  mutation ShoptifyBulkFulfill($input: ShoptifyBulkFulfillInput!) {
    shoptifyBulkFulfill(input: $input) {
      succeeded {
        ... on ShoptifyFulfillment {
          ${SHOPTIFY_FULFILLMENT_FIELDS}
        }
      }
      failed {
        orderId
        message
      }
    }
  }
`;

const SHOPTIFY_ORDER_DETAIL_BODY = /* GraphQL */ `
  id
  orderStatus
  paymentStatus
  fulfillmentStatus
  returnStatus
  total
  refunded
  outstanding
`;

export const SHOPTIFY_ORDER_ARCHIVE_MUTATION = /* GraphQL */ `
  mutation ShoptifyOrderArchive($input: ShoptifyOrderActionInput!) {
    shoptifyOrderArchive(input: $input) {
      ${SHOPTIFY_ORDER_DETAIL_BODY}
    }
  }
`;

export const SHOPTIFY_ORDER_UNARCHIVE_MUTATION = /* GraphQL */ `
  mutation ShoptifyOrderUnarchive($input: ShoptifyOrderActionInput!) {
    shoptifyOrderUnarchive(input: $input) {
      ${SHOPTIFY_ORDER_DETAIL_BODY}
    }
  }
`;

export const SHOPTIFY_ORDER_MARK_PAID_MUTATION = /* GraphQL */ `
  mutation ShoptifyOrderMarkPaid($input: ShoptifyOrderActionInput!) {
    shoptifyOrderMarkPaid(input: $input) {
      ${SHOPTIFY_ORDER_DETAIL_BODY}
    }
  }
`;

export const SHOPTIFY_ORDER_CANCEL_MUTATION = /* GraphQL */ `
  mutation ShoptifyOrderCancel($input: ShoptifyOrderCancelInput!) {
    shoptifyOrderCancel(input: $input) {
      ${SHOPTIFY_ORDER_DETAIL_BODY}
    }
  }
`;

export const SHOPTIFY_ORDER_HOLD_MUTATION = /* GraphQL */ `
  mutation ShoptifyOrderHold($input: ShoptifyOrderHoldInput!) {
    shoptifyOrderHold(input: $input) {
      held
      released
      order {
        id
        fulfillmentStatus
      }
    }
  }
`;

export const SHOPTIFY_ORDER_RELEASE_MUTATION = /* GraphQL */ `
  mutation ShoptifyOrderRelease($input: ShoptifyOrderActionInput!) {
    shoptifyOrderRelease(input: $input) {
      held
      released
      order {
        id
        fulfillmentStatus
      }
    }
  }
`;

export const SHOPTIFY_ORDER_FULFILL_MUTATION = /* GraphQL */ `
  mutation ShoptifyOrderFulfill($input: ShoptifyOrderFulfillInput!) {
    shoptifyOrderFulfill(input: $input) {
      fulfillmentId
      status
      quantities {
        fulfillmentOrderId
        quantity
      }
      order {
        id
        fulfillmentStatus
      }
    }
  }
`;

export const SHOPTIFY_UPDATE_VARIANT_MUTATION = /* GraphQL */ `
  mutation ShoptifyUpdateVariant($input: ShoptifyInventoryUpdateInput!) {
    shoptifyUpdateVariant(input: $input) {
      ${SHOPTIFY_VARIANT_FIELDS}
    }
  }
`;

export const SHOPTIFY_SET_CUSTOMER_FLAGS_MUTATION = /* GraphQL */ `
  mutation ShoptifySetCustomerFlags($input: ShoptifyCustomerFlagInput!) {
    shoptifySetCustomerFlags(input: $input) {
      id
      isBlacklisted
      isHighRisk
      notes
    }
  }
`;

export const SHOPTIFY_SET_ORDER_EXPENSES_MUTATION = /* GraphQL */ `
  mutation ShoptifySetOrderExpenses($input: ShoptifyOrderExpensesInput!) {
    shoptifySetOrderExpenses(input: $input) {
      id
      netProfit
    }
  }
`;

export const SHOPTIFY_RECORD_PAYOUT_MUTATION = /* GraphQL */ `
  mutation ShoptifyRecordPayout($input: ShoptifyPayoutInput!) {
    shoptifyRecordPayout(input: $input) {
      id
      status
      amount
      currency
      payoutDate
    }
  }
`;

export const SHOPTIFY_SAVE_RULE_MUTATION = /* GraphQL */ `
  mutation ShoptifySaveRule($input: ShoptifySaveRuleInput!) {
    shoptifySaveRule(input: $input) {
      id
      name
      storeId
      triggerEvent
      conditions
      actions
      isActive
    }
  }
`;

export const SHOPTIFY_DELETE_RULE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDeleteRule($ruleId: ID!) {
    shoptifyDeleteRule(ruleId: $ruleId)
  }
`;

export const SHOPTIFY_EXPORT_ORDERS_MUTATION = /* GraphQL */ `
  mutation ShoptifyExportOrders($filter: ShoptifyOrderFilter, $format: ExportFormat) {
    shoptifyExportOrders(filter: $filter, format: $format) {
      id
      fileName
      mimeType
      format
      url
    }
  }
`;

export const SHOPTIFY_EXPORT_PRODUCTS_MUTATION = /* GraphQL */ `
  mutation ShoptifyExportProducts($filter: ShoptifyProductFilter, $format: ExportFormat) {
    shoptifyExportProducts(filter: $filter, format: $format) {
      id
      fileName
      mimeType
      format
      url
    }
  }
`;

/* ------------------------------------------------------------------ */
/* Commerce management surfaces                                        */
/* ------------------------------------------------------------------ */

const SHOPTIFY_CURSOR_PAGE_INFO = /* GraphQL */ `
  hasNextPage
  endCursor
`;

const SHOPTIFY_DRAFT_ORDER_FIELDS = /* GraphQL */ `
  id
  name
  email
  status
  total
  currency
  customerName
  orderId
  orderName
  invoiceUrl
  invoiceSentAt
  paymentTermsType
  dueInDays
  dueNow
  dueAt
  depositPercentage
  createdAt
  updatedAt
  lineItems {
    title
    quantity
  }
`;

const SHOPTIFY_ABANDONED_CHECKOUT_FIELDS = /* GraphQL */ `
  id
  name
  total
  currency
  customerName
  customerEmail
  recoveryUrl
  lineItemCount
  createdAt
  lineItems {
    title
    quantity
  }
`;

const SHOPTIFY_COLLECTION_FIELDS = /* GraphQL */ `
  id
  title
  handle
  descriptionHtml
  sortOrder
  productCount
  sourceType
  updatedAt
  products {
    id
    title
  }
  sources {
    id
    targetType
    description
    matchType
    conditionCount
    productIds
  }
`;

const SHOPTIFY_INVENTORY_LEVEL_FIELDS = /* GraphQL */ `
  id
  locationId
  locationName
  available
  incoming
  committed
`;

const SHOPTIFY_PURCHASE_ORDER_FIELDS = /* GraphQL */ `
  id
  name
  status
  currency
  orderedAt
  createdAt
  originName
  destinationName
  lineItems {
    id
    title
    totalQuantity
  }
  transfers {
    id
    name
    status
  }
`;

const SHOPTIFY_TRANSFER_FIELDS = /* GraphQL */ `
  id
  name
  status
  totalQuantity
  receivedQuantity
  createdAt
  originName
  destinationName
  note
  tags
  referenceName
  lineItems {
    id
    title
    inventoryItemId
    totalQuantity
    shippableQuantity
    shippedQuantity
  }
  shipments {
    id
    status
    dateReceived
    totalQuantity
    receivedQuantity
    rejectedQuantity
    lineItems {
      id
      quantity
      acceptedQuantity
      rejectedQuantity
      unreceivedQuantity
    }
  }
`;

const SHOPTIFY_GIFT_CARD_FIELDS = /* GraphQL */ `
  id
  maskedCode
  lastCharacters
  enabled
  isRedeemable
  balance
  initialValue
  currency
  expiresOn
  note
  createdAt
  customer {
    id
    displayName
    email
  }
  transactions {
    id
    amount
    currency
    processedAt
    note
  }
`;

const SHOPTIFY_SEGMENT_FIELDS = /* GraphQL */ `
  id
  name
  query
  createdAt
  lastEditDate
`;

const SHOPTIFY_SEGMENT_MEMBER_FIELDS = /* GraphQL */ `
  id
  displayName
  email
  amountSpent
  currency
  numberOfOrders
`;

const SHOPTIFY_COMPANY_FIELDS = /* GraphQL */ `
  id
  name
  note
  customerSince
  contactsCount
  locationsCount
  ordersCount
  totalSpent
  currency
  contacts {
    id
    firstName
    lastName
    displayName
    email
    title
    isMainContact
    phone
  }
  locations {
    id
    name
    phone
    city
    province
    country
    address1
    zip
    taxExempt
  }
`;

const SHOPTIFY_DISCOUNT_FIELDS = /* GraphQL */ `
  id
  kind
  method
  type
  class
  source
  readOnly
  readOnlyReason
  title
  status
  startsAt
  endsAt
  createdAt
  summary
  code
  codeCount
  codes {
    id
    code
    usageCount
    createdAt
  }
  getQuantity
  percentage
  amount
  currency
  appliesOnEachItem
  usageLimit
  usageCount
  appliesOncePerCustomer
  usesPerOrderLimit
  minimum {
    kind
    amount
    currency
    quantity
  }
  eligibility {
    all
    markets { id title }
    customerSegments { id title }
    customers { id title }
  }
  combinations {
    productDiscounts
    orderDiscounts
    shippingDiscounts
  }
  items {
    all
    products { id title }
    variants { id title }
    collections { id title }
  }
  customerBuys {
    quantity
    amount
    oneTimePurchase
    subscription
    items { all products { id title } variants { id title } collections { id title } }
  }
  tags
  performance {
    used
    totalSales
    currency
  }
  destination {
    all
    countries
  }
  maximumShippingPrice
  appliesOnOneTimePurchase
  appliesOnSubscription
  shareableUrls {
    url
    targetType
    title
  }
`;

const SHOPTIFY_ANALYTICS_FIELDS = /* GraphQL */ `
  eligibleStores
  revenue
  orderCount
  averageOrderValue
  ordersByStatus {
    status
    count
    revenue
  }
  topProducts {
    title
    sku
    units
    revenue
  }
  discountUsage {
    code
    orders
    amount
  }
  customerGrowth {
    period
    count
  }
  inventoryRisk {
    variantId
    storeId
    storeName
    sku
    available
    minimum
  }
  abandoned {
    count
    value
  }
`;

export const SHOPTIFY_DRAFTS_QUERY = /* GraphQL */ `
  query ShoptifyDraftOrders(
    $storeId: ID!
    $first: Int
    $after: String
    $search: String
  ) {
    shoptifyDraftOrders(
      storeId: $storeId
      first: $first
      after: $after
      search: $search
    ) {
      nodes {
        ${SHOPTIFY_DRAFT_ORDER_FIELDS}
      }
      pageInfo {
        ${SHOPTIFY_CURSOR_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_DRAFT_QUERY = /* GraphQL */ `
  query ShoptifyDraftOrder($storeId: ID!, $id: ID!) {
    shoptifyDraftOrder(storeId: $storeId, id: $id) {
      ${SHOPTIFY_DRAFT_ORDER_FIELDS}
    }
  }
`;

export const SHOPTIFY_DRAFT_CALCULATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDraftCalculate($input: ShoptifyDraftCreateInput!) {
    shoptifyDraftCalculate(input: $input) {
      currency
      subtotal
      discountTotal
      shipping
      tax
      total
      amountDueNow
      amountDueLater
    }
  }
`;

export const SHOPTIFY_DRAFT_INVOICE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDraftInvoiceSend($input: ShoptifyDraftInvoiceInput!) {
    shoptifyDraftInvoiceSend(input: $input) {
      ${SHOPTIFY_DRAFT_ORDER_FIELDS}
    }
  }
`;

export const SHOPTIFY_DRAFT_MARK_PAID_MUTATION = /* GraphQL */ `
  mutation ShoptifyDraftMarkPaid($input: ShoptifyStoreEntityInput!) {
    shoptifyDraftMarkPaid(input: $input) {
      ${SHOPTIFY_DRAFT_ORDER_FIELDS}
    }
  }
`;

export const SHOPTIFY_DRAFT_DUPLICATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDraftDuplicate($input: ShoptifyStoreEntityInput!) {
    shoptifyDraftDuplicate(input: $input) {
      ${SHOPTIFY_DRAFT_ORDER_FIELDS}
    }
  }
`;

export const SHOPTIFY_CHECKOUT_TO_DRAFT_MUTATION = /* GraphQL */ `
  mutation ShoptifyCheckoutToDraft($input: ShoptifyStoreEntityInput!) {
    shoptifyCheckoutToDraft(input: $input) {
      ${SHOPTIFY_DRAFT_ORDER_FIELDS}
    }
  }
`;

export const SHOPTIFY_ABANDONED_CHECKOUTS_QUERY = /* GraphQL */ `
  query ShoptifyAbandonedCheckouts(
    $storeId: ID!
    $first: Int
    $after: String
    $search: String
  ) {
    shoptifyAbandonedCheckouts(
      storeId: $storeId
      first: $first
      after: $after
      search: $search
    ) {
      nodes {
        ${SHOPTIFY_ABANDONED_CHECKOUT_FIELDS}
      }
      pageInfo {
        ${SHOPTIFY_CURSOR_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_ABANDONED_CHECKOUT_QUERY = /* GraphQL */ `
  query ShoptifyAbandonedCheckout($storeId: ID!, $id: ID!) {
    shoptifyAbandonedCheckout(storeId: $storeId, id: $id) {
      ${SHOPTIFY_ABANDONED_CHECKOUT_FIELDS}
    }
  }
`;

export const SHOPTIFY_COLLECTIONS_QUERY = /* GraphQL */ `
  query ShoptifyCollections(
    $storeId: ID!
    $first: Int
    $after: String
    $search: String
  ) {
    shoptifyCollections(
      storeId: $storeId
      first: $first
      after: $after
      search: $search
    ) {
      nodes {
        ${SHOPTIFY_COLLECTION_FIELDS}
      }
      pageInfo {
        ${SHOPTIFY_CURSOR_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_COLLECTION_QUERY = /* GraphQL */ `
  query ShoptifyCollection($storeId: ID!, $id: ID!) {
    shoptifyCollection(storeId: $storeId, id: $id) {
      ${SHOPTIFY_COLLECTION_FIELDS}
    }
  }
`;

export const SHOPTIFY_LOCATIONS_QUERY = /* GraphQL */ `
  query ShoptifyLocations($storeId: ID!) {
    shoptifyLocations(storeId: $storeId) {
      id
      name
      isActive
    }
  }
`;

export const SHOPTIFY_VARIANT_INVENTORY_QUERY = /* GraphQL */ `
  query ShoptifyVariantInventory($storeId: ID!, $variantId: ID!) {
    shoptifyVariantInventory(storeId: $storeId, variantId: $variantId) {
      inventoryItemId
      levels {
        ${SHOPTIFY_INVENTORY_LEVEL_FIELDS}
      }
    }
  }
`;

export const SHOPTIFY_PURCHASE_ORDERS_QUERY = /* GraphQL */ `
  query ShoptifyPurchaseOrders(
    $storeId: ID!
    $first: Int
    $after: String
    $search: String
  ) {
    shoptifyPurchaseOrders(
      storeId: $storeId
      first: $first
      after: $after
      search: $search
    ) {
      nodes {
        ${SHOPTIFY_PURCHASE_ORDER_FIELDS}
      }
      pageInfo {
        ${SHOPTIFY_CURSOR_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_PURCHASE_ORDER_QUERY = /* GraphQL */ `
  query ShoptifyPurchaseOrder($storeId: ID!, $id: ID!) {
    shoptifyPurchaseOrder(storeId: $storeId, id: $id) {
      ${SHOPTIFY_PURCHASE_ORDER_FIELDS}
    }
  }
`;

export const SHOPTIFY_TRANSFERS_QUERY = /* GraphQL */ `
  query ShoptifyTransfers($storeId: ID!, $first: Int, $after: String) {
    shoptifyTransfers(storeId: $storeId, first: $first, after: $after) {
      nodes {
        ${SHOPTIFY_TRANSFER_FIELDS}
      }
      pageInfo {
        ${SHOPTIFY_CURSOR_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_TRANSFER_QUERY = /* GraphQL */ `
  query ShoptifyTransfer($storeId: ID!, $id: ID!) {
    shoptifyTransfer(storeId: $storeId, id: $id) {
      ${SHOPTIFY_TRANSFER_FIELDS}
    }
  }
`;

export const SHOPTIFY_GIFT_CARDS_QUERY = /* GraphQL */ `
  query ShoptifyGiftCards(
    $storeId: ID!
    $first: Int
    $after: String
    $search: String
  ) {
    shoptifyGiftCards(
      storeId: $storeId
      first: $first
      after: $after
      search: $search
    ) {
      nodes {
        ${SHOPTIFY_GIFT_CARD_FIELDS}
      }
      pageInfo {
        ${SHOPTIFY_CURSOR_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_GIFT_CARD_QUERY = /* GraphQL */ `
  query ShoptifyGiftCard($storeId: ID!, $id: ID!) {
    shoptifyGiftCard(storeId: $storeId, id: $id) {
      ${SHOPTIFY_GIFT_CARD_FIELDS}
    }
  }
`;

export const SHOPTIFY_SEGMENTS_QUERY = /* GraphQL */ `
  query ShoptifySegments($storeId: ID!, $first: Int, $after: String) {
    shoptifySegments(storeId: $storeId, first: $first, after: $after) {
      nodes {
        ${SHOPTIFY_SEGMENT_FIELDS}
      }
      pageInfo {
        ${SHOPTIFY_CURSOR_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_SEGMENT_MEMBERS_QUERY = /* GraphQL */ `
  query ShoptifySegmentMembers(
    $storeId: ID!
    $segmentId: ID!
    $first: Int
    $after: String
  ) {
    shoptifySegmentMembers(
      storeId: $storeId
      segmentId: $segmentId
      first: $first
      after: $after
    ) {
      totalCount
      nodes {
        ${SHOPTIFY_SEGMENT_MEMBER_FIELDS}
      }
      pageInfo {
        ${SHOPTIFY_CURSOR_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_COMPANIES_QUERY = /* GraphQL */ `
  query ShoptifyCompanies(
    $storeId: ID!
    $first: Int
    $after: String
    $search: String
  ) {
    shoptifyCompanies(
      storeId: $storeId
      first: $first
      after: $after
      search: $search
    ) {
      nodes {
        ${SHOPTIFY_COMPANY_FIELDS}
      }
      pageInfo {
        ${SHOPTIFY_CURSOR_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_DISCOUNTS_QUERY = /* GraphQL */ `
  query ShoptifyDiscounts(
    $storeId: ID!
    $first: Int
    $after: String
    $search: String
    $view: ShoptifyDiscountView
    $sortKey: ShoptifyDiscountSortKey
    $direction: String
  ) {
    shoptifyDiscounts(
      storeId: $storeId
      first: $first
      after: $after
      search: $search
      view: $view
      sortKey: $sortKey
      direction: $direction
    ) {
      nodes {
        ${SHOPTIFY_DISCOUNT_FIELDS}
      }
      pageInfo {
        ${SHOPTIFY_CURSOR_PAGE_INFO}
      }
      totalCount
      usedSortInPage
    }
  }
`;

export const SHOPTIFY_DISCOUNT_QUERY = /* GraphQL */ `
  query ShoptifyDiscount($storeId: ID!, $id: ID!) {
    shoptifyDiscount(storeId: $storeId, id: $id) {
      ${SHOPTIFY_DISCOUNT_FIELDS}
    }
  }
`;

export const SHOPTIFY_COMMERCE_ANALYTICS_QUERY = /* GraphQL */ `
  query ShoptifyCommerceAnalytics($filter: ShoptifyAnalyticsFilter!) {
    shoptifyCommerceAnalytics(filter: $filter) {
      ${SHOPTIFY_ANALYTICS_FIELDS}
    }
  }
`;

export const SHOPTIFY_DRAFT_CREATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDraftCreate($input: ShoptifyDraftCreateInput!) {
    shoptifyDraftCreate(input: $input) {
      ${SHOPTIFY_DRAFT_ORDER_FIELDS}
    }
  }
`;

export const SHOPTIFY_DRAFT_UPDATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDraftUpdate($input: ShoptifyDraftUpdateInput!) {
    shoptifyDraftUpdate(input: $input) {
      ${SHOPTIFY_DRAFT_ORDER_FIELDS}
    }
  }
`;

export const SHOPTIFY_DRAFT_COMPLETE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDraftComplete($input: ShoptifyStoreEntityInput!) {
    shoptifyDraftComplete(input: $input) {
      ${SHOPTIFY_DRAFT_ORDER_FIELDS}
    }
  }
`;

export const SHOPTIFY_DRAFT_DELETE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDraftDelete($input: ShoptifyStoreEntityInput!) {
    shoptifyDraftDelete(input: $input)
  }
`;

export const SHOPTIFY_COLLECTION_CREATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyCollectionCreate($input: ShoptifyCollectionInput!) {
    shoptifyCollectionCreate(input: $input) {
      ${SHOPTIFY_COLLECTION_FIELDS}
    }
  }
`;

export const SHOPTIFY_COLLECTION_UPDATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyCollectionUpdate($input: ShoptifyCollectionUpdateInput!) {
    shoptifyCollectionUpdate(input: $input) {
      ${SHOPTIFY_COLLECTION_FIELDS}
    }
  }
`;

export const SHOPTIFY_COLLECTION_DELETE_MUTATION = /* GraphQL */ `
  mutation ShoptifyCollectionDelete($storeId: ID!, $id: ID!) {
    shoptifyCollectionDelete(storeId: $storeId, id: $id)
  }
`;

export const SHOPTIFY_COLLECTION_SET_PRODUCTS_MUTATION = /* GraphQL */ `
  mutation ShoptifyCollectionSetProducts(
    $input: ShoptifyCollectionProductsInput!
  ) {
    shoptifyCollectionSetProducts(input: $input) {
      ${SHOPTIFY_COLLECTION_FIELDS}
    }
  }
`;

export const SHOPTIFY_ADJUST_INVENTORY_MUTATION = /* GraphQL */ `
  mutation ShoptifyAdjustInventory($input: ShoptifyInventoryAdjustInput!) {
    shoptifyAdjustInventory(input: $input) {
      inventoryItemId
      levels {
        ${SHOPTIFY_INVENTORY_LEVEL_FIELDS}
      }
    }
  }
`;

export const SHOPTIFY_TRANSFER_CREATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyTransferCreate($input: ShoptifyTransferCreateInput!) {
    shoptifyTransferCreate(input: $input) {
      ${SHOPTIFY_TRANSFER_FIELDS}
    }
  }
`;

export const SHOPTIFY_TRANSFER_SET_ITEMS_MUTATION = /* GraphQL */ `
  mutation ShoptifyTransferSetItems($input: ShoptifyTransferItemsInput!) {
    shoptifyTransferSetItems(input: $input) {
      ${SHOPTIFY_TRANSFER_FIELDS}
    }
  }
`;

export const SHOPTIFY_TRANSFER_EDIT_MUTATION = /* GraphQL */ `
  mutation ShoptifyTransferEdit($input: ShoptifyTransferEditInput!) {
    shoptifyTransferEdit(input: $input) {
      ${SHOPTIFY_TRANSFER_FIELDS}
    }
  }
`;

export const SHOPTIFY_TRANSFER_READY_MUTATION = /* GraphQL */ `
  mutation ShoptifyTransferReady($storeId: ID!, $id: ID!) {
    shoptifyTransferReady(storeId: $storeId, id: $id) {
      ${SHOPTIFY_TRANSFER_FIELDS}
    }
  }
`;

export const SHOPTIFY_TRANSFER_CANCEL_MUTATION = /* GraphQL */ `
  mutation ShoptifyTransferCancel($storeId: ID!, $id: ID!) {
    shoptifyTransferCancel(storeId: $storeId, id: $id) {
      ${SHOPTIFY_TRANSFER_FIELDS}
    }
  }
`;

export const SHOPTIFY_GIFT_CARD_ISSUE_MUTATION = /* GraphQL */ `
  mutation ShoptifyGiftCardIssue($input: ShoptifyGiftCardIssueInput!) {
    shoptifyGiftCardIssue(input: $input) {
      ${SHOPTIFY_GIFT_CARD_FIELDS}
    }
  }
`;

export const SHOPTIFY_GIFT_CARD_DEACTIVATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyGiftCardDeactivate($storeId: ID!, $id: ID!) {
    shoptifyGiftCardDeactivate(storeId: $storeId, id: $id) {
      ${SHOPTIFY_GIFT_CARD_FIELDS}
    }
  }
`;

export const SHOPTIFY_GIFT_CARD_ADJUST_MUTATION = /* GraphQL */ `
  mutation ShoptifyGiftCardAdjust($input: ShoptifyGiftCardAdjustInput!) {
    shoptifyGiftCardAdjust(input: $input) {
      ${SHOPTIFY_GIFT_CARD_FIELDS}
    }
  }
`;

export const SHOPTIFY_SEGMENT_CREATE_MUTATION = /* GraphQL */ `
  mutation ShoptifySegmentCreate($input: ShoptifySegmentInput!) {
    shoptifySegmentCreate(input: $input) {
      ${SHOPTIFY_SEGMENT_FIELDS}
    }
  }
`;

export const SHOPTIFY_SEGMENT_UPDATE_MUTATION = /* GraphQL */ `
  mutation ShoptifySegmentUpdate($input: ShoptifySegmentUpdateInput!) {
    shoptifySegmentUpdate(input: $input) {
      ${SHOPTIFY_SEGMENT_FIELDS}
    }
  }
`;

export const SHOPTIFY_SEGMENT_DELETE_MUTATION = /* GraphQL */ `
  mutation ShoptifySegmentDelete($storeId: ID!, $id: ID!) {
    shoptifySegmentDelete(storeId: $storeId, id: $id)
  }
`;

export const SHOPTIFY_COMPANY_CREATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyCompanyCreate($input: ShoptifyCompanyInput!) {
    shoptifyCompanyCreate(input: $input) {
      ${SHOPTIFY_COMPANY_FIELDS}
    }
  }
`;

export const SHOPTIFY_COMPANY_UPDATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyCompanyUpdate($input: ShoptifyCompanyUpdateInput!) {
    shoptifyCompanyUpdate(input: $input) {
      ${SHOPTIFY_COMPANY_FIELDS}
    }
  }
`;

export const SHOPTIFY_DISCOUNT_CREATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDiscountCreate($input: ShoptifyDiscountInput!) {
    shoptifyDiscountCreate(input: $input) {
      ${SHOPTIFY_DISCOUNT_FIELDS}
    }
  }
`;

export const SHOPTIFY_DISCOUNT_UPDATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDiscountUpdate($input: ShoptifyDiscountUpdateInput!) {
    shoptifyDiscountUpdate(input: $input) {
      ${SHOPTIFY_DISCOUNT_FIELDS}
    }
  }
`;

export const SHOPTIFY_DISCOUNT_ACTIVATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDiscountActivate($input: ShoptifyDiscountStateInput!) {
    shoptifyDiscountActivate(input: $input) {
      ${SHOPTIFY_DISCOUNT_FIELDS}
    }
  }
`;

export const SHOPTIFY_DISCOUNT_DEACTIVATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDiscountDeactivate($input: ShoptifyDiscountStateInput!) {
    shoptifyDiscountDeactivate(input: $input) {
      ${SHOPTIFY_DISCOUNT_FIELDS}
    }
  }
`;

export const SHOPTIFY_DISCOUNT_DELETE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDiscountDelete($input: ShoptifyDiscountStateInput!) {
    shoptifyDiscountDelete(input: $input)
  }
`;

export const SHOPTIFY_DISCOUNT_DUPLICATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDiscountDuplicate($storeId: ID!, $id: ID!) {
    shoptifyDiscountDuplicate(storeId: $storeId, id: $id) {
      ${SHOPTIFY_DISCOUNT_FIELDS}
    }
  }
`;

export const SHOPTIFY_DISCOUNT_BULK_MUTATION = /* GraphQL */ `
  mutation ShoptifyDiscountBulk($input: ShoptifyDiscountBulkInput!) {
    shoptifyDiscountBulk(input: $input) {
      results { id ok message }
      jobId
    }
  }
`;

export const SHOPTIFY_DISCOUNT_TAGS_MUTATION = /* GraphQL */ `
  mutation ShoptifyDiscountTags($input: ShoptifyDiscountTagsInput!) {
    shoptifyDiscountTags(input: $input) {
      results { id ok message }
      jobId
    }
  }
`;

export const SHOPTIFY_DISCOUNT_CODES_QUERY = /* GraphQL */ `
  query ShoptifyDiscountCodes(
    $storeId: ID!
    $discountId: ID!
    $first: Int
    $after: String
    $search: String
  ) {
    shoptifyDiscountCodes(
      storeId: $storeId
      discountId: $discountId
      first: $first
      after: $after
      search: $search
    ) {
      nodes { id code usageCount createdAt }
      pageInfo { ${SHOPTIFY_CURSOR_PAGE_INFO} }
      totalCount
    }
  }
`;

export const SHOPTIFY_DISCOUNT_CODE_ADD_MUTATION = /* GraphQL */ `
  mutation ShoptifyDiscountCodeAdd($input: ShoptifyDiscountCodeAddInput!) {
    shoptifyDiscountCodeAdd(input: $input) { id }
  }
`;

export const SHOPTIFY_DISCOUNT_CODE_DELETE_MUTATION = /* GraphQL */ `
  mutation ShoptifyDiscountCodeDelete($input: ShoptifyDiscountCodeDeleteInput!) {
    shoptifyDiscountCodeDelete(input: $input)
  }
`;

export const SHOPTIFY_DISCOUNT_CODE_BULK_STATUS_QUERY = /* GraphQL */ `
  query ShoptifyDiscountCodeBulkStatus($storeId: ID!, $id: ID!) {
    shoptifyDiscountCodeBulkStatus(storeId: $storeId, id: $id) {
      id
      done
      importedCount
      failedCount
      codes { code message }
    }
  }
`;

export const SHOPTIFY_DISCOUNT_JOB_STATUS_QUERY = /* GraphQL */ `
  query ShoptifyDiscountJobStatus($storeId: ID!, $id: ID!) {
    shoptifyDiscountJobStatus(storeId: $storeId, id: $id) {
      id
      done
    }
  }
`;

export const SHOPTIFY_EXPORT_DISCOUNTS_MUTATION = /* GraphQL */ `
  mutation ShoptifyExportDiscounts($input: ShoptifyDiscountExportInput!) {
    shoptifyExportDiscounts(input: $input) {
      id
      fileName
      mimeType
      format
      url
    }
  }
`;

export const SHOPTIFY_BACKFILL_RECENT_ORDERS_MUTATION = /* GraphQL */ `
  mutation ShoptifyBackfillRecentOrders($input: ShoptifyBackfillInput!) {
    shoptifyBackfillRecentOrders(input: $input) {
      imported
      pages
    }
  }
`;

const SHOPTIFY_PRODUCT_SUMMARY_FIELDS = /* GraphQL */ `
  id
  title
  handle
  status
  vendor
  productType
  tags
  totalInventory
  createdAt
  updatedAt
`;

const SHOPTIFY_PRODUCT_DETAIL_FIELDS = /* GraphQL */ `
  ${SHOPTIFY_PRODUCT_SUMMARY_FIELDS}
  descriptionHtml
  options {
    id
    name
    position
    values
  }
  variants {
    id
    title
    sku
    barcode
    price
    compareAtPrice
    unitCost
    tracked
    inventoryPolicy
    inventoryQuantity
    inventoryItemId
    optionValues {
      name
      value
    }
  }
  media {
    id
    alt
    mediaContentType
    url
  }
  collections {
    id
    title
  }
`;

export const SHOPTIFY_PRODUCT_CREATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyProductCreate($input: ShoptifyProductCreateInput!) {
    shoptifyProductCreate(input: $input) {
      ${SHOPTIFY_PRODUCT_DETAIL_FIELDS}
    }
  }
`;

export const SHOPTIFY_PRODUCT_UPDATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyProductUpdate($input: ShoptifyProductUpdateInput!) {
    shoptifyProductUpdate(input: $input) {
      ${SHOPTIFY_PRODUCT_DETAIL_FIELDS}
    }
  }
`;

/* ------------------------------------------------------------------ */
/* Live product board, inventory grid, import, and catalog sync        */
/* ------------------------------------------------------------------ */

export const SHOPTIFY_STORE_PRODUCTS_QUERY = /* GraphQL */ `
  query ShoptifyStoreProducts(
    $storeId: ID!
    $filter: ShoptifyProductViewFilter
    $first: Int
    $after: String
    $sortKey: String
    $reverse: Boolean
  ) {
    shoptifyStoreProducts(
      storeId: $storeId
      filter: $filter
      first: $first
      after: $after
      sortKey: $sortKey
      reverse: $reverse
    ) {
      nodes {
        ${SHOPTIFY_PRODUCT_SUMMARY_FIELDS}
      }
      pageInfo {
        ${SHOPTIFY_CURSOR_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_PRODUCT_DETAIL_QUERY = /* GraphQL */ `
  query ShoptifyProductDetail($storeId: ID!, $id: ID!) {
    shoptifyProduct(storeId: $storeId, id: $id) {
      ${SHOPTIFY_PRODUCT_DETAIL_FIELDS}
    }
  }
`;

export const SHOPTIFY_PRODUCT_DUPLICATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyProductDuplicate($input: ShoptifyProductDuplicateInput!) {
    shoptifyProductDuplicate(input: $input) {
      ${SHOPTIFY_PRODUCT_SUMMARY_FIELDS}
    }
  }
`;

export const SHOPTIFY_PRODUCT_IMPORT_MUTATION = /* GraphQL */ `
  mutation ShoptifyProductImport($input: ShoptifyProductImportInput!) {
    shoptifyProductImport(input: $input) {
      operationId
      rows
    }
  }
`;

export const SHOPTIFY_PRODUCT_IMPORT_STATUS_QUERY = /* GraphQL */ `
  query ShoptifyProductImportStatus($storeId: ID!, $operationId: ID!) {
    shoptifyProductImportStatus(storeId: $storeId, operationId: $operationId) {
      id
      status
      errorCode
      objectCount
      succeeded
      failed {
        line
        message
      }
    }
  }
`;

export const SHOPTIFY_CATALOG_SYNC_MUTATION = /* GraphQL */ `
  mutation ShoptifyCatalogSync($storeId: ID!) {
    shoptifyCatalogSync(storeId: $storeId) {
      products
      variants
    }
  }
`;

export const SHOPTIFY_COLLECTION_DUPLICATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyCollectionDuplicate(
    $storeId: ID!
    $id: ID!
    $newTitle: String
  ) {
    shoptifyCollectionDuplicate(storeId: $storeId, id: $id, newTitle: $newTitle) {
      ${SHOPTIFY_COLLECTION_FIELDS}
    }
  }
`;

export const SHOPTIFY_COLLECTION_REORDER_MUTATION = /* GraphQL */ `
  mutation ShoptifyCollectionReorder($input: ShoptifyCollectionReorderInput!) {
    shoptifyCollectionReorder(input: $input)
  }
`;

export const SHOPTIFY_INVENTORY_GRID_QUERY = /* GraphQL */ `
  query ShoptifyInventoryGrid(
    $storeId: ID!
    $locationId: ID!
    $search: String
    $lowStock: Boolean
    $first: Int
    $after: String
  ) {
    shoptifyInventoryGrid(
      storeId: $storeId
      locationId: $locationId
      search: $search
      lowStock: $lowStock
      first: $first
      after: $after
    ) {
      nodes {
        variantId
        productId
        productTitle
        sku
        inventoryItemId
        tracked
        unitCost
        available
        committed
        onHand
        incoming
        unavailable
      }
      pageInfo {
        ${SHOPTIFY_CURSOR_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_INVENTORY_SET_MUTATION = /* GraphQL */ `
  mutation ShoptifyInventorySet($input: ShoptifyInventorySetInput!) {
    shoptifyInventorySet(input: $input)
  }
`;

export const SHOPTIFY_INVENTORY_ITEM_UPDATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyInventoryItemUpdate($input: ShoptifyInventoryItemInput!) {
    shoptifyInventoryItemUpdate(input: $input)
  }
`;

export const SHOPTIFY_TRANSFER_DUPLICATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyTransferDuplicate($storeId: ID!, $id: ID!) {
    shoptifyTransferDuplicate(storeId: $storeId, id: $id) {
      ${SHOPTIFY_TRANSFER_FIELDS}
    }
  }
`;

export const SHOPTIFY_TRANSFER_DELETE_MUTATION = /* GraphQL */ `
  mutation ShoptifyTransferDelete($storeId: ID!, $id: ID!) {
    shoptifyTransferDelete(storeId: $storeId, id: $id)
  }
`;

export const SHOPTIFY_TRANSFER_SHIP_MUTATION = /* GraphQL */ `
  mutation ShoptifyTransferShip($storeId: ID!, $id: ID!) {
    shoptifyTransferShip(storeId: $storeId, id: $id) {
      ${SHOPTIFY_TRANSFER_FIELDS}
    }
  }
`;

export const SHOPTIFY_TRANSFER_RECEIVE_MUTATION = /* GraphQL */ `
  mutation ShoptifyTransferReceive($input: ShoptifyTransferReceiveInput!) {
    shoptifyTransferReceive(input: $input) {
      ${SHOPTIFY_TRANSFER_FIELDS}
    }
  }
`;

export const SHOPTIFY_GIFT_CARD_UPDATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyGiftCardUpdate($input: ShoptifyGiftCardUpdateInput!) {
    shoptifyGiftCardUpdate(input: $input) {
      ${SHOPTIFY_GIFT_CARD_FIELDS}
    }
  }
`;

export const SHOPTIFY_PRODUCT_DELETE_MUTATION = /* GraphQL */ `
  mutation ShoptifyProductDelete($input: ShoptifyProductDeleteInput!) {
    shoptifyProductDelete(input: $input)
  }
`;

const SHOPTIFY_STORE_CUSTOMER_FIELDS = /* GraphQL */ `
  id
  displayName
  firstName
  lastName
  email
  phone
  locale
  state
  note
  tags
  taxExempt
  numberOfOrders
  amountSpent
  currency
  location
  emailMarketingState
  smsMarketingState
  createdAt
  updatedAt
  lastOrderAt
  canDelete
  isMergeable
`;

const SHOPTIFY_STORE_CUSTOMER_DETAIL_FIELDS = /* GraphQL */ `
  ${SHOPTIFY_STORE_CUSTOMER_FIELDS}
  taxExemptions
  verifiedEmail
  addresses {
    id
    firstName
    lastName
    company
    address1
    address2
    city
    province
    provinceCode
    country
    countryCode
    zip
    phone
    isDefault
  }
  defaultAddressId
  emailConsent { state optInLevel updatedAt }
  smsConsent { state optInLevel updatedAt }
  whatsAppConsent { state optInLevel updatedAt }
  storeCreditAccounts {
    id
    balance
    currency
    transactions {
      createdAt
      amount
      currency
      balanceAfter
      event
    }
  }
  statistics { rfmGroup predictedSpendTier }
  orders {
    id
    name
    createdAt
    total
    currency
    financialStatus
    fulfillmentStatus
  }
  companies {
    id
    name
    title
    isMainContact
  }
`;

export const SHOPTIFY_STORE_CUSTOMERS_QUERY = /* GraphQL */ `
  query ShoptifyStoreCustomers(
    $storeId: ID!
    $filter: ShoptifyStoreCustomerFilter
    $sortKey: ShoptifyCustomerSortKey
    $direction: String
    $first: Int
    $after: String
  ) {
    shoptifyStoreCustomers(
      storeId: $storeId
      filter: $filter
      sortKey: $sortKey
      direction: $direction
      first: $first
      after: $after
    ) {
      nodes {
        ${SHOPTIFY_STORE_CUSTOMER_FIELDS}
      }
      totalCount
      pageInfo {
        ${SHOPTIFY_CURSOR_PAGE_INFO}
      }
    }
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_QUERY = /* GraphQL */ `
  query ShoptifyStoreCustomer($storeId: ID!, $id: ID!) {
    shoptifyStoreCustomer(storeId: $storeId, id: $id) {
      ${SHOPTIFY_STORE_CUSTOMER_DETAIL_FIELDS}
    }
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_CREATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerCreate($input: ShoptifyCustomerCreateInput!) {
    shoptifyStoreCustomerCreate(input: $input) {
      ${SHOPTIFY_STORE_CUSTOMER_DETAIL_FIELDS}
    }
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_UPDATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerUpdate($input: ShoptifyCustomerUpdateInput!) {
    shoptifyStoreCustomerUpdate(input: $input) {
      ${SHOPTIFY_STORE_CUSTOMER_DETAIL_FIELDS}
    }
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_DELETE_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerDelete($storeId: ID!, $id: ID!) {
    shoptifyStoreCustomerDelete(storeId: $storeId, id: $id)
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_ADDRESS_CREATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerAddressCreate($input: ShoptifyCustomerAddressInput!) {
    shoptifyStoreCustomerAddressCreate(input: $input) {
      ${SHOPTIFY_STORE_CUSTOMER_DETAIL_FIELDS}
    }
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_ADDRESS_UPDATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerAddressUpdate($input: ShoptifyCustomerAddressInput!) {
    shoptifyStoreCustomerAddressUpdate(input: $input) {
      ${SHOPTIFY_STORE_CUSTOMER_DETAIL_FIELDS}
    }
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_ADDRESS_DELETE_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerAddressDelete(
    $storeId: ID!
    $customerId: ID!
    $addressId: ID!
  ) {
    shoptifyStoreCustomerAddressDelete(
      storeId: $storeId
      customerId: $customerId
      addressId: $addressId
    ) {
      ${SHOPTIFY_STORE_CUSTOMER_DETAIL_FIELDS}
    }
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_ADDRESS_DEFAULT_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerAddressDefault(
    $storeId: ID!
    $customerId: ID!
    $addressId: ID!
  ) {
    shoptifyStoreCustomerAddressDefault(
      storeId: $storeId
      customerId: $customerId
      addressId: $addressId
    ) {
      ${SHOPTIFY_STORE_CUSTOMER_DETAIL_FIELDS}
    }
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_CONSENT_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerConsent($input: ShoptifyCustomerConsentInput!) {
    shoptifyStoreCustomerConsent(input: $input) {
      ${SHOPTIFY_STORE_CUSTOMER_DETAIL_FIELDS}
    }
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_TAX_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerTax($input: ShoptifyCustomerTaxInput!) {
    shoptifyStoreCustomerTax(input: $input) {
      ${SHOPTIFY_STORE_CUSTOMER_DETAIL_FIELDS}
    }
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_CREDIT_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerStoreCredit($input: ShoptifyCustomerStoreCreditInput!) {
    shoptifyStoreCustomerStoreCredit(input: $input) {
      ${SHOPTIFY_STORE_CUSTOMER_DETAIL_FIELDS}
    }
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_MERGE_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerMerge($input: ShoptifyCustomerMergeInput!) {
    shoptifyStoreCustomerMerge(input: $input)
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_INVITE_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerInvite($storeId: ID!, $customerId: ID!, $email: String) {
    shoptifyStoreCustomerInvite(
      storeId: $storeId
      customerId: $customerId
      email: $email
    )
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_ACTIVATION_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerActivationUrl($storeId: ID!, $customerId: ID!) {
    shoptifyStoreCustomerActivationUrl(storeId: $storeId, customerId: $customerId)
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_ERASURE_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerErasure(
    $storeId: ID!
    $customerId: ID!
    $cancel: Boolean
  ) {
    shoptifyStoreCustomerErasure(
      storeId: $storeId
      customerId: $customerId
      cancel: $cancel
    )
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_BULK_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerBulk($input: ShoptifyCustomerBulkInput!) {
    shoptifyStoreCustomerBulk(input: $input) {
      customerId
      ok
      message
    }
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_IMPORT_MUTATION = /* GraphQL */ `
  mutation ShoptifyStoreCustomerImport($input: ShoptifyCustomerImportInput!) {
    shoptifyStoreCustomerImport(input: $input) {
      operationId
      rows
      problems { line message }
    }
  }
`;

export const SHOPTIFY_STORE_CUSTOMER_IMPORT_STATUS_QUERY = /* GraphQL */ `
  query ShoptifyStoreCustomerImportStatus($storeId: ID!, $operationId: ID!) {
    shoptifyStoreCustomerImportStatus(storeId: $storeId, operationId: $operationId) {
      id
      status
      errorCode
      objectCount
      succeeded
      failed { line message }
    }
  }
`;

export const SHOPTIFY_EXPORT_CUSTOMERS_MUTATION = /* GraphQL */ `
  mutation ShoptifyExportCustomers($input: ShoptifyCustomerExportInput!) {
    shoptifyExportCustomers(input: $input) {
      id
      fileName
      mimeType
      format
      url
    }
  }
`;

export const SHOPTIFY_SEGMENT_DUPLICATE_MUTATION = /* GraphQL */ `
  mutation ShoptifySegmentDuplicate($storeId: ID!, $id: ID!) {
    shoptifySegmentDuplicate(storeId: $storeId, id: $id) {
      ${SHOPTIFY_SEGMENT_FIELDS}
    }
  }
`;

export const SHOPTIFY_COMPANY_QUERY = /* GraphQL */ `
  query ShoptifyCompany($storeId: ID!, $id: ID!) {
    shoptifyCompany(storeId: $storeId, id: $id) {
      ${SHOPTIFY_COMPANY_FIELDS}
    }
  }
`;

export const SHOPTIFY_COMPANY_DELETE_MUTATION = /* GraphQL */ `
  mutation ShoptifyCompanyDelete($storeId: ID!, $id: ID!) {
    shoptifyCompanyDelete(storeId: $storeId, id: $id)
  }
`;

export const SHOPTIFY_COMPANY_LOCATION_CREATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyCompanyLocationCreate($input: ShoptifyCompanyLocationInput!) {
    shoptifyCompanyLocationCreate(input: $input) {
      ${SHOPTIFY_COMPANY_FIELDS}
    }
  }
`;

export const SHOPTIFY_COMPANY_LOCATION_UPDATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyCompanyLocationUpdate($input: ShoptifyCompanyLocationInput!) {
    shoptifyCompanyLocationUpdate(input: $input) {
      ${SHOPTIFY_COMPANY_FIELDS}
    }
  }
`;

export const SHOPTIFY_COMPANY_LOCATION_DELETE_MUTATION = /* GraphQL */ `
  mutation ShoptifyCompanyLocationDelete(
    $storeId: ID!
    $companyId: ID!
    $locationId: ID!
  ) {
    shoptifyCompanyLocationDelete(
      storeId: $storeId
      companyId: $companyId
      locationId: $locationId
    ) {
      ${SHOPTIFY_COMPANY_FIELDS}
    }
  }
`;

export const SHOPTIFY_COMPANY_CONTACT_CREATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyCompanyContactCreate($input: ShoptifyCompanyContactInput!) {
    shoptifyCompanyContactCreate(input: $input) {
      ${SHOPTIFY_COMPANY_FIELDS}
    }
  }
`;

export const SHOPTIFY_COMPANY_CONTACT_UPDATE_MUTATION = /* GraphQL */ `
  mutation ShoptifyCompanyContactUpdate($input: ShoptifyCompanyContactInput!) {
    shoptifyCompanyContactUpdate(input: $input) {
      ${SHOPTIFY_COMPANY_FIELDS}
    }
  }
`;

export const SHOPTIFY_COMPANY_CONTACT_DELETE_MUTATION = /* GraphQL */ `
  mutation ShoptifyCompanyContactDelete(
    $storeId: ID!
    $companyId: ID!
    $contactId: ID!
  ) {
    shoptifyCompanyContactDelete(
      storeId: $storeId
      companyId: $companyId
      contactId: $contactId
    ) {
      ${SHOPTIFY_COMPANY_FIELDS}
    }
  }
`;
