import {download,esc} from './utils.js';
import {parseCostFile} from './cur-parser.js';
import {analyze,canonical} from './finops.js';

export function costPanel(settings){
  const connected=['local','cognito'].includes(settings?.authMode)&&settings.apiBaseUrl;
  return `<section class="panel ledger">
    <div class="eyebrow">Cloud cost data engineering · v1</div>
    <h2>Reconcile a billing export</h2>
    <p>Process CSV, NDJSON, CSV.gz or NDJSON.gz locally. Include a currency code on every row. Use decimal strings for JSON amounts. Missing estimate flags mean actuals.</p>
    <label>Billing file<input type="file" data-billing accept=".csv,.gz,.ndjson,.jsonl,.json"></label>
    <div class="ledger-actions"><button type="button" data-cost="import">Reconcile locally</button>
    <button type="button" data-cost="sample">Try synthetic data</button></div>
    <p role="status"></p><div data-results></div>
    <div class="ledger-actions" data-export hidden>
      <button type="button" data-cost="report">Export report</button>
      <button type="button" data-cost="batch">Export batch</button>
      ${connected?`<button type="button" data-cost="verify">Send aggregates to ${esc(settings.apiBaseUrl)} and compare</button>`:''}
    </div></section>`;
}

function card(g){
  const items=Object.entries(g.services);
  const alerts=g.anomalies.slice(0,30).map(a=>`<li>${esc(a.date)} · ${esc(a.service)} · ${esc(a.amount)} (prior week total ${esc(a.prior_seven_total)})</li>`).join('');
  return `<article><h3>${esc(g.currency)} · ${g.estimated?'Estimated':'Actual'}</h3>
    <strong>Net ${esc(g.net)}</strong><p>Charges ${esc(g.charges)} · Credits ${esc(g.credits)}</p>
    <p>${esc(g.forecast_month)} projection · ${esc(g.projection??'Unavailable')}</p>
    <details><summary>${items.length} services</summary><ul>${items.slice(0,30).map(([k,v])=>`<li>${esc(k)} · ${esc(v)}</li>`).join('')}</ul></details>
    <details><summary>${g.anomalies.length} spikes</summary><ul>${alerts}</ul></details></article>`;
}

function sample(){
  const rows=Array.from({length:8},(_,i)=>'2024-02-0'+(i+1)+',S3,USD,'+(i===7?'7.3':'1.1')+',false');
  return new File([['date,service,currency,amount,estimated',...rows,'2024-02-08,EC2,USD,-0.1,false',
    '2024-02-08,EC2,EUR,0.000000000001,false','2024-02-08,EC2,USD,5,true'].join('\n')],'synthetic.csv');
}

export function bindCosts(root,api){
  const saved=new WeakMap();
  function reset(panel){
    saved.delete(panel);
    panel.querySelector('[data-export]').hidden=true;
    panel.querySelector('[data-results]').replaceChildren();
    panel.querySelector('[role=status]').textContent='';
  }
  root.addEventListener('change',e=>{
    if(e.target.matches('[data-billing]'))reset(e.target.closest('.ledger'));
  });
  root.addEventListener('click',async e=>{
    const action=e.target.dataset.cost;
    if(!action)return;
    const panel=e.target.closest('.ledger'),status=panel.querySelector('[role=status]');
    const controls=panel.querySelectorAll('button,input');
    controls.forEach(c=>c.disabled=true);
    try{
      const data=saved.get(panel);
      if(action==='verify'){
        const remote=await api.reconcileCosts(data.batch);
        status.textContent=canonical(remote)===canonical(data.report)?'API and local report match.':'Mismatch. Review before use.';
        return;
      }
      if(action==='batch'||action==='report'){
        download('awsfc-'+action+'.json',JSON.stringify(data[action],null,2),'application/json');
        return;
      }
      reset(panel);
      const input=panel.querySelector('input');
      if(action==='sample')input.value='';
      const file=action==='sample'?sample():input.files[0];
      if(!file)throw new Error('Choose a billing file first.');
      status.textContent='Reading…';
      const {exact,stats}=await parseCostFile(file,{currency:'',exactOnly:true,onProgress:p=>status.textContent='Read '+p.bytes+' bytes'});
      status.textContent=file.name+' · '+stats.accepted_rows+' accepted · '+stats.rejected_rows+' rejected · '+exact.length+' aggregates';
      if(stats.rejected_rows||!exact.length){
        status.textContent+=' · No report. Check input '+JSON.stringify(stats.reasons);
        return;
      }
      const report=analyze(exact);
      // Large exports are report-only. Do not retain all aggregate rows in the UI.
      saved.set(panel,exact.length>10000?{report}:{report,batch:{version:'awsfc.cost.v1',rows:exact}});
      panel.querySelector('[data-results]').innerHTML=`<div class="ledger-grid">${report.groups.slice(0,30).map(card).join('')}</div>
      <p>Projection requires actuals from day one with no missing dates. Spikes exceed twice the positive prior seven-day mean. Preview limited to 30 entries per list. Export the report for full detail.</p>`;
      panel.querySelector('[data-export]').hidden=false;
      for(const b of panel.querySelectorAll('[data-cost=batch],[data-cost=verify]'))b.hidden=exact.length>10000;
      if(exact.length>10000)status.textContent+=' · Report only. Split into disjoint files for the 10,000 aggregate batch limit.';
    }catch(error){status.textContent=error.message}
    finally{controls.forEach(c=>c.disabled=false)}
  });
}
