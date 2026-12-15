import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesText = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
  entities: Record<string, unknown>;
  firestore: Record<string, unknown>;
};

test('firestore.rules enforces rules_version 2 and global default deny', () => {
  assert.match(rulesText, /rules_version\s*=\s*'2'/);
  assert.match(rulesText, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
});

test('firestore.rules validates every blueprint collection with Eight Pillars guards', () => {
  assert.ok(blueprint.entities.Workspace);
  assert.ok(blueprint.entities.StaffAccountRecord);
  assert.ok(blueprint.entities.MoneyRecord);
  assert.ok(blueprint.entities.BusinessRecord);

  // Every collection path in blueprint has a matching block in rules
  assert.match(rulesText, /match \/workspaces\/\{workspaceId\}/);
  assert.match(rulesText, /match \/staffAccounts\/\{staffId\}/);
  assert.match(rulesText, /match \/moneyRecords\/\{recordId\}/);
  assert.match(rulesText, /match \/businessRecords\/\{recordId\}/);

  // Required security invariants
  assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesText, /isValidId\(/);
  assert.match(rulesText, /isValidWorkspace\(/);
  assert.match(rulesText, /isValidStaffAccount\(/);
  assert.match(rulesText, /isValidMoneyRecord\(/);
  assert.match(rulesText, /isValidBusinessRecord\(/);
  assert.match(rulesText, /affectedKeys\(\)\.hasOnly\(/);
  assert.match(rulesText, /allow list: if .*existing\(\)\.ownerUid == request\.auth\.uid/);
  assert.match(rulesText, /allow get: if [\s\S]*?resource == null \|\| existing\(\)\.ownerUid == request\.auth\.uid/);
  assert.doesNotMatch(rulesText, /allow read, write: if true/);
  assert.doesNotMatch(rulesText, /allow list: if isSignedIn\(\);/);
});
