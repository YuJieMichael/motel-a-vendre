export function operatingMargin(revenue,expenses){
  if(!Number.isFinite(revenue)||revenue<=0||!Number.isFinite(expenses)||expenses<0)return null;
  const profit=revenue-expenses;
  const ratio=profit/revenue;
  return Number.isFinite(ratio)?{profit,ratio}:null;
}

export function lodgingMetrics(available,sold,revenue){
  if(!Number.isSafeInteger(available)||available<=0||!Number.isSafeInteger(sold)||sold<0||sold>available||
      !Number.isFinite(revenue)||revenue<0||(!sold&&revenue))return null;
  const occupancy=sold/available;
  return {occupancy,adr:sold?revenue/sold:null,revpar:revenue/available};
}


export function weeklyCashProjection(opening,receipts,outflows,delayedReceipts) {
  if(![opening,receipts,outflows,delayedReceipts].every(Number.isFinite)||receipts<0||outflows<0||delayedReceipts<0||delayedReceipts>receipts)return null;
  const scheduled=opening+receipts-outflows;
  const delayed=scheduled-delayedReceipts;
  if(!Number.isFinite(scheduled)||!Number.isFinite(delayed))return null;
  return {scheduled,delayed,shortfall:Math.max(0,-delayed)};
}

function connectCalculator(form) {
  const language=document.documentElement.lang.toLowerCase();
  const locale=language.startsWith('zh')?'zh-CN':language.startsWith('fr')?'fr-CA':'en-CA';
  const money=new Intl.NumberFormat(locale,{style:'currency',currency:'CAD'});
  const percent=new Intl.NumberFormat(locale,{style:'percent',maximumFractionDigits:2});
  const output=form.querySelector('output');
  const value=name=>form.elements.namedItem(name).valueAsNumber;
  form.addEventListener('input',()=>{output.value='';});
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if(form.dataset.commercialTool==='hotel'){
      const result=lodgingMetrics(value('available'),value('sold'),value('revenue'));
      output.value=result?[form.dataset.occupancy+' '+percent.format(result.occupancy),
        form.dataset.adr+' '+(result.adr===null?'—':money.format(result.adr)),
        form.dataset.revpar+' '+money.format(result.revpar)].join(' · '):form.dataset.invalid;
    }else if(form.dataset.commercialTool==='cashflow'){
      const result=weeklyCashProjection(value('opening'),value('receipts'),value('outflows'),value('delayedReceipts'));
      output.value=result?[form.dataset.scheduled+' '+money.format(result.scheduled),
        form.dataset.delayed+' '+money.format(result.delayed),
        form.dataset.shortfall+' '+money.format(result.shortfall)].join(' · '):form.dataset.invalid;
    }else{
      const result=operatingMargin(value('revenue'),value('expenses'));
      output.value=result?form.dataset.profit+' '+money.format(result.profit)+' · '+form.dataset.margin+' '+percent.format(result.ratio):form.dataset.invalid;
    }
  });
  form.querySelector('button').disabled=false;
}
globalThis.document?.querySelectorAll('[data-commercial-tool]').forEach(connectCalculator);
