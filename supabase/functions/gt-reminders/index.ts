import {createClient} from "npm:@supabase/supabase-js@2.89.0";
const env=(n:string)=>Deno.env.get(n)||"";
const json=(s:number,b:unknown)=>new Response(JSON.stringify(b),{status:s,headers:{"content-type":"application/json","cache-control":"no-store"}});
Deno.serve(async req=>{
 if(req.method!=="POST")return json(405,{error:"Método inválido"});
 const secret=env("GT_REMINDER_JOB_SECRET");
 if(!secret||req.headers.get("authorization")!=="Bearer "+secret)return json(401,{error:"Não autorizado"});
 if(!env("RESEND_API_KEY")||!env("GT_REMINDER_FROM")||!env("GT_PUBLIC_URL"))return json(503,{error:"Envio não configurado"});
 const db=createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false}});
 const day=new Date().toLocaleDateString("sv-SE",{timeZone:"America/Sao_Paulo"});
 const queue=await db.rpc("gt_reminder_queue",{p_day:day});if(queue.error)return json(500,{error:"Fila não disponível"});
 let sent=0,failed=0;
 for(const x of queue.data.slice(0,200)){
  // No document names, amounts, attachments or personal data in the message.
  const msg=await fetch("https://api.resend.com/emails",{method:"POST",headers:{"Authorization":"Bearer "+env("RESEND_API_KEY"),"content-type":"application/json","Idempotency-Key":"gt-due-"+x.company_id+"-"+day},body:JSON.stringify({from:env("GT_REMINDER_FROM"),to:[x.email],subject:"GlobalTools Empresas — resumo de vencimentos",text:"Você tem "+x.late_count+" prazo(s) vencidos e "+x.due_count+" nos próximos 30 dias. Consulte e revise os prazos no painel: "+env("GT_PUBLIC_URL").replace(/\/$/,"")+"/empresas.html. Para parar o resumo, desative os e-mails na Central de alertas."}),signal:AbortSignal.timeout(10000)}).catch(()=>null);
  if(msg?.ok){const r=await db.from("gt_reminder_delivery").upsert({company_id:x.company_id,sent_day:day},{onConflict:"company_id,sent_day",ignoreDuplicates:true});r.error?failed++:sent++}else failed++;
 }
 return json(200,{sent,failed,remaining:Math.max(0,queue.data.length-200)});
});
