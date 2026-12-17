/* Coordinate in pixel delle cinque tavole originali, tutte 1536 × 1024. */
(() => {
  const box=get('mnemos'), num=n=>String(n).padStart(2,'0');
  const tones=['#81500e','#153e89','#484441','#913312','#672e8f'];
  const floors=[
    ['4° piano','Fondamenti del diritto','#ffdb51',0,4,[220,507,802,1078,1336],116,287],
    ['3° piano','Enti locali, personale e diritto penale','#ff94bd',4,10,[214,431,611,797,982,1176,1400],287,486],
    ['2° piano','Tributi e contabilità pubblica','#b3dc54',10,13,[211,590,990,1397],486,677],
    ['Piano terra','Finanza e contratti pubblici','#66c8fc',13,16,[216,620,1165,1420],677,936]
  ];
  const bands=[
    null,
    [272,1264,[174,258,367,459,540,616,696,780]],
    [264,1264,[170,229,285,343,397,452,504,554,604,653,701,748,794,841,895]],
    [221,762,[190,251,307,363,419,475,531,584,633,683,732,792]],
    [283,1253,[179,258,329,406,484,558,631,707,780]]
  ];
  function rect(g,i){
    if(g===0){
      const [,,,start,,x,y,end]=floors.find(f=>i>=f[3]&&i<f[4]);
      // Il centro dell'ingresso al piano terra è un accesso al piano, non alla stanza 15.
      return [i===14?932:x[i-start],y,x[i-start+1],end];
    }
    const [left,right,ys]=bands[g],j=g===3?i%11:i,dx=g===3&&i>=11?553:0;
    return [left+dx,ys[j],right+dx,ys[j+1]];
  }
  let bridge,groups,loading,active,exitView,original,visit=0,secret,sessionKey;
  function releaseImage(){
    if(original)URL.revokeObjectURL(original.url);
    original=null;
  }
  // Il simbolo a fianco del richiamo è lo stesso oggetto visto sulla facciata.
  const accounting=[
    [281,226,94],[568,227,92],[854,232,92],[1136,234,79],
    [261,411,88],[550,431,77],[763,440,72],[966,439,68],[1127,444,67],[1284,446,64],
    [285,601,116],[641,609,94],[1040,616,91],[292,870,122],[997,875,86],[1379,898,63]
  ];
  function symbol(g,i){
    const [,top,,bottom]=rect(g,i);
    const [cx,cy,side]=g===0?accounting[i]:
      [[0,0],[388,(top+bottom)/2,bottom-top-4],[369,(top+bottom)/2,bottom-top-3],
       [i>=11?843:292,(top+bottom)/2,bottom-top-3],[380,(top+bottom)/2,bottom-top-4]][g];
    const frame=node('span','tv-symbol'),image=node('img','');
    image.alt='';image.src=original?.g===g?original.url:thumb(groups[g]);
    Object.assign(image.style,{width:153600/side+'%',left:(.5-cx/side)*100+'%',top:(.5-cy/side)*100+'%'});
    frame.append(image);return frame;
  }
  function node(tag,cls,...contents){
    const n=document.createElement(tag);n.className=cls;n.append(...contents);return n;
  }
  function button(label,fn,cls=''){
    const b=node('button',cls,label);b.type='button';b.onclick=fn;return b;
  }
  const cue=t=>node('span','tv-eyebrow',t);
  const title=t=>node('h1','tv-title',t);
  const thumb=g=>'data:image/webp;base64,'+g.thumb;
  const home=()=>open();
  function endSound(){
    visit++;
    if(playing?.doc.ripassoBreve){
      audio.pause();playing=null;audio.removeAttribute('src');audio.load();
      if(blobUrl){URL.revokeObjectURL(blobUrl);blobUrl=''}
      get('player').hidden=true;
      if('mediaSession' in navigator)navigator.mediaSession.metadata=null;
    }
    document.body.classList.remove('tv-playing');
  }
  function dispose(){
    box.querySelector('.tv-audio')?.clean();
    endSound();
    active=null;
    box.classList.remove('tv');
  }
  function show(back,backLabel,accent,...content){
    dispose();bridge.close();
    if(box.hidden)bridge.start(scrollY);
    document.body.classList.add('in-palazzo');box.classList.add('tv');box.hidden=false;
    box.style.setProperty('--tone',accent);
    exitView=back;active=content[0];
    const nav=node('nav','tv-bar',button('‹  '+backLabel,back,'tv-back'));
    if(backLabel!=='Audio Studio'&&backLabel!=='I cinque palazzi')nav.append(button('I cinque palazzi',home,'tv-home'));
    if(backLabel==='Audio Studio')nav.append(button('Funzioni secondarie',()=>{dispose();bridge.secondary()},'tv-extra'));
    box.replaceChildren(nav,node('div','tv-page',...content));
    const h=box.querySelector('h1');if(h){h.tabIndex=-1;h.focus({preventScroll:true})}
    scrollTo(0,0);
  }
  function close(){dispose();releaseImage();bridge.leave()}
  async function decrypt(response){
    if(!response.ok)throw Error('Mappa non disponibile.');
    const data=new Uint8Array(await response.arrayBuffer());
    if(!cloud)return data;
    const k=localStorage.getItem('audio-studio-private-key:'+cloud.scope);
    if(!k)throw Error('Apri prima la biblioteca con il tuo codice privato.');
    if(k!==sessionKey){
      const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('palazzo-v1:'+k));
      secret=await crypto.subtle.importKey('raw',hash,'AES-GCM',false,['decrypt']);
      sessionKey=k;
    }
    return crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12)},secret,data.slice(12));
  }
  async function fetchRooms(){
    const data=await decrypt(await fetch('./stanze.bin'));
    if(!cloud)return JSON.parse(new TextDecoder().decode(data));
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  }
  async function open(doc,spot){
    if(!groups){
      const status=title('Palazzo della memoria');
      show(close,'Audio Studio',tones[0],status,node('p','','Apro le cinque mappe…'));
      try{
        loading ||= fetchRooms();
        groups=await loading;
        if(!groups?.length)throw Error('Mappe non installate.');
      }catch(e){
        loading=null;groups=null;
        if(active===status)show(close,'Audio Studio',tones[0],status,
          node('p','',e.name==='OperationError'?'Controlla il codice della biblioteca e riapri la mappa.':e.message),
          button('Riprova',home));
        return;
      }
      if(active!==status)return;
    }
    if(doc){
      const g=groups.findIndex(group=>Object.hasOwn(group.index,doc.id));
      if(g>=0){
        const group=groups[g],i=group.index[doc.id];
        if(i!==null)return room(g,i);
        if(spot?.marker){
          const index=group.rooms.findIndex(item=>item.spec.marker===spot.marker);
          if(index>=0)return room(g,index);
        }
        return map(g);
      }
    }
    releaseImage();
    const collection=node('div','tv-collection');
    groups.forEach((g,i)=>{
      const b=button('',()=>map(i),'tv-palace');
      b.style.setProperty('--tone',tones[i]);
      b.setAttribute('aria-label',(i+1)+' '+g.name);
      const img=node('img','');img.alt='';img.src=thumb(g);img.width=576;img.height=384;
      b.append(img,node('span','tv-caption',node('b','',num(i+1)),node('span','',g.name)));
      collection.append(b);
    });
    show(close,'Audio Studio',tones[0],title('Palazzo della memoria'),collection);
  }
  function region(target,coords,label,action,type){
    const [x,y,x2,y2]=coords;
    const area=button('',action,'tv-hit '+type);
    area.title=label;area.setAttribute('aria-label',label);
    Object.assign(area.style,{left:x/15.36+'%',top:y/10.24+'%',width:(x2-x)/15.36+'%',height:(y2-y)/10.24+'%'});
    target.append(area);
  }
  async function photo(g,img,status){
    if(original?.g===g){img.src=original.url;img.dataset.original='true';return}
    try{
      const data=await decrypt(await fetch('./tavola-'+(g+1)+'.bin'));
      const hash=await crypto.subtle.digest('SHA-256',data);
      const hex=[...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('');
      if(hex!==groups[g].sha)throw Error('Immagine diversa');
      if(!img.isConnected)return;
      const url=URL.createObjectURL(new Blob([data],{type:'image/png'}));
      releaseImage();original={g,url};
      img.src=url;img.dataset.original='true';
    }catch{
      status.textContent='Anteprima attiva. Riapri con la rete per vedere tutti i dettagli.';
    }
  }
  function map(g,focusFloor=null,selected=-1){
    const group=groups[g], canvas=node('div','tv-canvas'), img=node('img','tv-original');
    img.src=thumb(group);img.alt='Palazzo '+group.name+' con '+group.rooms.length+' stanze';
    canvas.append(img);
    const viewport=node('div','tv-scroll',canvas), status=node('span','tv-hint','Tocca un piano o una stanza.');
    const zoom=button('Ingrandisci',()=>{
      const large=viewport.classList.toggle('zoom');
      zoom.textContent=large?'Riduci':'Ingrandisci';
      zoom.setAttribute('aria-pressed',String(large));
      viewport.scrollLeft=(canvas.offsetWidth-viewport.clientWidth)/2;
    },'tv-zoom');
    const list=node('div','tv-index');
    function entry(s,i){
      const b=button('',()=>room(g,i),'tv-entry');
      b.append(node('b','',num(i+1)),node('span','',s.title),node('span','tv-arrow','›'));return b;
    }
    group.rooms.forEach((s,i)=>{
      region(canvas,rect(g,i),num(i+1)+' '+s.title,()=>room(g,i),'tv-spot');
      if(selected===i)canvas.lastElementChild.setAttribute('aria-current','location');
      if(g!==0)list.append(entry(s,i));
    });
    if(g===0){
      floors.forEach(([name,topic,color,first,end,,y,y2],n)=>{
        const details=node('details','tv-level');
        details.style.setProperty('--floor',color);
        const summary=node('summary','',node('b','',name),node('span','',topic));
        details.append(summary,...group.rooms.slice(first,end).map((s,i)=>entry(s,i+first)));
        details.open=n===focusFloor;
        list.append(details);
        function jump(){
          details.open=true;summary.focus({preventScroll:true});details.scrollIntoView({block:'start'});
        }
        region(canvas,[47,y,213,y2],name+' · '+topic,jump,'tv-floor');
        if(n===3)region(canvas,[620,y,932,y2],'Stazione · '+topic,jump,'tv-station');
      });
    }
    show(home,'I cinque palazzi',tones[g],title(group.name),node('div','tv-toolbar',status,zoom),viewport,list);
    photo(g,img,status);
  }
  function sound(g,i,s){
    const rate=Math.max(1,Math.ceil(s.seconds/120*100)/100);
    const length=Math.ceil(s.seconds/rate);
    const label=node('span','tv-listen-text','Ascolta');
    const clock=node('span','tv-time',duration(length));
    const indicator=node('span','tv-indicator','▶');
    const b=button('',start,'tv-listen');b.append(indicator,label,clock);
    const error=node('div','tv-audio-error');error.setAttribute('role','status');
    let running=false,owner;
    function update(){
      if(playing?.doc!==owner||!owner)return;
      const t=playbackPosition(),over=audio.ended||t>=s.seconds-.06;
      if(over&&!audio.paused)audio.pause();
      const text=over?'Riascolta':audio.paused?'Riprendi':'Pausa';
      label.textContent=text;b.setAttribute('aria-label',text);
      indicator.textContent=audio.paused?'▶':'Ⅱ';
      clock.textContent=duration(over?length:Math.max(0,Math.ceil((s.seconds-t)/rate)));
      b.style.setProperty('--progress',over?'0%':Math.min(100,t/s.seconds*100)+'%');
    }
    b.setAttribute('aria-label','Ascolta');
    async function start(){
      if(running)return;
      error.textContent='';
      try{
        if(owner&&playing?.doc===owner&&!audio.error){
          if(!audio.paused){audio.pause();return}
          if(audio.ended||playbackPosition()>=s.seconds-.06)seekTo(0);
          audio.playbackRate=rate;
          await audio.play();update();return;
        }
        const src=documents.find(d=>d.id===s.spec.id);
        if(!src)throw Error('La biblioteca si sta aprendo. Riprova tra un momento.');
        if(s.revision!==(s.spec.kind?src.study?.revisione:src.versions.full?.revision))
          throw Error('La registrazione è cambiata. Aggiorna la biblioteca prima di ascoltare.');
        const part=studyTools.resolve(s.spec);
        if(!part)throw Error('Registrazione non disponibile.');
        const {doc,mode,track}=part,version=doc.versions[mode];
        const path=mediaUrl(doc,mode,track);
        const url=doc.studyAudio?.url||cloud?.playback(version)?.url||path;
        const id=++visit;
        owner={id:'tv-'+g+'-'+i,title:s.title,versions:{full:{revision:s.revision,duration:s.seconds,tracks:[]}},
          studyAudio:{path,url},ripassoBreve:{clip:{start:part.start,duration:s.seconds},rate,valid:()=>id===visit}};
        running=true;label.textContent='Apertura…';studyTools.resetVisit();
        document.body.classList.add('tv-playing');
        await play(owner,'full',0);
        if(id===visit){audio.playbackRate=rate;update()}
      }catch(e){
        endSound();label.textContent='Ascolta';b.setAttribute('aria-label','Ascolta');
        error.textContent=online?'Audio non disponibile. Riprova tra un momento. '+e.message:'Per ascoltare senza rete salva prima il materiale in Archiviazione offline.';
      }finally{running=false}
    }
    const abort=new AbortController();
    for(const ev of ['timeupdate','pause','play','ended'])audio.addEventListener(ev,update,{signal:abort.signal});
    audio.addEventListener('loadedmetadata',()=>{
      if(owner && playing?.doc===owner && audio.currentTime<owner.ripassoBreve.clip.start)seekTo(0);
    },{signal:abort.signal});
    const wrapper=node('div','tv-audio',b,error);
    wrapper.clean=()=>abort.abort();
    return wrapper;
  }
  function room(g,i){
    const p=groups[g],s=p.rooms[i],level=g===0?floors.findIndex(x=>i>=x[3]&&i<x[4]):-1;
    const top=cue((level>=0?floors[level][0]+'  ·  ':'')+'Stanza '+num(i+1)+' di '+p.rooms.length);
    if(level>=0){
      top.style.borderLeft='12px solid '+floors[level][2];top.style.paddingLeft='9px';
    }
    const chapters=node('div','tv-chapters');
    s.chapters.forEach(([name,text],n)=>{
      const summary=node('summary','',node('b','',num(n+1)),node('span','',name));
      const body=node('div','tv-paragraphs',...text.split(/\n\s*\n/).map(x=>node('p','',x)));
      const d=node('details','tv-chapter',summary,body);
      d.open=n===0;
      chapters.append(d);
    });
    const tail=node('div','tv-step');
    if(i>0)tail.append(button('‹  Precedente',()=>room(g,i-1)));
    if(i+1<p.rooms.length)tail.append(button('Successiva  ›',()=>room(g,i+1)));
    else tail.append(button('Torna alla mappa',()=>map(g,level)));
    show(()=>map(g,level,i),p.name,tones[g],top,title(s.title),sound(g,i,s),
      node('aside','tv-question',symbol(g,i),node('div','',cue('Da ricordare'),node('p','',s.cue))),
      node('h2','tv-section','Capitoli e paragrafi'),chapters,tail);
  }
  window.tavole={connect:api=>bridge=api,open,back(){
    if(!box.classList.contains('tv'))return false;
    exitView();return true;
  }};
})();
