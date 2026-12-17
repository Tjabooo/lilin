#!/usr/bin/env node
// One-time sign-in link for an account (src/once-link.js): node once-link.js <user id> [hours]
// Prints the link. It works once, for 24 hours by default (max a week), and while Lilin is closed it also works from
// outside the home network for accounts on the owners-only.json allow list.
import './src/env.js';
import path from 'node:path';
import { DATA_DIR } from './src/paths.js';
import { createOnceLinks } from './src/once-link.js';

const id = Number(process.argv[2]);
const hours = Number(process.argv[3] || 24);
if (!Number.isInteger(id) || id < 1 || !(hours > 0 && hours <= 168)) {
  console.error('usage: node once-link.js <user id> [hours, max 168]');
  process.exit(2);
}
const token = createOnceLinks(path.join(DATA_DIR, 'once-links.json')).create(id, hours * 3600_000);
console.log(`${(process.env.PUBLIC_URL || 'http://localhost:8080').replace(/\/+$/, '')}/c/once/${token}`);
