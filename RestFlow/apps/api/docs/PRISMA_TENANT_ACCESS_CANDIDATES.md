# NestJS Prisma tenant-access candidate inventory

Generated from the current API source using the TypeScript AST. This is a **static review inventory**, not a vulnerability count: each call must be classified by trust boundary, tenant ownership, surrounding transaction, and whether it is a legitimate control-plane/global operation.

- Prisma calls: 250
- Files: 41
- Generated: 2026-12-10T07:24:35.103Z

Model operations, raw SQL calls (including tagged-template queries), and transaction calls are included. The `this.controlPrisma` calls are isolated control-plane calls. `this.prisma` calls in tenant-owned operational services still require method-level verification and, where appropriate, migration to `withTenantDatabaseScope`. Do not mechanically wrap public/auth/control-plane work in a tenant transaction.

## modules/menu/menu.service.ts (21)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 258 | `refreshListMenusStock` | `this.prisma` | `inventoryProjection` | `findMany` |
| 339 | `listFinishedGoods` | `this.prisma` | `recipe` | `findMany` |
| 348 | `listFinishedGoods` | `this.prisma` | `item` | `findMany` |
| 353 | `listFinishedGoods` | `this.prisma` | `inventoryProjection` | `findMany` |
| 417 | `listFinishedGoodCategories` | `this.prisma` | `finishedGoodCategory` | `findMany` |
| 455 | `createFinishedGoodCategory` | `this.prisma` | `finishedGoodCategory` | `upsert` |
| 479 | `assignItemToFinishedGoodCategory` | `this.prisma` | `inventoryProjection` | `count` |
| 480 | `assignItemToFinishedGoodCategory` | `this.prisma` | `recipe` | `count` |
| 481 | `assignItemToFinishedGoodCategory` | `this.prisma` | `inventoryProjection` | `count` |
| 482 | `assignItemToFinishedGoodCategory` | `this.prisma` | `recipe` | `count` |
| 502 | `assignItemToFinishedGoodCategory` | `this.prisma` | `item` | `update` |
| 530 | `listMenus` | `this.prisma` | `event` | `findMany` |
| 713 | `listMenus` | `this.prisma` | `inventoryProjection` | `findMany` |
| 1360 | `assertFinishedGoodSku` | `this.prisma` | `item` | `findUnique` |
| 1371 | `assertFinishedGoodSku` | `this.prisma` | `recipe` | `findFirst` |
| 1450 | `findCategory` | `this.prisma` | `finishedGoodCategory` | `findFirst` |
| 1474 | `resolveCategoryOptions` | `this.prisma` | `item` | `findMany` |
| 1518 | `resolveCategoryOptions` | `this.prisma` | `item` | `findMany` |
| 1556 | `listMenuCategories` | `this.prisma` | `event` | `findMany` |
| 1650 | `listCombos` | `this.prisma` | `event` | `findMany` |
| 1777 | `stockSnapshot` | `this.prisma` | `inventoryProjection` | `findUnique` |

## modules/kitchen/kitchen.service.ts (19)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 171 | `getActiveOrders` | `this.prisma` | `event` | `findMany` |
| 616 | `startProduction` | `this.prisma` | `recipe` | `findFirst` |
| 723 | `getProductionQueue` | `this.prisma` | `event` | `findMany` |
| 733 | `getProductionQueue` | `this.prisma` | `event` | `findMany` |
| 829 | `getProductionHistory` | `this.prisma` | `event` | `findMany` |
| 958 | `getProductionHistory` | `this.prisma` | `inventoryProjection` | `findMany` |
| 1083 | `stockOnHandByItem` | `this.prisma` | `inventoryBatch` | `findMany` |
| 1102 | `getClosingStockForm` | `this.prisma` | `inventoryProjection` | `findMany` |
| 1179 | `submitClosingStock` | `this.prisma` | `event` | `findUnique` |
| 1190 | `submitClosingStock` | `this.prisma` | `inventoryMovement` | `count` |
| 1240 | `submitClosingStock` | `this.prisma` | `inventoryProjection` | `findMany` |
| 1429 | `loadLastCountedMap` | `this.prisma` | `event` | `findMany` |
| 1516 | `listClosingStockHistory` | `this.prisma` | `event` | `findMany` |
| 1551 | `getClosingStockHistoryItem` | `this.prisma` | `event` | `findMany` |
| 1608 | `getDailyStockLedger` | `this.prisma` | `inventoryProjection` | `findMany` |
| 1615 | `getDailyStockLedger` | `this.prisma` | `inventoryMovement` | `findMany` |
| 1630 | `getDailyStockLedger` | `this.prisma` | `event` | `findFirst` |
| 1651 | `getDailyStockLedger` | `this.prisma` | `event` | `findFirst` |
| 1750 | `listCountAdjustments` | `this.prisma` | `inventoryMovement` | `findMany` |

## modules/recipe/recipe.service.ts (17)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 96 | `listRecipes` | `this.prisma` | `recipe` | `findMany` |
| 161 | `listCategories` | `this.prisma` | `recipe` | `findMany` |
| 180 | `getRecipeById` | `this.prisma` | `recipe` | `findFirst` |
| 241 | `getRecipeByItemId` | `this.prisma` | `recipe` | `findFirst` |
| 294 | `loadStockMap` | `this.prisma` | `inventoryProjection` | `findMany` |
| 425 | `createRecipe` | `this.prisma` | `recipe` | `findFirst` |
| 541 | `createRecipe` | `this.prisma` | `recipe` | `create` |
| 659 | `addIngredient` | `this.prisma` | `recipe` | `findFirst` |
| 670 | `addIngredient` | `this.prisma` | `recipeIngredient` | `create` |
| 710 | `addOutput` | `this.prisma` | `recipe` | `findFirst` |
| 738 | `addOutput` | `this.prisma` | `recipeOutput` | `updateMany` |
| 744 | `addOutput` | `this.prisma` | `recipeOutput` | `create` |
| 793 | `updateRecipe` | `this.prisma` | `recipe` | `findFirst` |
| 904 | `updateRecipe` | `this.prisma` | `$client` | `$transaction` |
| 1019 | `getRecipeIngredients` | `this.prisma` | `recipe` | `findFirst` |
| 1053 | `ensureItemExists` | `this.prisma` | `item` | `findUnique` |
| 1069 | `ensureItemExists` | `this.prisma` | `item` | `create` |

## modules/inventory/inventory.service.ts (16)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 106 | `getSummary` | `this.prisma` | `inventoryProjection` | `findMany` |
| 153 | `getSummary` | `this.prisma` | `inventoryBatch` | `findMany` |
| 157 | `getSummary` | `this.prisma` | `inventoryBatch` | `findMany` |
| 257 | `getAllStock` | `this.prisma` | `inventoryProjection` | `findMany` |
| 272 | `getAllStock` | `this.prisma` | `inventoryProjection` | `count` |
| 336 | `enrichStockFromUsableBatches` | `this.prisma` | `inventoryBatch` | `findMany` |
| 403 | `(anonymous)` | `this.prisma` | `inventoryProjection` | `update` |
| 429 | `getBatches` | `this.prisma` | `item` | `findUnique` |
| 432 | `getBatches` | `this.prisma` | `inventoryBatch` | `findMany` |
| 449 | `getExpiryAlerts` | `this.prisma` | `inventoryBatch` | `findMany` |
| 467 | `getMovements` | `this.prisma` | `inventoryMovement` | `findMany` |
| 480 | `getStockByItem` | `this.prisma` | `inventoryProjection` | `findUnique` |
| 502 | `getAlerts` | `this.prisma` | `inventoryProjection` | `findMany` |
| 546 | `getLowStockCandidates` | `this.prisma` | `inventoryProjection` | `findMany` |
| 591 | `updateStock` | `this.prisma` | `inventoryProjection` | `upsert` |
| 820 | `suggest` | `this.prisma` | `inventoryProjection` | `findMany` |

## modules/org/team.service.ts (16)

Classification: Control-plane/auth/provider candidate — verify narrow privilege and trusted inputs.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 18 | `requireAdmin` | `this.prisma` | `$client` | `$queryRaw` |
| 35 | `listMembers` | `this.prisma` | `$client` | `$queryRaw` |
| 89 | `invite` | `this.prisma` | `$client` | `$queryRaw` |
| 98 | `invite` | `this.prisma` | `$client` | `$queryRaw` |
| 110 | `invite` | `this.prisma` | `$client` | `$queryRaw` |
| 120 | `invite` | `this.prisma` | `$client` | `$queryRaw` |
| 130 | `invite` | `this.prisma` | `$client` | `$queryRaw` |
| 139 | `invite` | `this.prisma` | `$client` | `$transaction` |
| 169 | `patchMembership` | `this.prisma` | `$client` | `$queryRaw` |
| 185 | `patchMembership` | `this.prisma` | `membership` | `count` |
| 190 | `patchMembership` | `this.prisma` | `$client` | `$executeRaw` |
| 196 | `patchMembership` | `this.prisma` | `membership` | `count` |
| 202 | `patchMembership` | `this.prisma` | `$client` | `$executeRaw` |
| 212 | `putShops` | `this.prisma` | `$client` | `$queryRaw` |
| 223 | `putShops` | `this.prisma` | `$client` | `$queryRaw` |
| 233 | `putShops` | `this.prisma` | `$client` | `$transaction` |

## modules/dashboard/dashboard.service.ts (13)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 111 | `getSummary` | `this.prisma` | `salesProjection` | `findMany` |
| 119 | `getSummary` | `this.prisma` | `inventoryProjection` | `count` |
| 169 | `getKpis` | `this.prisma` | `salesProjection` | `findMany` |
| 178 | `getKpis` | `this.prisma` | `inventoryProjection` | `aggregate` |
| 229 | `computeInventoryAccuracy` | `this.prisma` | `event` | `findFirst` |
| 276 | `getAlerts` | `this.prisma` | `inventoryProjection` | `findMany` |
| 338 | `getAlerts` | `this.prisma` | `inventoryProjection` | `findMany` |
| 425 | `sumWasteValueInRange` | `this.prisma` | `event` | `findMany` |
| 501 | `countOpenApprovals` | `this.prisma` | `event` | `findMany` |
| 519 | `findPendingApprovalEvents` | `this.prisma` | `event` | `findMany` |
| 541 | `countLowStockItems` | `this.prisma` | `inventoryProjection` | `findMany` |
| 562 | `findLowStockRows` | `this.prisma` | `inventoryProjection` | `findMany` |
| 591 | `splitInventoryValues` | `this.prisma` | `inventoryProjection` | `findMany` |

## modules/waste/waste.service.ts (13)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 154 | `recordWaste` | `this.prisma` | `inventoryBatch` | `findFirst` |
| 179 | `recordWaste` | `this.prisma` | `item` | `findUnique` |
| 296 | `listExpiredCandidates` | `this.prisma` | `inventoryBatch` | `findMany` |
| 385 | `writeOffExpired` | `this.prisma` | `inventoryBatch` | `findFirst` |
| 431 | `writeOffExpired` | `this.prisma` | `inventoryBatch` | `findFirst` |
| 449 | `writeOffExpired` | `this.prisma` | `inventoryProjection` | `updateMany` |
| 488 | `resolveWasteCost` | `this.prisma` | `inventoryProjection` | `findUnique` |
| 520 | `sumPurchasesInRange` | `this.prisma` | `event` | `findMany` |
| 578 | `getWasteAnalytics` | `this.prisma` | `event` | `findMany` |
| 626 | `getWasteAnalytics` | `this.prisma` | `inventoryProjection` | `findMany` |
| 705 | `getWasteAnalytics` | `this.prisma` | `item` | `findMany` |
| 796 | `listEvents` | `this.prisma` | `event` | `findMany` |
| 851 | `getEvent` | `this.prisma` | `event` | `findFirst` |

## modules/production/production.service.ts (10)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 158 | `getProductionTrace` | `this.prisma` | `productionInput` | `findMany` |
| 165 | `getProductionTrace` | `this.prisma` | `inventoryBatch` | `findMany` |
| 184 | `getRawBatchTrace` | `this.prisma` | `inventoryBatch` | `findFirst` |
| 189 | `getRawBatchTrace` | `this.prisma` | `productionInput` | `findMany` |
| 194 | `getRawBatchTrace` | `this.prisma` | `inventoryBatch` | `findMany` |
| 752 | `resolveInventoryUnitCost` | `this.prisma` | `inventoryProjection` | `findUnique` |
| 805 | `assertSufficientStock` | `this.prisma` | `inventoryProjection` | `findUnique` |
| 811 | `assertSufficientStock` | `this.prisma` | `inventoryBatch` | `findMany` |
| 847 | `resolveStartContext` | `this.prisma` | `event` | `findFirst` |
| 1104 | `prePrep` | `this.prisma` | `inventoryProjection` | `findUnique` |

## modules/menu/sellable-resolution.service.ts (9)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 264 | `resolveOneMenuItem` | `this.prisma` | `catalogMenuItem` | `findUnique` |
| 424 | `expandRecipe` | `this.prisma` | `recipe` | `findFirst` |
| 453 | `expandRecipe` | `this.prisma` | `item` | `findMany` |
| 458 | `expandRecipe` | `this.prisma` | `inventoryProjection` | `findMany` |
| 532 | `unitCost` | `this.prisma` | `inventoryProjection` | `findUnique` |
| 541 | `unitCost` | `this.prisma` | `event` | `findFirst` |
| 561 | `unitCost` | `this.prisma` | `event` | `findMany` |
| 634 | `getCombo` | `this.prisma` | `event` | `findMany` |
| 697 | `getCategory` | `this.prisma` | `event` | `findMany` |

## modules/org/org.service.ts (9)

Classification: Control-plane/auth/provider candidate — verify narrow privilege and trusted inputs.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 18 | `requireMembership` | `this.prisma` | `$client` | `$queryRaw` |
| 51 | `updateCurrentTenant` | `this.prisma` | `$client` | `$executeRaw` |
| 60 | `listShops` | `this.prisma` | `$client` | `$queryRaw` |
| 77 | `createShop` | `this.prisma` | `$client` | `$executeRaw` |
| 82 | `createShop` | `this.prisma` | `$client` | `$executeRaw` |
| 102 | `updateShop` | `this.prisma` | `$client` | `$queryRaw` |
| 107 | `updateShop` | `this.prisma` | `$client` | `$executeRaw` |
| 112 | `updateShop` | `this.prisma` | `$client` | `$executeRaw` |
| 116 | `updateShop` | `this.prisma` | `$client` | `$queryRaw` |

## modules/users/users.service.ts (9)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 43 | `findByEmail` | `this.prisma` | `user` | `findUnique` |
| 49 | `findByEmailSafe` | `this.prisma` | `user` | `findUnique` |
| 56 | `findById` | `this.prisma` | `user` | `findUnique` |
| 64 | `findByIdInTenant` | `this.prisma` | `user` | `findFirst` |
| 85 | `create` | `this.prisma` | `shop` | `findFirst` |
| 97 | `create` | `this.prisma` | `$client` | `$transaction` |
| 156 | `findAll` | `this.prisma` | `user` | `findMany` |
| 201 | `changeRole` | `this.prisma` | `membership` | `findFirst` |
| 229 | `changeRole` | `this.prisma` | `membership` | `update` |

## modules/menu/menu-category.service.ts (8)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 40 | `list` | `this.prisma` | `menuCategory` | `findMany` |
| 137 | `create` | `this.prisma` | `menuCategory` | `upsert` |
| 150 | `create` | `this.prisma` | `menuCategoryItem` | `deleteMany` |
| 154 | `create` | `this.prisma` | `catalogMenuItem` | `findUnique` |
| 160 | `create` | `this.prisma` | `menuCategoryItem` | `create` |
| 179 | `listFromEvents` | `this.prisma` | `event` | `findMany` |
| 222 | `buildMenuNameLookup` | `this.prisma` | `event` | `findMany` |
| 239 | `buildMenuNameLookup` | `this.prisma` | `catalogMenuItem` | `findMany` |

## modules/trace/trace.service.ts (8)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 123 | `search` | `this.prisma` | `event` | `findMany` |
| 145 | `search` | `this.prisma` | `event` | `findMany` |
| 283 | `forItem` | `this.prisma` | `event` | `findMany` |
| 304 | `forItem` | `this.prisma` | `event` | `findMany` |
| 321 | `forItem` | `this.prisma` | `inventoryProjection` | `findUnique` |
| 357 | `forItem` | `this.prisma` | `inventoryProjection` | `findUnique` |
| 382 | `resolveItemIds` | `this.prisma` | `item` | `findMany` |
| 398 | `resolveItemIds` | `this.prisma` | `inventoryProjection` | `findMany` |

## modules/approvals/approvals.service.ts (7)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 79 | `getPending` | `this.prisma` | `event` | `findMany` |
| 113 | `getHistory` | `this.prisma` | `event` | `findMany` |
| 144 | `getById` | `this.prisma` | `event` | `findFirst` |
| 161 | `approve` | `this.prisma` | `event` | `findFirst` |
| 189 | `approve` | `this.prisma` | `event` | `update` |
| 225 | `reject` | `this.prisma` | `event` | `findFirst` |
| 255 | `reject` | `this.prisma` | `event` | `update` |

## modules/menu/catalog-menu-item.service.ts (7)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 22 | `list` | `this.prisma` | `catalogMenuItem` | `findMany` |
| 81 | `create` | `this.prisma` | `recipe` | `findFirst` |
| 90 | `create` | `this.prisma` | `inventoryProjection` | `findFirst` |
| 120 | `create` | `this.prisma` | `catalogMenuItem` | `upsert` |
| 166 | `update` | `this.prisma` | `catalogMenuItem` | `findFirst` |
| 213 | `update` | `this.prisma` | `catalogMenuItem` | `update` |
| 225 | `update` | `this.prisma` | `menuCatalogProjection` | `updateMany` |

## modules/menu/combo.service.ts (7)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 22 | `list` | `this.prisma` | `combo` | `findMany` |
| 112 | `create` | `this.prisma` | `combo` | `upsert` |
| 129 | `create` | `this.prisma` | `comboSelectionGroup` | `deleteMany` |
| 134 | `create` | `this.prisma` | `menuCategory` | `findUnique` |
| 147 | `create` | `this.prisma` | `comboSelectionGroup` | `create` |
| 172 | `update` | `this.prisma` | `combo` | `findFirst` |
| 207 | `update` | `this.prisma` | `combo` | `update` |

## modules/consumption/consumption.service.ts (6)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 84 | `getSummary` | `this.prisma` | `event` | `findMany` |
| 107 | `getSummary` | `this.prisma` | `salesProjection` | `findMany` |
| 236 | `byProduct` | `this.prisma` | `inventoryProjection` | `findUnique` |
| 319 | `loadRecipeBomMap` | `this.prisma` | `recipe` | `findMany` |
| 506 | `fillMissingUnitCosts` | `this.prisma` | `inventoryProjection` | `findMany` |
| 562 | `loadFinishedGoodPieceCosts` | `this.prisma` | `recipeOutput` | `findMany` |

## modules/refill/refill.service.ts (6)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 113 | `getPending` | `this.prisma` | `inventoryProjection` | `findMany` |
| 275 | `getDetail` | `this.prisma` | `item` | `findUnique` |
| 297 | `getDetail` | `this.prisma` | `inventoryProjection` | `findUnique` |
| 479 | `issueRefill` | `this.prisma` | `item` | `findUnique` |
| 497 | `issueRefill` | `this.prisma` | `inventoryProjection` | `findUnique` |
| 575 | `suggestQtyForItem` | `this.prisma` | `inventoryProjection` | `findUnique` |

## modules/pos/pos.service.ts (5)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 653 | `assertSufficientStock` | `this.prisma` | `inventoryProjection` | `findMany` |
| 681 | `resolveItemUnit` | `this.prisma` | `item` | `findUnique` |
| 894 | `resolveRecipeDeductions` | `this.prisma` | `recipe` | `findFirst` |
| 927 | `listOrders` | `this.prisma` | `event` | `findMany` |
| 1025 | `getOrder` | `this.prisma` | `event` | `findMany` |

## modules/recipe/recipe-costing.service.ts (5)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 67 | `computeBatchCost` | `this.prisma` | `item` | `findFirst` |
| 139 | `getItemUnitCost` | `this.prisma` | `inventoryProjection` | `findUnique` |
| 153 | `getItemUnitCost` | `this.prisma` | `event` | `findMany` |
| 195 | `getItemUnitCosts` | `this.prisma` | `inventoryProjection` | `findMany` |
| 214 | `getItemUnitCosts` | `this.prisma` | `event` | `findMany` |

## modules/costing/costing.service.ts (4)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 78 | `getAvgUnitCost` | `this.prisma` | `inventoryProjection` | `findUnique` |
| 209 | `latestProductionUnitCost` | `this.prisma` | `event` | `findMany` |
| 239 | `recipeCostPerYield` | `this.prisma` | `event` | `findMany` |
| 301 | `recipeCostPerYield` | `this.prisma` | `inventoryProjection` | `findUnique` |

## modules/payment/payment.service.ts (4)

Classification: Control-plane/auth/provider candidate — verify narrow privilege and trusted inputs.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 59 | `requireOrderInShop` | `this.prisma` | `event` | `findFirst` |
| 219 | `withWebhookTenantScope` | `this.controlPrisma` | `$client` | `$queryRaw` |
| 263 | `handleMpesaCallback` | `this.controlPrisma` | `$client` | `$queryRaw` |
| 431 | `handleStripeWebhook` | `this.prisma` | `event` | `findFirst` |

## core/sales-projection-backfill.service.ts (3)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 50 | `backfillShop` | `this.prisma` | `salesProjection` | `deleteMany` |
| 52 | `backfillShop` | `this.prisma` | `event` | `findMany` |
| 88 | `backfillShop` | `this.prisma` | `salesProjection` | `create` |

## modules/billing/billing.service.ts (3)

Classification: Control-plane/auth/provider candidate — verify narrow privilege and trusted inputs.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 27 | `requireAdmin` | `this.controlPrisma` | `$client` | `$queryRaw` |
| 66 | `(anonymous)` | `this.controlPrisma` | `plan` | `findFirst` |
| 112 | `listPlans` | `this.controlPrisma` | `plan` | `findMany` |

## modules/variance/variance-engine.service.ts (3)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 88 | `computeFromProductionFinish` | `this.prisma` | `recipe` | `findFirst` |
| 175 | `loadIngredientsFromEvents` | `this.prisma` | `event` | `findMany` |
| 192 | `loadIngredientsFromEvents` | `this.prisma` | `event` | `findMany` |

## core/menu-catalog-backfill.service.ts (2)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 41 | `backfillShop` | `this.prisma` | `event` | `findMany` |
| 187 | `backfillAllShops` | `this.prisma` | `event` | `findMany` |

## jobs/jobs-schedular.service.ts (2)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 25 | `enqueueExpirySweep` | `this.prisma` | `shop` | `findMany` |
| 62 | `enqueueFullRebuild` | `this.prisma` | `shop` | `findUnique` |

## modules/auth/auth.service.ts (2)

Classification: Control-plane/auth/provider candidate — verify narrow privilege and trusted inputs.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 39 | `login` | `this.prisma` | `$client` | `$queryRaw` |
| 98 | `register` | `this.prisma` | `$client` | `$transaction` |

## modules/me/me.service.ts (2)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 48 | `getContext` | `this.prisma` | `user` | `findUnique` |
| 55 | `getContext` | `this.prisma` | `$client` | `$queryRaw` |

## modules/received/received.service.ts (2)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 169 | `ensureItemExists` | `this.prisma` | `item` | `findUnique` |
| 183 | `ensureItemExists` | `this.prisma` | `item` | `create` |

## modules/variance/variance.service.ts (2)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 95 | `listBatches` | `this.prisma` | `event` | `findMany` |
| 187 | `getBatch` | `this.prisma` | `event` | `findMany` |

## common/database/tenant-transaction.ts (1)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 42 | `withTenantDatabaseScope` | `prisma` | `$client` | `$transaction` |

## common/guards/shop-scope.guard.ts (1)

Classification: Control-plane/auth/provider candidate — verify narrow privilege and trusted inputs.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 75 | `canActivate` | `this.prisma` | `membership` | `findFirst` |

## common/websockets/ws-auth.util.ts (1)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 63 | `authorizeWsShop` | `prisma` | `membership` | `findFirst` |

## core/advisory-lock.service.ts (1)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 16 | `acquireShopLock` | `this.prisma` | `$client` | `$executeRaw` |

## core/event-store.service.ts (1)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 147 | `appendEvent` | `this.prisma` | `$client` | `$transaction` |

## core/idempotency.service.ts (1)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 22 | `check` | `this.prisma` | `event` | `findUnique` |

## health.controller.ts (1)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 40 | `ready` | `this.prisma` | `$client` | `$queryRaw` |

## modules/auth/strategies/jwt.strategy.ts (1)

Classification: Control-plane/auth/provider candidate — verify narrow privilege and trusted inputs.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 39 | `validate` | `this.prisma` | `user` | `findUnique` |

## modules/notifications/notifications.service.ts (1)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 21 | `createNotification` | `this.prisma` | `membership` | `findFirst` |

## modules/production/pre-prep.service.ts (1)

Classification: Tenant-owned or shared operational candidate — verify trusted scope and transaction.

| Line | Enclosing method | Connection | Model / client | Operation |
|---:|---|---|---|---|
| 67 | `run` | `this.prisma` | `inventoryProjection` | `findUnique` |

