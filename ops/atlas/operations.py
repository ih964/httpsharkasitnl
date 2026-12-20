"""Operator actions for the existing Atlas bridge."""
import hashlib,json,time
from pathlib import Path
from urllib.parse import urlparse
from maintenance import STORE

def maintenance():
    try:return json.loads((STORE/'last.json').read_text())
    except (ValueError,OSError):return {}

def intake(provider,raw,selection=None):
    from app.campaigns import providers
    if provider not in providers.PROVIDERS or not isinstance(raw,str) or not 1<=len(raw.strip())<=12000:
        raise ValueError('Controleer platform en tekst')
    plan=providers.preview(raw,provider)
    if len(plan['items'])>30:raise ValueError('Maximaal 30 campagnes per selectie')
    rows=[]
    for i,it in enumerate(plan['items']):
        expired=it['closed'] or (it.get('deadline') or float('inf'))<=time.time()
        eligible=it['provider']==provider and not expired and it['status']=='Nieuw' and it['action']=='nieuw'
        token=hashlib.sha256(json.dumps([provider,i,it['checksum'],it['title'],it['detail_url']],ensure_ascii=False).encode()).hexdigest()
        rows.append(dict(title=it['title'][:140],state='Gesloten' if expired else it['status'] if provider==it['provider'] else 'Ander platform',
                         key=token if eligible else None,rate=it['rate_eur'],deadline=it.get('deadline')))
        if selection and token==selection and eligible:
            r=providers.apply(provider,[it],raw=it['text'],run_ai=False)
            if r['errors'] or not r['created']:raise ValueError('Controleer de import in Atlas voordat je opnieuw probeert')
            return {'message':'Campagne ingelezen. Controleer de regels.','cid':r['created'][0]}
    if selection is not None:raise ValueError('Geen nieuwe, open campagne. Controleer de lijst opnieuw.')
    return dict(rows=rows,message=f"{len(rows)} herkend · {len(plan['unrecognised'])} niet herkend")

def quality(e):
    issues=[]
    if e.get('duplicate_of'):issues.append('Mogelijk dubbel fragment')
    edl=e.get('edl') or {}
    length=sum(t['out']-t['in'] for t in edl.get('segments',[]))
    lines=edl.get('text') or []
    if not lines:issues.append('Geen tekstlaag')
    if any(not str(t.get('text','')).strip() or not 0<=t['t0']<t['t1']<=length+0.15 for t in lines):
        issues.append('Controleer tekst en timing')
    outputs=(e.get('preview') or {}).get('outputs') or {}
    if not outputs:issues.append('Geen gemeten video')
    for item in outputs.values():
        m=item.get('measured') or {}
        if m.get('ratio')!='9:16':issues.append('Controleer beeldverhouding')
        if not m.get('size') or abs((m.get('duration') or 0)-length)>0.5:issues.append('Controleer bestand en speelduur')
    return list(dict.fromkeys(issues))

def post_info(p):
    m=p.get('metric') or {}
    sub=p.get('submission') or {}
    return dict(id=p['id'],platform=p['platform'],status=p['status'],views=m.get('views'),valid_views=m.get('valid_views'),
                submitted=sub.get('status'),reason=sub.get('reject_reason'),updated=p.get('updated'),posted=p.get('posted_local'))

def manual_args(platform,b):
    domains={'instagram':'instagram.com','youtube':'youtube.com','facebook':'facebook.com','tiktok':'tiktok.com'}
    u=urlparse(str(b.get('permalink','')).strip())
    h=u.hostname or ''
    d=domains.get(platform)
    if not d or u.scheme!='https' or u.username is not None or not u.path.strip('/') or not (h==d or h.endswith('.'+d) or platform=='youtube' and h=='youtu.be'):
        raise ValueError('Gebruik de HTTPS-link van de geplaatste video op dit platform')
    return dict(permalink=u._replace(fragment='').geturl(),posted_local=b.get('posted_local'),sound_confirmed=b.get('sound_confirmed') is True)

def retryable(task):
    return task.get('kind')=='render_one' and task.get('status')=='fout' and any(
        k in str(task.get('error') or '').lower() for k in ('timeout','timed out','tijdelijk','temporarily unavailable'))

def services():
    import subprocess
    units=['harkas-desktop-commander','harkas-linux-tunnel','atlas-dev','harkas-clips-bridge','harkas-dashboard']
    states={}
    for flags,names in [(['--user'],units),([],['ollama','tailscaled','ssh.socket'])]:
        try:
            r=subprocess.run(['systemctl',*flags,'is-active',*names],capture_output=True,text=True,timeout=3)
            states.update(zip(names,r.stdout.splitlines()))
        except (OSError,subprocess.TimeoutExpired):pass
    return states
