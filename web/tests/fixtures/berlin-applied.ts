/**
 * The applied-date wording under Europe/Berlin, run as its own process by dates.test.ts because
 * TIME_ZONE is read once when the date helpers load. 23:30 UTC on 12 Dec is 00:30 on 13 Dec in
 * Berlin, so a UTC date would name the wrong day.
 */
import assert from 'node:assert/strict';
import { appliedLabel, replyLabel } from '../../lib/dates';

const applied = new Date('2026-12-12T23:30:00Z');
const now = new Date('2026-12-14T10:00:00Z');

assert.equal(appliedLabel(applied, now), 'Applied 13 Dec · yesterday', 'the Berlin day, not the UTC one');
assert.equal(replyLabel(new Date('2026-12-01T23:30:00Z'), now), 'Last reply 12 days ago');
