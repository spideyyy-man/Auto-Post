"""Self-check for read-export.py against the first real export. Run: python scripts/test_read_export.py"""
import importlib.util
from pathlib import Path

here = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("read_export", here / "read-export.py")
assert spec and spec.loader
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

d = m.parse(here.parent / "data" / "exports" / "2026-11-15_2026-11-21.xlsx")
assert (d["start"], d["end"]) == ("2026-11-15", "2026-11-21")
assert (d["impressions"], d["membersReached"], d["engagements"]) == (38, 13, 1)
assert (d["followers"], d["newFollowers"]) == (58, 2)
assert len(d["daily"]) == 7 and len(d["posts"]) == 3
hab = d["posts"][0]
assert (hab["published"], hab["type"], hab["impressions"], hab["views"]) == ("2026-11-21", "Video", 26, 6)
assert abs(hab["outNetwork"] - 0.42) < 1e-9
assert d["periodEngagements"][hab["url"]] == 1
assert {"type": "Seniority", "value": "Entry", "share": 0.29} in d["audience"]
assert m.pct(110, 100) == "+10%" and m.pct(5, 0) == "new"
print("read-export: all checks passed")
