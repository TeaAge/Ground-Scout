// node scripts/find-investments.mjs [--budget 50000] [--only auction_garages,flats] [--states he,ni] [--json file] [--out file]
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { huntInvestments, huntMarkdown } from '../src/investment-hunt.mjs';

const { values } = parseArgs({
  options: {
    budget: { type: 'string' },
    only: { type: 'string' },
    states: { type: 'string' },
    places: { type: 'string' },
    json: { type: 'string' },
    out: { type: 'string' },
  },
});
const result = await huntInvestments({
  ...(values.budget ? { budget_eur: Number(values.budget) } : {}),
  ...(values.only ? { strategies: values.only.split(',') } : {}),
  ...(values.states ? { states: values.states.split(',') } : {}),
  ...(values.places ? { max_places: Number(values.places) } : {}),
});
const markdown = huntMarkdown(result);
if (values.json) writeFileSync(values.json, JSON.stringify(result, null, 2));
if (values.out) writeFileSync(values.out, markdown);
else console.log(markdown);
