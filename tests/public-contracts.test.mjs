import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  competition,
  contractsMarkdown,
  csvRows,
  exportURL,
  findContracts,
  judgeTour,
  readCall,
  readMonth,
  schoolRun,
  TOURS,
  unserved,
  unzip,
} from '../src/public-contracts.mjs';

function zip(files) {
  const parts = [];
  const list = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(at, 42);
    parts.push(local, Buffer.from(name), data);
    list.push(entry, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, directory, end]);
}

const MONTH = {
  'notice.csv':
    'noticeIdentifier,noticeVersion,formType\r\nA,01,result\r\nB,01,competition\r\nC,01,competition\r\n',
  'purpose.csv':
    'noticeIdentifier,noticeVersion,lotIdentifier,title,description\r\nB,01,,"Fahrten, ""Förderschule""","Zeile 1\nZeile 2"\r\nB,01,LOT-1,Tour Nord,\r\nB,01,LOT-2,Tour Süd,\r\nC,01,LOT-1,Brückenbau,\r\n',
  'classification.csv':
    'noticeIdentifier,noticeVersion,lotIdentifier,mainClassificationCode\r\nA,01,,60130000\r\nB,01,LOT-1,60130000\r\nB,01,LOT-2,60130000\r\nC,01,LOT-1,45221111\r\n',
  'procedureLotResult.csv':
    'noticeIdentifier,noticeVersion,lotIdentifier,procedureLotResultNumber,winnerChosen,notAwardedReason\r\n' +
    [1, 2, 3, 4, 5].map((n) => `A,01,LOT-${n},RES-${n},selec-w,\r\n`).join('') +
    'A,01,LOT-6,RES-6,clos-nw,no-rece\r\nA,01,LOT-7,RES-7,clos-nw,no-rece\r\n',
  'receivedSubmissions.csv':
    'noticeIdentifier,noticeVersion,procedureLotResultNumber,receivedSubmissionsCount,receivedSubmissionsType\r\n' +
    [1, 1, 2, 3, 9].map((n, i) => `A,01,RES-${i + 1},'${n}',tenders\r\n`).join('') +
    'A,01,RES-1,7,t-sme\r\nA,01,RES-7,4,tenders\r\n',
  'organisation.csv':
    'noticeIdentifier,noticeVersion,organisationName,organisationCity,organisationRole,winnerSize\r\nA,01,Kreis A,Astadt,buyer,\r\nA,01,Fahrdienst,Astadt,winner,micro\r\nB,01,Kreis B,Bstadt,buyer,\r\n',
};
const CALL =
  '<cac:TenderSubmissionDeadlinePeriod><cbc:EndDate>2027-02-05+01:00</cbc:EndDate></cac:TenderSubmissionDeadlinePeriod><cbc:Note>#Besonders auch geeignet für:startup#</cbc:Note><cbc:X>slc-stand-other</cbc:X>';

test('ZIP and CSV of the procurement export are read, with quotes and line breaks', () => {
  const files = unzip(zip(MONTH), ['purpose.csv']);
  const rows = [...csvRows(files['purpose.csv'])];
  assert.equal(rows[0].title, 'Fahrten, "Förderschule"');
  assert.equal(rows[0].description, 'Zeile 1\nZeile 2');
  assert.equal(rows.length, 4);
  assert.throws(() => unzip(zip(MONTH), ['fehlt.csv']), /fehlt\.csv/);
  assert.throws(() => unzip(Buffer.from('kein Archiv'), []), /ZIP/);
});

test('a month yields bidders per lot, lots without a bid and open calls of the chosen trades', () => {
  const { awards, open } = readMonth(zip(MONTH));
  assert.deepEqual(
    awards.map((a) => a.bidders),
    [1, 1, 2, 3, 9, null, 4],
  );
  const [row] = competition(awards);
  assert.equal(row.median_bidders, 2);
  assert.equal(row.single_bidder_pct, 40);
  assert.equal(row.no_bid_pct, 14);
  assert.equal(row.small_winner_pct, 100);
  assert.deepEqual(unserved(awards), [
    { trade: 'Fahrdienst, meist Schüler', buyer: 'Kreis A, Astadt', lots: 1, notice: 'A' },
  ]);
  assert.equal(open.length, 1);
  assert.equal(open[0].lots, 2);
  assert.equal(open[0].buyer, 'Kreis B, Bstadt');
});

test('deadline and entry barriers come from the official XML', () => {
  const call = readCall(CALL);
  assert.equal(call.deadline, '2027-02-05');
  assert.equal(call.references, false);
  assert.equal(call.criteria_named, true);
  assert.equal(call.founders_welcome, true);
  assert.equal(readCall('<x>slc-abil-ref-services</x>').references, true);
});

test('a school run pays the own hours first and names the lowest sensible bid', () => {
  const long = judgeTour(TOURS[0]);
  assert.equal(long.ok, false);
  assert.ok(long.floor_eur > long.price_per_day_eur);
  assert.equal(judgeTour({ ...TOURS[0], price_per_day_eur: long.floor_eur }).ok, true);
  assert.equal(judgeTour({ ...TOURS[0], price_per_day_eur: long.floor_eur - 5 }).ok, false);
  assert.ok(long.bad.profit_eur < long.plan.profit_eur);
  const farther = schoolRun({ ...TOURS[0], km_per_day: 400 });
  assert.ok(farther.profit_eur < long.plan.profit_eur);
});

test('the search keeps open calls, drops expired ones and reports unreadable months', async () => {
  const get = async (url) => {
    if (url === exportURL('2027-01')) return zip(MONTH);
    if (url.includes('/notices/B')) return Buffer.from(CALL);
    throw new Error('Antwort 503');
  };
  const options = { count: 2, get, pauseMs: 0 };
  const found = await findContracts({ ...options, now: new Date('2027-01-10T00:00:00Z') });
  assert.equal(found.calls.length, 1);
  assert.deepEqual(found.errors, ['2026-12: Antwort 503']);
  const report = contractsMarkdown(found);
  assert.match(report, /2027-02-05 \| Fahrdienst/);
  assert.match(report, /Kreis A, Astadt \| 1/);
  assert.match(report, /2026-12: Antwort 503/);
  const late = await findContracts({
    ...options,
    count: 1,
    now: new Date('2027-01-10T00:00:00Z'),
    get: async (url) =>
      url.includes('/notices/') ? Buffer.from(CALL.replace('2027-02', '2027-01')) : zip(MONTH),
  });
  assert.equal(late.calls.length, 0);
});
