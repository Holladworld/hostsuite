'use client';

import { useCallback,useEffect,useState } from 'react';
import { RefreshCw,Save,Loader2,AlertCircle,CheckCircle2,History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card,CardContent,CardHeader,CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import { defaultDomainMarkup, calculateDomainRetailPrice } from '@/lib/domains/pricing';

type Operation='register'|'renew'|'transfer';
type OperationPrice={id:string|null;termYears:number;supplierCost:number|null;markupPct:number;retailPrice:number|null;quoteStatus:string;verifiedAt:string|null;liveSupplierCost:number|null;quoteMessage:string|null;configuredTerms?:Array<{termYears:number;supplierCost:number;markupPct:number;retailPrice:number;quoteStatus:string;verifiedAt:string|null}>};
type Product={id:string;name:string;slug:string;tld:string;active:boolean;currency:string;retailPrice:number;operations:Record<Operation,OperationPrice>};
type Draft={termYears:string;supplierCost:string;markupPct:string};
type TldCoverage={status:'live_verified'|'unverified';count?:number;tlds:string[];message:string};
type QuoteCheck={operation:string;verified:boolean;price?:number|null;supplierCost?:number|null;retailPrice?:number|null;message:string|null};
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
 const [newTld,setNewTld]=useState('');const [verificationDomain,setVerificationDomain]=useState('');const [newMarkup,setNewMarkup]=useState('22.5');const [adding,setAdding]=useState(false);const [quoteFailures,setQuoteFailures]=useState<QuoteCheck[]>([]);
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
 async function addExtension(){
  const markup=Number(newMarkup);
  if(!newMarkup.trim()||!Number.isFinite(markup)||markup<0||markup>500){toast.error('Enter a markup from 0% to 500%.');return;}
  if(!newTld.trim()||!verificationDomain.trim()){toast.error('Enter the extension and a real full domain using that extension.');return;}
  setAdding(true);
  try{
   const response=await fetch('/api/admin/billing/domain-pricing',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tld:newTld,domain:verificationDomain,markupPct:markup})});
   const result=await response.json() as {error?:string;tld?:string;domain?:string;quotes?:QuoteCheck[]};
   if(!response.ok){setQuoteFailures(result.quotes??[]);throw new Error(result.error||'Unable to add this extension.');}
   setQuoteFailures((result.quotes??[]).filter(item=>!item.verified));
   toast.success(`${result.tld} registration pricing verified for ${result.domain}. Other operations were saved wherever the supplier returned a valid quote.`);
   setNewTld('');setVerificationDomain('');setNewMarkup('22.5');
   await load();
  }catch(error){toast.error(error instanceof Error?error.message:'Unable to add this extension.');}
  finally{setAdding(false);}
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
   <Button size="sm" variant="outline" onClick={()=>void load()}><RefreshCw className="mr-2 h-4 w-4"/>Refresh</Button>
  </CardHeader>
  <CardContent className="space-y-5">
   <div className="rounded-lg border bg-muted/20 p-3 text-sm text-muted-foreground">Live quotes are checked separately for each operation. A quote that fails or is ambiguous is never treated as a supplier cost. Confirm supplier costs before saving.</div>
   <section className="rounded-xl border p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold">WhoGoHost reseller TLD inventory</h3><p className="mt-1 text-xs text-muted-foreground">Loaded from the documented GET /tlds endpoint. Being listed by the supplier does not automatically enable checkout.</p></div><span className="text-xs font-medium">{coverage?.status==='live_verified'?String(coverage.count??coverage.tlds.length)+' extensions returned':'Inventory not verified'}</span></div>{coverage?.message&&<p className="mt-2 text-xs text-muted-foreground">{coverage.message}</p>}{coverage?.tlds?.length?<div className="mt-3 flex flex-wrap gap-2">{coverage.tlds.map(tld=><span key={tld} className="rounded-md border px-2 py-1 text-xs">{tld}{products.some(p=>p.tld.toLowerCase()===tld)?' · catalogue entry':''}</span>)}</div>:<p className="mt-2 text-sm text-muted-foreground">No supplier TLD list is currently available. Refresh to retry.</p>}</section>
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
   <div className="border-t pt-4"><h3 className="flex items-center gap-2 font-semibold">Verify supplier coverage / add extension</h3><p className="mt-1 text-sm text-muted-foreground">Use a real domain name you searched for or control. HostSuite checks registration, renewal and transfer independently. Registration verification is required for registration checkout; renewal and transfer are configured separately.</p><div className="mt-3 grid gap-3 sm:grid-cols-3"><div><Label>Extension</Label><Input className="mt-1" value={newTld} onChange={e=>{const value=e.target.value;setNewTld(value);setNewMarkup(String(defaultDomainMarkup(value)));}} placeholder=".com.ng"/></div><div><Label>Real domain for supplier quote</Label><Input className="mt-1" value={verificationDomain} onChange={e=>setVerificationDomain(e.target.value)} placeholder="yourbusiness.com.ng"/></div><div><Label>Markup (%)</Label><Input className="mt-1" type="number" min="0" max="500" value={newMarkup} onChange={e=>setNewMarkup(e.target.value)}/></div></div><Button className="mt-3" disabled={adding} onClick={()=>void addExtension()}>{adding?<Loader2 className="mr-2 h-4 w-4 animate-spin"/>:<CheckCircle2 className="mr-2 h-4 w-4"/>}Verify all supplier prices</Button>{quoteFailures.length>0&&<div className="mt-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3"><p className="text-sm font-semibold">Supplier quote diagnostics</p><p className="mt-1 text-xs text-muted-foreground">The provider response for each operation is shown below. No failed quote has been saved as a supplier cost.</p><div className="mt-3 space-y-2">{quoteFailures.map((item)=><div key={item.operation} className="rounded-md border bg-background p-2 text-sm"><p className="font-medium">{operationLabels[item.operation as Operation]??item.operation}: {item.verified?'Verified':'Not verified'}</p><p className="mt-1 text-xs text-muted-foreground">{item.verified?money(item.retailPrice??item.price??item.supplierCost??null):item.message||'The provider did not return a usable price.'}</p></div>)}</div></div>}</div>
   <div className="border-t pt-4"><h3 className="flex items-center gap-2 font-semibold"><History className="h-4 w-4"/>Recent price changes</h3>
    {history.length===0?<p className="mt-2 text-sm text-muted-foreground">No versioned domain price changes yet.</p>:<div className="mt-3 space-y-2">{history.slice(0,12).map(item=><div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"><div><p className="font-medium">{String(item.metadata.domain_operation??'Domain')} · {String(item.metadata.term_years??1)} year(s)</p><p className="text-xs text-muted-foreground">{new Date(item.starts_at).toLocaleString()} · {item.active?'Current':'Previous'}</p></div><div className="text-right"><p className="font-semibold">{money(Number(item.retail_price))}</p><p className="text-xs text-muted-foreground">Supplier {money(item.supplier_cost===null?null:Number(item.supplier_cost))}</p></div></div>)}</div>}
   </div>
   <p className="text-xs text-muted-foreground">Manual price edits remain marked admin-entered and cannot unlock online domain checkout. To verify an extension, use the real-domain supplier verification above; the one-year registration price must be live-verified before registration checkout is enabled.</p>
  </CardContent>
 </Card>;
}
