import test from 'node:test';
import assert from 'node:assert/strict';
import { industryProfileUrl, loadIndustries } from '../lib/industries.ts';

test('industry classifications match the exact share and trading venue, skip fund look-through and cache confirmed results', async () => {
  const items = [['NVDA', 'NASDAQ'], ['BYDDY', 'OTCQB'], ['ETF', 'NYSE Arca'], ['WRONG', 'NASDAQ'], ['SAP-DE', 'XETRA']]
    .map(([symbol, exchange]) => ({ symbol, exchange, currency: symbol === 'SAP-DE' ? 'EUR' : 'USD' }));
  const rows = [
    { symbol: 'NVDA', exchange: 'LSE', industry: 'Other' }, { symbol: 'NVDA', exchange: 'NMS', industry: 'Semiconductors' },
    { symbol: 'BYDDF', exchange: 'PNK', industry: 'Other' }, { symbol: 'BYDDY', exchange: 'PNK', industryDisp: 'Auto Manufacturers' },
    { symbol: 'ETF', exchange: 'PCX', quoteType: 'ETF', industry: 'Incorrect look-through' },
    { symbol: 'WRONG', exchange: 'NMS', currency: 'EUR', industry: 'Wrong currency' },
    { symbol: 'SAP.DE', exchange: 'GER', industry: 'Software - Application' },
  ];
  const disk = new Map(), requests = [];
  const store = { async multiGet(keys) { return keys.map((k) => [k, disk.get(k) ?? null]); },
    async multiSet(entries) { for (const [k, v] of entries) disk.set(k, v); } };
  const read = async (url) => { requests.push(new URL(url).searchParams.get('q')); return JSON.stringify({ quotes: rows.map((r) => ({ quoteType: 'EQUITY', ...r })) }); };
  const expected = { NVDA: 'Semiconductors', BYDDY: 'Auto Manufacturers', 'SAP-DE': 'Software - Application' };
  const now = Date.now();
  assert.deepEqual(await loadIndustries(items, store, undefined, read, now), expected);
  assert.equal(requests.length, 5);
  assert.equal(industryProfileUrl(items[4]), 'https://finance.yahoo.com/quote/SAP.DE/profile/');
  requests.length = 0;
  assert.deepEqual(await loadIndustries(items, store, undefined, read, now + 60000), expected);
  assert.deepEqual(requests, ['WRONG']);
  assert.deepEqual(await loadIndustries(items, store, undefined, async () => { throw Error('offline'); }, now + 31 * 86400000), expected);
});
