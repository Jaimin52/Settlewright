import {money,fmt,date,icon as I,graph,summary,donut} from './charts.js'
const $=s=>document.querySelector(s)
const app=$('#app'), panel=$('#panel')
let user,stats,source,chart='volume',days=14,rev=0,timer,notice,live=false,drawerId='',detailRev=0
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const admin=()=>user.role==='admin'
const btn=(action,name,ic,cls='')=>`<button data-action="${action}" class="btn ${cls}">${ic?I(ic,16):''}${name}</button>`
const opt=(a,v,label)=>`<option value="">${label}</option>`+a.map(k=>`<option ${k===v?'selected':''}>${esc(k)}</option>`).join('')
const badge=v=>`<span class="pill ${esc(v)}">${esc(v)}</span>`
const when=t=>date(t,true)+' IST'
const pages={
  overview:['LayoutDashboard','Overview','Reconciliation overview'],
  transactions:['ArrowLeftRight','Transactions','Transactions'],
  cases:['CircleAlert','Exceptions','Exception queue'],
  bank:['Landmark','Settlements','Bank settlements'],
  ledger:['BookOpen','Ledger','General ledger'],
  lab:['FlaskConical','Playground','Failure playground'],
  jobs:['Layers','Job queue','Job queue'],
  audit:['History','Activity log','Activity log']
}
function route(){
  const [name,s]=location.hash.slice(1).split('?')
  return [Object.hasOwn(pages,name)?name:'overview',Object.fromEntries(new URLSearchParams(s))]
}
function go(name,q={}){
  const s=new URLSearchParams(Object.entries(q).filter(([,v])=>v!==''&&v!==false)).toString()
  const next=name+(s?'?'+s:'')
  if(location.hash.slice(1)===next)safe(render)()
  else location.hash=next
  panel.close()
}
function toast(msg){
  if(panel.open)panel.append($('#toast'));else document.body.append($('#toast'));clearTimeout(notice);$('#toast').textContent=msg;$('#toast').classList.add('show')
  notice=setTimeout(()=>$('#toast').classList.remove('show'),4200)
}
async function api(path,body){
  const r=await fetch('./api/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  const data=await r.json()
  if(!r.ok){
    if(r.status===401&&path!=='login')login()
    throw Error(data.error||'Request failed')
  }
  return data
}
function login(){
  source?.close();panel.close();user=null;rev++
  app.innerHTML=`<form class="card login" id="login"><div class="brand"><img src="./mark.svg">Settlewright</div><h1>Sign in</h1>
    <label>Role<select name="role"><option value="admin">Operator</option><option value="viewer">Viewer</option></select></label>
    <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
    <button class="btn primary">Sign in</button></form>`
}
async function start(){
  user=await api('me')
  source?.close()
  source=new EventSource('./api/stream')
  source.onopen=()=>{live=true;refreshLater()}
  source.onerror=()=>{live=false;if($('#connection'))$('#connection').textContent='Reconnecting'}
  source.onmessage=refreshLater
  await render()
}
function refreshLater(){
  if(timer)return
  timer=setTimeout(()=>{
    timer=null
    if(user)render(true).catch(e=>toast(e.message))
    if(panel.open&&drawerId&&!$('#review textarea')?.value&&!$('#answer')?.innerText)inspect(drawerId,true).catch(e=>toast(e.message))
  },550)
}
function shell(name){
  return `<div class="shade" data-action="nav"></div><aside>
  <a href="/" class="brand"><img src="./mark.svg" alt="">Settlewright</a>
  <div class="workspace"><span class="square">${I('Layers')}</span><div>${user.demo?'Reliability lab':'Operations'}<small>${user.demo?'Sandbox':'Private workspace'}</small></div></div>
  <nav>${Object.entries(pages).map(([k,[ic,title]])=>`${k==='overview'?'<h4>Workspace</h4>':k==='lab'?'<h4>Developer</h4>':''}
    <a href="#${k}" class="${k===name?'selected':''}">${I(ic)}${title}${k==='cases'?`<em>${fmt(stats.open)}</em>`:k==='jobs'&&stats.dead?`<em>${stats.dead}</em>`:''}</a>`).join('')}</nav>
  <div class="side-end"><button data-action="guide">${I('CircleHelp')}Quick guide</button>
  <div class="identity"><b>${admin()?'AD':'VR'}</b><div>${admin()?'Operator':'Viewer'}<small>${admin()?'Test data only':'Read only'}</small></div>${user.demo?'':btn('logout','','LogOut','bare')}</div></div></aside>
  <div class="body"><header><button class="mobile" data-action="nav" aria-label="Menu">${I('Menu')}</button>
  <div class="crumb">Workspace ${I('ChevronRight',14)} <b>${pages[name][1]}</b></div>
  <button class="search" data-action="search">${I('Search',16)} Search transactions <kbd>Ctrl K</kbd></button>
  <a href="#jobs" class="live ${!live||stats.paused?'offline':''}"><span></span><span id="connection">${stats.paused?'Paused':live?'Live':'Connecting'}</span></a>
  <button class="bell" aria-label="Alerts" data-action="alerts">${I('Bell',19)}${stats.open||stats.dead?'<i></i>':''}</button></header>
  <main></main></div>`
}
const empty=(label='No matching records')=>`<div class="empty">${I('Inbox',29)}${label}</div>`
function table(head,rows){
  return rows.length?`<div class="scroll"><table><thead><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`:empty()
}
const orderLink=id=>`<button class="ref" data-id="${esc(id)}">${esc(id)}</button>`
function merchant(m){
  const icons=['Waves','Globe','Zap','Layers','Split','Activity','Sparkles','ChartPie']
  const n=(m.charCodeAt(0)+m.length)%8
  return `<span class="merchant"><i class="m${n}">${I(icons[n],16)}</i>${esc(m)}</span>`
}
function orders(rows,exceptions=false){
  return '<div class="orders">'+table(['Order ID','Merchant','Gateway','Amount',exceptions?'Discrepancy':'Status','Created (IST)',''],
    rows.map(o=>`<tr data-id="${o.id}"><td>${orderLink(o.id)}</td><td>${merchant(o.merchant)}</td><td>${esc(o.provider)}</td>
      <td class="amount">${money(o.amount)}</td><td>${exceptions?`<span class="issue ${o.issue.includes('Duplicate')?'hot':''}">${esc(o.issue)}</span>${o.status==='Resolved'?' ✓':''}`:badge(o.status)}</td>
      <td class="muted">${date(o.created,true)}</td><td>${I('ChevronRight',16)}</td></tr>`))+'</div>'
}
function pagination(data,q){
  const {page,total,size,next}=data
  const more=next??((page+1)*size<total)
  return `<footer>${total!=null?fmt(total)+' records · ':''}Page ${page+1}
    <button data-page="${page-1}" ${page?'':'disabled'} aria-label="Previous page">${I('ChevronLeft',16)}</button>
    <button data-page="${page+1}" ${more?'':'disabled'} aria-label="Next page">${I('ChevronRight',16)}</button></footer>`
}
function heading(title,desc,tools=''){
  return `<div class="heading between"><div><h1>${title}</h1><p>${desc}</p></div><div class="tools">${tools}</div></div>`
}
const reconcileBtn=()=>admin()?btn('reconcile',stats.active?'Jobs active · '+stats.active:'Run reconciliation','RefreshCw','primary'):''
function overview(){
  return heading('Reconciliation overview','Last reconciled '+when(stats.lastRun),
    `<label class="range">${I('CalendarDays',16)}<select id="period" aria-label="Period">${[7,14,30].map(n=>`<option value="${n}" ${days===n?'selected':''}>Last ${n} days</option>`).join('')}</select></label>`+reconcileBtn())+
    summary(stats.series)+`<div class="charts">${graph(stats.series,chart)}${donut(stats.series)}</div>
    <section class="card"><div class="between pad"><h2>Recent exceptions</h2>
    <a class="link" href="#cases?status=Exception&days=${days}">View all ${I('ArrowRight',15)}</a></div>${orders(stats.recent,true)}</section>`
}
function directory(name,q,data){
  const isCase=name==='cases'
  return heading(pages[name][2],isCase?'Review discrepancies and document decisions.':'Search your order, gateway and bank records.',
    (admin()?btn('import','Import','Upload'):'')+`<a class="btn primary" href="./api/export?${esc(new URLSearchParams(q))}">${I('Download',16)} Export CSV</a>`)+
    `<section class="card"><form class="filters" id="filter"><input placeholder="Order, merchant, reference…" name="search" value="${esc(q.search)}" aria-label="Search">
    <select name="status" aria-label="Status">${opt(isCase?['Exception','Resolved']:['Matched','Pending','Exception','Resolved'],q.status,'All statuses')}</select>
    <select name="provider" aria-label="Gateway">${opt(data.providers,q.provider,'All gateways')}</select>
    <select name="issue" aria-label="Issue">${opt(data.issues,q.issue,'All issues')}</select>
    <button type="button" class="btn" data-action="more">${I('ListFilter',16)} Filters</button>
    <button class="btn primary">Apply</button><a href="#${name}">Clear</a>
    <div id="more" class="${q.from||q.to||q.min||q.max||q.merchant||q.days?'':'hide'}">
    <label>Merchant<select name="merchant">${opt(data.merchants,q.merchant,'All merchants')}</select></label>
    ${['from','to','min','max'].map((k,i)=>`<label>${['From','To','Min ₹','Max ₹'][i]}<input type="${i<2?'date':'number'}" step="${i<2?'1':'0.01'}" name="${k}" value="${esc(q[k])}"></label>`).join('')}
    ${q.days?`<label>Window<select name="days"><option value="${Number(q.days)}">Last ${Number(q.days)} days</option><option value="">All time</option></select></label>`:''}</div></form>
    ${orders(data.rows,isCase)}${pagination(data,q)}</section>`
}
const scenarios={
  success:['CircleCheck','Normal payment','Capture a payment and match the deposit.'],
  duplicates:['Copy','100 duplicate deliveries','Send one event 100 times, then reuse the operation under a second event ID.'],
  double:['CreditCard','Duplicate capture','Create two distinct payments for a single order.'],
  delay:['Clock3','Delayed confirmation','Wait 8 seconds before processing the capture.'],
  outage:['CloudOff','Gateway outage','Simulate a 16-second interruption in delivery.'],
  reverse:['ArrowUpDown','Out-of-order events','Deliver authorization after capture.'],
  refund:['Undo2','Partial refund','Return only half the expected refund.'],
  missing:['Unlink','Missing settlement','Age an unpaid settlement beyond 48 hours.'],
  short:['IndianRupee','Short deposit','Reduce the expected bank credit by ₹125.'],
  ambiguous:['Split','Ambiguous match','Find two equally plausible bank deposits.'],
  timeout:['Timer','Client timeout','Mark an order failed before its payment clears.'],
  poison:['TriangleAlert','Unprocessable event','Retry a provider conflict four times, then quarantine it.'],
  batch:['Layers','Pooled settlement','Reconcile three payments against one deposit.']
}
function lab(){
  return heading('Failure playground','Synthetic INR transactions. No real money moves.',btn('jobs','Job queue','Layers')+reconcileBtn())+
    `<section class="card between pad bulk"><div><h2>Generate a batch</h2><p>Each batch includes short deposits for investigation.</p></div>
    <div class="tools"><select id="count">${[100,1000,10000].map(n=>`<option value="${n}">${fmt(n)} orders</option>`).join('')}</select>${admin()?btn('generate','Generate','Zap','primary'):''}</div></section>
    <div class="grid">${Object.entries(scenarios).map(([k,[ic,title,desc]])=>`<article class="card scenario"><i class="tile">${I(ic)}</i>
    <h2>${title}</h2><p>${desc}</p>${admin()?`<button class="link" data-sim="${k}">${I('Play',14)} Run scenario</button>`:''}</article>`).join('')}</div>`
}
function reports(name,q,d){
  const {rows,balances}=d
  const caption={ledger:'Paired debit and credit postings · balances across all records',jobs:'Durable background work · '+stats.active+' active · '+stats.dead+' dead',audit:'Review decisions and system activity · IST',bank:'Compare actual bank credit with gateway net totals.'}
  const tools={bank:`<a class="btn" href="#bank${q.free?'':'?free=1'}">${q.free?'All deposits':'Unlinked only'}</a>`+(admin()?btn('import','Import','Upload','primary'):''),
    jobs:admin()?btn('crash','Interrupt worker','Zap')+btn('pause',stats.paused?'Resume worker':'Pause worker',stats.paused?'Play':'Pause','primary'):''}
  let html=heading(pages[name][2],caption[name],tools[name])
  if(name==='ledger')html+=`<div class="grid balances">${balances.map(b=>`<article class="card pad"><h2>${b.account}</h2><h1>${money(Math.abs(b.debit-b.credit))}</h1><p>${b.debit>=b.credit?'Debit':'Credit'} balance</p></article>`).join('')}</div>`
  const heads={ledger:['Reference','Order / batch','Debit','Credit','Amount','Time'],bank:['Reference','Merchant','Gateway','Orders','Expected','Actual','Received'],
    jobs:['Job','Order / type','Status','Attempts','Result','Updated',''],audit:['Event','Order','Detail','Actor','Time']}
  const fields={
    ledger:r=>[esc(r.ref),r.oid?orderLink(r.oid):esc(r.batch),r.dr,r.cr,money(r.amount),when(r.created)],
    bank:r=>[`<a class="ref" href="#transactions?search=${encodeURIComponent(r.ref)}">${esc(r.ref)}</a>`,merchant(r.merchant),esc(r.provider),r.members||'Unlinked',money(r.expected),money(r.amount),when(r.received)],
    jobs:r=>['#'+r.id,r.oid?orderLink(r.oid):r.kind,badge(r.state),r.attempts,esc(r.message)||'—',when(r.updated),r.state==='dead'&&admin()?`<button class="link" data-retry="${r.id}">Replay</button>`:''],
    audit:r=>[esc(r.title),r.oid?orderLink(r.oid):'—',esc(r.detail),esc(r.actor),when(r.created)]}
  return html+`<section class="card">${name==='ledger'?`<form class="filters" id="filter"><input name="search" value="${esc(q.search)}" maxlength="120" placeholder="Reference, account or amount"><button class="btn">Search</button><a href="#ledger">Clear</a></form>`:''}
  ${table(heads[name],rows.map(r=>'<tr>'+fields[name](r).map(v=>'<td>'+v+'</td>').join('')+'</tr>'))}${pagination(d,q)}</section>`
}
async function render(soft=false){
  if(!user)return
  const ticket=++rev,[name,q]=route()
  if(name==='cases')q.cases=1
  const request=name==='transactions'||name==='cases'?'orders?'+new URLSearchParams(q):
    ['ledger','bank','jobs','audit'].includes(name)?'records?'+new URLSearchParams({...q,view:name}):''
  const [s,d]=await Promise.all([api('overview?days='+days),request?api(request):null])
  if(ticket!==rev)return
  stats=s
  if(soft&&$('main')&&(['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName)||$('#filter')?.dataset.dirty))return
  const scroll=$('.scroll')?.scrollLeft
  app.innerHTML=shell(name)
  $('main').innerHTML=(stats.paused&&name!=='jobs'?'<a href="#jobs" class="warning">Worker paused · Open queue to resume processing</a>':'')+
    (name==='overview'?overview():name==='lab'?lab():name==='cases'||name==='transactions'?directory(name,q,d):reports(name,q,d))
  if(soft&&scroll&&$('.scroll'))$('.scroll').scrollLeft=scroll
  document.title=pages[name][1]+' · Settlewright'
}
function modal(title,html,drawer=false){
  panel.className=drawer?'drawer':''
  document.body.append($('#toast'));panel.innerHTML=`<div class="between panelhead"><h2>${title}</h2><button aria-label="Close" data-action="close">${I('X',20)}</button></div><div class="inside">${html}</div>`
  if(!panel.open)panel.showModal()
}
panel.onclose=()=>{document.body.append($('#toast'));drawerId='';detailRev++}
const pairs=values=>`<dl>${Object.entries(values).map(([label,val])=>`<dt>${label}</dt><dd>${val}</dd>`).join('')}</dl>`
function guidance(o){
  return ({
    'Duplicate capture':'Compare the distinct capture IDs with the customer receipt. A duplicate delivery alone cannot create a second posting.',
    'Status mismatch':'Check the gateway capture against the order service before fulfilling the order.',
    'Unlinked deposit':'Compare the bank reference against the settlement advice. An identical amount is insufficient evidence.',
    'Refund mismatch':'Check the processed refund against the amount promised to the customer.',
    'Missing settlement':'Check whether the provider placed the settlement on hold. The 48-hour review window elapsed.',
    'Settlement mismatch':'Check the settlement report for fee adjustments, refunds and missing batch members.',
    'Awaiting settlement':'Inside the 48-hour review window. Recheck after the next settlement file arrives.',
    'Awaiting capture':'Waiting for payment confirmation. Review after 30 minutes.',
    '':'Order, payment and bank records agree.'
  })[o.issue]||'Verify the original order, payment operations and settlement advice before closing this case.'
}
async function inspect(id,soft=false){
  const ticket=++detailRev
  const {o,bank,events,history,entries,candidates,batch,members}=await api('detail?id='+encodeURIComponent(id))
  if(ticket!==detailRev||!user)return
  if(soft&&($('#review select')?.value||$('#review textarea')?.value||$('#answer')?.innerText))return
  const y=soft?panel.scrollTop:0
  const timeline=[{title:'Order created',created:o.created,detail:o.internal+' · '+money(o.amount)},
    ...events.map(e=>({title:e.kind[0].toUpperCase()+e.kind.slice(1),detail:e.op+' · '+money(e.amount),created:e.occurred})),
    ...history]
  if(bank)timeline.push({title:'Bank record received',detail:bank.ref+' · '+money(bank.amount),created:bank.received})
  const reviewable=['Exception','Resolved'].includes(o.status)&&admin()
  const expanded=[...panel.querySelectorAll('details')].map(d=>d.open)
  drawerId=id
  modal(esc(id),`<div class="between"><div><h1>${money(o.amount)}</h1><p>${esc(o.merchant)} · ${esc(o.provider)}</p></div>${badge(o.status)}</div>
    <div class="advice"><h3>${esc(o.issue)||'Reconciled'}</h3>${guidance(o)}${user.ai&&admin()?btn('ai','Request AI explanation','Sparkles')+'<div id="answer"></div>':''}</div>
    <h3>Source comparison</h3>${pairs({'Order status':esc(o.internal),'Gateway captures':money(o.captured),'Fees':money(o.captured-o.refunded-o.net),
      'Refunds · actual / expected':money(o.refunded)+' / '+money(o.expected_refund),'Order net':money(o.net),
      'Settlement reference':esc(o.batch)||'Unlinked',['Batch net ('+(batch?.members||0)+' orders)']: money(batch?.expected),'Bank deposit':money(bank?.amount),
      'Difference':bank?money(bank.amount-batch.expected):'—'})}
    ${members.length>1?`<p>Batch members · ${members.map(m=>orderLink(m.id)).join(' ')}</p>`:''}
    ${reviewable?`<form id="review" class="review"><h3>Case review</h3>
    <input type="hidden" name="id" value="${id}"><input type="hidden" name="version" value="${esc(o.fingerprint)}">
    ${candidates.length?`<label>Possible deposits<select name="ref"><option value="">Choose verified reference</option>${candidates.map(c=>`<option value="${c.ref}">${c.ref} · ${money(c.amount)} · ${date(c.received)}</option>`).join('')}</select></label>`:''}
    <textarea required name="note" minlength="4" maxlength="500" placeholder="Record the evidence for your decision…" aria-label="Review note"></textarea>
    <div class="tools"><button class="btn primary" value="${o.status==='Resolved'?'reopen':'resolve'}">${o.status==='Resolved'?'Reopen':'Mark resolved'}</button>
    ${candidates.length?'<button class="btn" value="link">Link deposit</button>':''}</div><small>Closing a case records a decision. It never moves funds.</small></form>`:''}
    <h3>Transaction timeline</h3><ol>${timeline.sort((a,b)=>a.created-b.created).map(t=>`<li><b>${esc(t.title)}</b><small>${when(t.created)}${t.actor?' · '+esc(t.actor):''}</small><div>${esc(t.detail)}</div></li>`).join('')}</ol>
    <details><summary>Journal postings (${entries.length})</summary>${table(['Debit','Credit','Amount'],entries.map(e=>`<tr><td>${e.dr}</td><td>${e.cr}</td><td>${money(e.amount)}</td></tr>`))}</details>
    <details><summary>Gateway evidence (${events.length})</summary><pre>${esc(JSON.stringify(events,null,2))}</pre></details>`,true)
  if(soft)panel.querySelectorAll('details').forEach((d,i)=>d.open=expanded[i])
  panel.scrollTop=y
}
function help(){
  modal('Quick guide',`<h3>Investigate a payment</h3><p>Open any order. Compare the internal status, gateway operations and bank deposit. Times use IST and money is in INR.</p>
    <h3>Test delivery failures</h3><p>Run 100 duplicate deliveries in the playground. Open gateway evidence and confirm one capture. Then run Duplicate capture and compare the two payment IDs.</p>
    <h3>Review a discrepancy</h3><p>Resolve or reopen an exception with evidence. Changed financial evidence triggers a fresh review. Pending captures age after 30 minutes and settlements after 48 hours.</p>
    <h3>Explore the data</h3><p>Metrics compare calendar windows including today. Match rate measures matched orders divided by all orders. Resolved cases stay separate. “pp” means percentage points.</p>
    <a class="btn primary" href="#lab">Open playground</a>`)
}
async function click(e){
  const el=e.target.closest('[data-id],button,a,[data-action]')
  if(!el)return
  if(el.tagName==='A'){document.body.classList.remove('nav');panel.close();return}
  const [name,q]=route(),d=el.dataset
  if(d.id)return inspect(d.id)
  if(d.page)return go(name,{...q,page:d.page})
  if(d.status)return go('transactions',{status:d.status,days})
  if(d.chart){chart=d.chart;$('.plot').outerHTML=graph(stats.series,chart);return}
  if(d.sim){
    el.disabled=true
    try{const {id}=await api('simulate',{scenario:d.sim});await inspect(id)}
    finally{el.disabled=false}
    return
  }
  if(d.retry){await api('retry',{id:Number(d.retry)});toast('Replay queued');return render()}
  switch(d.action){
    case 'close':return panel.close()
    case 'nav':return document.body.classList.toggle('nav')
    case 'guide':return help()
    case 'alerts':return modal('Alerts',`<a class="alert" href="#cases?status=Exception">${stats.open} open exceptions ${I('ArrowRight')}</a><a class="alert" href="#jobs">${stats.dead} dead jobs · ${stats.active} active ${I('ArrowRight')}</a>`)
    case 'search':modal('Search transactions','<form id="find" class="tools"><input name="search" placeholder="Order, merchant or reference…" required><button class="btn primary">Search</button></form>');return $('#find input').focus()
    case 'logout':await api('logout',{});return login()
    case 'more':return $('#more').classList.toggle('hide')
    case 'jobs':return go('jobs')
    case 'pause':await api('pause',{paused:!stats.paused});return render()
    case 'crash':await api('crash',{});toast('Worker interrupted · automatic restart scheduled');return
    case 'generate':await api('generate',{count:+$('#count').value});toast('Batch queued');return go('jobs')
    case 'reconcile':await api('reconcile',{});toast(stats.paused?'Queued · worker is paused':'Reconciliation queued');return render()
    case 'ai':{
      if(!confirm('Send de-identified case amounts and status to OpenAI for a draft explanation?'))return
      const answer=$('#answer');answer.textContent='Preparing a draft…'
      try{answer.textContent='AI draft · verify against records. '+(await api('explain',{id:drawerId})).answer}
      catch(err){answer.textContent=err.message}
      return
    }
    case 'import':modal('Import CSV',`<form id="upload"><p>Import orders first, followed by gateway payments and bank records. Use integer paise and ISO timestamps with timezone. Limit 2,000 rows.</p>
      <label>Source<select name="kind" id="kind">${Object.keys(user.formats).map(k=>'<option>'+k+'</option>').join('')}</select></label>
      <pre id="format">${user.formats.orders}</pre><input type="file" required accept=".csv,text/csv" name="file"><button class="btn primary">Import records</button></form>`)
  }
}
async function submit(e){
  e.preventDefault()
  const f=e.target,data=Object.fromEntries(new FormData(f))
  switch(f.getAttribute('id')){
    case 'login':await api('login',data);return start()
    case 'find':return go('transactions',data)
    case 'filter':return go(route()[0],data)
    case 'review':await api('review',{...data,action:e.submitter?.value||'resolve'});toast('Decision recorded');return inspect(data.id)
    case 'upload':{
      if(data.file.size>950000)throw Error('Use a file under 950 KB')
      const {count}=await api('import',{kind:data.kind,csv:await data.file.text()})
      panel.close();toast(count+' records imported');return render()
    }
  }
}
const safe=fn=>(...args)=>fn(...args).catch(err=>toast(err.message))
document.addEventListener('click',safe(click))
document.addEventListener('submit',safe(submit))
document.addEventListener('input',e=>{if(e.target.closest('#filter'))$('#filter').dataset.dirty='yes'})
document.addEventListener('change',e=>{
  if(e.target.id==='period'){days=+e.target.value;safe(render)()}
  if(e.target.id==='kind')$('#format').textContent=user.formats[e.target.value]
})
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&user){e.preventDefault();if(!panel.open)$('.search')?.click()}
  if(e.key==='Escape')document.body.classList.remove('nav')
})
window.onhashchange=()=>{panel.close();window.scrollTo(0,0);safe(render)()}
safe(start)()
