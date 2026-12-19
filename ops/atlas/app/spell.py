"""Spelling check with Hunspell on Linux and NSSpellChecker on macOS. Local, free, no downloads.

check(["tekst", …], allow) -> [["fout1", …], …] per text, or None when the checker cannot run (never claim 'checked'
without having checked). A word counts as correct when the Dutch dictionary knows it (it has common loanwords such as 'cliffhanger'
and 'stream'), or when it is in `allow` (names from the briefing, the show title, brands). English sentences fail."""
from __future__ import annotations

import sys
import json
import re
import subprocess

_JS = r"""
ObjC.import('AppKit');
function run(argv){
  const words=JSON.parse(argv[0]); const langs=JSON.parse(argv[1]);
  const sc=$.NSSpellChecker.sharedSpellChecker;
  sc.automaticallyIdentifiesLanguages=false;  // otherwise English sentences pass as 'English'
  const bad=w=>{ for(const lang of langs){ sc.setLanguage(lang); if(Number(sc.checkSpellingOfStringStartingAt(w,0).length)===0) return false; } return true; };
  if(!sc.setLanguage('nl')) return JSON.stringify({error:'geen Nederlands woordenboek'});
  return JSON.stringify({bad:words.filter(bad)});
}
"""

WORD = re.compile(r"[^\W\d_]+(?:['’-][^\W\d_]+)*")


def words(text: str) -> list[str]:
    """The words to check: no #tags, @accounts, links, numbers or emoji."""
    t = re.sub(r"https?://\S+|[#@][\w.]+", " ", text or "")
    return WORD.findall(t)


def _allowed(allow) -> set[str]:
    out = set()
    for a in allow or ():
        for w in WORD.findall(str(a)):
            out.add(w.lower())
    return out


def check(texts: list[str], allow=(), langs=("nl",)) -> list[list[str]] | None:
    ok = _allowed(allow)
    if "nl" in langs:
        ok.update({"één", "Eén".lower()})  # Dutch emphatic numeral, missing in Ubuntu hunspell-nl.
    todo = sorted({w for t in texts for w in words(t) if w.lower() not in ok})
    if not todo:
        return [[] for _ in texts]
    try:
        if sys.platform.startswith("linux"):
            dictionaries = {"nl": "nl_NL", "en": "en_US"}
            if not langs or any(lang not in dictionaries for lang in langs):
                return None
            result = subprocess.run(
                ["hunspell", "-a", "-i", "UTF-8", "-d", ",".join(dictionaries[x] for x in langs)],
                input="".join("^" + word + "\n" for word in todo),
                capture_output=True, timeout=30, encoding="utf-8")
            if result.returncode or result.stderr.strip() or not result.stdout.startswith("@(#)"):
                return None
            groups = result.stdout.partition("\n")[2].strip().split("\n\n")
            if len(groups) != len(todo):
                return None
            errors = []
            for word, group in zip(todo, groups):
                lines = group.splitlines()
                if not lines or any(not line.startswith(("*", "+", "-", "&", "#", "?")) for line in lines):
                    return None
                if any(line.startswith(("&", "#", "?")) for line in lines):
                    errors.append(word)
            data = {"bad": errors}
        else:
            r = subprocess.run(["osascript", "-l", "JavaScript", "-e", _JS, json.dumps(todo), json.dumps(list(langs))],
                               capture_output=True, timeout=30, text=True)
            data = json.loads(r.stdout or "{}")
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return None
    if "bad" not in data:
        return None
    bad = set(data["bad"])
    return [list(dict.fromkeys(w for w in words(t) if w in bad)) for t in texts]