"""Dell 3500 local Atlas resource limits, shared across processes."""
import fcntl, shutil, time
from pathlib import Path

PAUSE_C=95
STATE=Path.home()/'.cache'/'atlasclips'/'cooldown'

def cpu_temp():
    readings=[]
    for hw in Path('/sys/class/hwmon').glob('hwmon*'):
        try:
            if (hw/'name').read_text().strip()!='coretemp':continue
            readings.extend(int(p.read_text())/1000 for p in hw.glob('temp*_input'))
        except (ValueError,OSError):continue
    return max((t for t in readings if 0<t<130),default=None)

def sample():
    t=cpu_temp()
    try:
        ram=next(int(l.split()[1]) for l in Path('/proc/meminfo').read_text().splitlines() if l.startswith('MemAvailable:'))/2**20
    except (ValueError,OSError,StopIteration,IndexError):ram=0
    return evaluate(t,ram,shutil.disk_usage('/').free/2**30,time.monotonic())

def evaluate(t,ram,disk,now):
    STATE.parent.mkdir(exist_ok=True,parents=True,mode=0o700)
    hot=t is None or t>=PAUSE_C
    with STATE.open('a+') as f:
        fcntl.flock(f,fcntl.LOCK_EX)
        f.seek(0)
        old=f.read()
        try: since=float(old) if old else None
        except ValueError:since=-1
        if hot:since=-1
        elif since is not None:
            if t>=62:since=-1
            elif since<0 or since>now:since=now
            elif now-since>=60:since=None
        new='' if since is None else str(since)
        if old!=new:
            f.seek(0)
            f.truncate()
            f.write(new)
            f.flush()
    reason=('CPU-sensor ontbreekt. Verwerking geblokkeerd.' if t is None else
            'Te warm. Verwerking gepauzeerd tot de CPU is afgekoeld.' if hot else
            'Afkoelperiode actief. Hervat gepauzeerde taken daarna handmatig.' if since is not None else
            'Minder dan 6 GB schijfruimte.' if disk<6 else
            'Minder dan 2 GB RAM beschikbaar.' if ram<2 else
            'CPU warm. Nieuwe verwerkingen wachten tot onder 70 °C.' if t>=70 else '')
    return dict(pause_at=PAUSE_C,reason=reason,temperature=t,available=round(ram,2),pause=since is not None or disk<6 or ram<2,ai=not reason and ram>=9)
