import test from 'node:test';
import assert from 'node:assert/strict';
import { overlaps, isValidDate, makeFolio } from '../src/utils.js';

test('date overlap uses checkout as exclusive boundary', () => {
  assert.equal(overlaps('2027-01-10','2027-01-15','2027-01-15','2027-01-18'), false);
  assert.equal(overlaps('2027-01-10','2027-01-15','2027-01-14','2027-01-18'), true);
});
test('date validator accepts ISO dates and rejects other formats', () => {
  assert.equal(isValidDate('2027-02-01'), true);
  assert.equal(isValidDate('2028-02-29'), true);
  assert.equal(isValidDate('2027-02-29'), false);
  assert.equal(isValidDate('2027-02-30'), false);
  assert.equal(isValidDate('01/02/2027'), false);
});
test('folio is generated with CH prefix', () => {
  assert.match(makeFolio(), /^CH-[A-F0-9]{8}$/);
});