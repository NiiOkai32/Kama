const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
function fixture(user='host'){
 const elements=new Map();const el=id=>{if(!elements.has(id))elements.set(id,{value:'',textContent:'',disabled:false,checked:false,classList:{add(){},remove(){},toggle(){}},addEventListener(type,fn){this[type]=fn},querySelector(){return {focus(){}}}});return elements.get(id)};
 let client;const initial={id:'room',card_id:'card',card:{l:0,k:'Truth'},host_id:'host',guest_id:'guest',host_name:'Alex',guest_name:'Sam',host_ready:true,guest_ready:true,revision:1,round:1,remaining_seconds:60};
 class Client{constructor(options){this.options=options;this.room={...initial};this.calls=[];client=this}async resume(){this.options.onState(this.room)}async command(action,payload){this.calls.push({action,...payload});if(action==='answer'){this.room={...this.room,[user==='host'?'host_answer':'guest_answer']:payload.text};this.options.onState(this.room)}return {room:this.room}}refresh(){return this.resume()}}
 const context={document:{getElementById:el,activeElement:null,documentElement:{dataset:{}},addEventListener(){}},window:{KamaDuetClient:{DuetClient:Client},kamaSupabase:{functions:{invoke:async()=>({data:{can_host:true}})}},addEventListener(){}},accountUser:{id:user},mode:'duet',level:0,leader:0,ld:(_k,d)=>d,sv(){},renderMood(){},show(){},turn(){},renderGateButtons(){},gtap(){},setMode(){},showToast(){},outcome(){},clearInterval(){},setInterval(){return 1},URL,URLSearchParams,Date,Set,console,tid:null,sessionStorage:{getItem(){return null},removeItem(){}},location:{href:'https://example.com/game.html'}};
 vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../duet.js'),'utf8'),context);
 return {el,get client(){return client}};
}
test('unsent drafts survive partner updates and only Send shares them',async()=>{
 const f=fixture();await new Promise(setImmediate);f.el('duetAnswerInput').value='My private draft';
 f.client.room.guest_answer='<img src=x onerror=alert(1)>';f.client.options.onState(f.client.room);
 assert.equal(f.el('duetAnswerInput').value,'My private draft');assert.equal(f.client.calls.length,0);
 assert.equal(f.el('duetPartnerAnswer').textContent,'<img src=x onerror=alert(1)>');
 f.el('duetAnswerInput').input();await f.el('duetSendAnswer').onclick();
 assert.deepEqual(f.client.calls[0],{action:'answer',text:'My private draft'});
 assert.equal(f.el('duetOwnAnswer').textContent,'My private draft');assert.equal(f.el('duetAnswerInput').value,'');
});
test('guest sees host answer and a new card clears the previous draft',async()=>{
 const f=fixture('guest');await new Promise(setImmediate);f.client.room.host_answer='From host';f.client.options.onState(f.client.room);
 assert.equal(f.el('duetPartnerAnswer').textContent,'From host');f.el('duetAnswerInput').value='Old draft';
 f.client.room={...f.client.room,card_id:'next',host_answer:null};f.client.options.onState(f.client.room);
 assert.equal(f.el('duetAnswerInput').value,'');assert.match(f.el('duetPartnerAnswer').textContent,/not sent/);
});
