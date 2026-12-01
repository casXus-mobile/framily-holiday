# FRamily Hub layout smoke test — run before every push. Fails loudly on the classes of bugs we've shipped:
# dropped padding (invalid CSS), horizontal overflow, invisible text (fg≈bg), buttons/cards touching the screen edge,
# sheets without a close button, safe-area not applied.
import asyncio, sys, json, re
from playwright.async_api import async_playwright
URL=sys.argv[1] if len(sys.argv)>1 else 'http://localhost:8787/?me=t1'
JS=r"""
() => {
  const out=[]; const vw=document.documentElement.clientWidth;
  const lum=c=>{const m=c.match(/\d+(\.\d+)?/g); if(!m) return null; const [r,g,b]=m.map(Number); const f=v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)}; return .2126*f(r)+.7152*f(g)+.0722*f(b)};
  const alpha=c=>{const m=c.match(/rgba\([^)]*,\s*([\d.]+)\)/); return m?parseFloat(m[1]):1}; const bgOf=el=>{ while(el){ const c=getComputedStyle(el).backgroundColor; if(c&&c!=='transparent'&&alpha(c)>=.5) return c; el=el.parentElement;} return 'rgb(0,0,0)'; };
  document.querySelectorAll('#app>section').forEach(s=>{
    const cs=getComputedStyle(s); const pl=parseFloat(cs.paddingLeft), pt=parseFloat(cs.paddingTop);
    if(pl<16) out.push(`${s.id}: side padding ${pl}px (<16)`);
    if(pt<40) out.push(`${s.id}: top padding ${pt}px (<40) — pills will overlap`);
    { const wide=[...s.querySelectorAll('button,.btn,details,.ticker,label,input,h1,h2,h3,p')].filter(e=>e.getBoundingClientRect().right>vw+2); if(wide.length) out.push(`${s.id}: overflow: ${wide.slice(0,3).map(e=>e.tagName+'.'+e.className).join(', ')}`); }
    s.querySelectorAll('.btn,.btns,details,.ticker').forEach(el=>{ const r=el.getBoundingClientRect(); if(r.width&&(r.left<8||r.right>vw-8)) out.push(`${s.id}: ${el.className||el.tagName} touches edge (${Math.round(r.left)}..${Math.round(r.right)})`); });
    s.querySelectorAll('p,li,div,span,button,summary').forEach(el=>{ if(el.children.length>2||el.querySelector('img,svg')) return; const txt=(el.textContent||'').trim(); if(txt.length<4) return; const st=getComputedStyle(el); if(st.visibility==='hidden'||st.display==='none'||parseFloat(st.opacity)<.4) return; const fg=lum(st.color), bg=lum(bgOf(el)); if(fg==null||bg==null) return; const cr=(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05); if(cr<2.2&&el.getBoundingClientRect().height>0) out.push(`${s.id}: low contrast ${cr.toFixed(1)} "${txt.slice(0,40)}"`); });
  });
  const tabs=document.querySelector('#tabs>div'); if(tabs&&tabs.getBoundingClientRect().bottom>window.innerHeight+1) out.push('tabs below viewport');
  { const tb=tabs?tabs.getBoundingClientRect():null; ['#nav>div','#bar>div'].forEach(sel=>{ const el=document.querySelector(sel); const p=el&&el.closest('#nav,#bar'); if(!el||!p||p.classList.contains('hidden')) return; const r=el.getBoundingClientRect(); if(r.height<20) out.push(sel+' collapsed'); if(tb&&r.bottom>tb.top+1) out.push(`${sel} hidden behind tabs (bottom ${Math.round(r.bottom)} > tabs top ${Math.round(tb.top)})`); }); }
  return out;
}
"""
STANDALONE_JS="""Object.defineProperty(navigator,'standalone',{get:()=>true}); const _mm=window.matchMedia; window.matchMedia=q=>q.includes('display-mode: standalone')?{matches:true,media:q,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}}:_mm.call(window,q);
document.addEventListener('DOMContentLoaded',()=>{document.documentElement.style.setProperty('--sat','59px');document.documentElement.style.setProperty('--sab','34px')});"""
async def run(mode):
    probs=[]; errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path='/usr/bin/google-chrome')
        vp={'width':390,'height':844} if mode=='safari' else {'width':390,'height':844+100}  # standalone: no browser chrome, full screen
        ctx=await b.new_context(viewport=vp,device_scale_factor=2,is_mobile=True,has_touch=True)
        pg=await ctx.new_page()
        await pg.add_init_script(path='/tmp/stub2.js')
        await pg.add_init_script(STANDALONE_JS if mode=='standalone' else "document.addEventListener('DOMContentLoaded',()=>{document.documentElement.style.setProperty('--sat','0px');document.documentElement.style.setProperty('--sab','0px')})")
        pg.on('pageerror',lambda e:errs.append('JS error: '+str(e)))
        await pg.goto(URL); await pg.wait_for_timeout(2500)
        await pg.evaluate("try{rs('topgolf').status='in';rs('topgolf').players=2;rs('bowling').status='in';rs('bowling').headcount=2;S.done=true;updateBar();updateNav()}catch(e){}"); await pg.wait_for_timeout(300)
        probs=await pg.evaluate(JS)
        try:
            await pg.evaluate("S.lang='es'; render();0"); await pg.wait_for_timeout(500)
            if not await pg.evaluate("/Toca|Me apunto|reuniones/i.test(document.body.innerText)"): probs.append('ES pass: page did not switch to Spanish')
            esp=await pg.evaluate(JS); probs+= ['ES: '+x for x in esp]
            for tab in ['framily','me']:
                await pg.evaluate("setTab('%s');0"%tab); await pg.wait_for_timeout(400); esp=await pg.evaluate(JS); probs+=['ES/%s: '%tab+x for x in esp]
            await pg.evaluate("setTab('home');S.lang='en';render();0"); await pg.wait_for_timeout(300)
        except Exception as e: probs.append(f'ES pass: {str(e).splitlines()[0][:80]}')
        sw=await pg.evaluate('[document.documentElement.scrollWidth,document.documentElement.clientWidth,document.body.scrollWidth]')
        # copy parity: every EN key exists in ES (and the reverse); no used key is missing in either language (shipped broken Nov 29 1129.1720)
        try:
            import re as _re
            used=sorted(set(_re.findall(r'\bL\.([a-zA-Z_][a-zA-Z0-9_]*)',open('/home/claude/framilyfun.github.io/index.html').read())))
            par=await pg.evaluate("(u)=>{const en=T.en,es=T.es;return {a:Object.keys(en).filter(k=>!(k in es)),b:Object.keys(es).filter(k=>!(k in en)),c:u.filter(k=>!(k in es)),d:u.filter(k=>!(k in en))}}",used)
            if par['a']: probs.append('ES missing keys: '+', '.join(par['a'][:8])+(' …' if len(par['a'])>8 else ''))
            if par['b']: probs.append('EN missing keys: '+', '.join(par['b'][:8]))
            if par['c'] or par['d']: probs.append('used but undefined: '+', '.join((par['c']+par['d'])[:8]))
        except Exception as e: probs.append(f'parity: {str(e).splitlines()[0][:80]}')
        if sw[0]>sw[1]+1 or sw[2]>sw[1]+1: probs.append(f'page wider than screen → iOS zooms out (doc {sw[0]}, body {sw[2]} vs {sw[1]})')
        # every sheet must expose a close button
        for opener in ["showShare()","openAddPerson()","openHostSheet('christmas')","copyLink('topgolf','abc',['topgolf'])"]:
            try:
                await pg.evaluate("S.hosts=['christmas'];"+opener); await pg.wait_for_timeout(500)
                ok=await pg.evaluate("!!document.querySelector('.modal .mclose')")
                if not ok: probs.append(f'sheet without close: {opener}')
                await pg.evaluate("document.querySelectorAll('.modal').forEach(m=>m.remove())")
            except Exception as e: probs.append(f'{opener}: {e}')
        # first-tap test: every CTA must respond on the very first tap after load, no refresh
        pg2=await ctx.new_page(); await pg2.add_init_script(path='/tmp/stub2.js'); await pg2.add_init_script(STANDALONE_JS if mode=='standalone' else ''); pg2.on('pageerror',lambda e:errs.append('JS error (tap test): '+str(e)))
        await pg2.goto(URL.split('#')[0]+'#bowling'); await pg2.wait_for_timeout(2500)
        async def tap(sel,check,label):
            try:
                await pg2.tap(sel,timeout=4000); await pg2.wait_for_timeout(500)
                ok=await pg2.evaluate(check)
                if not ok: probs.append(f'first tap did nothing: {label}')
            except Exception as e: probs.append(f'first tap failed: {label} ({str(e).splitlines()[0][:60]})')
        await tap("#ev-bowling [data-rsvp][data-st=in]","rs('bowling').status==='in'","I'm in")
        await tap("#ev-bowling [data-bf1]","!!document.querySelector('.modal')","Bring a friend")
        await pg2.evaluate("document.querySelectorAll('.modal').forEach(m=>m.remove())")
        await tap("#ev-bowling [data-ask]","!!document.querySelector('.modal')","Ask a question")
        await pg2.evaluate("document.querySelectorAll('.modal').forEach(m=>m.remove())")
        await pg2.evaluate("rs('thanksgiving').status='in';rerenderEvent('thanksgiving');document.querySelector('#app').scrollTop=document.getElementById('ev-thanksgiving').offsetTop;document.getElementById('ev-thanksgiving').scrollTop=9999"); await pg2.wait_for_timeout(400)
        await tap("#ev-thanksgiving [data-bring-toggle]","!!document.querySelector('#ev-thanksgiving [data-bring-save],#ev-thanksgiving [data-bring-more]')","Bringing a dish")
        await tap("#tabs [data-tab=me]","S.tab==='me'","Me tab")
        # birthday wheels: month/day, year optional; selection must round-trip
        try:
            await pg2.evaluate("window.__v=null;pickWheels('Birthday','sub','03-14',{noYear:true}).then(v=>window.__v=v);0"); await pg2.wait_for_timeout(400)
            await pg2.screenshot(path=f'/tmp/wheels_{mode}.png')
            await pg2.evaluate("document.querySelector('#whD').scrollTop=36*20"); await pg2.wait_for_timeout(250)
            await pg2.evaluate("document.querySelector('#whOk').click()"); await pg2.wait_for_timeout(200)
            v=await pg2.evaluate("window.__v")
            if v!='03-21': probs.append(f'birthday wheels returned {v}, expected 03-21')
            await pg2.evaluate("window.__v2=null;pickWheels('Anniv','','2012-06-09').then(v=>window.__v2=v);0"); await pg2.wait_for_timeout(400)
            await pg2.evaluate("document.querySelector('#whOk').click()"); await pg2.wait_for_timeout(200)
            v2=await pg2.evaluate("window.__v2")
            if v2!='2012-06-09': probs.append(f'anniversary wheels returned {v2}, expected 2012-06-09')
        except Exception as e: probs.append(f'wheels: {str(e).splitlines()[0][:80]}')
        await b.close()
    probs=errs+probs
    seen=set(); probs=[x for x in probs if not (x in seen or seen.add(x))]
    return [f'[{mode}] {x}' for x in probs]
async def main():
    allp=[]
    for mode in ('safari','standalone'): allp+=await run(mode)
    print('\n'.join(allp) if allp else 'SMOKE OK (safari + home-screen)'); sys.exit(1 if allp else 0)
asyncio.run(main())
