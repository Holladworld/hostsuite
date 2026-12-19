import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { fetchTruehostPackageDetails, fetchTruehostPackages, getTruehostWhmConfig } from '@/lib/providers/truehost-whm';

export const dynamic = 'force-dynamic';

const schema = z.object({
  productId: z.string().uuid(),
  supplierCost: z.number().min(0).max(100000000),
  monthlyPrice: z.number().min(0).max(100000000),
  markupPct: z.number().min(0).max(500),
  description: z.string().trim().min(10).max(1500),
  packageRef: z.string().trim().min(1).max(128),
  resources: z.object({
    diskGb: z.number().positive().max(10000),
    bandwidthGb: z.number().positive().max(100000),
    ftpAccounts: z.number().int().min(0).max(10000),
    emailAccounts: z.number().int().min(0).max(10000),
    databases: z.number().int().min(0).max(10000),
    subdomains: z.number().int().min(0).max(10000),
    addonDomains: z.number().int().min(0).max(10000),
  }).strict(),
  active: z.boolean(),
}).strict();

const priceFor = (cost: number, markup: number) => Math.round(cost * (1 + markup / 100) / 100) * 100;

function resourcesMatch(actual: Record<string, unknown> | null, expected: Record<string, unknown>) {
  if (!actual) return false;
  const checks: Array<[string, number]> = [
    ['diskQuotaMb', Number(expected.diskGb) * 1024],
    ['bandwidthLimitMb', Number(expected.bandwidthGb) * 1024],
    ['ftpAccounts', Number(expected.ftpAccounts)],
    ['emailAccounts', Number(expected.emailAccounts)],
    ['databases', Number(expected.databases)],
    ['subdomains', Number(expected.subdomains)],
    ['addonDomains', Number(expected.addonDomains)],
  ];
  return checks.every(([key, required]) => {
    const value = actual[key];
    return Number.isFinite(required) && required >= 0
      && value !== undefined
      && (value === null || (typeof value === 'number' && value >= required));
  });
}

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  try {
    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.from('billing_products')
      .select('id,name,slug,description,price,currency,active,metadata')
      .eq('product_type', 'hosting').eq('billing_mode', 'one_time').order('price');
    if (error) throw error;
    const config = getTruehostWhmConfig();
    let packages: string[] = [];
    let packageDetails: Record<string, unknown> = {};
    let providerStatus = 'not_configured';
    if (config) {
      try {
        packages = await fetchTruehostPackages(config);
        const details = await Promise.all(packages.map(async (name) => {
          try { return [name, await fetchTruehostPackageDetails(config, name)] as const; }
          catch { return [name, null] as const; }
        }));
        packageDetails = Object.fromEntries(details);
        providerStatus = 'connected';
      } catch { providerStatus = 'connection_error'; }
    }
    return NextResponse.json({
      providerStatus, packages, packageDetails,
      products: (data ?? []).map((p) => {
        const m = (p.metadata ?? {}) as Record<string, unknown>;
        const r = (m.resources ?? {}) as Record<string, unknown>;
        const refs = (m.providerPlans ?? {}) as Record<string, unknown>;
        const packageRef = String(refs.truehost ?? '');
        const actualPackage = (packageDetails[packageRef] ?? null) as Record<string, unknown> | null;
        const expectedResources = (m.resources ?? {}) as Record<string, unknown>;
        const verificationStatus = !config ? 'not_configured'
          : providerStatus !== 'connected' ? 'connection_error'
          : !packages.includes(packageRef) ? 'package_missing'
          : resourcesMatch(actualPackage, expectedResources) ? 'verified' : 'resource_mismatch';
        return {
          id:p.id,name:p.name,slug:p.slug,description:p.description,price:Number(p.price),currency:p.currency,active:p.active,
          supplierCost:Number(m.supplier_cost ?? 0),markupPct:Number(m.markup_pct ?? 0),monthlyPrice:Number(m.monthly_price ?? 0),
          packageRef,actualPackage,verificationStatus,resources:{
            diskGb:Number(r.diskGb ?? 0),bandwidthGb:Number(r.bandwidthGb ?? 0),
            ftpAccounts:Number(r.ftpAccounts ?? 0),emailAccounts:Number(r.emailAccounts ?? 0),
            databases:Number(r.databases ?? 0),subdomains:Number(r.subdomains ?? 0),addonDomains:Number(r.addonDomains ?? 0),
          },
        };
      }),
    },{headers:{'Cache-Control':'no-store'}});
  } catch (error) {
    console.error('Admin hosting pricing lookup failed',error);
    return NextResponse.json({error:'Unable to load hosting management data.'},{status:500});
  }
}

export async function PATCH(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({error:'Admin only.'},{status:403});
  const parsed=schema.safeParse(await request.json().catch(()=>null));
  if(!parsed.success) return NextResponse.json({error:'Check the hosting price, package mapping and resource limits.'},{status:400});
  try {
    const admin=createAdminSupabaseClient();
    const {data:product,error:lookupError}=await admin.from('billing_products')
      .select('id,price,metadata').eq('id',parsed.data.productId).eq('product_type','hosting').single();
    if(lookupError||!product) return NextResponse.json({error:'Hosting product not found.'},{status:404});
    const config=getTruehostWhmConfig();
    if(config) {
      const packages=await fetchTruehostPackages(config);
      if(!packages.includes(parsed.data.packageRef)) return NextResponse.json({error:'That package name was not found in the connected Truehost WHM account.'},{status:409});
    }
    const metadata={...((product.metadata??{}) as Record<string,unknown>),
      hostingProvider:'truehost',providerPlans:{truehost:parsed.data.packageRef},
      supplier_cost:parsed.data.supplierCost,markup_pct:parsed.data.markupPct,monthly_price:parsed.data.monthlyPrice,
      resources:parsed.data.resources,pricing_source:'admin_managed_supplier_cost',
      pricing_updated_at:new Date().toISOString(),
    };
    const price=parsed.data.supplierCost > 0 ? priceFor(parsed.data.supplierCost,parsed.data.markupPct) : Number(product.price);
    const {error}=await admin.from('billing_products').update({
      price,description:parsed.data.description,active:parsed.data.active,metadata,updated_at:new Date().toISOString(),
    }).eq('id',product.id);
    if(error) throw error;
    return NextResponse.json({success:true,price});
  } catch(error) {
    console.error('Admin hosting pricing update failed',error);
    return NextResponse.json({error:'Unable to save hosting plan.'},{status:500});
  }
}
