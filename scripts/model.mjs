// Načte data/ a postaví veřejný model (build i testy).
import { readFileSync } from 'node:fs';
import { buildPublicModel } from '../shared/public-model.js';
const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), 'utf8'));
export const loadModel = (extra = {}) => buildPublicModel({
  tournament: read('turnaj'), teams: read('tymy'), schedule: read('harmonogram'), lunches: read('obedy'), streams: read('prenosy'), tips: read('tipy'), stays: read('ubytovani'), ...extra,
});
