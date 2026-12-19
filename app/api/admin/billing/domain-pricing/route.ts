import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getWhoGoHostDomainPricing, type WhoGoHostDomainPriceType } from '@/lib/providers/whogohost';

export const dynamic = 'force-dynamic';

const operations = ['register','renew','transfer'] as const;
const updateSchema = z.object({
  productId: z.string().uuid(),
  operation: z.enum(operations),
  termYears: z.number().int().min(1).max(10),
  supplierCost: z.number().min(0).max(100000000),
  markupPct: z.number().min(0).max(500),
}).strict();

const retailPrice = (cost: number, markup: number) => Math.round(cost * (1 + markup / 100) / 100) * 100;

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  try {
    const admin = createAdminSupabaseClient();
    const [{ data, error }, { data: priceRows, error: priceError }] = await Promise.all([
      admin.from('billing_products').select('id,name,slug,price,currency,metadata,active').eq('product_type','domain').eq('billing_mode','one_time').order('name'),
      admin.from('billing_domain_operation_prices').select('id,product_id,operation,term_years,supplier_cost,retail_price,markup_pct,quote_status,verified_at,active').eq('active',true),
    ]);
    if (error) throw error;
    if (priceError) throw priceError;

    const products = await Promise.all((data ?? []).map(async (product) => {
      const metadata = (product.metadata ?? {}) as Record<string, unknown>;
      const tld = typeof metadata.tld === 'string' ? metadata.tld : '';
      const quotes = await Promise.all(operations.map(async (operation) => {
        if (!tld) return { operation, liveSupplierCost: null, quoteMessage: 'Product extension is not configured.' };
        const quote = await getWhoGoHostDomainPricing(`hostsuite-pricing-test${tld}`, operation as WhoGoHostDomainPriceType);
        return { operation, liveSupplierCost: quote.ok ? quote.data.amount : null, quoteMessage: quote.ok ? null : quote.message };
      }));
      const saved = (priceRows ?? []).filter((row) => row.product_id === product.id);
      const mapped = Object.fromEntries(operations.map((operation) => {
        const row = saved.find((item) => item.operation === operation && item.term_years === 1);
        const legacy = operation === 'register';
        return [operation, {
          id: row?.id ?? null,
          termYears: row?.term_years ?? 1,
          supplierCost: row ? Number(row.supplier_cost) : legacy ? Number(metadata.supplier_cost ?? 0) : null,
          markupPct: row ? Number(row.markup_pct) : legacy ? Number(metadata.markup_pct ?? 0) : 0,
          retailPrice: row ? Number(row.retail_price) : legacy ? Number(product.price) : null,
          quoteStatus: row?.quote_status ?? (legacy ? 'legacy_saved' : 'unconfigured'),
          verifiedAt: row?.verified_at ?? null,
          liveSupplierCost: quotes.find((q) => q.operation === operation)?.liveSupplierCost ?? null,
          quoteMessage: quotes.find((q) => q.operation === operation)?.quoteMessage ?? null,
        }];
      }));
      return { id:product.id,name:product.name,slug:product.slug,tld,active:product.active,currency:product.currency,retailPrice:Number(product.price),operations:mapped };
    }));

    const { data: history, error: historyError } = await admin.from('billing_price_versions')
      .select('id,product_id,supplier_cost,retail_price,starts_at,ends_at,active,notes,metadata')
      .not('metadata->>domain_operation','is',null)
      .order('created_at',{ascending:false}).limit(100);
    if (historyError) throw historyError;
    return NextResponse.json({ products, history: history ?? [] }, { headers:{'Cache-Control':'no-store'} });
  } catch (error) {
    console.error('Admin domain operation pricing lookup failed',error);
    return NextResponse.json({ error:'Unable to load domain operation pricing.' },{status:500});
  }
}

export async function PATCH(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error:'Admin only.' },{status:403});
  const parsed=updateSchema.safeParse(await request.json().catch(()=>null));
  if(!parsed.success) return NextResponse.json({error:'Enter a valid operation, term, supplier cost and markup.'},{status:400});
  try {
    const admin=createAdminSupabaseClient();
    const {data:product,error:lookupError}=await admin.from('billing_products')
      .select('id,slug,metadata').eq('id',parsed.data.productId).eq('product_type','domain').maybeSingle();
    if(lookupError) throw lookupError;
    if(!product) return NextResponse.json({error:'Domain product not found.'},{status:404});
    const cost=parsed.data.supplierCost;
    if(cost<=0) return NextResponse.json({error:'A verified or manually confirmed supplier cost above zero is required.'},{status:400});
    const price=retailPrice(cost,parsed.data.markupPct);
    const metadata=(product.metadata??{}) as Record<string,unknown>;
    const tld=typeof metadata.tld==='string'?metadata.tld:'';
    const liveQuote=parsed.data.termYears===1&&tld
      ? await getWhoGoHostDomainPricing(`hostsuite-pricing-test${tld}`,parsed.data.operation)
      : null;
    const quoteVerified=Boolean(liveQuote?.ok&&Math.abs(liveQuote.data.amount-cost)<0.01);
    const quoteStatus=quoteVerified?'live_verified':'admin_entered';
    const {data:priceId,error:saveError}=await admin.rpc('admin_upsert_domain_operation_price',{
      p_product_id:product.id,p_operation:parsed.data.operation,p_term_years:parsed.data.termYears,
      p_supplier_cost:cost,p_markup_pct:parsed.data.markupPct,p_retail_price:price,
      p_quote_status:quoteStatus,p_verified_at:quoteVerified?new Date().toISOString():null,
    });
    if(saveError) throw saveError;
    return NextResponse.json({success:true,priceId,productId:product.id,operation:parsed.data.operation,termYears:parsed.data.termYears,supplierCost:cost,markupPct:parsed.data.markupPct,retailPrice:price,quoteStatus});
  } catch(error) {
    console.error('Admin domain operation pricing update failed',error);
    return NextResponse.json({error:'Unable to save domain operation pricing.'},{status:500});
  }
}
