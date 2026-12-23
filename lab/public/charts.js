export const fmt=n=>Number(n).toLocaleString('en-IN')
export const money=(n,short=false)=>{
  if(n==null)return '—'
  const x=Math.abs(n)/100
  return (n<0?'−':'')+'₹'+(short&&x>=1e7?(x/1e7).toFixed(2)+' Cr':short&&x>=1e5?(x/1e5).toFixed(2)+' L':
    short&&x>=1000?+(x/1000).toFixed(1)+'k':x.toLocaleString('en-IN',{maximumFractionDigits:2}))
}
export const date=(t,time=false)=>new Date(t).toLocaleString('en-GB',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',...(time?{hour:'2-digit',minute:'2-digit'}:{})})
export const icon=(name,size=18)=>`<svg width="${size}" height="${size}" class="icon" aria-hidden="true"><use href="./icons.svg#${name}"/></svg>`
const rate=r=>r.n?r.matched/r.n*100:0
const sum=rows=>rows.reduce((a,b)=>{for(const k in b)a[k]=(a[k]||0)+b[k];return a},{})
function line(data,x,y){
  // Monotone segments stay inside the range of each pair of samples.
  return data.map((v,i)=>i===0?`M${x(0)} ${y(v)}`:
    `C${x(i-.55)} ${y(data[i-1])} ${x(i-.45)} ${y(v)} ${x(i)} ${y(v)}`).join(' ')
}
function gradient(id,color){
  return `<defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity=".20"/><stop offset="100%" stop-color="${color}" stop-opacity=".01"/></linearGradient></defs>`
}
function spark(data,c,id){
  const min=Math.min(...data),range=Math.max(...data)-min||1
  const path=line(data,i=>i*84/(data.length-1),v=>30-(v-min)/range*26)
  return `<svg viewBox="-2 0 88 37" class="spark">${gradient(id,c)}
    <path d="${path} L84 36 L0 36Z" fill="url(#${id})"/><path d="${path}" fill="none" stroke="${c}" stroke-width="1.9" stroke-linecap="round"/></svg>`
}
const blue='#2466f6',green='#0da47a',orange='#ee972a',red='#e55667'
export function summary(series){
  const cur=series.slice(series.length/2),prev=series.slice(0,cur.length),a=sum(cur),b=sum(prev)
  const cards=[
    ['Total volume','IndianRupee',blue,x=>x.volume,n=>money(n,true)],
    ['Match rate','CircleCheck',green,rate,n=>n.toFixed(2)+'%'],
    ['Pending','Clock3',orange,x=>x.pending,fmt],
    ['Exceptions','CircleAlert',red,x=>x.exceptions,fmt]
  ]
  return `<div class="metrics">${cards.map(([label,ic,c,val,format],i)=>{
    const diff=val(a)-val(b),n=i===1?diff:100*diff/val(b)
    return `<article class="card metric" style="--tone:${c}">
      <div class="row"><i class="tile">${icon(ic,17)}</i>${label}</div>
      <strong>${format(val(a))}</strong>
      <div class="delta"><b class="${(diff>=0)===(i<2)?'good':'bad'}">${!isFinite(n)?'New':(diff>0?'↑ ':diff<0?'↓ ':'')+Math.abs(n).toFixed(1)+(i===1?' pp':'%')}</b> vs prior</div>
      ${spark(cur.map(val),c,'spark'+i)}</article>`
  }).join('')}</div>`
}
export function donut(series){
  const a=sum(series.slice(series.length/2))
  let p=0
  const items=[['Matched',a.matched,blue],['Pending',a.pending,orange],['Exception',a.exceptions,red],['Resolved',a.resolved,green]].filter(([,n],i)=>i<3||n)
  return `<article class="card breakdown"><h2>Reconciliation status</h2><div class="ring">
    <svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="51" fill="none" stroke="#f2f3f8" stroke-width="12"/>
    ${items.map(([,n,c])=>{
      const size=n/(a.n||1)*100,off=p;p+=size
      return `<circle cx="60" cy="60" r="51" pathLength="100" fill="none" stroke="${c}" stroke-width="12" stroke-dasharray="${Math.max(0,size-Math.min(.45,size*.2))} 100" stroke-dashoffset="${-off}" transform="rotate(-90 60 60)"/>`
    }).join('')}</svg><div><strong>${fmt(a.n)}</strong>Transactions</div></div>
    ${items.map(([name,n,c])=>`<button class="legend" data-status="${name}"><span class="dot" style="background:${c}"></span>${name==='Exception'?'Exceptions':name}<b>${fmt(n)}</b><span>${(n/(a.n||1)*100).toFixed(1)}%</span></button>`).join('')}
  </article>`
}
export function graph(series,key){
  const cur=series.slice(series.length/2),prev=series.slice(0,cur.length)
  const vals=cur.map(r=>r[key]),prior=prev.map(r=>r[key])
  const format=key==='n'?fmt:n=>money(n,true)
  const top=Math.max(1,...vals,...prior)*1.08
  const unit=Math.pow(10,Math.floor(Math.log10(top/4)))
  const max=Math.ceil(top/4/unit*2)*unit/2*4
  const x=i=>600*i/(cur.length-1),y=v=>197-192*v/max
  const path=line(vals,x,y)
  return `<article class="card plot"><div class="between"><h2>Transaction trends</h2>
    <div class="seg">${['volume','n'].map(k=>`<button data-chart="${k}" class="${key===k?'active':''}">${k==='n'?'Count':'Volume'}</button>`).join('')}</div></div>
    <div class="key row"><span></span>This period <span></span>Previous period</div>
    <div class="graph"><svg viewBox="0 0 600 200" preserveAspectRatio="none">
      ${gradient('area',blue)}
      ${Array.from({length:5},(_,i)=>`<path d="M0 ${y(i*max/4)}H600" stroke="#e8e9f1" stroke-dasharray="4 4"/>`).join('')}
      <path d="${path} L600 197 L0 197Z" fill="url(#area)"/>
      <path d="${line(prior,x,y)}" fill="none" stroke="#acb1c9" stroke-width="2" stroke-dasharray="5 5"/>
      <path d="${path}" fill="none" stroke="${blue}" stroke-width="2.8" stroke-linejoin="round"/>
    </svg>
    ${Array.from({length:5},(_,i)=>`<span class="axis y" style="top:${y(i*max/4)/2}%">${format(i*max/4)}</span>`).join('')}
    ${cur.map((r,i)=>`${i%(cur.length===30?5:cur.length===14?2:1)===0?`<span class="axis x" style="left:${x(i)/6}%">${date(r.time)}</span>`:''}
      <button aria-label="${date(r.time)} ${format(vals[i])}" class="point" style="left:${x(i)/6}%;width:${100/cur.length}%;--h:${y(vals[i])/2}%"><span style="${i>cur.length*.6?'right:55%':'left:55%'}">${date(r.time)}<b>${format(vals[i])}</b>Prior · ${format(prior[i])}</span></button>`).join('')}</div></article>`
}
