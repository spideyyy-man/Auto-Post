"""Reads a LinkedIn creator analytics export (AggregateAnalytics_*.xlsx), saves it as JSON in data/exports/,
and prints a markdown summary compared with the previous export.

Usage: python scripts/read-export.py [file.xlsx]   (default: newest AggregateAnalytics_*.xlsx in ~/Downloads)
The export comes from linkedin.com/analytics/creator/content/ -> Export (the user clicks it; no scraping).
"""
import json, shutil, sys, warnings
from datetime import datetime
from pathlib import Path

import openpyxl

warnings.filterwarnings("ignore", category=UserWarning)  # "Workbook contains no default style"
LI = Path(__file__).resolve().parent.parent
EXPORTS = LI / "data" / "exports"


def num(v):
    v = str(v or "").strip().replace(",", "")
    if not v:
        return None
    return float(v[:-1]) / 100 if v.endswith("%") else float(v) if "." in v else int(v)


def date(v):
    return datetime.strptime(str(v).strip(), "%m/%d/%Y").date().isoformat()


def rows(wb, name):
    return [[c for c in r] for r in wb[name].iter_rows(values_only=True)] if name in wb.sheetnames else []


def parse(path):
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    disc = rows(wb, "DISCOVERY")
    start, end = [date(x) for x in str(disc[0][1]).split(" - ")]
    d = {"file": path.name, "start": start, "end": end,
         "impressions": num(disc[1][1]), "membersReached": num(disc[2][1])}

    d["daily"] = [{"date": date(r[0]), "impressions": num(r[1]), "engagements": num(r[2])}
                  for r in rows(wb, "ENGAGEMENT")[1:] if r and r[0]]
    d["engagements"] = sum(x["engagements"] or 0 for x in d["daily"])

    head, *body = rows(wb, "MOST RECENT POSTS") or [[]]
    keys = {"Post URL": "url", "Post Publish Date": "published", "Post type": "type", "Impressions": "impressions",
            "Impressions (in-network)": "inNetwork", "Impressions (out-of-network)": "outNetwork",
            "Members reached": "membersReached", "Views": "views"}
    d["posts"] = []
    for r in body:
        if not r or not r[0]:
            continue
        p = {keys[str(h)]: r[i] for i, h in enumerate(head) if str(h) in keys}
        p["published"] = date(p["published"])
        for k in ("impressions", "inNetwork", "outNetwork", "membersReached", "views"):
            p[k] = num(p.get(k))
        d["posts"].append(p)

    # TOP POSTS: two side-by-side lists (by engagements, by impressions) for activity inside the period.
    top = rows(wb, "TOP POSTS")
    hi = next((i for i, r in enumerate(top) if r and r[0] == "Post URL"), None)
    d["periodEngagements"], d["periodImpressions"] = {}, {}
    for r in top[hi + 1:] if hi is not None else []:
        if r[0]:
            d["periodEngagements"][r[0]] = num(r[2])
        if len(r) > 6 and r[4]:
            d["periodImpressions"][r[4]] = num(r[6])

    fol = rows(wb, "FOLLOWERS")
    d["followers"] = num(fol[0][1]) if fol else None
    d["newFollowers"] = sum(num(r[1]) or 0 for r in fol[3:] if r and r[0])

    d["audience"] = [{"type": r[0], "value": r[1], "share": num(r[2])}
                     for r in rows(wb, "AUDIENCE DEMOGRAPHICS")[1:] if r and r[0]]
    return d


def pct(a, b):
    return "new" if not b else f"{(a - b) / b:+.0%}"


def summary(d, prev):
    er = d["engagements"] / d["impressions"] if d["impressions"] else 0
    out = [f"## LinkedIn export {d['start']} to {d['end']}", "",
           "| Metric | This period | Previous | Change |", "|---|---|---|---|"]
    for label, key in [("Impressions", "impressions"), ("Members reached", "membersReached"),
                       ("Engagements", "engagements"), ("New followers", "newFollowers"), ("Total followers", "followers")]:
        p = prev.get(key) if prev else None
        out.append(f"| {label} | {d[key]} | {p if p is not None else '-'} | {pct(d[key], p) if p is not None else '-'} |")
    out += [f"| Engagement rate | {er:.1%} | | |", "",
            "### Recent posts (lifetime numbers)", "",
            "| Published | Type | Impressions | Out-of-network | Reached | Views | Engagements this period | URL |",
            "|---|---|---|---|---|---|---|---|"]
    for p in d["posts"]:
        out.append(f"| {p['published']} | {p.get('type')} | {p['impressions']} | "
                   f"{'' if p['outNetwork'] is None else f'{p['outNetwork']:.0%}'} | {p['membersReached']} | "
                   f"{p['views'] or ''} | {d['periodEngagements'].get(p['url'], 0)} | {p['url']} |")
    out += ["", "### Audience", "", "| Type | Value | Share |", "|---|---|---|"]
    out += [f"| {a['type']} | {a['value']} | {a['share']:.0%} |" for a in d["audience"]]
    return "\n".join(out)


def main():
    if len(sys.argv) > 1:
        src = Path(sys.argv[1])
    else:
        found = sorted((Path.home() / "Downloads").glob("AggregateAnalytics_*.xlsx"), key=lambda f: f.stat().st_mtime)
        if not found:
            sys.exit("No AggregateAnalytics_*.xlsx in Downloads. Export it from linkedin.com/analytics/creator/content/")
        src = found[-1]
    d = parse(src)
    EXPORTS.mkdir(parents=True, exist_ok=True)
    name = f"{d['start']}_{d['end']}"
    older = sorted(p for p in EXPORTS.glob("*.json") if p.stem != name and p.stem < name)
    prev = json.loads(older[-1].read_text(encoding="utf-8")) if older else None
    (EXPORTS / f"{name}.json").write_text(json.dumps(d, indent=2), encoding="utf-8")
    shutil.copy2(src, EXPORTS / f"{name}.xlsx")  # keep the original; Downloads copy is left alone
    print(summary(d, prev))


if __name__ == "__main__":
    main()
