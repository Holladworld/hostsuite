'use client';

import { useCallback,useEffect,useState } from 'react';
import { RefreshCw,Save,Loader2,Server,AlertTriangle,CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Card,CardContent,CardHeader,CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';

type Plan={id:string;name:string;slug:string;description:string;price:number;currency:string;active:boolean;supplierCost:number;markupPct:number;monthlyPrice:number;packageRef:string;resources:{diskGb:number;bandwidthGb:number;ftpAccounts:number;emailAccounts:number;databases:number;subdomains:number;addonDomains:number}};
type Draft=Omit<Plan,'price'|'currency'>;
const money=(n:number)=>'₦'+Math.round(n).toLocaleString('en-NG');
const calc=(c:number,m:number)=>Math.round(c*(1+m/100)/100)*100;
const fields:[keyof Plan['resources'],string][]=[['diskGb','Disk space (GB)'],['bandwidthGb','Monthly bandwidth (GB)'],['ftpAccounts','FTP accounts'],['emailAccounts','Email accounts'],['databases','Databases'],['subdomains','Subdomains'],['addonDomains','Addon domains']];

export function HostingPricingPanel(){
 const [plans,setPlans]=useState<Plan[]>([]);const [drafts,setDrafts]=useState<Record<string,Draft>>({});
 const [packages,setPackages]=useState<string[]>([]);const [providerStatus,setProviderStatus]=useState('not_configured');
 const [loading,setLoading]=useState(true);const [saving,setSaving]=useState<string|null>(null);
 const load=useCallback(async()=>{setLoading(true);try{const res=await fetch('/api/admin/billing/hosting-pricing',{cache:'no-store'});const data=await res.json();if(!res.ok)throw new Error(data.error||'Could not load hosting plans.');setPlans(data.products||[]);setPackages(data.packages||[]);setProviderStatus(data.providerStatus);setDrafts(Object.fromEntries((data.products||[]).map((p:Plan)=>[p.id,{...p}])))}catch(e){toast.error(e instanceof Error?e.message:'Could not load hosting plans.')}finally{setLoading(false)}},[]);
 useEffect(()=>{void load()},[load]);
 async function save(p:Plan){const d=drafts[p.id];if(!d)return;setSaving(p.id);try{const res=await fetch('/api/admin/billing/hosting-pricing',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({productId:p.id,supplierCost:Number(d.supplierCost),markupPct:Number(d.markupPct),monthlyPrice:Number(d.monthlyPrice),description:d.description,packageRef:d.packageRef,resources:d.resources,active:d.active})});const data=await res.json();if(!res.ok)throw new Error(data.error||'Could not save plan.');toast.success('Hosting plan saved at '+money(data.price));await load()}catch(e){toast.error(e instanceof Error?e.message:'Could not save plan.')}finally{setSaving(null)}}
 if(loading)return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin"/></div>;
 return <Card className="mt-6"><CardHeader className="flex flex-row items-center justify-between gap-3"><div><CardTitle>Hosting pricing &amp; package management</CardTitle><p className="mt-1 text-sm text-muted-foreground">Manage monthly and annual retail prices, supplier margin, resources and WHM package mapping.</p></div><Button size="sm" variant="outline" onClick={()=>void load()}><RefreshCw className="mr-2 h-4 w-4"/>Refresh</Button></CardHeader><CardContent className="space-y-5">
 <div className="rounded-lg border p-3 text-sm">{providerStatus==='connected'?<span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4"/>Truehost WHM connected · {packages.length} package(s) returned</span>:<span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4"/>Truehost WHM {providerStatus==='connection_error'?'connection failed':'not configured'}. Package names can be edited, but publication verification still applies.</span>}</div>
 {plans.map(p=>{const d=drafts[p.id]??p;const estimate=Number(d.supplierCost)>0?calc(Number(d.supplierCost),Number(d.markupPct)):p.price;return <div key={p.id} className="rounded-xl border p-4 space-y-4">
 <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-2"><Server className="h-5 w-5 text-primary"/><div><p className="font-semibold">{p.name}</p><p className="text-xs text-muted-foreground">{p.slug}</p></div></div><div className="flex items-center gap-2 text-sm"><Switch checked={d.active} onCheckedChange={v=>setDrafts(o=>({...o,[p.id]:{...d,active:v}}))}/><span>{d.active?'Active':'Inactive'}</span></div></div>
 <div className="grid gap-3 sm:grid-cols-3"><div><Label>Supplier cost (₦/year)</Label><Input type="number" min="0" value={d.supplierCost} onChange={e=>setDrafts(o=>({...o,[p.id]:{...d,supplierCost:Number(e.target.value)}}))}/></div><div><Label>Markup (%)</Label><Input type="number" min="0" max="500" step="0.1" value={d.markupPct} onChange={e=>setDrafts(o=>({...o,[p.id]:{...d,markupPct:Number(e.target.value)}}))}/></div><div><Label>Monthly retail price (₦)</Label><Input type="number" min="0" value={d.monthlyPrice} onChange={e=>setDrafts(o=>({...o,[p.id]:{...d,monthlyPrice:Number(e.target.value)}}))}/></div><div><Label>Annual retail price (current catalogue)</Label><div className="mt-1 flex h-10 items-center rounded-md border bg-muted px-3 font-semibold">{money(estimate)}</div></div></div>
 <div><Label>Truehost WHM package name</Label>{packages.length>0?<select className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm" value={d.packageRef} onChange={e=>setDrafts(o=>({...o,[p.id]:{...d,packageRef:e.target.value}}))}><option value="">Select package</option>{packages.map(n=><option key={n} value={n}>{n}</option>)}</select>:<Input className="mt-1" value={d.packageRef} onChange={e=>setDrafts(o=>({...o,[p.id]:{...d,packageRef:e.target.value}}))}/>}</div>
 <div><Label>Customer-facing plan description</Label><Textarea className="mt-1" value={d.description} onChange={e=>setDrafts(o=>({...o,[p.id]:{...d,description:e.target.value}}))}/></div>
 <div><Label>Plan resources</Label><div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{fields.map(([key,label])=><div key={key}><Label className="text-xs">{label}</Label><Input type="number" min="0" step="1" value={d.resources[key]} onChange={e=>setDrafts(o=>({...o,[p.id]:{...d,resources:{...d.resources,[key]:Number(e.target.value)}}}))}/></div>)}</div></div>
 <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3"><p className="text-xs text-muted-foreground">Current annual catalogue price: {money(p.price)} · nearest ₦100 rounding</p><Button size="sm" disabled={saving!==null} onClick={()=>void save(p)}>{saving===p.id?<Loader2 className="mr-2 h-4 w-4 animate-spin"/>:<Save className="mr-2 h-4 w-4"/>}Save hosting plan</Button></div>
 </div>})}
 <p className="text-xs text-muted-foreground">Only annual one-time checkout is currently enabled. Monthly pricing is not published until recurring billing is implemented. Provider package verification remains required before a plan appears on the public storefront.</p>
 </CardContent></Card>
}
