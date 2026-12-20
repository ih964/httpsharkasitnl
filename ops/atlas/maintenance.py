"""Local Atlas snapshots. Never delete working media or credentials."""
import hashlib, json, os, shutil, sqlite3, tempfile, time
from pathlib import Path
from contextlib import closing
ROOT=Path(__file__).resolve().parent
SRC=ROOT.parent/'source'
STORE=ROOT.parent/'verified-backups'
UNITS=Path.home()/'.config/systemd/user'

def digest(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()

def verify(folder):
    manifest=json.loads((folder/'manifest.json').read_text())
    for name,value in manifest.items():
        p=folder/name
        if not p.resolve().is_relative_to(folder.resolve()) or digest(p)!=value:
            raise ValueError('Back-upcontrole mislukt')
    with closing(sqlite3.connect((folder/'source/data/campaigns.sqlite3').as_uri()+'?mode=ro',uri=True)) as db:
        if db.execute('pragma integrity_check').fetchall()!=[('ok',)]:raise ValueError('SQLite beschadigd')
        db.execute('select count(*) from campaigns').fetchone()
    for name in ['source/app/server.py','admin-bridge/bridge.py']:
        compile((folder/name).read_bytes(),name,'exec')
    return len(manifest)

def backup():
    os.umask(0o077)
    STORE.mkdir(exist_ok=True,mode=0o700)
    files={}
    for p in SRC.rglob('*'):
        parts=p.relative_to(SRC).parts
        if any(x.startswith('.') or x=='__pycache__' for x in parts) or p.is_symlink() or not p.is_file():continue
        if parts[0]=='data' and parts[1] not in ('campaigns','jobs','music','posts.json'):continue
        files[str(p.relative_to(ROOT.parent))]=p
    for name in ('bridge.py','maintenance.py','modes.json','operations.py'):
        if (ROOT/name).is_file():files['admin-bridge/'+name]=ROOT/name
    for pattern in ['atlas-dev.service','atlas-dev.service.d/*.conf','harkas-clips-bridge.service','harkas-atlas-backup.*']:
        for p in UNITS.glob(pattern):files['units/'+str(p.relative_to(UNITS))]=p
    needed=sum(p.stat().st_size for p in files.values())+(SRC/'data/campaigns.sqlite3').stat().st_size
    if shutil.disk_usage(STORE).free<needed*2+6*2**30:raise ValueError('Onvoldoende ruimte voor back-up en hersteltest')
    with tempfile.TemporaryDirectory(dir=STORE) as tmp:
        stage=Path(tmp)/'snapshot'
        target=stage/'source/data/campaigns.sqlite3'
        target.parent.mkdir(parents=True)
        with closing(sqlite3.connect((SRC/'data/campaigns.sqlite3').as_uri()+'?mode=ro',uri=True)) as src,closing(sqlite3.connect(target)) as dst:
            if src.execute("select 1 from tasks where status in ('bezig','wacht') limit 1").fetchone():raise ValueError('Montage actief')
            src.backup(dst)
            dst.execute('pragma journal_mode=delete')
        for name,p in files.items():
            dest=stage/name
            dest.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(p,dest)
        manifest={str(p.relative_to(stage)):digest(p) for p in stage.rglob('*') if p.is_file()}
        if any(digest(p)!=manifest[n] for n,p in files.items()):raise ValueError('Bron gewijzigd tijdens kopie')
        (stage/'manifest.json').write_text(json.dumps(manifest,sort_keys=True))
        restored=Path(tmp)/'restore'
        shutil.copytree(stage,restored)
        count=verify(restored)
        existing=sorted(STORE.glob('atlas-????????-??????'))
        if existing and (existing[-1]/'manifest.json').read_bytes()==(stage/'manifest.json').read_bytes():
            verify(existing[-1])
            final=existing[-1]
        else:
            final=STORE/time.strftime('atlas-%Y%m%d-%H%M%S')
            stage.rename(final)
            for old in existing[:-2]:
                if old.is_dir() and not old.is_symlink() and (old/'manifest.json').is_file():shutil.rmtree(old)
        result=dict(verified=int(time.time()),files=count,name=final.name)
        tmpfile=STORE/'last.tmp'
        tmpfile.write_text(json.dumps(result))
        tmpfile.replace(STORE/'last.json')
        return result

if __name__=='__main__':print(backup())
