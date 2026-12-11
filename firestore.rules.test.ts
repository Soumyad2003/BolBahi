import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesContent = fs.readFileSync(rulesPath, 'utf-8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf-8'));

test('firestore.rules includes default-deny catch-all and rules_version 2', () => {
  assert.match(rulesContent, /rules_version\s*=\s*'2';/);
  assert.match(rulesContent, /match\s+\/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
});

test('every collection in firebase-blueprint.json has an explicit match block', () => {
  const leafSegments = Object.keys(blueprint.firestore).map((p) => {
    const parts = p.split('/').filter(Boolean);
    return parts[parts.length - 2];
  });
  for (const col of leafSegments) {
    assert.match(rulesContent, new RegExp(`match\\s+/${col}/\\{`), `Missing match block for ${col}`);
  }
});

test('multi-worker shop RBAC and Dirty Dozen security gates are enforced', () => {
  // 1 & 2: Master Gate membership & owner RBAC on shared shops
  assert.match(rulesContent, /function isShopMember\(shopId\)/);
  assert.match(rulesContent, /function isShopOwner\(shopId\)/);
  assert.match(rulesContent, /existing\(\)\.shopId\s*==\s*shopId/);

  // 3: Private user profiles and invite codes are strictly non-listable
  assert.match(rulesContent, /match \/users\/\{userId\}[\s\S]*?allow list: if false;/);
  assert.match(rulesContent, /match \/shopJoinCodes\/\{inviteCode\}[\s\S]*?allow list: if false;/);

  // 4 & 5: Invite-code-gated worker join prevents role escalation
  assert.match(rulesContent, /incoming\(\)\.role\s*==\s*'worker'/);
  assert.match(rulesContent, /get\(\/databases\/\$\(database\)\/documents\/shopJoinCodes\/\$\(incoming\(\)\.joinCode\)\)\.data\.shopId\s*==\s*shopId/);
  assert.match(rulesContent, /get\(\/databases\/\$\(database\)\/documents\/shopJoinCodes\/\$\(incoming\(\)\.joinCode\)\)\.data\.active\s*==\s*true/);

  // 6 & 7: Strict hasAll & hasOnly checks across all 8 entity validators
  assert.ok((rulesContent.match(/\.keys\(\)\.hasAll\(/g) || []).length >= 8);
  assert.ok((rulesContent.match(/\.keys\(\)\.hasOnly\(/g) || []).length >= 8);

  // 8: Path variable ID and invite code poisoning guards
  assert.match(rulesContent, /function isValidId\(id\)/);
  assert.match(rulesContent, /function isValidInviteCode\(code\)/);

  // 9: Relational consistency via exists() on shop-scoped supplierId and customerId
  assert.match(rulesContent, /exists\(\/databases\/\$\(database\)\/documents\/shops\/\$\(shopId\)\/suppliers\/\$\(incoming\(\)\.supplierId\)\)/);
  assert.match(rulesContent, /exists\(\/databases\/\$\(database\)\/documents\/shops\/\$\(shopId\)\/customers\/\$\(incoming\(\)\.customerId\)\)/);

  // 10: Temporal integrity against request.time
  assert.ok((rulesContent.match(/==\s*request\.time/g) || []).length >= 14);

  // 11: Financial fields on confirmed transactions remain immutable; only short note may be updated
  assert.match(rulesContent, /match \/transactions\/\{transactionId\}[\s\S]*?affectedKeys\(\)\.hasOnly\(\['note'\]\)/);
  assert.match(rulesContent, /data\.note\.size\(\)\s*<=\s*200/);

  // 12: Bounded arrays & non-negative bounds
  assert.match(rulesContent, /aliases\.size\(\)\s*<=\s*15/);
  assert.match(rulesContent, /data\.items\.size\(\)\s*>=\s*1\s*&&\s*data\.items\.size\(\)\s*<=\s*30/);
});
