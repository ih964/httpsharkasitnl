"""Outbound Harkas Admin bridge. Run as the Atlas user, never root."""
import threading
import operations as ops
import base64, json, os, re, shutil, subprocess, time, sys
from pathlib import Path
from urllib.request import Request, build_opener, ProxyHandler, HTTPRedirectHandler
from urllib.error import HTTPError
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
API = 'http://127.0.0.1:8787/api/'
DB = 'https://uqkrxzlkvjdmebsbdrmb.supabase.co/rest/v1/rpc/clips_device'
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args): return None
client=build_opener(ProxyHandler({}),NoRedirect())
def call(url, body=None, method=None, headers=None, timeout=25):
    req=Request(url,json.dumps(body).encode() if body is not None else None,
                {'Content-Type':'application/json',**(headers or {})},method=method)
    with client.open(req,timeout=timeout) as r: return json.load(r)
def rpc(op,**p):
    return call(DB,dict(secret=(ROOT/'device.key').read_text().strip(),op=op,p=p),
                headers={'apikey':(ROOT/'public.key').read_text().strip()})
def fields(x,keys):return {k:x.get(k) for k in keys.split()}
sys.path.insert(0,str(ROOT.parent/'source'))
from app import atlas_guard as guard
def temp():return guard.cpu_temp()
def pause_unsafe(state):
    if not state['pause']:return
    for g in call(API+'campaigns',timeout=4)['groups']:
        for row in g['rows']:
            cid=row['id']
            for task in detail(cid)['tasks']:
                if task['status'] in ('wacht','bezig'):
                    call(API+'campaigns/'+cid+'/tasks/'+task['id']+'/pauze',{},timeout=4)
                    print('resource pause',flush=True)
def watchdog():
    while True:
        try:pause_unsafe(guard.sample())
        except Exception as exc:print('watchdog',type(exc).__name__,flush=True)
        time.sleep(3)
def stats():
    m={line.split(':')[0]:int(line.split()[1]) for line in Path('/proc/meminfo').read_text().splitlines() if line.startswith(('MemAvailable:','MemTotal:'))}
    disk=shutil.disk_usage('/')
    return dict(guard=guard.sample(),temperature=temp(),ram=round((m['MemTotal']-m['MemAvailable'])/1048576,1),total=round(m['MemTotal']/1048576,1),
                free=round(disk.free/2**30,1),disk=round(disk.total/2**30,1),load=round(os.getloadavg()[0],2),
                cpu=os.cpu_count(),fan=[int(p.read_text()) for p in Path('/sys/class/hwmon').glob('hwmon*/fan*_input')])
def detail(cid):
    return call(API+'campaigns/'+cid)
def config():
    file=ROOT/'modes.json'
    return json.loads(file.read_text()) if file.exists() else {}
def persist(m):
    tmp=ROOT/'modes.tmp'
    tmp.write_text(json.dumps(m))
    tmp.replace(ROOT/'modes.json')
def automate(s):
    if s.get('error') or s.get('guard',{}).get('reason') or s.get('temperature') is None or s['temperature']>=70 or s['free']<6:return
    modes=config()
    if any(t['status'] in ['wacht','bezig','gepauzeerd'] for c in s['campaigns'] for t in c['tasks']):return
    for c in s['campaigns']:
        cid=c['id']
        rule=modes.get(cid,{})
        if not c['confirmed'] or rule.get('mode') not in ['semi','auto'] or not c['dest']['chosen']:continue
        t=c['tasks'][0] if c['tasks'] else {}
        if rule['mode']=='auto' and ops.retryable(t) and not rule.get('retried') and s['guard'].get('ai'):
            rule['retried']=t['id']
            persist(modes)
            try:
                execute(dict(action='opnieuw_mislukt',args=dict(cid=cid,id=t['id'])))
                rule['note']='Tijdelijke renderfout. Eenmalig opnieuw gestart.'
            except Exception:
                rule['note']='Herstart mislukt. Controleer de taak.'
            persist(modes)
            return
        if not s['guard'].get('ai'):continue
        if c['next']['key']=='maak' and not rule.get('attempted'):
            rule['attempted']=True
            persist(modes)
            try:
                execute(dict(action='generate',args=dict(cid=cid,type=rule['type'],count=rule['count'],target=rule['target'])))
                rule['note']='Montage aangevraagd'
            except Exception:
                rule['note']='Montage geweigerd. Controleer materiaal en regels.'
            persist(modes)
            return
        if rule['mode']=='auto':
            for x in c['exports']:
                key=x['id']+'-'+str(x['updated'])
                if x['approved'] or key in rule.get('checked',[]):continue
                rule.setdefault('checked',[]).append(key)
                persist(modes)
                try:rule['note']=execute(dict(action='check',args=dict(cid=cid,id=x['id'],updated=x['updated'])))['message']
                except Exception:rule['note']='Controle mislukt. Bekijk de export.'
                persist(modes)
                return

def channel_status(social):
    # Only share connection flags. Zernio supports project clips, not campaigns.
    flags = {p: (social.get(p) or {}).get('connected') is True
             for p in ('instagram', 'facebook', 'youtube', 'zernio')}
    flags['tiktok'] = (social.get('tiktok') or {}).get('native_connected') is True
    return flags

def snapshot():
    s=stats()
    s.update(release=4,backup=ops.maintenance(),services=ops.services())
    try: s['models']=[m['name'] for m in call('http://127.0.0.1:11434/api/tags',timeout=3)['models']]
    except Exception: s['models']=[]
    groups=call(API+'campaigns')['groups']
    social=call(API+'social')
    s['channels']=channel_status(social)
    s['providers']={g['name']:bool(g.get('connected')) for g in groups}
    s['campaigns']=[]
    for group in groups:
        for row in group['rows']:
            d=detail(row['id'])
            c=fields(d['campaign'],'id name provider status demo montage_type updated')
            c.update(mode=config().get(c['id'],{}),next=fields(d['next'],'key label hint'),money=fields(d['money'],'estimate_cents approved_cents paid_cents open_cents'),
                confirmed=d['rules_confirmed'],dest=d['destinations'],bounds=d['bounds'],
                rules=[r['text'] for r in d['rules'] if r['active']],
                tasks=[fields(t,'id kind status progress detail error created') for t in d['tasks'][:15]],
                assets=[fields(x,'name kind rights missing') for x in d['assets']],
                posts=[ops.post_info(x) for x in d['posts']],
                exports=[fields(x,'id edit_id platform caption status approved updated') for x in d['exports']],edits=[])
            for e in d['edits']:
                ed=fields(e,'id idx status error updated')
                ed['issues']=ops.quality(e) if e['status']=='klaar' else []
                ed['texts']=e['edl'].get('text',[])
                ed['duration']=round(sum(x['out']-x['in'] for x in e['edl']['segments']),2)
                c['edits'].append(ed)
            s['campaigns'].append(c)
    return s
def check(ok,msg):
    if not ok: raise ValueError(msg)
def execute(j):
    a,b=j['action'],j['args']
    def ident(k):
        x=b.get(k,'')
        check(isinstance(x,str) and re.fullmatch('[a-zA-Z0-9_-]{1,64}',x),'Ongeldige selectie')
        return x
    def text(k,limit):
        x=b.get(k,'')
        check(isinstance(x,str) and 0<len(x.strip())<=limit,'Vul '+k+' in')
        return x.strip()
    if a=='status':return {'message':'3500 bereikbaar','temperature':temp()}
    if a=='backup':
        import sqlite3,datetime
        folder=ROOT/'backup'
        folder.mkdir(exist_ok=True,mode=0o700)
        target=folder/(datetime.date.today().isoformat()+'.sqlite3')
        with sqlite3.connect('file:../source/data/campaigns.sqlite3?mode=ro',uri=True) as src,sqlite3.connect(target) as dst:
            src.backup(dst)
            check(dst.execute('pragma quick_check').fetchone()[0]=='ok','Back-upcontrole mislukt')
        return {'message':'Atlas-campagnedatabase lokaal gecontroleerd en opgeslagen'}
    if a=='intake':
        check(b.get('selection') is None or b.get('confirmed') is True,'Bevestig de selectie')
        return ops.intake(b.get('provider'),text('raw',12000),b.get('selection'))
    if a=='create':
        check(b.get('provider') in ['cliphub','cliparmy','clippers'],'Onbekend platform')
        c=call(API+'campaigns',dict(name=text('name',120),provider=b['provider']))
        return {'message':'Campagne aangemaakt','cid':c['id']}
    cid=ident('cid')
    d=detail(cid)
    url=API+'campaigns/'+cid+'/'
    def send(path,p=None,method='POST'):return call(url+path,p or {},method)
    def item(group):
        x=next((x for x in d[group] if x['id']==ident('id')),None)
        check(x is not None,'Niet in deze campagne')
        if group in ('edits','exports'):check(x['updated']==b.get('updated'),'Versie gewijzigd. Vernieuw eerst.')
        return x
    if a in ('generate','edit','source','brief','plan','hervat','opnieuw_mislukt'):
        state=guard.sample()
        check(not state['reason'],state['reason'])
        if a in ('generate','plan'):check(state['ai'],'Minimaal 9 GB RAM beschikbaar voor AI vereist')
    if a=='mode':
        rules=config()
        check(b.get('mode') in ['hand','semi','auto'],'Onbekende stand')
        check(b.get('type') in ['A','B','C'] and 1<=int(b['count'])<=5 and 5<=int(b['target'])<=90,'Controleer je keuzes')
        rules[cid]=fields(b,'mode count target type')
        persist(rules)
        return {'message':'Automatisering opgeslagen'}
    if a=='preview':
        e=item('edits')
        check(e['status']=='klaar','Video nog niet klaar')
        name=Path(e['preview']['preview']).name
        check(re.fullmatch(r'[A-Za-z0-9_-]+\.mp4',name),'Ongeldige video')
        with client.open(url+'file/edits/'+name,timeout=30) as r:
            size=int(r.headers['Content-Length'])
            check(0<size<=96*1024**2,'Video groter dan 96 MB')
            n=0
            while chunk:=r.read(393216):
                rpc('part',id=j['id'],idx=n,data=base64.b64encode(chunk).decode())
                n+=1
        return dict(message='Video klaar',parts=n,size=size,clip=e['id'],updated=e['updated'],cidPreview=cid)
    if a=='plan':
        sys.path.insert(0,str(ROOT.parent/'source'))
        from app.ollama_adapter import generate
        prompt='Geef in het Nederlands een kort montageadvies. Voer niets uit. Campagne: '+d['campaign']['name']+' Vraag: '+text('question',500)
        return dict(message=generate(prompt,context=2048,tokens=220,timeout=160))
    if a=='brief':
        sys.path.insert(0,str(ROOT.parent/'source'))
        from app.campaigns import core
        core.import_brief(cid,text('text',12000),run_ai=False)
    elif a=='confirm' and b.get('review'):
        x=item('exports')
        path='exports/'+x['id']
        plan=call(url+path)
        permitted={i['key']:i['text'] for i in plan['check']['items'] if i.get('key') and i['status']=='controle'}
        check(permitted and b['review']==permitted,'Controles gewijzigd. Controleer opnieuw.')
        if 'participation' in permitted:send('confirmations',dict(key='participation',value=True))
        send(path,{'human':{k:True for k in permitted if k!='participation'}},'PATCH')
    elif a=='confirm':
        check(b.get('rules')==[r['text'] for r in d['rules'] if r['active']],'Regels gewijzigd')
        send('confirm')
    elif a=='destinations':send('destinations',dict(platforms=b['platforms']),'PUT')
    elif a=='source':
        link=text('url',2000)
        check(urlparse(link).scheme=='https' and b.get('rights') is True,'Bevestig de gebruiksrechten')
        send('assets/link',dict(url=link,rights='toegestaan'))
    elif a=='generate':
        check(b.get('type') in ['A','B','C'] and 1<=int(b['count'])<=5 and 5<=int(b['target'])<=90,'Controleer de montagekeuzes')
        check(not any(t['status'] in ['wacht','bezig','gepauzeerd'] for t in d['tasks']),'Er staat al een taak open')
        send('generate',dict(type=b['type'],count=int(b['count']),target=int(b['target'])))
    elif a in ['stop','hervat','pauze','opnieuw_mislukt']:
        t=item('tasks')
        check(t['status'] in {'stop':['wacht','bezig','gepauzeerd'],'pauze':['bezig','wacht'],'hervat':['gepauzeerd'],'opnieuw_mislukt':['fout']}[a],'Taakstatus gewijzigd')
        send('tasks/'+t['id']+'/'+a)
    elif a=='edit':
        e=item('edits')
        ts=e['edl']['text']
        check(len(ts)==len(b['lines']) and all(isinstance(t,str) and 0<len(t.strip())<=200 for t in b['lines']),'Controleer ondertitels')
        send('edits/'+e['id'],dict(text=[dict(t,text=v) for t,v in zip(ts,b['lines'])]),'PATCH')
    elif a in ['check','caption','approve','schedule','manual']:
        x=item('exports')
        path='exports/'+x['id']
        if a=='caption':send(path,dict(caption=text('caption',5000)),'PATCH')
        elif a=='check':
            plan=send(path+'/check')
            return {'ref':x['id'],'review':{i['key']:i['text'] for i in plan['check']['items'] if i.get('key') and i['status']=='controle'},'message':' · '.join(i['text'] for i in plan['check']['items'] if i['status']!='ok')[:1500] or 'Controle geslaagd'}
        else:
            check(not d['campaign']['demo'] and b.get('confirmed') is True,'Niet toegestaan voor demo’s of zonder bevestiging')
            if a=='manual':
                check(x['approved'],'Keur de clip eerst goed')
                send(path+'/manual-post',ops.manual_args(x['platform'],b))
            elif a=='approve':send(path+'/approve')
            else:
                check(x['approved'] and re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d',b['when']),'Keur de clip goed en kies een tijdstip')
                check(channel_status(call(API+'social')).get(x['platform']), 'Koppel eerst het publicatiekanaal')
                send(path+'/schedule',dict(when=b['when'],tiktok_mode='draft' if x['platform']=='tiktok' else 'public'))
    elif a=='submission':
        post=item('posts')
        check(not d['campaign']['demo'] and b.get('confirmed') is True and post.get('submission'),'Geen inzending')
        check(post['submission']['status']==b.get('previous'),'Status gewijzigd')
        check(b.get('status') in ('open','ingediend','goedgekeurd','afgewezen','uitbetaald'),'Controleer de status')
        send('posts/'+post['id']+'/submission',dict(status=b['status'],reject_reason=text('reason',500) if b['status']=='afgewezen' else ''),'PATCH')
    elif a=='metrics':
        post=item('posts')
        check(0<=int(b['views'])<=10**10,'Ongeldige views')
        send('posts/'+post['id']+'/metrics',dict(views=int(b['views'])))
    else: raise ValueError('Opdracht niet beschikbaar')
    return {'message':'Verwerkt door Atlas'}
def main():
    os.chdir(ROOT)
    threading.Thread(target=watchdog,daemon=True).start()
    last=0
    while True:
        try:
            now=time.monotonic()
            payload={}
            if now-last>=25:
                try:payload['data']=snapshot()
                except Exception as exc:
                    print('snapshot',type(exc).__name__,flush=True)
                    payload['data']={'error':'Atlas reageert niet',**stats()}
                last=now
            j=rpc('poll',**payload)
            if not j and payload:automate(payload['data'])
            if j:
                try:
                    result=execute(j)
                    ok=True
                except HTTPError as ex:
                    ok=False
                    try: msg=json.load(ex).get('detail')
                    except Exception: msg=None
                    result={'message':msg[:300] if isinstance(msg,str) else 'Atlas heeft de actie geweigerd'}
                except Exception as ex:
                    ok=False
                    result={'message':str(ex)[:250] if isinstance(ex,ValueError) else 'Controleer Atlas: '+type(ex).__name__}
                rpc('finish',id=j['id'],ok=ok,result=result)
                print(j['action'],ok,flush=True)
                last=0
                continue
        except Exception as ex:print('poll',type(ex).__name__,getattr(ex,'code',''),flush=True)
        time.sleep(10)
if __name__=='__main__':main()
