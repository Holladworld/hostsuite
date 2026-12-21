'use client';

import { useCallback,useEffect,useState } from 'react';
import { RefreshCw,Save,Loader2,AlertCircle,CheckCircle2,History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card,CardContent,CardHeader,CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import { calculateDomainRetailPrice } from '@/lib/domains/pricing';

type Operation='register'|'renew'|'transfer';
type OperationPrice={id:string|null;termYears:number;supplierCost:number|null;markupPct:number;retailPrice:number|null;quoteStatus:string;verifiedAt:string|null;liveSupplierCost:number|null;quoteMessage:string|null;configuredTerms?:Array<{termYears:number;supplierCost:number;markupPct:number;retailPrice:number;quoteStatus:string;verifiedAt:string|null}>};
type Product={id:string;name:string;slug:string;tld:string;active:boolean;currency:string;retailPrice:number;operations:Record<Operation,OperationPrice>};
type Draft={termYears:string;supplierCost:string;markupPct:string};
type TldCoverage={status:'inventory_received'|'unverified';count?:number;tlds:string[];message:string};
type HistoryItem={id:string;product_id:string;supplier_cost:number|null;retail_price:number;starts_at:string;ends_at:string|null;active:boolean;notes:string|null;metadata:Record<string,unknown>};
const operationLabels:Record<Operation,string>={register:'Registration',renew:'Renewal',transfer:'Transfer'};
const money=(n:number|null)=>n===null?'Not configured':'₦'+Math.round(n).toLocaleString('en-NG');
const retail=calculateDomainRetailPrice;

export function DomainPricingPanel(){
 const [products,setProducts]=useState<Product[]>([]);
 const [history,setHistory]=useState<HistoryItem[]>([]);
 const [coverage,setCoverage]=useState<TldCoverage|null>(null);
 const [drafts,setDrafts]=useState<Record<string,Draft>>({});
 const [loading,setLoading]=useState(true);const [saving,setSaving]=useState<string|null>(null);
 const [syncing,setSyncing]=useState(false);const [syncReport,setSyncReport]=useState<string|null>(null);
 const load=useCallback(async()=>{
  setLoading(true);
  try{
   const response=await fetch('/api/admin/billing/domain-pricing',{cache:'no-store'});
   const result=await response.json() as {products?:Product[];history?:HistoryItem[];error?:string};
   if(!response.ok)throw new Error(result.error||'Unable to load domain prices.');
   const rows=result.products??[];setProducts(rows);setHistory(result.history??[]);
   const coverageResponse=await fetch('/api/admin/billing/domain-pricing/coverage',{cache:'no-store'});
   const coverageResult=await coverageResponse.json() as TldCoverage;
   setCoverage(coverageResult);
   const next:Record<string,Draft>={};
   for(const p of rows)for(const op of ['register','renew','transfer'] as Operation[]){
    const item=p.operations[op];const key=p.id+':'+op;
    next[key]={termYears:String(item.termYears??1),supplierCost:String(item.liveSupplierCost??item.supplierCost??''),markupPct:String(item.markupPct??0)};
   }
   setDrafts(next);
  }catch(error){toast.error(error instanceof Error?error.message:'Unable to load domain prices.');}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{void load()},[load]);
 async function syncCatalogue(){
  setSyncing(true);setSyncReport(null);
  try{
   let offset=0;let complete=false;let discovered=0;let changed=0;let refreshed=0;let unavailable=0;let failed=0;let firstIssue:string|undefined;
   while(!complete){
    const response=await fetch('/api/admin/billing/domain-pricing/sync',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({offset})});
    const body=await response.text();
    let result:{success?:boolean;discovered?:number;batchDiscovered?:number;nextOffset?:number;complete?:boolean;changed?:number;refreshed?:number;unavailable?:number;failed?:number;errors?:string[];message?:string;error?:string;stage?:string;details?:unknown}={};
    try{result=body?JSON.parse(body):{};}catch{
     const detail=body.replace(/<[^>]*>/g,' ').replace(/\\s+/g,' ').trim().slice(0,240);
     throw new Error(detail||`Supplier sync returned an empty or non-JSON response (HTTP ${response.status}).`);
    }
    if(!body.trim())throw new Error(`Supplier sync returned an empty response (HTTP ${response.status}).`);
    if(!response.ok&&response.status!==207){
     const detail=typeof result.details==='string'?result.details:result.details&&typeof result.details==='object'?JSON.stringify(result.details):null;
     throw new Error([result.message||result.error||'Supplier catalogue sync failed.',result.stage?'Stage: '+result.stage:null,detail].filter(Boolean).join(' — '));
    }
    discovered=result.discovered??discovered;changed+=result.changed??0;refreshed+=result.refreshed??0;unavailable+=result.unavailable??0;failed+=result.failed??0;
    firstIssue=firstIssue??result.errors?.[0];
    complete=result.complete??true;
    offset=result.nextOffset??offset;
    setSyncReport('Synchronising supplier catalogue… '+String(Math.min(offset,discovered))+' of '+String(discovered)+' extensions processed.');
    if(!complete&&offset<=0)throw new Error('Supplier sync did not return a valid continuation offset.');
   }
   setSyncReport('Supplier catalogue sync finished. '+String(discovered)+' extensions discovered; '+String(changed)+' prices changed; '+String(refreshed)+' refreshed; '+String(unavailable)+' unavailable; '+String(failed)+' failures.'+(firstIssue?' First issue: '+firstIssue:''));
   if(failed===0)toast.success('Supplier catalogue synchronised.');
   else toast.warning('Catalogue sync completed with some failures. Review the report.');
   await load();
  }catch(error){toast.error(error instanceof Error?error.message:'Supplier catalogue sync failed.');}
  finally{setSyncing(false);}
 }
 async function save(product:Product,operation:Operation){
  const key=product.id+':'+operation;const draft=drafts[key];
  const cost=Number(draft?.supplierCost);const markup=Number(draft?.markupPct);const term=Number(draft?.termYears);
  if(!Number.isFinite(cost)||cost<=0||!Number.isFinite(markup)||markup<0||markup>500||!Number.isInteger(term)||term<1||term>10){toast.error('Enter a supplier cost above zero, markup from 0% to 500%, and a term from 1 to 10 years.');return;}
  setSaving(key);
  try{
   const response=await fetch('/api/admin/billing/domain-pricing',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({productId:product.id,operation,termYears:term,supplierCost:cost,markupPct:markup})});
   const result=await response.json() as {error?:string;retailPrice?:number};
   if(!response.ok)throw new Error(result.error||'Unable to save pricing.');
   toast.success(operationLabels[operation]+' price saved at '+money(result.retailPrice??0));
   await load();
  }catch(error){toast.error(error instanceof Error?error.message:'Unable to save pricing.');}
  finally{setSaving(null);}
 }
 if(loading)return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin"/></div>;
 return <Card className="mt-6">
  <CardHeader className="flex flex-row items-center justify-between gap-3">
   <div><CardTitle>Domain operation pricing &amp; history</CardTitle><p className="mt-1 text-sm text-muted-foreground">Registration, renewal and transfer have independent supplier costs, markups and customer prices. Each saved change creates a price-history record.</p></div>
   <div className="flex flex-wrap gap-2"><Button size="sm" onClick={()=>void syncCatalogue()} disabled={syncing}>{syncing?<Loader2 className="mr-2 h-4 w-4 animate-spin"/>:<RefreshCw className="mr-2 h-4 w-4"/>}{syncing?"Synchronising catalogue…":"Sync supplier catalogue"}</Button><Button size="sm" variant="outline" onClick={()=>void load()}><RefreshCw className="mr-2 h-4 w-4"/>Refresh</Button></div>
  </CardHeader>
  <CardContent className="space-y-5">
   <div className="rounded-lg border bg-muted/20 p-3 text-sm text-muted-foreground">Supplier catalogue sync imports registration, renewal and transfer costs automatically. Failed or ambiguous supplier data is never treated as verified; checkout rechecks the live quote before payment.</div>
   <section className="rounded-xl border p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold">WhoGoHost reseller TLD inventory</h3><p className="mt-1 text-xs text-muted-foreground">Supplier inventory. Catalogue synchronisation imports all priced extensions and operation prices automatically; listing alone does not enable checkout.</p></div><span className="text-xs font-medium">{coverage?.status==='inventory_received'?String(coverage.count??coverage.tlds.length)+' extensions in supplier inventory':'Inventory not available'}</span></div>{coverage?.message&&<p className="mt-2 text-xs text-muted-foreground">{coverage.message}</p>}{syncReport&&<p className="mt-3 rounded-md border p-3 text-sm">{syncReport}</p>}{coverage?.tlds?.length?<div className="mt-3 flex flex-wrap gap-2">{coverage.tlds.map(tld=><span key={tld} className="rounded-md border px-2 py-1 text-xs">{tld}{products.some(p=>p.tld.toLowerCase()===tld)?' · catalogue entry':''}</span>)}</div>:<p className="mt-2 text-sm text-muted-foreground">No supplier TLD list is currently available. Refresh to retry.</p>}</section>
   {products.map(product=><section key={product.id} className="rounded-xl border p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold">{product.name}</h3><p className="text-xs text-muted-foreground">{product.tld} · {product.active?'Active':'Inactive'} · Current registration catalogue price {money(product.retailPrice)}</p></div></div>
    <div className="mt-4 space-y-4">
     {(['register','renew','transfer'] as Operation[]).map(operation=>{
      const item=product.operations[operation];const key=product.id+':'+operation;const draft=drafts[key]??{termYears:'1',supplierCost:'',markupPct:'0'};
      const selectedTerm=item.configuredTerms?.find(row=>row.termYears===Number(draft.termYears));
      const cost=Number(draft.supplierCost);const markup=Number(draft.markupPct);const estimate=cost>0&&Number.isFinite(markup)?retail(cost,markup):null;
      return <div key={operation} className="rounded-lg bg-muted/20 p-3">
       <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{operationLabels[operation]}</p><span className="flex items-center gap-1.5 text-xs text-muted-foreground">{item.liveSupplierCost!==null?<><CheckCircle2 className="h-3.5 w-3.5 text-success"/>Live quote returned</>:<><AlertCircle className="h-3.5 w-3.5 text-warning"/>Not checked in this list</>}</span></div>
       {item.quoteMessage&&<p className="mt-1 text-xs text-muted-foreground">{item.quoteMessage}</p>}
       <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div><Label>Term (years)</Label><Input className="mt-1" type="number" min="1" max="10" step="1" value={draft.termYears} onChange={e=>{const term=Number(e.target.value);const saved=item.configuredTerms?.find(row=>row.termYears===term);setDrafts(old=>({...old,[key]:{termYears:e.target.value,supplierCost:saved?String(saved.supplierCost):term===1&&item.liveSupplierCost!==null?String(item.liveSupplierCost):'',markupPct:saved?String(saved.markupPct):'0'}}));}}/></div>
        <div><Label>Supplier cost (₦)</Label><Input className="mt-1" type="number" min="1" value={draft.supplierCost} onChange={e=>setDrafts(old=>({...old,[key]:{...draft,supplierCost:e.target.value}}))}/></div>
        <div><Label>Markup (%)</Label><Input className="mt-1" type="number" min="0" max="500" step="0.1" value={draft.markupPct} onChange={e=>setDrafts(old=>({...old,[key]:{...draft,markupPct:e.target.value}}))}/></div>
        <div><Label>Calculated retail</Label><div className="mt-1 flex h-10 items-center rounded-md border bg-background px-3 font-semibold">{money(estimate)}</div></div>
       </div>
       <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-muted-foreground">Saved for {draft.termYears} year(s): {money(selectedTerm?.retailPrice??null)} · Supplier cost: {money(selectedTerm?.supplierCost??null)} · {selectedTerm?.quoteStatus?.replaceAll('_',' ')??'not configured'}</p><Button size="sm" disabled={saving!==null} onClick={()=>void save(product,operation)}>{saving===key?<Loader2 className="mr-2 h-4 w-4 animate-spin"/>:<Save className="mr-2 h-4 w-4"/>}Save {operationLabels[operation].toLowerCase()}</Button></div>
      </div>;
     })}
    </div>
   </section>)}
   {products.length===0&&<p className="py-6 text-center text-sm text-muted-foreground">No domain products are configured.</p>}
   <div className="border-t pt-4"><h3 className="font-semibold">Automatic supplier catalogue</h3><p className="mt-1 text-sm text-muted-foreground">Use “Sync supplier catalogue” to import every extension and its registration, renewal and transfer prices from WhoGoHost in one operation. HostSuite applies your saved markup rules, keeps price history, and only enables registration when a live one-year registration price is available. A daily background sync keeps the catalogue current; checkout still obtains a fresh supplier quote.</p></div>
   <div className="border-t pt-4"><h3 className="flex items-center gap-2 font-semibold"><History className="h-4 w-4"/>Recent price changes</h3>
    {history.length===0?<p className="mt-2 text-sm text-muted-foreground">No versioned domain price changes yet.</p>:<div className="mt-3 space-y-2">{history.slice(0,12).map(item=><div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"><div><p className="font-medium">{String(item.metadata.domain_operation??'Domain')} · {String(item.metadata.term_years??1)} year(s)</p><p className="text-xs text-muted-foreground">{new Date(item.starts_at).toLocaleString()} · {item.active?'Current':'Previous'}</p></div><div className="text-right"><p className="font-semibold">{money(Number(item.retail_price))}</p><p className="text-xs text-muted-foreground">Supplier {money(item.supplier_cost===null?null:Number(item.supplier_cost))}</p></div></div>)}</div>}
   </div>
   <p className="text-xs text-muted-foreground">Manually entered supplier costs remain ineligible for checkout until confirmed by the supplier catalogue sync or a fresh supplier quote.</p>
  </CardContent>
 </Card>;
}
