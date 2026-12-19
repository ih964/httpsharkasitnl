"""Local Ollama transport for AtlasClips. No cloud fallback."""
import base64
import json
import os
import threading
import fcntl
import stat
from contextlib import contextmanager
from pathlib import Path
from urllib.request import Request, build_opener, ProxyHandler
from urllib.error import URLError

BASE_URL = 'http://127.0.0.1:11434'
TEXT_MODEL = os.getenv('ATLAS_TEXT_MODEL', 'qwen3:8b')
VISION_MODEL = os.getenv('ATLAS_VISION_MODEL', 'qwen2.5vl:7b')
_LOCK = threading.Lock()
_OPENER = build_opener(ProxyHandler({}))

MAX_CONTEXT = 6144
MAX_TOKENS = 2048
MIN_AVAILABLE_KIB = 9 * 1024 * 1024
MAX_IMAGE_BYTES = 8 * 1024 * 1024

@contextmanager
def _resource_slot():
    # Shared by all Atlas processes running under the same Linux user.
    directory = Path.home() / '.cache' / 'atlasclips'
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(directory / 'ollama.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise OllamaError('Ongeldig lockbestand.')
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise OllamaError('AI is bezet; probeer later opnieuw.') from exc
        yield
    finally:
        os.close(fd)


def _check_memory():
    try:
        fields = Path('/proc/meminfo').read_text().splitlines()
        available = next(int(line.split()[1]) for line in fields if line.startswith('MemAvailable:'))
    except (OSError, ValueError, StopIteration, IndexError) as exc:
        raise OllamaError('Beschikbaar geheugen niet meetbaar.') from exc
    if available < MIN_AVAILABLE_KIB:
        raise OllamaError('Onvoldoende vrij geheugen voor lokale AI.')


class OllamaError(ValueError):
    """Inference or local transport failed."""


def _guarded_generate(body,timeout):
    from . import atlas_guard
    import http.client, socket
    state=atlas_guard.sample()
    if not state['ai']:raise OllamaError(state['reason'] or 'Onvoldoende geheugen')
    conn=http.client.HTTPConnection('127.0.0.1',11434,timeout=timeout)
    done=threading.Event()
    interrupted=threading.Event()
    def monitor(sock):
        while not done.wait(1):
            try:
                if not atlas_guard.sample()['pause']:continue
            except Exception:pass
            interrupted.set()
            try:sock.shutdown(socket.SHUT_RDWR)
            except OSError:pass
            return
    try:
        conn.connect()
        threading.Thread(target=monitor,args=(conn.sock,),daemon=True).start()
        conn.request('POST','/api/generate',body,{'Content-Type':'application/json'})
        with conn.getresponse() as r:
            if r.status!=200:raise OllamaError('Ollama niet beschikbaar')
            return json.load(r)
    except (OSError,http.client.HTTPException,ValueError) as exc:
        raise OllamaError('AI afgebroken door systeembewaking.' if interrupted.is_set() else 'Lokale AI-aanroep mislukt.') from exc
    finally:
        done.set()
        conn.close()

def _request(path, payload=None, timeout=5):
    body = None if payload is None else json.dumps(payload).encode('utf-8')
    request = Request(BASE_URL + path, data=body, headers={'Content-Type': 'application/json'})
    if path=='/api/generate':
        return _guarded_generate(body,timeout)
    try:
        with _OPENER.open(request, timeout=timeout) as response:
            result = json.load(response)
    except (OSError, URLError, ValueError) as exc:
        raise OllamaError('Lokale Ollama-aanroep mislukt.') from exc
    if not isinstance(result, dict) or result.get('error'):
        raise OllamaError('Ollama gaf een ongeldig antwoord.')
    return result


def ready(vision=False):
    try:
        models = _request('/api/tags').get('models', [])
        return any(isinstance(m, dict) and m.get('name', m.get('model')) == (VISION_MODEL if vision else TEXT_MODEL) for m in models)
    except (OllamaError, TypeError):
        return False


def generate(prompt, *, schema=None, images=(), context=4096, tokens=240,
             temperature=0.2, seed=42, timeout=240):
    """Return text, preserving caller validation and original prompt framing."""
    images = tuple(images)
    if not 1 <= context <= MAX_CONTEXT or not 1 <= tokens <= MAX_TOKENS:
        raise OllamaError("AI-context of uitvoer overschrijdt de ingestelde limiet.")
    if len(images) > 1:
        raise OllamaError("Maximaal één afbeelding per AI-aanroep.")
    payload = {'model': VISION_MODEL if images else TEXT_MODEL,
               'prompt': prompt, 'stream': False, 'keep_alive': 0,
               'options': {'num_ctx': context, 'num_predict': tokens,
                           'temperature': temperature, 'seed': seed, 'num_thread': 2}}
    if schema is not None:
        payload['format'] = schema
    if images:
        with Path(images[0]).open('rb') as frame:
            data = frame.read(MAX_IMAGE_BYTES + 1)
        if len(data) > MAX_IMAGE_BYTES:
            raise OllamaError('Afbeelding te groot.')
        payload['images'] = [base64.b64encode(data).decode('ascii')]
    else:
        payload['raw'] = True
        payload['think'] = False
    with _LOCK, _resource_slot():
        _check_memory()
        result = _request('/api/generate', payload, timeout)
    output = result.get('response')
    if result.get('done') is not True or not isinstance(output, str) or not output.strip():
        raise OllamaError('Ollama gaf geen volledig antwoord.')
    if schema is not None:
        try:
            json.loads(output)
        except ValueError as exc:
            raise OllamaError('Ollama gaf ongeldige JSON.') from exc
    return output