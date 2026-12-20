"""Browser smoke against a mock Supabase client; no customer data or payment requests."""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from pathlib import Path
import os
from playwright.sync_api import sync_playwright
os.chdir(Path(__file__).resolve().parents[1])
httpd=ThreadingHTTPServer(('127.0.0.1',0),SimpleHTTPRequestHandler)
Thread(target=httpd.serve_forever,daemon=True).start()
mock=r"""
(()=>{const co='11111111-1111-1111-1111-111111111111',u={id:'u',email:'teste@example.invalid',user_metadata:{full_name:'Conta teste'}},data=[
{id:'one',company_id:co,kind:'document',title:'Alvará de teste',category:'Alvará',contact:'Gestor',status:'active',due_date:'2026-12-15',amount_cents:0,quantity:0,minimum:0,notes:'',created_at:'2026-12-01'},
{id:'two',company_id:co,kind:'inventory',title:'Material de teste',category:'Peças',contact:'Estoque',status:'active',due_date:null,amount_cents:0,quantity:3,minimum:5,notes:'',created_at:'2026-12-01'}];
function query(table){let op='read',payload,where={},one=false;const q={select(){return q},eq(k,v){where[k]=v;return q},order(){return q},range(){return q},limit(){return q},single(){one=true;return q},maybeSingle(){one=true;return q},insert(v){op='insert';payload=v;return q},update(v){op='update';payload=v;return q},delete(){op='delete';return q},then(ok,fail){let list=table==='companies'?[{id:co,owner_id:u.id,display_name:'Empresa teste'}]:table==='gt_records'?data:[];let filtered=list.filter(x=>Object.keys(where).every(k=>x[k]===where[k]));if(op==='insert'){const x={...payload,id:'x-'+data.length,created_at:'2026-12-20'};data.push(x);filtered=[x]}if(op==='update'){filtered.forEach(x=>Object.assign(x,payload))}if(op==='delete'){filtered.forEach(x=>data.splice(data.indexOf(x),1))}return Promise.resolve({data:one?filtered[0]:filtered,error:null}).then(ok,fail)}};return q}
window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{user:u}},error:null}),onAuthStateChange:()=>{},signOut:async()=>{}},from:query,rpc:async(n)=>({data:n==='gt_access'?{plan:'free',role:'owner',companies:1,members:1,limits:{company:1,team:1,document:10,supplier:5,purchase:5,inventory:20,indicator:5,service:5},counts:Object.fromEntries(['document','supplier','purchase','inventory','service','indicator'].map(k=>[k,data.filter(x=>x.kind===k).length]))}:[],error:null})})}
})();
"""
with sync_playwright() as p:
 browser=p.chromium.launch(**({'executable_path':os.environ['CHROMIUM_PATH']} if os.environ.get('CHROMIUM_PATH') else {}),args=['--no-sandbox'])
 for width,height in [(1280,820),(390,844)]:
  page=browser.new_page(viewport={'width':width,'height':height},service_workers='block')
  errors=[];page.on('pageerror',lambda err:errors.append(str(err)))
  page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',lambda route:route.fulfill(status=200,content_type='text/javascript',body=mock))
  page.goto(f'http://127.0.0.1:{httpd.server_port}/empresas.html')
  page.get_by_text('Vencidos',exact=True).wait_for()
  page.screenshot(path=f'/tmp/gt-overview-{width}.png')
  if width<760: page.locator('#menu').click()
  page.locator('#nav [data-view=document]').click()
  page.get_by_text('Alvará de teste',exact=True).wait_for()
  page.get_by_role('button',name='+ Novo registro').click()
  page.locator('input[name=title]').fill('Certidão teste')
  page.locator('input[name=due_date]').fill('2027-01-31')
  page.locator('#save').click()
  page.get_by_text('Certidão teste',exact=True).wait_for()
  page.locator('#search').fill('Certidão')
  assert page.get_by_text('Alvará de teste',exact=True).count()==0
  page.locator('#planChip').click()
  page.get_by_text('Profissional',exact=True).wait_for()
  page.screenshot(path=f'/tmp/gt-plans-{width}.png')
  assert not errors,errors
  page.close()
 browser.close()
httpd.shutdown()
print('PASS: desktop and mobile overview, document creation, search and plans.')
