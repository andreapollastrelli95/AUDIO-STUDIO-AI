/* Palazzo della Memoria · stato personale separato dal lettore e dai download */
(() => {
  const root=get('mnemos'), key='studio-mnemos-1:'+location.pathname, day=86400000;
  const empty=()=>({custom:[], edits:{}, marks:{}, visits:{}, sessions:0});
  let state=JSON.parse(localStorage.getItem(key)||'null')||empty(), city=[], built=null;
  let tour=null, current=null, previousY=0, exam='', message='', sequence=0;
  const colors=['#875027','#326459','#694264','#395d78','#94473b','#5d602d'];
  const settings=['Galleria degli archi','Sala delle carte','Biblioteca','Studio del tempo','Cortile delle statue','Loggia delle rose'];
  const seats=['Soglia','Finestra','Scrivania','Camino','Libreria','Uscita'];
  const defaults=['🗝 Chiave','🕰 Orologio','📚 Libro','🔍 Lente','🧭 Bussola','⚖️ Bilancia'];
  const el=(tag,cls,...kids)=>{const n=document.createElement(tag);n.className=cls;n.append(...kids);return n};
  const box=(...v)=>el('div','pm-box',...v), grid=(...v)=>el('div','pm-grid',...v);
  const row=(...v)=>el('div','pm-row',...v), note=t=>el('p','pm-note',t);
  const title=t=>el('h2','',t), tag=t=>el('span','pm-tag',t);
  function warn(e){const n=note(e.message||String(e));n.setAttribute('role','alert');root.prepend(n);n.scrollIntoView()}
  function btn(t,fn,cls=''){
    const n=el('button',cls,t);n.type='button';
    n.onclick=async()=>{try{await fn()}catch(e){warn(e)}};return n;
  }
  function field(label,value='',type='text'){
    const n=el(type==='area'?'textarea':'input','');
    if(type!=='area')n.type=type;
    n.setAttribute('aria-label',label);n.placeholder=label;
    if(type!=='file')n.value=value;return n;
  }
  function select(label,values,chosen){
    const n=el('select','');n.setAttribute('aria-label',label);
    for(const v of values)n.add(new Option(v,v,false,v===chosen));return n;
  }
  function save(){
    try{localStorage.setItem(key,JSON.stringify(state))}
    catch{throw Error('Spazio del browser esaurito. Esporta i progressi prima di uscire.')}
  }
  async function load(){
    if(built)return;
    const response=await fetch('./palazzo.bin');
    if(!response.ok)throw Error('Raccolta non raggiungibile. Riapri con la rete attiva.');
    if(!cloud)built=await response.json();
    else{
      const k=localStorage.getItem('audio-studio-private-key:'+cloud.scope);
      if(!k)throw Error('Apri prima la biblioteca con il tuo codice privato.');
      const bytes=new Uint8Array(await response.arrayBuffer());
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('palazzo-v1:'+k));
      const secret=await crypto.subtle.importKey('raw',digest,'AES-GCM',false,['decrypt']);
      const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},secret,bytes.slice(12));
      built=await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
    }
  }
  function rebuild(){
    city=[...(built||[]),...state.custom].map(p=>{
      const palace={...p,...state.edits[p.id]};
      palace.rooms=p.rooms.map((r,i)=>{
        const id=r.uid||p.id+'-'+i;
        const room={...r,id,index:i,order:i,place:settings[i%6],color:colors[i%6],...state.edits[id],palace};
        room.cards=r.cards.map((v,j)=>{
          const cid=v.uid||id+'.'+j;
          return {...v,id:cid,room,seat:seats[j%6],...state.edits[cid]};
        });return room;
      }).sort((a,b)=>a.order-b.order);return palace;
    });
  }
  const cards=p=>p.rooms.flatMap(r=>r.cards), all=()=>city.flatMap(cards);
  const find=id=>all().find(c=>c.id===id);
  const mark=c=>state.marks[c.id]||{hits:0,errors:0,streak:0,due:0,interval:0};
  const mastered=c=>mark(c).streak>=2;
  const due=c=>mark(c).due<=Date.now();
  const score=list=>list.filter(mastered).length+' / '+list.length;
  function gauge(list){
    const n=el('progress','');n.max=list.length||1;n.value=list.filter(mastered).length;
    n.setAttribute('aria-label',score(list)+' consolidati');return n;
  }
  function stop(pause=true){
    if(tour&&pause)audio.pause();
    if(window.speechSynthesis?.speaking&&current&&!current.spec)speechSynthesis.cancel();
    tour=null;sequence++;
  }
  function leave(){
    stop();root.hidden=true;document.body.classList.remove('in-palazzo');
    scrollTo(0,previousY);
  }
  function page(label,heading,...body){
    stop();current=null;
    root.classList.remove('pm-audio');
    if(root.hidden)previousY=scrollY;
    root.hidden=false;document.body.classList.add('in-palazzo');
    const nav=el('nav','pm-top',btn('‹ Audio Studio',leave),btn('♜  Atrio',home),btn('I miei palazzi',()=>library()));
    root.replaceChildren(nav,el('div','pm-page',tag(label),el('h1','',heading),...body));
    const h=root.querySelector('h1');h.tabIndex=-1;h.focus({preventScroll:true});scrollTo(0,0);
  }
  function tile(icon,name,hint,fn){
    const b=btn('',fn,'pm-tile');b.append(el('span','pm-icon',icon),el('span','',el('strong','',name),el('small','',hint)),el('span','','›'));return b;
  }
  function home(){
    rebuild();
    const last=find(state.last)||city.find(p=>p.id==='54bf0')?.rooms[0].cards[0]||all()[0];
    const count=all().filter(c=>mark(c).hits&&due(c)).length;
    const hero=el('div','pm-hero',el('div','',tag('Città della conoscenza'),
      el('h2','',last?.room.title||'La tua prima stanza'),note(last?.room.palace.title||'Comincia da un testo'),
      btn(state.last&&last?'Riprendi la visita  →':'Entra nella sala  →',()=>last?room(last):create(),'gold')));
    page('MNEMOS   /   AUDIO STUDIO AI','Palazzo della Memoria',hero,
      ...(message?[note(message)]:[]),
      grid(tile('▥','I miei palazzi',city.length+' percorsi',()=>library()),tile('＋','Crea palazzo','Testo, file o biblioteca',create),
      tile('⌖','Esplora','Piani, stanze e luoghi',()=>library(true)),tile('▷','Visita guidata','Ascolta e immagina',()=>last?room(last,true):create()),
      tile('◇','Allena la memoria','Richiamo senza suggerimenti',()=>training(all())),tile('◷','Ripasso intelligente',count+' da rivedere oggi',()=>review(all())),
      tile('⚑','Modalità concorso','Scegli una prova',competition),tile('✧','Super Palazzo Master','Connessioni tra materie',master),
      tile('◔','Progressi','Risultati e copie personali',progress),tile('✎','Laboratorio mnemonico','Modifica luoghi e associazioni',()=>last?edit(last):create())));
  }
  function library(explore=false,list=city){
    const search=field('Cerca materia, oggetto o concetto'),results=grid();
    const drawList=()=>{
      const q=search.value.toLocaleLowerCase().trim();
      results.replaceChildren();
      for(const p of list){
        const matched=cards(p).find(c=>[c.name,c.obj,c.room.title,c.text].join(' ').toLowerCase().includes(q));
        if(!matched&&!p.title.toLowerCase().includes(q))continue;
        const item=tile('▥',p.title,p.group+' · '+p.rooms.length+' stanze',()=>q&&matched?room(matched):floor(p));
        item.append(gauge(cards(p)));results.append(item);
      }
      if(!results.children.length)results.append(note('Nessuna corrispondenza.'));
    };
    search.oninput=drawList;drawList();
    page('Città della conoscenza',explore?'Esplora':'I miei palazzi',search,
      row(...['Tutti',...new Set(city.map(p=>p.group))].map(g=>btn(g,()=>library(explore,city.filter(p=>g==='Tutti'||p.group===g))))),results);
  }
  function floor(p){
    const hall=el('div','pm-hall');
    p.rooms.forEach((r,i)=>{
      if(i%5===0)hall.append(tag('Piano '+(1+Math.floor(i/5))));
      const door=btn('',()=>room(r.cards[0]),'pm-door');
      door.style.setProperty('--tone',r.color);
      door.append(el('span','',String(i+1).padStart(2,'0')),el('strong','',r.title),el('small','',r.place+' · '+score(r.cards)),gauge(r.cards));
      hall.append(door);
    });
    page(p.group,p.title,row(btn('Inizia visita guidata',()=>room(cards(p)[0],true),'dark'),btn('Allenati',()=>training(cards(p))),btn('Ripassa',()=>review(cards(p)))),hall);
  }
  const story=c=>c.story||('Immagina '+c.obj.split(' ').slice(1).join(' ').toLowerCase()+' nel punto «'+c.seat+'». Poi voltati verso '+(c.room.cards.find(x=>x!==c)?.obj||'la porta della stanza successiva')+'.');
  function source(c){
    const p=c.room.palace, tools=row();
    const docs=p.docs.map(id=>documents.find(d=>d.id===id)).filter(Boolean);
    const d=docs.find(v=>v.id===c.spec?.id)||docs[0];
    if(!d)return note(p.group==='Personale'?'Fonte personale · contenuto salvato sul dispositivo.':'Biblioteca in caricamento. Riapri la stanza per ascoltare.');
    const reference=el('details','pm-box',el('summary','','Fonti e materiali · '+d.title),tools);
    for(const v of docs){
      if(v.lesson&&v!==d)continue;
      for(const [mode,version] of Object.entries(v.versions)){
        if(!version.revision)continue;
        tools.append(btn((v===d?'':v.title+' · ')+(mode==='full'?'Integrale':'Sintesi'),()=>{stop();return studyTools.listen({id:v.id,mode,track:0})}));
      }
      if(v.study){
        for(const k of ['mappa','slide'])tools.append(btn((k==='mappa'?'Mappa':'Presentazione')+(v!==d?' v2':''),()=>{
          leave();studyTools.open(v,k);get('study-view').scrollIntoView();
        }));
        for(const f of ['mappa.pdf','fascicolo.pdf','presentazione.pptx','presentazione-parlante.pptx'])
          tools.append(btn(f+(v!==d?' · v2':''),()=>studyTools.fileAction(v,f,false)));
      }
    }
    return reference;
  }
  function room(c,guided=false){
    const r=c.room,p=r.palace,route=cards(p),i=route.indexOf(c),j=p.rooms.indexOf(r);
    const step=delta=>{const dest=route[i+delta];if(dest)room(dest,!!tour);else floor(p)};
    const scene=el('div','pm-scene');
    scene.style.setProperty('--tone',r.color);
    scene.style.backgroundPosition=(20+15*(r.index%5))+'% '+(r.index%2?'65%':'35%');
    const plate=el('div','pm-loci');
    r.cards.forEach(x=>{
      const b=btn('',()=>room(x,!!tour),x===c?'chosen':'');
      b.setAttribute('aria-pressed',String(x===c));b.append(el('b','',x.obj.split(' ')[0]),el('span','',x.seat));plate.append(b);
    });
    scene.append(tag(r.place+' · '+(j+1)+' / '+p.rooms.length),plate);
    if(r.photo?.startsWith('data:image/jpeg;base64,'))scene.style.backgroundImage='url("'+r.photo+'")';
    const guide=btn('Inizia visita guidata',()=>visit(c),'dark');
    guide.id='pm-guide';
    const speed=get('rate').cloneNode(true);speed.removeAttribute('id');speed.setAttribute('aria-label','Velocità della visita');
    speed.value=get('rate').value;speed.onchange=()=>{get('rate').value=speed.value;get('rate').dispatchEvent(new Event('change'))};
    const controls=row(guide,speed,btn('Solo audio',()=>root.classList.toggle('pm-audio')));
    const body=box(tag('Immagine mnemonica · '+c.seat),title(c.obj),note(story(c)),tag(p.group==='Personale'?'Testo personale':'Dal materiale di studio'),title(c.name),el('p','',c.text),
      row(btn('Mettiti alla prova',()=>quiz([c],'Richiamo')),btn('Personalizza',()=>edit(c)),btn('Collegamenti',()=>master(c))));
    page('Piano '+(1+Math.floor(j/5))+'   /   '+p.title,r.title,
      row(btn('Pianta del palazzo',()=>floor(p)),btn('‹ Precedente',()=>step(-1)),btn(i===route.length-1?'Fine percorso':'Successivo ›',()=>step(1))),
      scene,note(r.aim+' · Consolidati '+score(r.cards)),controls,body,source(c));
    current=c;state.last=c.id;state.visits[r.id]=Date.now();save();
    if(guided)visit(c).catch(warn);
  }
  async function visit(c){
    if(tour?.c===c){
      if(audio.paused)await audio.play();else audio.pause();
      return;
    }
    if(!c.spec){
      if(window.speechSynthesis?.speaking){
        if(speechSynthesis.paused){speechSynthesis.resume();get('pm-guide').textContent='Pausa visita'}
        else{speechSynthesis.pause();get('pm-guide').textContent='Riprendi visita'}
        return;
      }
      if(!window.speechSynthesis)throw Error('Lettura del dispositivo non disponibile.');
      const voice=new SpeechSynthesisUtterance(c.name+'. '+story(c)+' '+c.text);
      const token=++sequence;
      voice.lang='it-IT';voice.rate=Number(get('rate').value);
      voice.onend=()=>{if(token!==sequence)return;const list=cards(c.room.palace),next=list[list.indexOf(c)+1];if(next)room(next,true);else floor(c.room.palace)};
      voice.onerror=()=>{if(token===sequence)warn('Lettura di sistema non disponibile.')};
      audio.pause();get('pm-guide').textContent='Pausa visita';speechSynthesis.speak(voice);return;
    }
    const d=documents.find(x=>x.id===c.spec.id);
    if(!d|| (c.rev?d.versions.full.revision!==c.rev:d.study?.revisione!==c.room.palace.rev))
      throw Error('Verifica la connessione e la revisione della fonte. Il testo resta disponibile.');
    const target=studyTools.resolve(c.spec);if(!target)throw Error('Fonte non disponibile.');
    const token=++sequence;
    studyTools.resetVisit();
    const resume=state.resume;
    const start=resume?.id===c.id&&resume.t>=target.start&&resume.t<(target.end??Infinity)-1?resume.t:target.start;
    await play(target.doc,target.mode,target.track,start);
    if(token!==sequence)return;
    tour={c,target,token};sync();
  }
  function sync(){
    if(tour&&get('pm-guide'))get('pm-guide').textContent=audio.paused?'Riprendi visita':'Pausa visita';
  }
  function advance(){
    if(!tour)return false;
    const c=tour.c,list=cards(c.room.palace),next=list[list.indexOf(c)+1];
    stop();state.resume=null;save();
    if(next){const compact=root.classList.contains('pm-audio');room(next,true);if(compact)root.classList.add('pm-audio')}
    else floor(c.room.palace);return true;
  }
  window.palaceEnded=advance;
  audio.addEventListener('timeupdate',()=>{
    if(!tour||!playing)return;
    if(playing.doc.id!==tour.target.doc.id||playing.mode!==tour.target.mode){stop(false);return}
    const t=playbackPosition();
    if(t>=tour.target.end&&!audio.paused){advance();return}
    if(state.resume?.id!==tour.c.id||Math.abs(state.resume.t-t)>2){state.resume={id:tour.c.id,t};save()}
  });
  for(const event of ['play','pause'])audio.addEventListener(event,sync);
  function training(list){
    const modes=['Richiamo','Oggetto nascosto','Scelta multipla','Ordine del percorso','Sala a memoria','Oggetto mancante','Prova orale','Collega le stanze'];
    const scope=select('Palazzo',['Tutte le materie',...city.map(p=>p.title)]);
    page('Esercizi','Allena la memoria',scope,grid(...modes.map((m,i)=>tile('0'+(i+1),m,
      ['Dall’immagine al concetto','Dal concetto al simbolo','Scegli fra tre concetti','Ricostruisci la sequenza','Disegna la mappa a mente','Trova il vuoto','Esponi ad alta voce','Confronta due fonti'][i],
      ()=>quiz(scope.selectedIndex?cards(city[scope.selectedIndex-1]):list,m)))));
  }
  function priority(list){
    return [...list].sort((a,b)=>Number(due(b))-Number(due(a))||mark(b).errors-mark(a).errors||mark(a).due-mark(b).due);
  }
  function review(list){
    const ready=priority(list.filter(due)),mins=field('Minuti personalizzati','10','number');
    mins.min=1;mins.max=180;
    const run=n=>{if(!Number.isInteger(n)||n<1||n>180)throw Error('Scegli da 1 a 180 minuti.');quiz(ready,'Richiamo',n)};
    page('Ripetizione dilazionata','Ripasso intelligente',box(title(ready.filter(c=>mark(c).hits).length+' da rivedere'),
      note(ready.filter(c=>!mark(c).hits).length+' nuovi concetti. Prima gli errori, poi le novità. La sessione termina allo scadere dei minuti o della lista.'),
      row(...[5,10,20,30].map(n=>btn(n+' min',()=>run(n),'dark'))),row(mins,btn('Avvia',()=>run(Number(mins.value))))),
      ...priority(list.filter(c=>mark(c).hits)).slice(0,8).map(c=>tile(c.obj.split(' ')[0],c.name,new Date(mark(c).due).toLocaleString('it-IT'),()=>room(c))));
  }
  const shuffle=list=>{const a=[...list];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
  function rate(c,g){
    const m=mark(c);m.hits++;m.errors+=Number(!g);m.streak=g>=2?m.streak+1:0;
    m.interval=[10/1440,1,Math.max(2,Math.round(m.interval*2.2)),Math.max(4,Math.round(m.interval*3.1))][g];
    m.due=Date.now()+Math.min(m.interval,180)*day;m.last=g;
    state.marks[c.id]=m;save();
  }
  function quiz(list,mode,mins=0){
    const queue=mins?[...list]:shuffle(list).slice(0,10);
    const expiry=mins?Date.now()+mins*60000:Infinity;
    let done=0,right=0;
    function ask(){
      const c=queue.shift();
      if(!c||Date.now()>=expiry){
        page('Risultati','Sessione conclusa',box(title(right+' richiamati su '+done),note(done?'Le nuove scadenze sono in Ripasso intelligente.':'Nessun elemento in scadenza.'),btn('Progressi',progress)));return;
      }
      const r=c.room,p=r.palace,other=cards(p).find(x=>x.room!==r),items=r.cards.length>1?r.cards:cards(p);
      let question=c.obj,solution=c.name+' — '+c.text;
      if(mode==='Oggetto nascosto'){question='Quale oggetto ricorda «'+c.name+'»?';solution=c.obj+' · '+story(c)}
      if(mode==='Ordine del percorso'){question='Ricostruisci in ordine le sale di '+p.title+'. Dove collocheresti '+c.obj+'?';solution=p.rooms.map(x=>x.title).join(' → ')+' · '+r.title+' — '+c.name}
      if(mode==='Sala a memoria'){question='Ricostruisci la mappa di «'+r.title+'» senza aiuti.';solution=r.cards.map(x=>x.seat+' · '+x.obj+' → '+x.name).join(' / ')}
      if(mode==='Oggetto mancante'){question=items.map(x=>x===c?'[ ? ]':x.obj).join(' → ');solution=c.obj+' — '+c.name}
      if(mode==='Prova orale')question='Spiega a voce «'+c.name+'» e ricorda la fonte.';
      if(mode==='Collega le stanze'&&other){question='Distingui «'+c.name+'» da «'+other.name+'» nel percorso '+p.title+'.';solution+='\n\n'+other.name+' — '+other.text}
      const panel=box(tag(mode),title(question)),answer=field('Prova a rispondere, anche a voce','','area');
      function reveal(choice){
        const wrong=choice&&choice!==c.name;
        const feedback=box(tag(choice?(wrong?'Da correggere':'Risposta corretta'):'Confronta con la fonte'),el('p','',solution),note(p.title+' · '+r.title),
          note('Quanto hai ricordato di «'+c.name+'»?'),row(...['Non ricordato','Difficile','Ricordato','Facile'].map((t,g)=>{
            const b=btn(t,()=>{if(!done)state.sessions++;rate(c,g);done++;if(g>=2)right++;ask()},g===2?'dark':'');
            if(wrong&&g>0)b.disabled=true;return b;
          })));
        panel.replaceChildren(title(question),...(answer.value?[note(answer.value)]:[]),feedback);
      }
      if(mode==='Scelta multipla'){
        const choices=[...new Set(shuffle([...cards(p),...all()]).map(x=>x.name).filter(x=>x!==c.name))].slice(0,2);
        panel.append(...shuffle([c.name,...choices]).map(x=>btn(x,()=>reveal(x))));
      }else panel.append(answer,btn('Mostra risposta',()=>reveal(),'dark'));
      page(p.title+' · '+(done+1)+' / '+(done+queue.length+1),mode==='Richiamo'?'Quale concetto ricordi?':'Prova di memoria',panel,
        btn('Concludi sessione',()=>{queue.length=0;ask()}));
    }
    ask();
  }
  const routes={
    'ASL · Economico-finanziario':['sanitario','economico','trasversale','50a80','31fb4'],
    'ASL · Acquisti':['sanitario','acquisti','trasversale','1ec71','abe94'],
    'ASMEL':['ASMEL','TRASVERSALE','c181a','db88d','b8f3a'],
    'ASFP':['ASFP','TRASVERSALE','755c5','54bf0'],
    'Provincia di Viterbo':['TRASVERSALE','c181a','b8f3a','31fb4'],
    'Istruttore amministrativo contabile':[]};
  function groupOf(name){return city.filter(p=>routes[name].length?routes[name].includes(p.id):['Guide','Master'].includes(p.group))}
  function competition(){
    const which=select('Concorso',Object.keys(routes),exam),phase=select('Preparazione',['Ordinaria','Ultima settimana','Ultime 48 ore','Ripasso finale']),result=box();
    function show(){
      exam=which.value;
      const group=groupOf(exam),full=priority(group.flatMap(cards)),list=full.slice(0,[full.length,35,15,6][phase.selectedIndex]);
      result.replaceChildren(title('Stanze prioritarie'),note('Percorso suggerito sui materiali disponibili. Verifica le materie sul bando.'),
        row(btn('Simulazione',()=>quiz(list,'Scelta multipla'),'dark'),btn('Ripasso rapido',()=>quiz(list,'Richiamo',5)),btn('Materie',()=>library(false,group))),
        ...list.slice(0,8).map(c=>tile(c.obj.split(' ')[0],c.name,c.room.title+' · '+mark(c).errors+' errori',()=>room(c))));
    }
    which.onchange=phase.onchange=show;show();
    page('Simulazioni','Modalità concorso',row(which,phase),result);
  }
  function master(origin){
    const topics=[
      ['Fonti e potere','0fc1c','755c5','sanitario'],['Procedimento e tutela','54bf0','54e76','755c5'],
      ['Comune e servizi','c181a','178c7','db88d','ASFP','TRASVERSALE'],['Responsabilità','98fa5','09f64','222c4','54e76'],
      ['Risorse e bilancio','20159','50a80','31fb4','b8f3a','economico'],['Contratti','1ec71','abe94','acquisti']];
    const central=city.find(p=>p.id==='c2952');
    const network=grid();
    if(!central)return page('Rete','Super Palazzo Master',note('Apri la biblioteca privata per caricare le sei connessioni.'));
    for(const [i,[name,...ids]] of topics.entries()){
      const links=city.filter(p=>ids.includes(p.id));
      const b=box(tag('Ramo '+(i+1)),btn(name,()=>room(central.rooms[i].cards[0]),'dark'),el('div','pm-links',...links.map(p=>btn(p.title,()=>floor(p)))));
      if(origin&&ids.includes(origin.room.palace.id))network.prepend(b);else network.append(b);
    }
    const related=origin?all().filter(x=>x.room.palace!==origin.room.palace&&x.name.toLowerCase()===origin.name.toLowerCase()):[];
    page('Rete delle conoscenze','Super Palazzo Master',...(central?[btn('Entra nel Super Ripasso Master',()=>floor(central),'dark')]:[]),
      ...related.map(x=>btn(x.name+' · '+x.room.palace.title,()=>room(x))),note('I sei rami collegano le materie per tema. Seleziona un ramo per ascoltarlo.'),network);
  }
  function progress(){
    const seen=all().filter(c=>mark(c).hits),total=seen.reduce((n,c)=>n+mark(c).hits,0);
    page('Diario personale','Progressi',box(title(seen.length+' concetti studiati'),gauge(all()),
      note(city.filter(p=>p.rooms.some(r=>state.visits[r.id])).length+' palazzi esplorati · '+city.flatMap(p=>p.rooms).filter(r=>r.cards.every(mastered)).length+' stanze consolidate'),
      note(total+' valutazioni · '+state.sessions+' sessioni · '+seen.filter(due).length+' da rivedere. Consolidato significa due richiami positivi consecutivi. È una stima personale.'),
      row(btn('Esporta progressi e palazzi',backup,'dark'),btn('Ripristina copia',restore))),
      title('Errori ricorrenti'),...seen.filter(c=>mark(c).errors).sort((a,b)=>mark(b).errors-mark(a).errors).slice(0,5).map(c=>btn(c.name+' · '+mark(c).errors,()=>room(c))),
      title('Per concorso'),grid(...Object.keys(routes).map(n=>box(n,gauge(groupOf(n).flatMap(cards)),note(score(groupOf(n).flatMap(cards)))))),
      title('Per materia'),grid(...city.map(p=>box(btn(p.title,()=>floor(p)),gauge(cards(p)),note(score(cards(p)))))));
  }
  function backup(){
    const a=el('a','');a.href=URL.createObjectURL(new Blob([JSON.stringify({format:'mnemos-audio-1',state})],{type:'application/json'}));
    a.download='Palazzo-personale.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  function restore(){
    const f=field('Copia personale','','file');f.accept='.json';
    f.onchange=async()=>{
      const old=state;
      try{
        if(!f.files[0]||f.files[0].size>6000000)throw Error('Copia assente o troppo grande.');
        const data=JSON.parse(await f.files[0].text());
        if(data.format!=='mnemos-audio-1'||!Array.isArray(data.state.custom)||!data.state.edits||!data.state.marks||!data.state.visits)throw Error('Formato non riconosciuto.');
        const imported=data.state;
        for(const palace of imported.custom){
          if(!Array.isArray(palace.rooms)||!palace.rooms.length||palace.group!=='Personale'||palace.docs?.length!==0||typeof palace.title!=='string')throw Error('Palazzo personale non valido.');
          for(const r of palace.rooms){
            if(!Array.isArray(r.cards)||!r.cards.length||typeof r.title!=='string'||r.cards.some(x=>x.spec||[x.text,x.obj,x.name].some(v=>typeof v!=='string')))throw Error('Stanza non valida.');
          }
        }
        for(const edit of Object.values(imported.edits)){
          if(Object.keys(edit).some(k=>!['place','title','order','color','photo','obj','seat','story'].includes(k)))throw Error('Modifica non valida.');
          if(edit.photo&&!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(edit.photo))throw Error('Immagine non valida.');
        }
        if(!confirm('Sostituire i progressi e i palazzi personali con questa copia?'))return;
        state=data.state;rebuild();save();home();
      }catch(e){state=old;rebuild();warn(e)}
    };f.click();
  }
  function edit(c){
    const r=c.room,p=r.palace;
    const location=field('Ambiente',r.place),name=field('Stanza',r.title),pos=field('Posizione',c.seat),
      symbol=field('Oggetto',c.obj),storyText=field('Associazione',story(c),'area'),color=field('Colore',r.color,'color'),
      order=field('Ordine',p.rooms.indexOf(r)+1,'number');
    const image=field('Foto privata','','file');image.accept='image/*';
    let photo=r.photo;
    image.onchange=async()=>{
      try{
        const file=image.files[0];if(!file)return;
        if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>10000000)throw Error('Scegli JPEG, PNG o WebP fino a 10 MB.');
        const bit=await createImageBitmap(file),canvas=document.createElement('canvas');
        const ratio=Math.min(1,720/Math.max(bit.width,bit.height));
        canvas.width=bit.width*ratio;canvas.height=bit.height*ratio;
        canvas.getContext('2d').drawImage(bit,0,0,canvas.width,canvas.height);bit.close();
        photo=canvas.toDataURL('image/jpeg',.72);
      }catch(e){warn(e)}
    };
    const entry=(t,x)=>el('label','',t,x);
    const apply=()=>{
      if(!name.value.trim()||!symbol.value.trim())throw Error('Indica stanza e oggetto.');
      const rooms=p.rooms.filter(x=>x!==r);
      rooms.splice(Math.max(0,Number(order.value)-1),0,r);
      rooms.forEach((v,i)=>state.edits[v.id]={...state.edits[v.id],order:i});
      state.edits[r.id]={...state.edits[r.id],title:name.value,place:location.value,color:color.value,photo};
      state.edits[c.id]={obj:symbol.value,seat:pos.value,story:storyText.value};
      save();rebuild();room(find(c.id));
    };
    page(p.title,'Laboratorio mnemonico',box(title(c.name),row(...['Casa','Ufficio','Biblioteca','Museo','Scuola','Percorso cittadino'].map(x=>btn(x,()=>location.value=x))),
      grid(entry('Ambiente',location),entry('Stanza',name),entry('Posizione',pos),entry('Ordine',order),entry('Colore',color),entry('Oggetto',symbol)),
      entry('Associazione personale',storyText),entry('Foto della stanza · solo dispositivo ed esportazione personale',image),
      btn('Rimuovi foto dalla stanza',()=>{photo=null;image.value=''}),row(btn('Cambia associazione',()=>{
        const x=defaults[(defaults.indexOf(symbol.value)+1)%defaults.length];symbol.value=x;
        storyText.value='A '+pos.value+' immagina '+x+' che si apre e lascia uscire «'+c.name+'».';
      }),btn('Nuova ambientazione',()=>{location.value=settings[(settings.indexOf(location.value)+1)%settings.length];color.value=colors[settings.indexOf(location.value)]})),
      row(btn('Salva modifiche',apply,'dark'),btn('Torna alla stanza',()=>room(c)))));
  }
  // Solo parti XML testuali. Nessuna macro, risorsa esterna o immagine dell'archivio.
  async function office(file){
    const bytes=new Uint8Array(await file.arrayBuffer()),view=new DataView(bytes.buffer);
    const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true);
    let end=bytes.length-22;
    while(end>=0&&end>bytes.length-65558&&u32(end)!==0x06054b50)end--;
    if(end<0||u32(end)!==0x06054b50)throw Error('Documento Office non leggibile.');
    let pos=u32(end+16),budget=8*1024*1024;
    const items=[],decode=new TextDecoder();
    for(let i=0;i<u16(end+10);i++){
      if(u32(pos)!==0x02014b50)throw Error('Indice Office non valido.');
      const len=u16(pos+28),name=decode.decode(bytes.subarray(pos+46,pos+46+len));
      if(/^(word\/document|ppt\/slides\/slide\d+)\.xml$/.test(name)){
        const start=u32(pos+42),offset=start+30+u16(start+26)+u16(start+28);
        const size=u32(pos+24),method=u16(pos+10);
        if((budget-=size)<0||u16(pos+8)&1||![0,8].includes(method))throw Error('File protetto o troppo grande.');
        let stream=new Blob([bytes.subarray(offset,offset+u32(pos+20))]).stream();
        if(method)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));
        const reader=stream.getReader(),raw=new Uint8Array(size);
        let at=0;
        while(true){
          const {value,done}=await reader.read();if(done)break;
          if(at+value.length>size){await reader.cancel();throw Error('Dimensione XML non valida.')}
          raw.set(value,at);at+=value.length;
        }
        const text=decode.decode(raw);
        if(at!==size||/<!DOCTYPE/i.test(text))throw Error('XML non valido.');
        const xml=new DOMParser().parseFromString(text,'application/xml');
        const paragraphs=[...xml.getElementsByTagNameNS('*','p')].map(p=>[...p.getElementsByTagNameNS('*','t')].map(n=>n.textContent).join('')).filter(Boolean);
        items.push([Number(name.match(/\d+/)?.[0]||0),paragraphs.join('\n')]);
      }
      pos+=46+len+u16(pos+30)+u16(pos+32);
    }
    const result=items.sort((a,b)=>a[0]-b[0]).map(x=>x[1]).join('\n');
    if(!result.trim())throw Error('Nessun testo estraibile nel documento.');
    return result;
  }
  function create(){
    const name=field('Titolo del palazzo'),area=field('Incolla testo o trascrizione. Un concetto per riga.','','area'),
      level=select('Livello',['Essenziale','Standard','Approfondito','Preparazione concorso'],'Standard'),
      place=field('Luogo familiare','Biblioteca'),file=field('Importa file','','file'),result=box();
    const libraryChoice=select('Usa materiale disponibile',['Scegli dalla biblioteca',...city.map(p=>p.title)]);
    libraryChoice.onchange=()=>{
      const p=city[libraryChoice.selectedIndex-1];if(!p)return;
      name.value=p.title;area.value=cards(p).map(c=>c.name+' — '+c.text.replace(/\s+/g,' ')).join('\n');
    };
    file.accept=cloud?'.txt,.md,.docx,.pptx':'.txt,.md,.docx,.pptx,.pdf,.jpg,.jpeg,.png,.webp';
    file.onchange=async()=>{
      try{
        const f=file.files[0];if(!f)return;
        if(f.size>20*1024*1024)throw Error('Scegli un file entro 20 MB.');
        name.value=f.name.replace(/\.[^.]+$/,'');
        if(/\.(txt|md)$/i.test(f.name))area.value=await f.text();
        else if(cloud)area.value=await office(f);
        else if(!cloud){
          const res=await fetch('/api/palazzo-extract?ext='+encodeURIComponent(f.name.split('.').pop()),{method:'POST',headers:{'X-Audio-Studio':'1'},body:f});
          const data=await res.json();if(!res.ok)throw Error(data.error||'Estrazione non disponibile.');
          area.value=data.text;
        }
      }catch(e){warn(e)}
    };
    function preview(){
      const lines=area.value.split(/\n+/).flatMap(x=>x.includes(' — ')?[x]:x.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ú])/u)).map(x=>x.trim()).filter(x=>x.length>3);
      if(!lines.length||!name.value.trim())throw Error('Inserisci titolo e testo.');
      const limit=[6,15,36,24][level.selectedIndex],size=[2,3,4,2][level.selectedIndex];
      const rows=lines.slice(0,limit).map((text,i)=>{
        const pair=text.split(' — '),heading=pair.length>1?pair.shift():text.split(/\s+/).slice(0,6).join(' ');
        const label=field('Concetto '+(i+1),heading),desc=field('Fonte '+(i+1),pair.join(' — '),'area');
        const icon=field('Oggetto '+(i+1),defaults[i%defaults.length]);
        return {label,desc,icon};
      });
      const groups=[];
      result.replaceChildren(title('Anteprima modificabile'),note(rows.length+' di '+lines.length+' passaggi. Controlla l’estrazione e personalizza le immagini prima di salvare.'));
      for(let i=0;i<rows.length;i+=size){
        const values=rows.slice(i,i+size),roomName=field('Nome stanza',values[0].label.value);
        groups.push({values,roomName});
        result.append(box(tag('Sala '+groups.length),roomName,...values.map(x=>box(x.label,x.icon,x.desc))));
      }
      result.append(btn('Salva palazzo',()=>{
        const id=crypto.randomUUID();
        const rooms=groups.map(({roomName,values},i)=>({title:roomName.value,place:place.value,aim:'Ricorda i passaggi in ordine',cards:values.map(v=>{
          if(!v.label.value.trim()||!v.desc.value.trim()||!v.icon.value.trim())throw Error('Completa tutti i concetti.');
          return {name:v.label.value,text:v.desc.value,obj:v.icon.value};
        })}));
        state.custom.push({id,title:name.value,docs:[],group:'Personale',rooms});save();rebuild();floor(city.at(-1));
      },'dark'));result.scrollIntoView();
    }
    page('Laboratorio','Crea palazzo',box(libraryChoice,name,level,place,area,file,
      note(cloud?'Sul telefono puoi importare testo, Word e PowerPoint, incollare una trascrizione o scegliere una materia. Per PDF e immagini usa l’importazione locale e trasferisci la copia personale.':'PDF, Word, presentazioni e immagini vengono elaborati sul PC. Verifica sempre il testo estratto.'),
      btn('Analizza e organizza',preview,'dark')),result);
  }
  async function enter(doc,spot){
    message='';
    try{await load()}catch(e){message=e.message||'Riapri la biblioteca per accedere ai materiali.'}
    rebuild();
    if(doc){
      const p=city.find(x=>x.docs.includes(doc.id));
      if(p){
        if(spot){
          const direct=cards(p).find(x=>spot.marker?x.spec.marker===spot.marker:
            x.spec.branch===spot.branch&&x.spec.concept===spot.concept);
          if(direct)return room(direct);
        }
        const c=cards(p).find(x=>x.spec?.id===doc.id&&doc.lesson);
        const position=bestPosition(doc,'full');
        const at=Number(position?.seconds||position?.time||0);
        const marker=doc.recording?.markers?.filter(m=>m.time<=at).at(-1);
        const fromMarker=marker&&cards(p).find(x=>x.spec?.marker===marker.title);
        return (c||fromMarker)?room(c||fromMarker):floor(p);
      }
    }
    home();
  }
  window.palaceLink=(doc,target,spot)=>{
    if(!doc.versions?.full?.revision||target.querySelector('.pm-link'))return;
    const b=button(spot?'♜':'Memorizza nel palazzo',()=>enter(doc,spot));
    if(spot){b.title='Memorizza nel palazzo';b.setAttribute('aria-label','Memorizza nel palazzo')}b.classList.add('pm-link');target.append(b);
  };
  get('palace').onclick=()=>enter();
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!root.hidden)leave()});
  draw();
})();
