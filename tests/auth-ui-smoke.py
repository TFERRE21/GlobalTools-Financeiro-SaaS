"""Exercise auth flows against a mock service without sending email or using real credentials."""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
os.chdir(Path(__file__).resolve().parents[1])
h=ThreadingHTTPServer(('127.0.0.1',0),SimpleHTTPRequestHandler)
Thread(target=h.serve_forever,daemon=True).start()
mock="""window.calls=[]; window.supabase={createClient:()=>({auth:{
onAuthStateChange(fn){if(location.hash.includes('type=recovery'))setTimeout(()=>fn('PASSWORD_RECOVERY',{user:{id:'mock'}}),0)},
getSession:async()=>({data:{session:location.hash.includes('type=recovery')?{user:{id:'mock'}}:null},error:null}),
signUp:async(o)=>{calls.push(['signup',o.email]);return {data:{session:null},error:null}},
signInWithPassword:async()=>({data:{},error:{code:'invalid_credentials'}}),
resetPasswordForEmail:async(e,o)=>{calls.push(['forgot',e,o.redirectTo]);return {error:null}},
resend:async(o)=>{calls.push(['resend',o.email]);return {error:null}},
updateUser:async(o)=>{calls.push(['update',Boolean(o.password)]);return {error:null}}
}})}"""
url=f'http://127.0.0.1:{h.server_port}/conta.html?next=empresas'
with sync_playwright() as p:
 b=p.chromium.launch(**({'executable_path':os.environ['CHROMIUM_PATH']} if os.environ.get('CHROMIUM_PATH') else {}),args=['--no-sandbox'])
 page=b.new_page(viewport={'width':390,'height':844})
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',lambda r:r.fulfill(status=200,content_type='text/javascript',body=mock))
 page.goto(url)
 page.locator('#toggleMode').click()
 page.locator('[name=email]').fill('test@example.invalid')
 page.locator('[name=password]').fill('test-password')
 page.locator('[name=fullName]').fill('Test user')
 page.locator('#authSubmit').click()
 page.get_by_text('Se for um novo cadastro',exact=False).wait_for()
 assert page.locator('#authTitle').inner_text()=='Acesse sua conta'
 assert page.locator('[name=password]').input_value()==''
 page.locator('#forgotPassword').click()
 assert page.locator('[name=password]').is_disabled()
 page.locator('#authSubmit').click()
 page.get_by_text('Se houver uma conta com este e-mail',exact=False).wait_for()
 assert page.evaluate('calls.at(-1)[0]')=='forgot'
 page.locator('#resendConfirmation').click()
 page.locator('#authSubmit').click()
 page.get_by_text('Se houver uma confirmação pendente',exact=False).wait_for()
 assert page.evaluate('calls.at(-1)[0]')=='resend'
 page.locator('#toggleMode').click()
 page.locator('[name=password]').fill('wrong123')
 page.locator('#authSubmit').click()
 page.get_by_text('E-mail ou senha incorretos',exact=False).wait_for()
 page.goto(url+'#type=recovery&access_token=mock')
 page.get_by_text('Defina sua nova senha',exact=True).wait_for()
 assert page.locator('#authSubmit').is_enabled()
 page.locator('[name=password]').fill('new-password')
 page.locator('[name=confirmPassword]').fill('wrong-password')
 page.locator('#authSubmit').click()
 page.get_by_text('As senhas precisam ser iguais',exact=False).wait_for()
 page.locator('[name=confirmPassword]').fill('new-password')
 page.route('**/empresas.html', lambda r:r.fulfill(status=200,content_type='text/html',body='Panel mock'))
 page.locator('#authSubmit').click()
 page.get_by_text('Panel mock',exact=True).wait_for()
 assert not errors,errors
 b.close()
h.shutdown()
print('PASS: duplicate-safe signup, login error, recovery request, confirmation resend, password change.')
