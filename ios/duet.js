(() => {
  const byId=id=>document.getElementById(id);
  let client=null,hosting='checking',privatePrompt='',lastCardId=null,inviteToken='',clockOffset=0,clockTick=null,connection='connecting';
  let accessError='',checkingAccess=false;
  let checkoutEnabled=false,checkoutReference='',checkoutOpened=false,checkingPayment=false;
  let completed=new Set(ld('kama_duet_completed',[]));
  const active=()=>mode==='duet'&&!!client?.room;
  function errorMessage(error){return error?.message||'Could not connect to Duet. Try again.'}
  function status(message){byId('duetStatus').textContent=message}
  function name(){return byId('duetName').value.trim()}
  function invitation(code){
    if(window.kamaNative)return code;
    const url=new URL('game.html',location.href);url.search='';url.hash='duet='+code;return url.href;
  }
  function extractCode(value){
    const input=value.trim();if(/^[a-f0-9]{32}$/i.test(input))return input.toLowerCase();
    try{const code=new URLSearchParams(new URL(input).hash.slice(1)).get('duet');if(/^[a-f0-9]{32}$/i.test(code||''))return code.toLowerCase()}catch{}
    throw new Error('Paste the invitation link or its full code.');
  }
  async function api(body){
    const {data,error}=await window.kamaSupabase.functions.invoke('duet',{body});
    if(error){let message=error.message;try{message=(await error.context.clone().json()).error||message}catch{}const failure=new Error(message||'Could not connect to Duet.');failure.status=error.context?.status||0;throw failure}
    if(data?.error)throw new Error(data.error);return data;
  }
  function accessErrorMessage(error){
    const code=error?.status;
    if(code===401)return 'Duet could not verify your session (401). Sign out and sign in again.';
    if(code===403)return 'The Duet server denied the access check (403).';
    if(code===404)return 'The Duet server function could not be found (404).';
    if(code>=500)return 'The Duet server could not check hosting access ('+code+').';
    if(code===0)return 'Kama could not reach the Duet server. Check your connection and retry.';
    return 'Kama could not check Duet hosting access. Try again.';
  }
  function sharedRound(card){
    if(!card)return null;
    const evening=/^Evening ([1-7])(?: · (.+))?$/.exec(card.k);
    if(evening)return {game:'evening',step:Number(evening[1])-1,card:{...card,k:evening[2]||''}};
    const mystery=/^Mystery(?: · (.+))?$/.exec(card.k);
    if(mystery)return {game:'mystery',card:{...card,k:mystery[1]||'',wild:true}};
    if(card.k==='Dice'){
      const faces=card.t.split(' · ');
      return {game:'dice',card,faces:faces.length===3?faces:null};
    }
    return {game:card.k==='Truth'?'truth':card.k==='Desire'?'desire':'cards',card};
  }
  function drawLabel(){
    const game=byId('duetKind').value;
    const round=sharedRound(client?.room?.card);
    const step=round?.game==='evening'?round.step:-1;
    byId('duetDrawLabel').textContent=game==='dice'?'Roll shared dice':game==='evening'?
      (step<0?'Begin the evening':step===ST.length-1?'Begin again':'Next evening card'):
      game==='mystery'?'Draw a mystery card':'Draw a shared card';
  }
  function updateConnection(){
    if(!client?.room)return;
    const r=client.room,host=r.host_id===accountUser.id;
    byId('duetConnection').textContent=connection==='live'?'Live':connection==='connecting'?'Connecting…':'Reconnecting…';
    const seen=host?r.guest_seen_at:r.host_seen_at;
    byId('duetPresence').textContent=!r.guest_id?'Waiting for your partner.':Date.now()+clockOffset-Date.parse(seen||0)<45000?'Your partner is here.':'Your partner may be away. Their place is saved.';
  }
  function renderClock(){
    if(!active()||!client.room.card)return;
    const r=client.room;const seconds=r.timer_ends_at?Math.max(0,Math.ceil((Date.parse(r.timer_ends_at)-Date.now()-clockOffset)/1000)):r.remaining_seconds;
    byId('timer').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
    byId('start').textContent=r.timer_ends_at&&seconds>0?'Pause together':seconds===0?'Restart together':'Start together';
    updateConnection();
  }
  function render(room,offset=clockOffset){
    clockOffset=offset;const inDuet=mode==='duet';
    if(!inDuet){clearInterval(clockTick);clockTick=null;return}
    if(room&&room.card&&!clockTick)clockTick=setInterval(renderClock,500);
    if(!room){clearInterval(clockTick);clockTick=null;}
    byId('duetLobby').classList.toggle('hidden',!!room);byId('duetRoom').classList.toggle('hidden',!room);
    byId('duetOffer').classList.toggle('hidden',!!room||hosting!=='membership');
    byId('duetCreate').classList.toggle('hidden',hosting!=='trial'&&hosting!=='member');
    byId('duetRetryAccess').classList.toggle('hidden',hosting!=='unavailable');
    byId('duetBuy').disabled=!checkoutEnabled;
    byId('duetBuy').textContent=checkoutEnabled?'Buy one month':'Payments coming soon';
    byId('duetCheckPayment').classList.toggle('hidden',!checkoutEnabled);
    byId('duetPaymentNote').textContent=checkoutEnabled?'One payment for one month of hosting.':'Checkout is unavailable.';
    byId('duetDraw').disabled=!room?.guest_id;
    drawLabel();
    byId('actionDock').classList.toggle('hidden',!room);
    if(!room){
      byId('roundLabel').textContent='Play from anywhere';lastCardId=null;byId('card').classList.add('hidden');document.documentElement.dataset.playing='false';
      status({
        checking:'Checking Duet access…',
        trial:'Duet is free during the Kama 2.0 test. Start a private room or join your partner.',
        member:'Your membership is active. Start a room or join your partner.',
        membership:'One membership lets you host. An invited partner joins for free.',
        unavailable:accessError
      }[hosting]);
      return;
    }
    const host=room.host_id===accountUser.id;
    byId('duetPair').textContent=room.host_name+' + '+(room.guest_name||'your partner');
    byId('duetInvitation').classList.toggle('hidden',!host||!!room.guest_id);
    byId('duetInviteLink').value=inviteToken?invitation(inviteToken):'Use Copy for a fresh invitation';
    byId('duetInviteHelp').textContent=window.kamaNative?'Your partner can paste this code in Duet on their phone.':'Share this link with one partner. Both of you need to sign in.';
    status(room.guest_id?'Your room is private. Draw a card when you’re ready.':'Your room is ready. Invite your partner.');updateConnection();
    if(!room.card){byId('card').classList.add('hidden');byId('duetNextStep').textContent=room.guest_id?'Next: choose Truth or Desire, then draw your first shared card.':'Next: copy the invitation and send it to your partner. Wait for them to join.';byId('duetAnswers').classList.add('hidden');return}
    const round=sharedRound(room.card);
    const allowed=round.game==='dice'?diceBoundariesAllowRoll():ok(round.card);
    const both=allowed&&room.host_ready&&room.guest_ready;
    byId('duetNextStep').textContent=!both?'Next: each player taps “I’m ready” on the card.':room.outcome?'Round complete. Read each other’s answers, then draw the next card.':'Next: type an answer and tap Send answer. Your partner will see it here.';
    byId('gateHeat').textContent=round.game==='evening'?eveningStageLabel(round.step,round.card):
      ['Date night','Warm-up','Heat','Fire'][room.card.l];
    if(lastCardId!==room.card_id){
      byId('duetAnswerInput').value='';lastCardId=room.card_id;
      if(round.game!=='evening'||round.step!==ST.length-1){level=room.card.l;renderMood()}
      privatePrompt='';byId('duetPrivateText').textContent='Only you can see it until you reveal it.';
      const auto=byId('auto').checked;byId('auto').checked=false;
      try{show({...round.card})}finally{byId('auto').checked=auto}
      clearInterval(tid);tid=null;
      byId('duetKind').value=round.game;
      drawLabel();
    }
    byId('duetDice').classList.toggle('hidden',!round.faces);
    byId('text').classList.toggle('hidden',!!round.faces);
    byId('cardClock').classList.toggle('hidden',!!round.faces&&!diceSeconds(round.faces[2]));
    if(round.faces){
      ['duetDieAction','duetDiePlace','duetDieTime'].forEach((id,i)=>{byId(id).textContent=round.faces[i]});
    }
    leader=room.leader_index;turn();
    byId('truthAnswer').classList.add('hidden');
    byId('duetAnswers').classList.remove('hidden');
    const own=host?room.host_answer:room.guest_answer, peer=host?room.guest_answer:room.host_answer;
    byId('duetOwnAnswer').textContent=own||'You have not sent an answer yet.';
    byId('duetPartnerAnswer').textContent=peer||'Your partner has not sent an answer yet.';
    byId('duetPartnerLabel').textContent=(host?room.guest_name:room.host_name)||'Partner';
    byId('duetSendAnswer').disabled=!both||!!room.outcome||!byId('duetAnswerInput').value.trim();
    byId('duetAnswerInput').disabled=!both||!!room.outcome;
    byId('done').textContent='Finish round for both';
    byId('roundLabel').textContent=round.game==='evening'?'Stage '+(round.step+1)+' of '+ST.length+' · '+eveningStageLabel(round.step,round.card):
      'Shared round '+String(room.round).padStart(2,'0');
    byId('card').classList.toggle('locked',!both);
    renderGateButtons([room.host_name,room.guest_name||'Partner']);
    const ready=[room.host_ready,room.guest_ready],mine=host?0:1;
    [0,1].forEach(i=>{const b=byId('g'+(i+1));b.disabled=i!==mine||ready[i]||!allowed;b.textContent=i===mine?(ready[i]?'You’re ready':'I’m ready'):(ready[i]?'Partner is ready':'Waiting for partner')});
    byId('gnote').textContent=allowed?'A yes from both of you before this round begins.':'This round is outside your theme boundaries. Skip it or choose another game.';
    byId('start').disabled=!both;byId('done').disabled=!both||room.outcome==='completed';
    byId('photo').classList.add('hidden');byId('failed').classList.add('hidden');
    byId('duetPrivateDraw').disabled=!room.card_id;byId('duetReveal').disabled=!privatePrompt||!both;
    const revealed=host?room.guest_reveal:room.host_reveal;
    byId('duetPeerReveal').classList.toggle('hidden',!revealed);byId('duetPeerReveal').textContent=revealed?'Your partner reveals: '+revealed:'';
    if(room.outcome==='completed'){
      if(!completed.has(room.card_id)){outcome('completed');completed.add(room.card_id);completed=new Set([...completed].slice(-100));sv('kama_duet_completed',[...completed])}
      byId('outcomeStatus').textContent=round.game==='evening'&&round.step===ST.length-1?
        'Your evening is complete.':'Completed together. Ready for another?';
    }
    if(!both&&document.activeElement===byId('name')){const heading=byId('gate').querySelector('h2');heading.tabIndex=-1;heading.focus({preventScroll:true})}
    renderClock();
  }
  async function run(button,operation){
    if(button?.disabled)return;const restore=button?.disabled;
    if(button)button.disabled=true;
    let failure;
    try{return await operation()}catch(error){failure=error;showToast(errorMessage(error))}
    finally{
      if(button)button.disabled=!!restore;
      render(client?.room);
      if(failure&&(client?.room||!['checking','unavailable'].includes(hosting)))status(errorMessage(failure));
    }
  }
  const originalMode=setMode;
  setMode=function(next){
    originalMode(next);document.documentElement.dataset.mode=next;
    byId('m-duet-actions').classList.toggle('hidden',next!=='duet');
    if(next==='duet'){byId('emptyState').classList.add('hidden');lastCardId=null;render(client?.room)}
    else{byId('duetAnswers').classList.add('hidden');byId('done').textContent='Complete';byId('actionDock').classList.remove('hidden');clearInterval(clockTick);clockTick=null;byId('photo').classList.remove('hidden');byId('failed').classList.remove('hidden');byId('start').disabled=false;byId('done').disabled=false}
  };
  const originalReady=gtap;
  gtap=function(i){if(!active())return originalReady(i);run(byId('g'+(i+1)),()=>client.command('ready'))};
  for(const [id,action] of [['start',null],['done','complete'],['swap','swap']]){
    const original=byId(id).onclick;
    byId(id).onclick=()=>{if(!active())return original();run(byId(id),()=>client.command(action||(client.room.timer_ends_at&&Date.parse(client.room.timer_ends_at)>Date.now()+clockOffset?'timer_pause':'timer_start')))};
  }
  async function draw(){
    if(!client?.room?.guest_id)throw new Error('Wait for your partner to join.');
    const game=byId('duetKind').value;
    const previous=client.room.card;
    const options={avoid:previous?.t};
    let card;
    if(game==='dice'){
      if(!diceBoundariesAllowRoll())throw new Error('Choose a card game when using theme boundaries. Dice results are not theme-filtered.');
      const faces=diceFaces(pool(PARTS),pool(ACTS),level===3?pick(FIRE_PAIRS):null);
      card={l:level,k:'Dice',n:'Shared dice roll',t:faces.join(' · '),s:diceSeconds(faces[2])||3600};
    }else if(game==='truth'||game==='desire'){
      const title=game==='truth'?'Truth':'Desire';
      const prompt=promptPicker.take((TD[game][level]||TD[game][1]).filter(t=>ok({n:title,t})),options);
      if(prompt)card={l:level,k:title,n:title,t:prompt,s:game==='truth'?60:120};
    }else{
      // Personal deck cards and answers stay on their device.
      const deck=CARDS.filter(c=>c.k!=='Ours'&&!custom.includes(c));
      if(game==='evening'){
        const round=sharedRound(previous);
        const step=round?.game==='evening'?(round.step+1)%ST.length:0;
        const selected=promptPicker.take(eveningPool(step,deck),options);
        if(selected)card={...selected,k:'Evening '+(step+1)+(selected.k?' · '+selected.k:'')};
      }else{
        const pool=game==='mystery'?mysteryPool(deck):deck.filter(c=>c.k!=='Wind-down'&&ok(c)&&c.l===level);
        const selected=promptPicker.take(pool,options);
        if(selected)card=game==='mystery'?{...selected,k:'Mystery'+(selected.k?' · '+selected.k:'')}:selected;
      }
    }
    if(!card)throw new Error('No shared prompts match this game and your theme settings.');
    return client.command('draw',{card});
  }
  const originalSkip=byId('skip').onclick;byId('skip').onclick=()=>active()?run(byId('skip'),draw):originalSkip();
  byId('duetDraw').onclick=()=>run(byId('duetDraw'),draw);
  byId('duetKind').onchange=drawLabel;
  byId('duetCreate').onclick=()=>run(byId('duetCreate'),async()=>{if(!name())throw new Error('Enter your name first.');const r=await client.create(name());if(!r)return;inviteToken=r.invite_token;render(client.room)});
  byId('duetJoin').onclick=()=>run(byId('duetJoin'),async()=>{if(!name())throw new Error('Enter your name first.');await client.join(extractCode(byId('duetCode').value),name());sessionStorage.removeItem('kama_duet_invite')});
  byId('duetCode').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();byId('duetJoin').click()}});
  byId('duetCopy').onclick=()=>run(byId('duetCopy'),async()=>{
    if(!inviteToken){const reply=await client.command('invite');inviteToken=reply.invite_token}
    const value=invitation(inviteToken);byId('duetInviteLink').value=value;
    try{await navigator.clipboard.writeText(value);showToast('Invitation copied.')}catch{byId('duetInviteLink').select();showToast('Copy the selected invitation.')}
  });
  byId('duetLeave').onclick=()=>run(byId('duetLeave'),async()=>{await client.command('leave');privatePrompt='';inviteToken='';lastCardId=null;render(null)});
  byId('duetReconnect').onclick=()=>run(byId('duetReconnect'),()=>client.refresh());
  byId('duetRetryAccess').onclick=()=>checkLobby();
  byId('duetBuy').onclick=()=>run(byId('duetBuy'),async()=>{
    const quote=await api({action:'checkout_quote'});
    if(quote.currency!=='GHS'||!Number.isSafeInteger(quote.amount_minor)||quote.amount_minor<=0||
        !/^kama-[0-9a-f]{32}$/.test(quote.reference||''))throw new Error('Could not prepare a valid payment quote.');
    checkoutReference=quote.reference;
    const total=new Intl.NumberFormat('en-GH',{style:'currency',currency:'GHS'}).format(quote.amount_minor/100);
    byId('duetCheckoutTotal').textContent=total+' total';
    byId('duetCheckoutError').textContent='';
    byId('duetCheckoutDialog').showModal();
  });
  byId('duetConfirmPay').onclick=async()=>{
    const button=byId('duetConfirmPay'),message=byId('duetCheckoutError');
    if(button.disabled)return;
    button.disabled=true;
    message.textContent='';
    try{
      const payment=await api({action:'checkout',reference:checkoutReference});
      const url=new URL(payment.checkout_url);
      if(url.origin!=='https://checkout.paystack.com'||url.username||url.password)throw new Error('Invalid Paystack checkout link.');
      if(!byId('duetCheckoutDialog').open)return;
      byId('duetCheckoutDialog').close();
      checkoutOpened=true;
      window.location.assign(url.href);
    }catch(error){message.textContent=errorMessage(error)}
    finally{button.disabled=false}
  };
  byId('duetCheckPayment').onclick=()=>checkPayment();
  byId('duetPrivateDraw').onclick=()=>{
    if(!active()||!client.room.card_id)return;
    const kind=randomInt(2)?'truth':'desire';privatePrompt=promptPicker.take(TD[kind][level]||TD[kind][1],{avoid:privatePrompt})||'';
    byId('duetPrivateText').textContent=privatePrompt;byId('duetReveal').disabled=!(client.room.host_ready&&client.room.guest_ready);
  };
  byId('duetAnswerInput').addEventListener('input',()=>{byId('duetSendAnswer').disabled=!active()||!client.room.host_ready||!client.room.guest_ready||!(sharedRound(client.room.card)?.game==='dice'?diceBoundariesAllowRoll():ok(sharedRound(client.room.card)?.card))||!!client.room.outcome||!byId('duetAnswerInput').value.trim()});
  byId('duetSendAnswer').onclick=()=>run(byId('duetSendAnswer'),async()=>{
    const input=byId('duetAnswerInput'),draft=input.value,card=client.room.card_id;
    await client.command('answer',{text:draft});
    if(client.room?.card_id===card&&input.value===draft)input.value='';
    showToast('Answer shared with your partner.');
  });
  byId('duetReveal').onclick=()=>run(byId('duetReveal'),()=>client.command('reveal',{text:privatePrompt}));
  async function checkLobby(){
    if(!client||checkingAccess)return;
    checkingAccess=true;
    hosting='checking';
    render(client.room);
    try{
      const access=await api({action:'membership'});
      const canHost=access?.can_host??access?.premium;
      if(typeof canHost!=='boolean')throw new Error('Invalid Duet access response.');
      checkoutEnabled=access.offer?.checkout_enabled===true;
      try{if(!client.room)await client.resume()}catch{
        if(mode==='duet')showToast('Could not reopen a previous Duet room.');
      }
      hosting=canHost?(access.free_trial===true?'trial':'member'):'membership';
    }catch(error){
      hosting='unavailable';
      checkoutEnabled=false;
      accessError=accessErrorMessage(error);
    }finally{
      checkingAccess=false;
      render(client.room);
    }
  }
  async function checkPayment(reference){
    if(checkingPayment)return;
    checkingPayment=true;
    const button=byId('duetCheckPayment');
    button.disabled=true;
    try{
      const reply=await api({action:'checkout_status',reference});
      await checkLobby();
      if(reply.payment_status==='paid')showToast('Payment confirmed. Your Duet access is ready.');
      else status('No confirmed payment yet. If you just paid, check again shortly.');
    }catch(error){status(errorMessage(error))}
    finally{checkingPayment=false;button.disabled=false}
  }
  async function initialize(){
    if(client||!accountUser)return;
    client=new window.KamaDuetClient.DuetClient({
      userId:accountUser.id,api,onState:render,onError:error=>status(errorMessage(error)),canPoll:()=>!document.hidden,
      onConnection:state=>{connection=state;updateConnection()},
      subscribe:(id,onChange,onConnection)=>{
        const channel=window.kamaSupabase.channel('duet-room-'+id).on('postgres_changes',{event:'UPDATE',schema:'public',table:'duet_rooms',filter:'id=eq.'+id},payload=>onChange(payload.new)).subscribe(state=>onConnection(state==='SUBSCRIBED'?'live':'reconnecting'));
        return ()=>window.kamaSupabase.removeChannel(channel).catch(()=>{});
      }
    });
    await checkLobby();
    const paymentReturn=new URLSearchParams(location.search);
    if(paymentReturn.get('duet_checkout')==='return'){
      const reference=paymentReturn.get('reference')||paymentReturn.get('trxref');
      history.replaceState(null,'',location.pathname+location.hash);
      setMode('duet');
      await checkPayment(reference||undefined);
    }
    try{const invite=sessionStorage.getItem('kama_duet_invite');if(invite){byId('duetCode').value=invite;setMode('duet')}}catch{}
  }
  window.kamaDuet={pause:()=>{if(client?.room?.timer_ends_at)client.command('timer_pause').catch(error=>showToast(errorMessage(error)))},getNames:()=>client?.room?[client.room.host_name,client.room.guest_name||'Partner']:null,get active(){return active()},get room(){return client?.room}};
  document.addEventListener('kama:auth-ready',initialize,{once:true});if(accountUser)initialize();
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)return;
    if(checkoutOpened){checkoutOpened=false;checkPayment(checkoutReference)}
    else client?.refresh();
  });
  window.addEventListener('pagehide',()=>{clearInterval(clockTick);clockTick=null;client?.stop()});
  window.addEventListener('pageshow',event=>{if(event.persisted&&client){client.resume().catch(error=>status(errorMessage(error)))}});
})();

