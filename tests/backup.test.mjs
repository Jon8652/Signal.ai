import test from 'node:test';
import assert from 'node:assert/strict';
import { samplePortfolio } from './portfolio.fixture.mjs';
import { defaultSettings } from '../lib/domain.ts';
import { parseBackup, serializeBackup } from '../lib/backup.ts';

const source = () => {
  const {items}=samplePortfolio();
  items[0].position.shares='1.000000001'; items[0].position.average='0.00000003';
  items[1].watched=false; delete items[2].position;
  items[0].irUrl='https://investor.atmeta.com/events/';
  return {items,settings:{...defaultSettings,model:'qwen4-max',privateMode:true,newsMode:'flexible',secContact:'owner@example.org'},portfolioPage:'heatmap'};
};
test('replacement-phone backup round trip retains decimals, dates, watch-only and held-only stocks and issuer preferences',()=>{
  const data=source();
  const serialized=serializeBackup({...data,keys:{alpha:'alpha-secret',qwen:'ai-secret'},snapshot:{quotes:{}},
    settings:{...data.settings,alpha:'alpha-secret',apiKey:'ai-secret'}});
  assert.doesNotMatch(serialized,/alpha-secret|ai-secret|snapshot/);
  assert.deepEqual(parseBackup(serialized),data);
  assert.deepEqual(parseBackup(serializeBackup({...data,items:[]})).items,[]);
});
test('wrong formats, duplicate stocks and malformed portfolios are rejected before import',()=>{
  const clean=JSON.parse(serializeBackup(source()));
  for (const mutate of [x=>{x.version=2;},x=>{x.items.push(x.items[0]);},x=>{x.items[0].position.shares='-1';},
    x=>{x.items[0].position.average='1e9';},x=>{x.items[0].currency='EUR';},x=>{x.settings.base='https://user:password@example.org/';},
    x=>{x.settings.privateMode='yes';},x=>{x.items[0].irUrl='http://127.0.0.1';}]) {
    const x=structuredClone(clean); mutate(x); assert.throws(()=>parseBackup(JSON.stringify(x)));
  }
});
