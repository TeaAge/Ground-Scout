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
    regions: { type: 'string' },
    consumption: { type: 'string' },
    'heat-pump': { type: 'string' },
    car: { type: 'string' },
    price: { type: 'string' },
    age: { type: 'string' },
    insured: { type: 'string' },
    children: { type: 'string' },
    'eeg-approved': { type: 'boolean' },
    json: { type: 'string' },
    out: { type: 'string' },
  },
});
const result = await huntInvestments({
  ...(values.budget ? { budget_eur: Number(values.budget) } : {}),
  ...(values.only ? { strategies: values.only.split(',') } : {}),
  ...(values.states ? { states: values.states.split(',') } : {}),
  ...(values.regions ? { garden_regions: values.regions.split(',') } : {}),
  ...(values.consumption ? { own_consumption_kwh: Number(values.consumption) } : {}),
  ...(values['heat-pump'] ? { heat_pump_kwh: Number(values['heat-pump']) } : {}),
  ...(values.car ? { car_kwh: Number(values.car) } : {}),
  ...(values['eeg-approved'] ? { eeg_approved: true } : {}),
  ...(values.price ? { power_price_ct: Number(values.price) } : {}),
  ...(values.insured ? { insured_eur: Number(values.insured) } : {}),
  ...(values.age ? { pension_age: Number(values.age) } : {}),
  ...(values.children ? { pension_children: Number(values.children) } : {}),
  ...(values.places ? { max_places: Number(values.places) } : {}),
});
const markdown = huntMarkdown(result);
if (values.json) writeFileSync(values.json, JSON.stringify(result, null, 2));
if (values.out) writeFileSync(values.out, markdown);
else console.log(markdown);
