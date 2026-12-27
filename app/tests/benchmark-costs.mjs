import assert from 'node:assert/strict';
import {parseCostFile} from '../js/cur-parser.js';
const part=Array.from({length:1000},(_,i)=>
  '2026-10-'+String(1+i%25).padStart(2,'0')+',svc'+(i%8)+','+(i%5===0?'-0.01':'0.11')+','+(i%3===0?'EUR':'USD')+'\n').join('');
const file=new File(['date,service,amount,currency\n',...Array(10000).fill(part)],'sample.csv');
const start=performance.now();
const result=await parseCostFile(file);
const elapsed=(performance.now()-start)/1000;
const totals={};
for(const row of result.exact)totals[row.currency]=(totals[row.currency]||0)+Math.round(Number(row.amount)*100);
assert.deepEqual(totals,{EUR:(334*11-67*12)*10000,USD:(666*11-133*12)*10000});
assert.equal(result.stats.accepted_rows,10000000);
assert.equal(result.stats.rejected_rows,0);
console.log(JSON.stringify({runtime:process.version,bytes:file.size,elapsed_seconds:elapsed,totals_cents:totals,...result.stats},null,2));
