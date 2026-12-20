const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const js=fs.readFileSync(require('path').join(__dirname,'../empresas.js'),'utf8');
const fn=n=>js.split('\n').find(l=>l.startsWith('async function '+n+'('));
const messages=[],urls=[],buttons=[{disabled:false}];let response={data:{available:false}},calls=0;
const sandbox={URL,document:{querySelectorAll:()=>buttons},location:{assign:u=>urls.push(u)},notice:(m,e)=>messages.push({m,e}),plans:()=>{},access:{role:'owner'},current:'plans',billingCheck:null,billingAvailable:null,billingBusy:false,db:{functions:{invoke:async()=>{calls++;return response}}}};
vm.createContext(sandbox);
vm.runInContext(fn('checkBilling')+'\n'+fn('billing'),sandbox);
(async()=>{
 await sandbox.checkBilling();assert.equal(sandbox.billingAvailable,false);
 const before=calls;await sandbox.billing('checkout','basic');assert.equal(calls,before);assert.equal(urls.length,0);
 response={data:{available:true}};await sandbox.checkBilling();assert.equal(sandbox.billingAvailable,true);
 response={error:{context:{json:async()=>({code:'checkout_open'})}}};await sandbox.billing('checkout','basic');assert.match(messages.at(-1).m,/checkout em aberto/);
 response={data:{url:'http://bad.example'}};await sandbox.billing('checkout','basic');assert.equal(urls.length,0);
 response={data:{url:'https://checkout.stripe.com/c/pay/example'}};await sandbox.billing('checkout','basic');assert.equal(urls.length,1);
 assert.equal(buttons[0].disabled,false);
 console.log('PASS: unavailable billing, duplicate checkout error, trusted checkout URL and UI state');
})().catch(e=>{console.error(e);process.exit(1)});
