// Streaming CUR/actual-cost parser for browser file imports.
// CSV and NDJSON are processed incrementally and aggregated so very large files
// do not need to be kept in memory. JSON arrays remain supported for smaller exports.

const DATE_KEYS=['date','usage_date','line_item_usage_start_date','lineitem_usagestartdate','identity_time_interval'];
const SERVICE_KEYS=['service','product_product_name','product_productname','product_servicename','line_item_product_code','lineitem_productcode'];
const COST_KEYS=['amount','cost','line_item_unblended_cost','lineitem_unblendedcost','line_item_net_unblended_cost','lineitem_netunblendedcost'];
const CURRENCY_KEYS=['currency','pricing_currency','line_item_currency_code','lineitem_currencycode'];
const ESTIMATED_KEYS=['estimated','is_estimated'];

function normKey(k){return String(k||'').trim().toLowerCase().replace(/[\s./-]+/g,'_');}
function pick(obj,keys){for(const k of keys){if(obj[k]!==undefined&&obj[k]!==null&&obj[k]!=='')return obj[k]}return undefined;}
function bool(v){return v===true||v===1||/^(true|1|yes)$/i.test(String(v||''));}
const SCALE=1000000000000n;
export function money(value){
  const n=value<0n?-value:value;
  const fraction=(n%SCALE).toString().padStart(12,'0').replace(/0+$/,'');
  return (value<0n?'-':'')+String(n/SCALE)+(fraction?'.'+fraction:'');
}

export function units(value){
  if(typeof value!=='string'&&typeof value!=='number')return null;
  let amount=String(value).trim();
  if(typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<1e-6&&value!==0){
    const fixed=value.toFixed(12);
    if(Number(fixed)!==value)return null;
    amount=fixed;
  }
  if(!/^-?[0-9]{1,18}(?:\.[0-9]{1,12})?$/.test(amount))return null;
  const [whole,fraction='']=amount.replace(/^-/,'').split('.');
  return (amount.startsWith('-')?-1n:1n)*(BigInt(whole)*SCALE+BigInt(fraction.padEnd(12,'0')));
}

export function calendarDay(value){
  const s=String(value??'').trim();
  const d=s.slice(0,10);
  if(!/^(?!0000)\d{4}-\d{2}-\d{2}(?:$|[T /])/.test(s))return '';
  const time=Date.parse(d+'T00:00:00Z');
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===d?d:'';
}

function normalize(input,fallbackDate,currency,normalized=false){
  const obj=normalized?input:Object.fromEntries(Object.entries(input||{}).map(([k,v])=>[normKey(k),v]));
  const amount=units(pick(obj,COST_KEYS));
  if(amount===null)return 'amount';
  const date=calendarDay(pick(obj,DATE_KEYS)??fallbackDate);
  if(!date)return 'date';
  const code=String(pick(obj,CURRENCY_KEYS)??currency).trim().toUpperCase();
  if(!/^[A-Z]{3}$/.test(code))return 'currency';
  const service=String(pick(obj,SERVICE_KEYS)||'Unspecified service').trim()||'Unspecified service';
  if(service.length>256||/[\x00-\x1f]/.test(service))return 'service';
  const flag=pick(obj,ESTIMATED_KEYS)??false;
  if(!/^(true|false|1|0|yes|no)$/i.test(String(flag)))return 'estimated';
  return {date,service,amount,currency:code,estimated:bool(flag)};
}

export function normalizeCostRow(input,{fallbackDate='',currency='USD'}={}){
  const row=normalize(input,fallbackDate,currency);
  return typeof row==='string'?null:{...row,amount:Number(money(row.amount))};
}

export function createCostAggregator({fallbackDate='',currency='USD',exactOnly=false}={}){
  const map=new Map(), reasons={};
  let input=0,rejected=0;
  function reject(reason){rejected++;reasons[reason]=(reasons[reason]||0)+1}
  return {
    add(raw,normalized=false){
      input++;
      const row=normalize(raw,fallbackDate,currency,normalized);
      if(typeof row==='string'){reject(row);return}
      const key=[row.date,row.service,row.currency,row.estimated,row.amount<0n].join('\0');
      const old=map.get(key);
      if(old)old.amount+=row.amount;
      else map.set(key,row);
    },
    malformed(){input++;reject('width')},
    result(){
      const exact=[...map.values()].map(row=>({...row,amount:money(row.amount)}))
        .sort((a,b)=>a.date.localeCompare(b.date)||a.service.localeCompare(b.service));
      if(exact.some(r=>units(r.amount)===null))throw new Error('Aggregate exceeds portable amount range');
      const stats={input_rows:input,accepted_rows:input-rejected,rejected_rows:rejected,
                   aggregated_rows:map.size,reasons};
      // Avoid constructing an unused net snapshot for large, signed reports.
      if(exactOnly)return {exact,stats};
      // Project snapshots historically net credits within each daily service key.
      const legacy=new Map();
      for(const row of map.values()){
        const k=[row.date,row.service,row.currency,row.estimated].join('\0');
        const prev=legacy.get(k);
        if(prev)prev.amount+=row.amount;
        else legacy.set(k,{...row});
      }
      const rows=[...legacy.values()].map(r=>({...r,amount:Number(money(r.amount))}))
        .sort((a,b)=>a.date.localeCompare(b.date)||a.service.localeCompare(b.service));
      return {exact,rows,stats};
    }
  };
}

export function parseCsvRecord(line){
  const out=[];let cur='',quoted=false;
  for(let i=0;i<line.length;i++){
    const ch=line[i];
    if(ch==='"'){
      if(quoted&&line[i+1]==='"'){cur+='"';i++;}else quoted=!quoted;
    }else if(ch===','&&!quoted){out.push(cur);cur='';}else cur+=ch;
  }
  if(quoted)throw new Error('Unclosed CSV quote');
  out.push(cur);return out;
}

// Return the first RFC-4180-style record boundary outside quoted fields.
// This deliberately rescans the incomplete buffer so quote pairs split across
// stream chunks are interpreted correctly on the next pass. It also means
// quoted embedded newlines do not split a CUR row.
function csvRecordBoundary(text){
  let quoted=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(ch==='"'){
      if(quoted&&text[i+1]==='"'){i++;continue;}
      quoted=!quoted;
      continue;
    }
    if(ch==='\n'&&!quoted)return i;
  }
  return -1;
}

export async function parseCostFile(file,{fallbackDate='',currency='USD',exactOnly=false,onProgress=()=>{}}={}){
  const originalName=String(file?.name||'').toLowerCase(),gzip=originalName.endsWith('.gz'),name=gzip?originalName.slice(0,-3):originalName; const agg=createCostAggregator({fallbackDate,currency,exactOnly});
  if(name.endsWith('.parquet'))throw new Error('Parquet CUR is not decoded in this dependency-free browser build. Export CSV/NDJSON or use the optional AWS connector.');
  if(gzip&&typeof DecompressionStream==='undefined')throw new Error('This browser cannot decompress gzip streams. Use an uncompressed CSV/NDJSON file or the optional AWS connector.');
  if(gzip&&name.endsWith('.json')&&!name.endsWith('.ndjson'))throw new Error('Gzipped JSON arrays are intentionally rejected; use CSV.gz or NDJSON.gz for streaming import.');
  if(name.endsWith('.json')&&!name.endsWith('.ndjson')){
    if(Number(file.size||0)>100*1024*1024)throw new Error('JSON arrays above 100 MB are intentionally rejected; use CSV or NDJSON for streaming import.');
    const parsed=JSON.parse(await file.text());if(!Array.isArray(parsed))throw new Error('JSON CUR file must contain an array of rows.');
    for(const row of parsed)agg.add(row);onProgress({bytes:file.size||0,total:file.size||0,rows:parsed.length});return agg.result();
  }
  const sourceStream=gzip?file.stream().pipeThrough(new DecompressionStream('gzip')):file.stream();
  const reader=sourceStream.getReader(),decoder=new TextDecoder();let buffer='',bytes=0,header=null;
  function csvLine(line){
    const cells=parseCsvRecord(line);
    if(!header){
      header=cells.map(normKey);
      if(new Set(header).size!==header.length)throw new Error('Ambiguous CSV header');
      return;
    }
    if(cells.length!==header.length){agg.malformed();return}
    const obj=Object.create(null);
    for(let i=0;i<header.length;i++)obj[header[i]]=cells[i];
    agg.add(obj,true);
  }
  const ndjson=name.endsWith('.ndjson')||name.endsWith('.jsonl');
  while(true){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;buffer+=decoder.decode(value,{stream:true});let idx;
    while((idx=(ndjson?buffer.indexOf('\n'):csvRecordBoundary(buffer)))>=0){let line=buffer.slice(0,idx);buffer=buffer.slice(idx+1);if(line.endsWith('\r'))line=line.slice(0,-1);if(!line.trim())continue;
      if(ndjson)agg.add(JSON.parse(line));
      else csvLine(line);
    }
    onProgress({bytes,total:gzip?0:(file.size||0),compressed:gzip}); await Promise.resolve();
  }
  buffer+=decoder.decode();if(buffer.trim()){
    if(name.endsWith('.ndjson')||name.endsWith('.jsonl'))agg.add(JSON.parse(buffer));
    else csvLine(buffer);
  }
  onProgress({bytes:gzip?bytes:(file.size||bytes),total:gzip?0:(file.size||bytes),compressed:gzip});return agg.result();
}
