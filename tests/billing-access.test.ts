import assert from 'node:assert/strict';
import test from 'node:test';
import { isAccessDenied, shouldRequestBilling } from '../src/lib/billingAccess.ts';

const admin = { id: 'admin-1', role: 'Church Admin', church: 'Grace Church' };

test('Signed-out homepage never requests protected billing, including its default admin role', () => {
  assert.equal(shouldRequestBilling(false, admin, 'stale-token'), false);
  assert.equal(shouldRequestBilling(false, { id: '', role: 'Church Admin', church: '' }, null), false);
});

test('Billing requires an account, branch and portal token', () => {
  assert.equal(shouldRequestBilling(true, admin, null), false);
  assert.equal(shouldRequestBilling(true, { ...admin, id: '' }, 'token'), false);
  assert.equal(shouldRequestBilling(true, { ...admin, church: ' ' }, 'token'), false);
});

test('Signed-in pastors and admins request billing, other accounts do not', () => {
  assert.equal(shouldRequestBilling(true, admin, 'token'), true);
  assert.equal(shouldRequestBilling(true, { ...admin, role: 'Church Pastor' }, 'token'), true);
  for (const role of ['Usher', 'Leader', 'Superadmin', 'Developer']) {
    assert.equal(shouldRequestBilling(true, { ...admin, role }, 'token'), false);
  }
});

test('Authentication and permission denials cannot use offline fallback', () => {
  assert.equal(isAccessDenied(401), true);
  assert.equal(isAccessDenied(403), true);
  assert.equal(isAccessDenied(200), false);
  assert.equal(isAccessDenied(503), false);
});