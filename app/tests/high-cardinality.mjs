// Local synthetic workload only. No credentials, uploads or network calls.
import assert from 'node:assert/strict';
import {createReadStream} from 'node:fs';
import {stat,open,mkdtemp,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Readable} from 'node:stream';
import {createHash} from 'node:crypto';
import {parseCostFile} from '../js/cur-parser.js';
import {analyze,canonical} from '../js/finops.js';

const size=Number(process.argv[2]??10000);
assert.ok([100,1000,10000].includes(size),'Choose 100, 1000 or 10000 services');
const codes=['EUR','USD'];
const label=i=>'svc'+String(i).padStart(5,'0');
const day=d=>'2024-02-'+String(d).padStart(2,'0');
const work=await mkdtemp(join(tmpdir(),'awsfc-'));
const path=join(work,'synthetic.csv');
async function generate(){
  const out=await open(path,'wx');
  try{
    await out.writeFile('date,service,currency,amount,estimated\n');
    for(let d=1;d<=25;d++){
      let chunk='';
      for(let i=0;i<size;i++){
        for(const code of codes){
          const prefix=day(d)+','+label(i)+','+code+',';
          const suffix=','+(i%5===0)+'\n';
          const price=(code==='EUR'?11:21)+(d===25&&i%100===0?30:0);
          chunk+=(prefix+'0.'+price+suffix+prefix+'-0.01'+suffix).repeat(10);
        }
        if(i%100===99){await out.writeFile(chunk);chunk=''}
      }
    }
  }finally{await out.close()}
}

// Independent integer cents oracle. Never call production money or aggregation helpers.
function decimal(cents){
  return (cents<0?'-':'')+Math.floor(Math.abs(cents)/100)+('.'+String(Math.abs(cents)%100).padStart(2,'0')).replace(/0+$/,'').replace(/\.$/,'');
}
function verify(exact,stats,report){
  const count=size*100;
  assert.deepEqual(stats,{input_rows:count*10,accepted_rows:count*10,rejected_rows:0,aggregated_rows:count,reasons:{}});
  assert.equal(exact.length,count);
  const seen=new Uint8Array(count);
  for(const row of exact){
    const i=Number(row.service.slice(3)),d=Number(row.date.slice(-2)),c=codes.indexOf(row.currency);
    assert.ok(i>=0&&i<size&&row.service===label(i)&&d>0&&d<=25&&row.date===day(d)&&c>=0);
    assert.equal(row.estimated,i%5===0);
    const credit=row.amount.startsWith('-');
    const key=((i*25+d-1)*2+c)*2+Number(credit);
    assert.equal(seen[key]++,0,'duplicate aggregate');
    const spike=d===25&&i%100===0;
    assert.equal(row.amount,credit?'-0.1':decimal(110+100*c+(spike?300:0)));
  }
  assert.ok(seen.every(v=>v===1));
  assert.equal(report.groups.length,4);
  for(const [index,g] of report.groups.entries()){
    const estimated=index%2===1,c=Math.floor(index/2);
    const n=size*(estimated?1:4)/5,spikes=estimated?size/100:0;
    const daily=(c+1)*100,net=n*25*daily+spikes*300;
    assert.equal(g.currency,codes[c]);
    assert.equal(g.estimated,estimated);
    assert.equal(g.charges,decimal(net+n*250));
    assert.equal(g.credits,decimal(-n*250));
    assert.equal(g.net,decimal(net));
    assert.equal(g.forecast_month,'2024-02');
    assert.equal(g.projection,estimated?null:decimal(n*29*daily));
    assert.equal(Object.keys(g.services).length,n);
    for(let i=0;i<size;i++)if((i%5===0)===estimated)
      assert.equal(g.services[label(i)],decimal(25*daily+(i%100===0?300:0)));
    assert.deepEqual(g.anomalies,Array.from({length:spikes},(_,j)=>({
      service:label(j*100),date:day(25),amount:decimal(daily+300),prior_seven_total:decimal(7*daily)
    })));
  }
}
try{
  await generate();
  const bytes=(await stat(path)).size;
  const file={name:'synthetic.csv',size:bytes,stream:()=>Readable.toWeb(createReadStream(path))};
  const start=performance.now();
  const {exact,stats}=await parseCostFile(file,{currency:'',exactOnly:true});
  const imported=performance.now();
  const report=analyze(exact);
  const done=performance.now();
  verify(exact,stats,report);
  const hash=createHash('sha256').update(canonical(report)).digest('hex');
  const reference=JSON.parse(await readFile(new URL('scale-digests.json',import.meta.url),'utf8'));
  assert.equal(hash,reference[size],'report fingerprint differs from Python contract');
  const metrics={node:process.version,platform:process.platform,arch:process.arch,services:size,bytes,...stats,
    parse_ms:Math.round(imported-start),analysis_ms:Math.round(done-imported),total_ms:Math.round(done-start),
    rows_per_second:Math.round(stats.input_rows*1000/(done-start)),peak_process_rss_kib:process.resourceUsage().maxRSS,
    report_sha256:hash,groups:report.groups.map(({services,anomalies,...rest})=>({...rest,services:Object.keys(services).length,spikes:anomalies.length}))};
  console.log(JSON.stringify(metrics,null,2));
}finally{await rm(work,{recursive:true,force:true})}
