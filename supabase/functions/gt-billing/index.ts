import Stripe from "npm:stripe@23.2.0";
import {createClient} from "npm:@supabase/supabase-js@2.89.0";
const env=(name:string)=>Deno.env.get(name)||"";
const amounts:Record<string,number>={basic:7900,pro:14900,business:29900};
const priceIds:Record<string,string>={basic:env("GT_STRIPE_PRICE_BASIC"),pro:env("GT_STRIPE_PRICE_PRO"),business:env("GT_STRIPE_PRICE_BUSINESS")};
const site=env("GT_PUBLIC_URL").replace(/\/$/,"");
const stripeKey=env("GT_STRIPE_API_KEY");
const mode=env("GT_BILLING_MODE"); // test or live; empty disables new paid checkouts.
const productionProject=env("SUPABASE_URL").includes("pzywcdhmwzkbaotyibti");
const ready=Boolean(!(mode==="test"&&productionProject)&&["test","live"].includes(mode)&&stripeKey&&stripeKey.includes("_"+mode+"_")&&site.startsWith("https://")&&env("GT_STRIPE_WEBHOOK_SECRET")&&Object.values(priceIds).every(Boolean));
const stripe=stripeKey?new Stripe(stripeKey,{apiVersion:"2026-11-18.endive",httpClient:Stripe.createFetchHttpClient()}):null;
const admin=createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
const allowedOrigins=new Set([site.startsWith("https://")?new URL(site).origin:"","https://daymoney.com.br","https://www.daymoney.com.br","https://globaltoolsfinanceirosaas.vps11710.panel.icontainer.work","https://tferre21.github.io"]);
const cors=(req:Request)=>({"Access-Control-Allow-Origin":allowedOrigins.has(req.headers.get("origin")||"")?req.headers.get("origin")!:"null","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Vary":"Origin"});
const response=(req:Request,status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{...cors(req),"content-type":"application/json","cache-control":"no-store"}});
function check<T>(r:{data:T,error:{message:string}|null}):T {if(r.error)throw new Error(r.error.message);return r.data}
const asId=(v:unknown):string=>typeof v==="string"?v:((v as {id?:string}|null)?.id||"");
async function syncSubscription(subId:string,at:number) {
 if(!stripe||!subId)return;
 const sub=await stripe.subscriptions.retrieve(subId);
 const customer=asId(sub.customer);
 const existing=check(await admin.from("gt_entitlements").select("*").eq("stripe_customer_id",customer).maybeSingle());
 if(!existing)return; // Dedicated customer mapping; never use arbitrary client metadata as authorization.
 const items=sub.items.data;
 const item=items[0],plan=Object.keys(priceIds).find(k=>priceIds[k]===item?.price.id);
 if(!plan||items.length!==1||item.quantity!==1||item.price.currency!=="brl"||item.price.unit_amount!==amounts[plan]||item.price.recurring?.interval!=="month"||item.price.recurring?.interval_count!==1) {
  if(existing.stripe_subscription_id===subId)check(await admin.from("gt_entitlements").update({status:"review",updated_at:new Date().toISOString()}).eq("owner_id",existing.owner_id));
  return;
 }
 if(existing.status==="review")return;
 // Ignore old canceled subscription events after a replacement has become active.
 if(existing.stripe_subscription_id&&existing.stripe_subscription_id!==sub.id&&["active","trialing","past_due"].includes(existing.status))return;
 const period=(item as unknown as {current_period_end?:number}).current_period_end;
 const valid=period?new Date(period*1000).toISOString():null;
 // Atomic conditional update protects against delayed lifecycle messages and review holds.
 check(await admin.from("gt_entitlements").update({plan,status:sub.status,valid_until:valid,stripe_subscription_id:sub.id,last_event_at:at,updated_at:new Date().toISOString()}).eq("owner_id",existing.owner_id).neq("status","review").lte("last_event_at",at));
}
async function webhook(req:Request) {
 if(!ready||!stripe)return response(req,503,{error:"Cobrança empresarial não configurada"});
 const signature=req.headers.get("stripe-signature")||"";
 let event:Stripe.Event;
 try{event=await stripe.webhooks.constructEventAsync(await req.text(),signature,env("GT_STRIPE_WEBHOOK_SECRET"),undefined,Stripe.createSubtleCryptoProvider());}
 catch{return response(req,400,{error:"Assinatura inválida"});}
 if(event.livemode!==(mode==="live"))return response(req,400,{error:"Ambiente inválido"});
 const o=event.data.object as unknown as Record<string,any>;
 if(event.type.startsWith("customer.subscription."))await syncSubscription(o.id,event.created);
 else if(["checkout.session.completed","checkout.session.async_payment_succeeded"].includes(event.type)) {
  if(o.mode==="subscription"&&["paid","no_payment_required"].includes(o.payment_status))await syncSubscription(asId(o.subscription),event.created);
 } else if(["invoice.paid","invoice.payment_failed","invoice.payment_action_required"].includes(event.type))await syncSubscription(asId(o.parent?.subscription_details?.subscription||o.subscription),event.created);
 else if(["charge.dispute.created","charge.refunded","radar.early_fraud_warning.created"].includes(event.type)){
  // Enterprise uses a dedicated Stripe customer, so a dispute/refund on it holds access for manual review.
  let customer=asId(o.customer);if(!customer&&o.charge){const charge=await stripe.charges.retrieve(asId(o.charge));customer=asId(charge.customer)}
  if(customer)check(await admin.from("gt_entitlements").update({status:"review",updated_at:new Date().toISOString()}).eq("stripe_customer_id",customer));
 }
 return response(req,200,{received:true});
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{headers:cors(req)});
 if(req.method!=="POST")return response(req,405,{error:"Método não permitido"});
 try{
  if(req.headers.has("stripe-signature"))return await webhook(req);
  const token=req.headers.get("authorization")?.replace(/^Bearer /i,"");
  if(!token)return response(req,401,{error:"Entre em sua conta."});
  const {data,error}=await admin.auth.getUser(token);
  const user=data.user;if(error||!user?.email_confirmed_at)return response(req,401,{error:"Conta confirmada necessária."});
  const body=await req.json(),action=body.action,plan=body.plan;
  if(action==="status")return response(req,200,{available:ready&&Boolean(stripe)});
  if(!ready||!stripe)return response(req,503,{code:"billing_not_ready",error:"Contratação empresarial ainda não habilitada. Nenhum pagamento foi iniciado."});
  const existing=check(await admin.from("gt_entitlements").select("*").eq("owner_id",user.id).maybeSingle());
  if(action==="portal") {
   if(!existing?.stripe_customer_id)return response(req,404,{error:"Não existe assinatura empresarial para esta conta."});
   const portal=await stripe.billingPortal.sessions.create({customer:existing.stripe_customer_id,return_url:site+"/empresas.html?billing=return"});
   return response(req,200,{url:portal.url});
  }
  if(action!=="checkout"||!Object.hasOwn(amounts,plan))return response(req,400,{error:"Plano inválido"});
  if(existing?.status==="review")return response(req,409,{code:"billing_review",error:"Entre em contato com suporte para revisar seu pagamento."});
  const price=await stripe.prices.retrieve(priceIds[plan],{expand:["product"]});
  if(!price.active||price.unit_amount!==amounts[plan]||price.currency!=="brl"||price.recurring?.interval!=="month"||price.recurring.interval_count!==1||!(price.product as Stripe.Product).active)return response(req,503,{code:"price_unavailable",error:"Preço não disponível."});
  let customer=existing?.stripe_customer_id;
  if(!customer){
   const c=await stripe.customers.create({email:user.email,metadata:{app:"globaltools-empresas",owner_id:user.id}},{idempotencyKey:"gt-customer-"+user.id});
   customer=c.id;
   check(await admin.from("gt_entitlements").upsert({owner_id:user.id,plan,stripe_customer_id:customer,status:"incomplete"},{onConflict:"owner_id",ignoreDuplicates:true}));
   const mapped=check(await admin.from("gt_entitlements").select("stripe_customer_id").eq("owner_id",user.id).single());
   if(mapped.stripe_customer_id!==customer)return response(req,409,{error:"Conta em processamento. Tente novamente."});
  }
  const subs=await stripe.subscriptions.list({customer,status:"all",limit:100});
  if(subs.data.some(s=>!["canceled","incomplete_expired"].includes(s.status))){
   const portal=await stripe.billingPortal.sessions.create({customer,return_url:site+"/empresas.html?billing=return"});
   return response(req,200,{url:portal.url});
  }
  const existingCheckout=await stripe.checkout.sessions.list({customer,status:"open",limit:10});
  if(existingCheckout.data.some(s=>s.mode==="subscription"))return response(req,409,{code:"checkout_open",error:"Já existe um checkout em aberto para esta conta. Conclua-o ou aguarde a expiração."});
  const checkout=await stripe.checkout.sessions.create({mode:"subscription",customer,line_items:[{price:price.id,quantity:1}],client_reference_id:user.id,success_url:site+"/empresas.html?billing=success",cancel_url:site+"/empresas.html?billing=cancel",integration_identifier:"globaltools-empresas-gtdocsbr"},{idempotencyKey:"gt-checkout-"+user.id+"-"+plan+"-"+Math.floor(Date.now()/300000)});
  return response(req,200,{url:checkout.url});
 }catch(err){console.error("[gt-billing]",err instanceof Error?err.name:"error");return response(req,500,{error:"Não foi possível concluir a operação de cobrança. Tente mais tarde."})}
});
