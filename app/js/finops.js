import {money,units} from './cur-parser.js';

const add=(map,key,n)=>map.set(key,(map.get(key)??0n)+n);
const sum=list=>Array.from(list).reduce((a,b)=>a+b,0n);
function shift(stamp,days){
  const d=new Date(stamp+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()+days);
  return d.toISOString().slice(0,10);
}

// Input comes from parseCostFile().exact, never the legacy number-based snapshots.
export function analyze(rows){
  const buckets=new Map();
  // Daily windows are shared by all services in this report only.
  const windows=new Map();
  for(const row of rows){
    const {currency,estimated,service,date}=row;
    const key=currency+Number(estimated);
    if(!buckets.has(key))buckets.set(key,{currency,estimated,days:new Map(),series:new Map(),charges:0n,credits:0n});
    const group=buckets.get(key),n=units(row.amount);
    if(n===null)throw new Error('Invalid cost');
    group[n<0n?'credits':'charges']+=n;
    add(group.days,date,n);
    if(!group.series.has(service))group.series.set(service,new Map());
    add(group.series.get(service),date,n);
  }
  const groups=[];
  for(const key of [...buckets.keys()].sort()){
    const {currency,estimated,charges,credits,days,series}=buckets.get(key);
    const last=[...days.keys()].sort().at(-1),month=last.slice(0,7);
    const count=Number(last.slice(-2)),values=[...days].filter(([d])=>d.startsWith(month)).map(([,n])=>n);
    let projection=null;
    if(!estimated&&values.length===count){
      const end=new Date(last+'T00:00:00Z');
      end.setUTCMonth(end.getUTCMonth()+1,0);
      const n=sum(values)*BigInt(end.getUTCDate()),d=BigInt(count),sign=n<0n?-1n:1n;
      projection=money(sign*((2n*n*sign+d)/(2n*d)));
    }
    const anomalies=[],services=new Map();
    for(const [service,data] of series){
      services.set(service,sum(data.values()));
      for(const [date,n] of data){
        if(data.size<8||n<=0n)continue;
        if(!windows.has(date))windows.set(date,Array.from({length:7},(_,i)=>shift(date,-i-1)));
        const prior=windows.get(date).map(stamp=>data.get(stamp));
        if(prior.includes(undefined))continue;
        const baseline=sum(prior);
        if(baseline>0n&&7n*n>2n*baseline)anomalies.push({date,service,amount:money(n),prior_seven_total:money(baseline)});
      }
    }
    const net=charges+credits;
    if(sum(days.values())!==net||sum(services.values())!==net)throw new Error('Cost reconciliation failed');
    anomalies.sort((a,b)=>a.date.localeCompare(b.date)||compare(a.service,b.service));
    groups.push({currency,estimated,net:money(net),credits:money(credits),charges:money(charges),
      services:Object.fromEntries([...services].sort(([a],[b])=>compare(a,b)).map(([k,v])=>[k,money(v)])),
      forecast_month:month,projection,anomalies});
  }
  return {version:'awsfc.report.v1',groups};
}

function compare(a,b){
  const left=Array.from(a),right=Array.from(b);
  for(let i=0;i<Math.min(left.length,right.length);i++){
    const diff=left[i].codePointAt(0)-right[i].codePointAt(0);
    if(diff)return diff;
  }
  return left.length-right.length;
}

export function canonical(value){
  return JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
}
