# BolBahi Multi-Worker Shop Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Master Source of Truth**: Every shop lives at `/shops/{shopId}` and its membership roster lives at `/shops/{shopId}/members/{memberUid}`. Access to every shop subcollection (`members`, `suppliers`, `items`, `customers`, `transactions`) is gated by `isShopMember(shopId)` or `isShopOwner(shopId)` against `/shops/{shopId}/members/$(request.auth.uid)`. Revoking a worker's membership immediately revokes access to all shop data.
2. **Strict Private User Profiles (PII Isolation)**: `/users/{userId}` can only be read or written by the matching authenticated user (`request.auth.uid == userId`). Blanket `list` is forbidden (`allow list: if false`).
3. **Invite-Code-Gated Worker Join (No Role Escalation)**:
   - `/shopJoinCodes/{inviteCode}` is strictly non-listable (`allow list: if false`) and holds zero PII (`shopId`, `shopName`, `ownerUid`, `active`, `createdAt`, `updatedAt`).
   - Creating a member document at `/shops/{shopId}/members/{memberUid}` as `'owner'` is only allowed when `memberUid == request.auth.uid` and `getAfter(/shops/{shopId}).data.ownerUid == request.auth.uid` (atomic shop creation).
   - Creating a member document as `'worker'` requires `memberUid == request.auth.uid`, `incoming().role == 'worker'`, and a valid `incoming().joinCode` referencing an active `/shopJoinCodes/{joinCode}` whose `shopId == shopId`. Workers can never self-assign `'owner'` or mutate their own `role`.
4. **Tiered RBAC**:
   - **Owners (`isShopOwner(shopId)`)**: May update shop metadata / rotate invite codes, create/update/delete `/shopJoinCodes/{code}` for their shop, remove workers from `/shops/{shopId}/members/{workerUid}`, and delete suppliers/items/customers/transactions.
   - **Workers (`isShopMember(shopId)`)**: May read shop catalog/khata/suppliers/transactions/team, log sales (creating transactions), update stock/udhaar/customer records, add new catalog items and customers, undo their own recently created transactions/items (`existing().createdByUid == request.auth.uid`), and leave the shop voluntarily (`memberUid == request.auth.uid && existing().role == 'worker'`). Workers cannot mutate shop settings, rotate invite codes, remove other staff, or bulk-delete shop records.
5. **Relational Consistency**:
   - Creating `/shops/{shopId}/items/{itemId}` requires an existing supplier at `/shops/{shopId}/suppliers/$(incoming().supplierId)`.
   - Creating `/shops/{shopId}/transactions/{transactionId}` requires an existing customer at `/shops/{shopId}/customers/$(incoming().customerId)` and `incoming().createdByUid == request.auth.uid`.
6. **Temporal Integrity & Terminal Lock**:
   - All `createdAt`/`joinedAt` on create and `updatedAt` on create/update must equal `request.time`.
   - Confirmed transactions (`status == 'confirmed'`) are immutable against `update` (`allow update: if false`).
7. **Path & Resource Poisoning Guards**:
   - All document IDs match `^[a-zA-Z0-9_\-]+$` (1..128 chars). All strings, numbers, and bounded arrays (`aliases <= 15`, `items 1..30`) enforce strict min/max limits.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated List Scrape**: Unauthenticated `list` on `/shops/shop_1/customers`.
2. **Cross-Shop Tenant Read**: Authenticated user not in `/shops/shop_A/members/{uid}` calls `get` or `list` on `/shops/shop_A/customers`.
3. **Invite Code Enumeration**: Authenticated user calls `list` on `/shopJoinCodes` to scrape all active shop invite codes.
4. **Worker Role Escalation on Join**: User B attempts `create` on `/shops/shop_A/members/userB` with `role: "owner"` using a valid invite code.
5. **Unauthorized Join Without Valid Invite Code**: User B attempts `create` on `/shops/shop_A/members/userB` with `role: "worker"` and fake/mismatched `joinCode: "FAKE-1234"`.
6. **Private Profile PII Scrape**: User B attempts `get` on `/users/userA` or `list` on `/users`.
7. **Shadow / Ghost Field Injection**: Shop member attempts `create` on `/shops/shop_A/items/item_1` with extra ghost field `isAdmin: true`.
8. **ID Poisoning**: Shop member attempts `create` at `/shops/shop_A/items/${"a".repeat(200)}`.
9. **Orphaned Item / Transaction Create**: Member creates an item with non-existent `supplierId` or a transaction with non-existent `customerId`.
10. **Client Timestamp Forgery**: Member creates a transaction with `createdAt` != `request.time` or updates a customer with `updatedAt` != `request.time`.
11. **Worker Privilege Escalation on Shop Admin**: Worker attempts to update `/shops/shop_A` inviteCode or delete another worker from `/shops/shop_A/members/otherWorker`.
12. **Terminal Transaction Tampering & Array Poisoning**: Member attempts `update` on `/shops/shop_A/transactions/tx_1` or creates an item with `aliases.size() == 25` or `price: -10`.
