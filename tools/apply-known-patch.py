#!/usr/bin/env python3
"""Apply the small integration hooks needed by toefl/known.js.

The upstream repository only publishes a production bundle. Keeping the anchors here
makes the integration reviewable and repeatable instead of hiding edits in minified JS.
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUNDLE = ROOT / "toefl" / "assets" / "index-CKr_xcQB.js"
MARKER = "__LRX_TOEFL_KNOWN__"


def replace_once(text: str, old: str, new: str) -> str:
    count = text.count(old)
    if count != 1:
        raise RuntimeError(f"Expected one anchor, found {count}: {old[:120]!r}")
    return text.replace(old, new, 1)


def ensure(text: str, old: str, new: str) -> str:
    if new in text:
        return text
    return replace_once(text, old, new)


def main() -> None:
    text = BUNDLE.read_text(encoding="utf-8")

    text = ensure(
        text,
        "v&&v!==s&&(le.useDataset(v.id),i(v),t3())",
        "v&&v!==s&&(le.useDataset(v.id),i(v),window.__LRX_ATLAS_DATA__=v,t3())",
    )

    text = ensure(
        text,
        'mistakes:[],unlock:eb(),reading:{}})',
        'mistakes:[],unlock:eb(),knownUndo:{},reading:{}})',
    )

    text = ensure(
        text,
        'if(jt(s.reading))for(const[f,d]of Object.entries(s.reading))Qe(d,0,100)&&(o.reading[f]=d);const r=s.session;',
        'if(jt(s.knownUndo))for(const[f,d]of Object.entries(s.knownUndo))Qe(d,0)&&(o.knownUndo[f]=d);'
        'if(jt(s.reading))for(const[f,d]of Object.entries(s.reading))Qe(d,0,100)&&(o.reading[f]=d);const r=s.session;',
    )

    # Manual-known cards are deliberately excluded from automatic reviews.
    text = ensure(
        text,
        "Object.entries(s.cards).filter(([,o])=>o.due<=i)",
        "Object.entries(s.cards).filter(([,o])=>!o.knownManual&&o.due<=i)",
    )
    text = ensure(
        text,
        "r.ids.filter(b=>i.cards[b])",
        "r.ids.filter(b=>i.cards[b]&&!i.cards[b].knownManual)",
    )

    # Merge manual-known undo tombstones by timestamp. Other cards retain the
    # original merge behavior. A later relearn/re-mark always wins over an old undo.
    start = text.find("function Xj(s,i){")
    end = text.find("function my(s)", start)
    if start < 0 or end < 0:
        raise RuntimeError("Could not locate cloud merge function Xj")
    new_merge = '''function Xj(s,i){const u={...s.knownUndo};for(const[y,v]of Object.entries(i.knownUndo??{}))u[y]=Math.max(u[y]??0,v);const o={...s.cards};for(const[y,v]of Object.entries(i.cards)){if(v.knownManual&&(u[y]??0)>=(v.knownAt??0))continue;const b=o[y];(!b||v.reps>b.reps||v.reps===b.reps&&(v.last??0)>(b.last??0))&&(o[y]=v)}for(const[y,v]of Object.entries(o))v.knownManual&&(u[y]??0)>=(v.knownAt??0)&&delete o[y];const r={...s.days};for(const[y,v]of Object.entries(i.days)){const b=r[y];r[y]=b?{n:Math.max(b.n,v.n),r:Math.max(b.r,v.r),c:Math.max(b.c,v.c),t:Math.max(b.t,v.t)}:v}const f=(y,v)=>[...new Set([...y,...v])],d=(y,v)=>{const b={...y};for(const[p,N]of Object.entries(v))b[p]=b[p]?Math.min(b[p],N):N;return b},h=(i.unlock.rom??0)>(s.unlock.rom??0)?i:s,g={...s.reading};for(const[y,v]of Object.entries(i.reading))g[y]=Math.max(g[y]??0,v);return{...s,knownUndo:u,cards:o,days:r,bookmarks:f(s.bookmarks,i.bookmarks),mistakes:f(s.mistakes,i.mistakes).slice(0,300),typing:s.typing.length>=i.typing.length?s.typing:i.typing,reading:g,unlock:{cg:d(s.unlock.cg,i.unlock.cg),seen:f(s.unlock.seen,i.unlock.seen),passed:d(s.unlock.passed,i.unlock.passed),block:f(s.unlock.block,i.unlock.block),rom:Math.max(s.unlock.rom,i.unlock.rom),romDay:h.unlock.romDay,route:s.unlock.route??i.unlock.route,perfect:f(s.unlock.perfect,i.unlock.perfect),player:s.unlock.player||i.unlock.player,mini:Math.max(s.unlock.mini,i.unlock.mini)}}}'''
    text = text[:start] + new_merge + text[end:]

    # Avoid exposing the far-future sentinel used by manual-known cards.
    text = ensure(
        text,
        'children:[d.due<=Date.now()?"现在可以复习":`下次复习 ${P2(d.due-Date.now())}后`," · 记忆稳定度 ",d.s<1?"<1":Math.round(d.s)," 天 · 已复习 ",d.reps," 次"]',
        'children:d.knownManual?"手动标记认识 · 不自动复习":[d.due<=Date.now()?"现在可以复习":`下次复习 ${P2(d.due-Date.now())}后`," · 记忆稳定度 ",d.s<1?"<1":Math.round(d.s)," 天 · 已复习 ",d.reps," 次"]',
    )

    text = ensure(
        text,
        'Cx.createRoot(document.getElementById("root"))',
        'window.__LRX_TOEFL_KNOWN__={store:le,get atlas(){return window.__LRX_ATLAS_DATA__??null}};'
        'Cx.createRoot(document.getElementById("root"))',
    )

    BUNDLE.write_text(text, encoding="utf-8")
    print(f"Patched {BUNDLE} with known-word integration hooks.")


if __name__ == "__main__":
    main()
