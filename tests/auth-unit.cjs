const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync(require('path').join(__dirname,'../auth.js'),'utf8');
const element=()=>({value:'',style:{},hidden:false,disabled:false,textContent:'',listeners:{},addEventListener(a,b){this.listeners[a]=b}});
async function boot(recovery=false){
  const nodes={},form=element(),calls=[];
  form.elements=Object.fromEntries(['email','password','fullName','confirmPassword'].map(n=>[n,element()]));
  form.reportValidity=()=>true;
  nodes['#authForm']=form;
  const get=k=>nodes[k]||(nodes[k]=element());
  let nav=null;
  const auth={
    onAuthStateChange(fn){if(recovery)Promise.resolve().then(()=>fn('PASSWORD_RECOVERY',{user:{id:'mock'}}))},
    getSession:async()=>({data:{session:recovery?{user:{id:'mock'}}:null}}),
    signUp:async(o)=>{calls.push(['signup',o.email]);return {data:{session:null}}},
    signInWithPassword:async()=>({error:{code:'invalid_credentials'}}),
    resetPasswordForEmail:async(e,o)=>{calls.push(['forgot',e,o.redirectTo]);return {}},
    resend:async(o)=>{calls.push(['resend',o.email]);return {}},
    updateUser:async(o)=>{calls.push(['update',!!o.password]);return {}}
  };
  const href='https://test.invalid/conta.html?next=empresas'+(recovery?'#type=recovery':'');
  const location={href,search:'?next=empresas',hash:recovery?'#type=recovery':'',assign(v){nav=v}};
  vm.runInNewContext(source,{document:{querySelector:get},window:{GLOBALTOOLS_CONFIG:{supabaseUrl:'x',supabaseAnonKey:'y'},supabase:{createClient:()=>({auth})},location},URL,URLSearchParams});
  await Promise.resolve();await Promise.resolve();
  const click=id=>get(id).listeners.click(),submit=()=>form.listeners.submit({preventDefault(){}});
  return {get,form,calls,click,submit,nav:()=>nav};
}
(async()=>{
  const t=await boot();t.click('#toggleMode');
  Object.assign(t.form.elements.email,{value:'mock@example.invalid'});
  Object.assign(t.form.elements.password,{value:'test-password'});
  Object.assign(t.form.elements.fullName,{value:'Test'});
  await t.submit();
  assert.match(t.get('#authMessage').textContent,/Se for um novo cadastro/);
  assert.equal(t.get('#authTitle').textContent,'Acesse sua conta');
  assert.equal(t.form.elements.password.value,'');
  t.click('#forgotPassword');assert.equal(t.form.elements.password.disabled,true);await t.submit();
  assert.equal(t.calls.at(-1)[0],'forgot');assert.match(t.get('#authMessage').textContent,/Se houver uma conta/);
  t.click('#resendConfirmation');await t.submit();assert.equal(t.calls.at(-1)[0],'resend');
  t.click('#toggleMode');await t.submit();assert.match(t.get('#authMessage').textContent,/E-mail ou senha incorretos/);
  const r=await boot(true);assert.equal(r.get('#authTitle').textContent,'Defina sua nova senha');assert.equal(r.get('#authSubmit').disabled,false);
  r.form.elements.password.value='new-password';r.form.elements.confirmPassword.value='wrong';await r.submit();assert.match(r.get('#authMessage').textContent,/senhas precisam ser iguais/);
  r.form.elements.confirmPassword.value='new-password';await r.submit();assert.equal(r.calls.at(-1)[0],'update');assert.match(r.nav(),/empresas.html$/);
  console.log('PASS auth flows using mock client and DOM');
})().catch(e=>{console.error(e);process.exit(1)});
