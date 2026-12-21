import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getWhoGoHostTldPricingCatalogue } from '@/lib/providers/whogohost';
import { defaultDomainMarkup, calculateDomainRetailPrice } from '@/lib/domains/pricing';

export const dynamic = 'force-dynamic';

const operations = ['register','renew','transfer'] as const;
const updateSchema = z.object({
  productId: z.string().uuid(),
  operation: z.enum(operations),
  termYears: z.number().int().min(1).max(10),
  supplierCost: z.number().min(0).max(100000000),
  markupPct: z.number().min(0).max(500),
}).strict();

const verifySchema = z.object({
  tld: z.string().trim().min(2).max(63),
  domain: z.string().trim().min(4).max(253),
  markupPct: z.number().min(0).max(500),
}).strict();

const retailPrice = calculateDomainRetailPrice;
const normalizeTld = (value: string): string | null => {
  const tld=value.trim().toLowerCase().replace(/^\.+/,'');
  return /^(?:[a-z0-9-]+\.)*[a-z]{2,63}$/.test(tld) ? `.${tld}` : null;
};
const validDomain = (value: string) => /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value);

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

    const products = (data ?? []).map((product) => {
      const metadata = (product.metadata ?? {}) as Record<string, unknown>;
      const tld = typeof metadata.tld === 'string' ? metadata.tld : '';
      const saved = (priceRows ?? []).filter((row) => row.product_id === product.id);
      const mapped = Object.fromEntries(operations.map((operation) => {
        const row = saved.find((item) => item.operation === operation && item.term_years === 1);
        const legacy = operation === 'register';
        return [operation, {
          id: row?.id ?? null,
          termYears: row?.term_years ?? 1,
          supplierCost: row ? Number(row.supplier_cost) : legacy ? Number(metadata.supplier_cost ?? 0) : null,
          markupPct: row ? Number(row.markup_pct) : legacy ? Number(metadata.markup_pct ?? defaultDomainMarkup(tld)) : defaultDomainMarkup(tld),
          retailPrice: row ? Number(row.retail_price) : legacy ? Number(product.price) : null,
          quoteStatus: row?.quote_status ?? (legacy ? 'legacy_saved' : 'unconfigured'),
          verifiedAt: row?.verified_at ?? null,
          liveSupplierCost: null,
          quoteMessage: 'A live quote is not fetched while loading this list. Use the real-domain verification form below to request registration, renewal and transfer prices.',
          configuredTerms: saved.filter((item) => item.operation === operation).map((item) => ({
            termYears: item.term_years,
            supplierCost: Number(item.supplier_cost),
            markupPct: Number(item.markup_pct),
            retailPrice: Number(item.retail_price),
            quoteStatus: item.quote_status,
            verifiedAt: item.verified_at,
          })),
        }];
      }));
      return { id:product.id,name:product.name,slug:product.slug,tld,active:product.active,currency:product.currency,retailPrice:Number(product.price),operations:mapped };
    });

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

/** Verify supplier operation prices independently; registration alone unlocks registration checkout. */
export async function POST(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error:'Admin only.' },{status:403});
  const parsed=verifySchema.safeParse(await request.json().catch(()=>null));
  if(!parsed.success) return NextResponse.json({error:'Enter the extension, a real full domain using that extension, and a valid markup.'},{status:400});
  const tld=normalizeTld(parsed.data.tld);
  const domain=parsed.data.domain.trim().toLowerCase();
  if(!tld || !validDomain(domain) || !domain.endsWith(tld) || domain.length <= tld.length) {
    return NextResponse.json({error:'The verification domain must be a valid full domain ending with the selected extension.'},{status:400});
  }
  try {
    // Use the same supported bulk supplier catalogue as checkout and sync.
    // The per-domain pricing endpoint is not enabled for this reseller account.
    const supplierCatalogue = await getWhoGoHostTldPricingCatalogue({ offset: 0, limit: 100 });
    if (!supplierCatalogue.ok) {
      return NextResponse.json({
        error:'WhoGoHost did not return its supplier price catalogue. Registration checkout remains disabled.',
        domain,tld,
      },{status:502});
    }
    const supplierRow = supplierCatalogue.data.rows.find((row) => row.tld === tld);
    const quotes = operations.map((operation) => {
      const amount = supplierRow?.prices[operation] ?? null;
      return {
        operation,
        quote: typeof amount === 'number' && Number.isFinite(amount) && amount > 0
          ? { ok: true as const, data: { amount, currency: 'NGN', priceType: operation } }
          : { ok: false as const, code: 'PROVIDER_ERROR', message: supplierRow?.errors[operation] ?? 'WhoGoHost has no verified one-year price for this extension.' },
      };
    });
    const registrationQuote = quotes.find((item) => item.operation === 'register');
    if (!registrationQuote?.quote.ok) {
      return NextResponse.json({
        error:'WhoGoHost did not return a verified registration price for this extension. Registration checkout remains disabled.',
        domain,tld,
        quotes:quotes.map((item)=>({operation:item.operation,verified:item.quote.ok,price:item.quote.ok?item.quote.data.amount:null,message:item.quote.ok?null:item.quote.message})),
      },{status:409});
    }

    const admin=createAdminSupabaseClient();
    const {data:existing,error:existingError}=await admin.from('billing_products')
      .select('id,name,slug,price,metadata').eq('product_type','domain').contains('metadata',{tld}).maybeSingle();
    if(existingError) throw existingError;

    const registrationCost=registrationQuote.quote.data.amount;
    const existingOperationRows = existing
      ? await admin.from('billing_domain_operation_prices').select('operation,markup_pct')
          .eq('product_id',existing.id).eq('term_years',1).eq('active',true)
      : { data: [], error: null };
    if(existingOperationRows.error) throw existingOperationRows.error;
    const existingMarkups = new Map((existingOperationRows.data ?? []).map((row) => [row.operation, Number(row.markup_pct)]));
    const markupFor = (operation: typeof operations[number]) => existingMarkups.get(operation) ?? parsed.data.markupPct;
    const registrationMarkup = markupFor('register');
    const registrationRetail=retailPrice(registrationCost,registrationMarkup);
    let productId: string;
    if(!existing) {
      const label=tld.toUpperCase();
      const slug=`domain-${tld.replace(/^\./,'').replace(/\./g,'-')}-registration-1y`;
      const {data:product,error:insertError}=await admin.from('billing_products').insert({
        name:`${label} Domain Registration`,slug,description:`One-year ${label} domain registration.`,
        product_type:'domain',billing_mode:'one_time',currency:'NGN',price:registrationRetail,interval:null,active:false,
        metadata:{provider:'whogohost',tld,term_years:1,supplier_cost:registrationCost,markup_pct:parsed.data.markupPct,pricing_source:'live_verified',verification_domain:domain}
      }).select('id').single();
      if(insertError) {
        if(insertError.code==='23505') return NextResponse.json({error:`A HostSuite product for ${tld} already exists. Refresh and verify it again.`},{status:409});
        throw insertError;
      }
      productId=product.id;
    } else {
      productId=existing.id;
      const {error:disableError}=await admin.from('billing_products').update({active:false}).eq('id',existing.id);
      if(disableError) throw disableError;
    }

    for (const item of quotes) {
      if(!item.quote.ok) continue;
      const cost=item.quote.data.amount;
      const markupPct=markupFor(item.operation);
      const retail=retailPrice(cost,markupPct);
      const {error:priceError}=await admin.rpc('admin_upsert_domain_operation_price',{
        p_product_id:productId,p_operation:item.operation,p_term_years:1,p_supplier_cost:cost,
        p_markup_pct:markupPct,p_retail_price:retail,p_quote_status:'live_verified',
        p_verified_at:new Date().toISOString()
      });
      if(priceError) throw priceError;
    }
    const {error:activateError}=await admin.from('billing_products').update({
      active:true,
      price:registrationRetail,
      metadata:{
        ...(existing?.metadata as Record<string,unknown> ?? {}),
        provider:'whogohost',tld,term_years:1,supplier_cost:registrationCost,
        markup_pct:registrationMarkup,pricing_source:'live_verified',verification_domain:domain,
        pricing_updated_at:new Date().toISOString()
      }
    }).eq('id',productId);
    if(activateError) throw activateError;

    return NextResponse.json({
      success:true,productId,tld,domain,active:true,
      quotes:quotes.map((item)=>({operation:item.operation,verified:item.quote.ok,supplierCost:item.quote.ok?item.quote.data.amount:null,retailPrice:item.quote.ok?retailPrice(item.quote.data.amount,markupFor(item.operation)):null,message:item.quote.ok?null:item.quote.message})),
    });
  } catch(error) {
    console.error('Admin domain catalogue verification failed',error);
    return NextResponse.json({error:'Unable to save the verified supplier prices. The extension has not been confirmed for checkout.'},{status:500});
  }
}

export async function PATCH(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error:'Admin only.' },{status:403});
  const parsed=updateSchema.safeParse(await request.json().catch(()=>null));
  if(!parsed.success) return NextResponse.json({error:'Enter a valid operation, term, supplier cost and markup.'},{status:400});
  try{
    const admin=createAdminSupabaseClient();
    const {data:product,error:lookupError}=await admin.from('billing_products')
      .select('id,slug,metadata').eq('id',parsed.data.productId).eq('product_type','domain').maybeSingle();
    if(lookupError) throw lookupError;
    if(!product) return NextResponse.json({error:'Domain product not found.'},{status:404});
    const cost=parsed.data.supplierCost;
    if(cost<=0) return NextResponse.json({error:'A supplier cost above zero is required.'},{status:400});
    const {data:existingPrice,error:existingPriceError}=await admin.from('billing_domain_operation_prices')
      .select('supplier_cost,quote_status,verified_at')
      .eq('product_id',product.id).eq('operation',parsed.data.operation)
      .eq('term_years',parsed.data.termYears).eq('active',true).maybeSingle();
    if(existingPriceError) throw existingPriceError;
    const keepLiveVerification = existingPrice?.quote_status === 'live_verified'
      && Number(existingPrice.supplier_cost) === cost && Boolean(existingPrice.verified_at);
    const quoteStatus = keepLiveVerification ? 'live_verified' : 'admin_entered';
    const verifiedAt = keepLiveVerification ? existingPrice!.verified_at : null;
    const price=retailPrice(cost,parsed.data.markupPct);
    const {data:priceId,error:saveError}=await admin.rpc('admin_upsert_domain_operation_price',{
      p_product_id:product.id,p_operation:parsed.data.operation,p_term_years:parsed.data.termYears,
      p_supplier_cost:cost,p_markup_pct:parsed.data.markupPct,p_retail_price:price,
      p_quote_status:quoteStatus,p_verified_at:verifiedAt,
    });
    if(saveError) throw saveError;
    return NextResponse.json({success:true,priceId,productId:product.id,operation:parsed.data.operation,termYears:parsed.data.termYears,supplierCost:cost,markupPct:parsed.data.markupPct,retailPrice:price,quoteStatus, note:keepLiveVerification?'Existing supplier verification was preserved because only the markup changed.':'Manually entered supplier costs are not eligible for online checkout until verified with a real supplier quote.'});
  }catch(error){
    console.error('Admin domain operation pricing update failed',error);
    return NextResponse.json({error:'Unable to save domain operation pricing.'},{status:500});
  }
}
