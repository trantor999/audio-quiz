#!/usr/bin/env python3
"""Build the geography question bank from Wikidata.

Every question and answer comes from Wikidata (https://www.wikidata.org), using only
current statements (no end date, not deprecated). Extra cross-checks:
  * capitals: the country's "capital" (P36) must be backed by the city's "capital of"
    (P1376) or the city must lie in that country (P17); otherwise it is dropped and reported;
  * "in which country" answers use only current country (P17) statements;
  * if two questions read the same but have different answers (two cities called
    Hyderabad), their answers are merged so either is accepted.

Usage:  python3 tools/build_geography.py            (uses cached query results if present)
        python3 tools/build_geography.py --refresh  (re-query Wikidata)

Writes questions/geography/<batch>.json, one batch per question type, and
tools/report-geography.md with counts and anything dropped or flagged.
"""
import json, os, re, sys, time, unicodedata
from collections import defaultdict
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "questions" / "geography"
CACHE = ROOT / "tools" / "cache"
ENDPOINT = "https://query.wikidata.org/sparql"
HEADERS = {"User-Agent": "AudioQuizBankBuilder/1.0 (personal quiz project; python-requests)",
           "Accept": "application/sparql-results+json"}
REFRESH = "--refresh" in sys.argv
report = defaultdict(list)


# ------------------------------------------------------------------ querying
def sparql(name, query, attempts=5):
    """Run a query (cached). With attempts < 5 a failure returns None instead of stopping."""
    CACHE.mkdir(parents=True, exist_ok=True)
    f = CACHE / f"{name}.json"
    if f.exists() and not REFRESH:
        return json.loads(f.read_text())
    for attempt in range(attempts):
        try:
            r = requests.post(ENDPOINT, data={"query": query}, headers=HEADERS, timeout=120,
                              verify=os.environ.get("REQUESTS_CA_BUNDLE") or os.environ.get("SSL_CERT_FILE") or True)
            if r.status_code == 429 or r.status_code >= 500:
                raise RuntimeError(f"HTTP {r.status_code}")
            r.raise_for_status()
            rows = [{k: v["value"] for k, v in b.items()} for b in r.json()["results"]["bindings"]]
            f.write_text(json.dumps(rows, ensure_ascii=False))
            time.sleep(1)
            return rows
        except Exception as e:  # noqa: BLE001
            wait = 5 * (attempt + 1)
            print(f"  {name}: {e}; retrying in {wait}s", file=sys.stderr)
            time.sleep(wait)
    if attempts < 5:
        return None
    raise SystemExit(f"Query {name} failed repeatedly")


def qid(uri):
    return uri.rsplit("/", 1)[-1]


def is_qid(label):
    return bool(re.fullmatch(r"Q\d+", label or ""))


LABEL_CACHE = {}


def labels(qids, name):
    """English label, aliases and sitelink count for a set of items."""
    qids = sorted({q for q in qids if q not in LABEL_CACHE})
    for i in range(0, len(qids), 400):
        chunk = qids[i:i + 400]
        rows = sparql(f"labels-{name}-{i}", f"""
SELECT ?item ?label ?alias ?sl WHERE {{
  VALUES ?item {{ {' '.join('wd:' + q for q in chunk)} }}
  OPTIONAL {{ ?item rdfs:label ?label FILTER(LANG(?label) = "en") }}
  OPTIONAL {{ ?item skos:altLabel ?alias FILTER(LANG(?alias) = "en") }}
  OPTIONAL {{ ?item wikibase:sitelinks ?sl }}
}}""")
        for r in rows:
            e = LABEL_CACHE.setdefault(qid(r["item"]), {"label": None, "aliases": set(), "sl": 0})
            if r.get("label"):
                e["label"] = r["label"]
            if r.get("alias"):
                e["aliases"].add(r["alias"])
            if r.get("sl"):
                e["sl"] = int(r["sl"])
    return LABEL_CACHE


def L(q):
    return LABEL_CACHE.get(q, {}).get("label")


def SL(q):
    return LABEL_CACHE.get(q, {}).get("sl", 0)


def fold(s):
    s = unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


BAD_ALIAS = re.compile(r"^[A-Z]{2,3}$|\d{3,}|^Q\d+$|https?:|[\u0400-\u9fff]")


def alts_for(q, extra=()):
    """Accepted alternatives: Wikidata aliases, minus codes and junk, plus extras."""
    e = LABEL_CACHE.get(q, {})
    out = []
    for a in list(e.get("aliases", [])) + list(extra):
        if not a or BAD_ALIAS.search(a) or len(a) > 60 or len(a) < 3:
            continue
        if fold(a) != fold(e.get("label")) and a not in out:
            out.append(a)
    return out


# ------------------------------------------------------------------ countries
EXTRA_COUNTRIES = ["Q237", "Q1246", "Q865"]  # Vatican City, Kosovo, Taiwan
NOT_COUNTRIES = {"Q17765809"}  # "Third Hellenic Republic": a second Wikidata item for Greece
SHORT_NAMES = {"Q148": "China", "Q30": "the United States", "Q145": "the United Kingdom",
               "Q15180": "the Soviet Union", "Q423": "North Korea", "Q884": "South Korea",
               "Q865": "Taiwan", "Q237": "Vatican City", "Q974": "the Democratic Republic of the Congo",
               "Q971": "the Republic of the Congo", "Q702": "Micronesia", "Q1049": "Sudan",
               "Q29999": "the Netherlands", "Q27": "Ireland", "Q35": "Denmark", "Q756617": "Denmark"}
THE_NAMES = {"Netherlands", "Philippines", "Bahamas", "Gambia", "Maldives", "Comoros", "Seychelles",
             "Czech Republic", "Central African Republic", "Dominican Republic", "United Arab Emirates",
             "Marshall Islands", "Solomon Islands", "Vatican"}
EXTRA_ALTS = {"Q739": ["Columbia"], "Q1029": ["Mozambique"], "Q30": ["America", "USA", "US", "United States of America"],
              "Q145": ["UK", "Britain", "Great Britain"], "Q148": ["China"], "Q974": ["DR Congo", "Congo Kinshasa", "DRC"],
              "Q971": ["Congo", "Congo Brazzaville"], "Q1008": ["Ivory Coast", "Côte d'Ivoire"],
              "Q213": ["Czechia", "Czech Republic"], "Q1050": ["Swaziland", "Eswatini"], "Q836": ["Burma", "Myanmar"],
              "Q43": ["Turkey", "Türkiye"], "Q574": ["East Timor", "Timor-Leste"], "Q221": ["Macedonia", "North Macedonia"],
              "Q1011": ["Cape Verde", "Cabo Verde"], "Q1041": ["Senegal"], "Q1005": ["Gambia", "The Gambia"],
              "Q858": ["Syria"], "Q869": ["Thailand"], "Q881": ["Vietnam", "Viet Nam"], "Q159": ["Russia"],
              "Q794": ["Iran"], "Q41": ["Greece"], "Q27": ["Ireland", "Republic of Ireland", "Éire"],
              "Q29999": ["Netherlands", "Holland", "the Netherlands"]}


def country_name(q):
    if q in SHORT_NAMES:
        return SHORT_NAMES[q]
    n = L(q) or q
    if n.startswith("The "):
        return "the " + n[4:]
    if n in THE_NAMES or n.startswith(("Republic of", "Kingdom of", "United ", "Federated ")) or n.endswith(" Islands"):
        return "the " + n
    return n


def gives_away(item_name, country_names):
    """True if the item's name contains the country or its adjective ("Canadian Rocky Mountain Parks")."""
    text = fold(item_name)
    for n in country_names:
        f = fold(n)
        if not f:
            continue
        stem = f[:max(4, len(f) - 2)] if " " not in f else f
        if re.search(r"\b" + re.escape(stem), text):
            return True
    return False


def bare(name):
    return name[4:] if name.startswith("the ") else name


def countries():
    rows = sparql("countries", f"""
SELECT DISTINCT ?c WHERE {{
  {{ ?c wdt:P463 wd:Q1065 }} UNION {{ VALUES ?c {{ {' '.join('wd:' + q for q in EXTRA_COUNTRIES)} }} }}
  FILTER NOT EXISTS {{ ?c wdt:P576 [] }}
}}""")
    cs = sorted({qid(r["c"]) for r in rows} - NOT_COUNTRIES)
    labels(cs, "countries")
    return cs


def country_alts(c):
    return alts_for(c, EXTRA_ALTS.get(c, []) + [bare(country_name(c)), L(c) or ""])


# ------------------------------------------------------------------ helpers
def Q(id_, topic, q, a, alt=(), d=2, src="", say=None, sayA=None):
    item = {"id": id_, "t": topic, "q": q, "a": a}
    alt = [x for x in dict.fromkeys(alt) if x and fold(x) != fold(a)]
    if alt:
        item["alt"] = alt
    if say:
        item["say"] = say
    if sayA:
        item["sayA"] = sayA
    item["d"] = d
    item["src"] = src
    return item


def diff(sl, easy, medium):
    return 1 if sl >= easy else 2 if sl >= medium else 3


def ordered(items):
    """Best known first, then by id: the same order on every build, so recordings stay matched."""
    return sorted(items, key=lambda q: (-SL(q), str(q)))


def join_or(names):
    names = list(dict.fromkeys(names))
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " or " + names[-1]


def current_values(name, subjects, prop, extra_where=""):
    """Current (no end time, not deprecated) values of prop for the given subjects."""
    out = defaultdict(set)
    subjects = sorted(subjects)
    for i in range(0, len(subjects), 300):
        chunk = subjects[i:i + 300]
        rows = sparql(f"{name}-{i}", f"""
SELECT ?s ?v WHERE {{
  VALUES ?s {{ {' '.join('wd:' + q for q in chunk)} }}
  ?s p:{prop} ?st. ?st ps:{prop} ?v. ?st wikibase:rank ?rank.
  FILTER(?rank != wikibase:DeprecatedRank)
  FILTER NOT EXISTS {{ ?st pq:P582 [] }}
  {extra_where}
}}""")
        for r in rows:
            out[qid(r["s"])].add(qid(r["v"]) if r["v"].startswith("http://www.wikidata.org/entity/") else r["v"])
    return out


def write(batch, items, clash="merge"):
    # Questions that read identically (e.g. two cities with the same name): accept either
    # answer, or with clash="drop" leave the question out (two different rivers called Colorado).
    by_q, dropped = {}, set()
    for it in items:
        k = it["q"]
        if k in by_q:
            prev = by_q[k]
            if fold(prev["a"]) != fold(it["a"]) and clash == "drop":
                dropped.add(k)
                report["dropped (ambiguous name)"].append(f"{k} -> {prev['a']} / {it['a']}")
            elif fold(prev["a"]) != fold(it["a"]):
                report["merged"].append(f"{it['q']} -> {prev['a']} / {it['a']}")
                prev["alt"] = list(dict.fromkeys([prev["a"]] + prev.get("alt", []) + [it["a"]] + it.get("alt", [])))
                prev["a"] = join_or([prev["a"], it["a"]])
        else:
            by_q[k] = it
    items = [v for k, v in by_q.items() if k not in dropped]
    ids = [i["id"] for i in items]
    assert len(ids) == len(set(ids)), f"duplicate ids in {batch}"
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"{batch}.json").write_text(json.dumps(items, ensure_ascii=False, indent=0))
    report["counts"].append((batch, len(items)))
    print(f"{batch}: {len(items)} questions")
    return items


# ------------------------------------------------------------------ batches
def batch_world_capitals(cs):
    caps = current_values("capitals", cs, "P36")
    capital_of = current_values("capital-of", {c for v in caps.values() for c in v}, "P1376")
    city_country = current_values("capital-country", {c for v in caps.values() for c in v}, "P17")
    labels({c for v in caps.values() for c in v}, "capitals")
    fwd, rev = [], []
    for c in cs:
        good = []
        for cap in caps.get(c, []):
            if not L(cap):
                continue
            if c in capital_of.get(cap, set()) or c in city_country.get(cap, set()):
                good.append(cap)
                if c not in capital_of.get(cap, set()):
                    report["capital: only P17 backs it"].append(f"{L(cap)} ({cap}) for {L(c)}")
            else:
                report["capital dropped (not confirmed)"].append(f"{L(cap)} ({cap}) for {L(c)} ({c})")
        if not good:
            report["country with no confirmed capital"].append(f"{L(c)} ({c})")
            continue
        good = ordered(good)
        name = country_name(c)
        fwd.append(Q(f"geo-cap-{c}", "World capitals", f"What is the capital of {name}?",
                     join_or([L(x) for x in good]), [n for x in good for n in [L(x)] + alts_for(x)],
                     diff(min(SL(x) for x in good), 200, 120), f"wikidata:{c} P36"))
        for cap in good:
            if fold(L(cap)) in fold(L(c)) or fold(bare(name)) in fold(L(cap)):
                continue  # "Mexico City is the capital of which country?" is too easy
            rev.append(Q(f"geo-capr-{cap}", "World capitals", f"{L(cap)} is the capital of which country?",
                         bare(name), country_alts(c), diff(SL(cap), 220, 130), f"wikidata:{cap} P1376"))
    write("world-capitals", fwd)
    write("world-capitals-reverse", rev)


# How well known something must be to get a question: the number of Wikipedia language
# editions with an article about it ("sitelinks").
# Rule from play-testing: hard is good, but one side of the question must be familiar.
# "Which country is <obscure place> in?" is fine (you know the countries); "Which river flows
# through <obscure city>?" with an obscure river is not, so both must be well known there.
FAME = {
    "river_city": 120, "river": 60,          # Which river flows through X? (both must be known)
    "river_mouth": 60, "mouth": 40,          # Into which body of water does X flow?
    "mountain": 0, "lake": 0, "island": 0, "heritage": 0,   # answer is a country: keep them hard
    "big_city": 25, "highest_point": 10,
}

REGIONS = {  # country: (kind for "which ___?" questions)
    # Kept to regions familiar from pub quizzes; provinces of other countries were too obscure.
    "Q30": "US state", "Q16": "Canadian province or territory", "Q408": "Australian state or territory",
    "Q183": "German state", "Q38": "Italian region", "Q29": "Spanish autonomous community",
}


# Listed under the US but not states: no "which US state?" questions for these.
NOT_STATES = {"Puerto Rico", "Guam", "American Samoa", "Northern Mariana Islands", "United States Virgin Islands",
              "District of Columbia", "Washington, D.C."}


def tidy_region(name):
    """'Canton of Valais' -> 'Valais', 'Sucre Department' -> 'Sucre'."""
    n = re.sub(r"^(Canton|Province|Region|Department|Prefecture) of (the )?", "", name)
    n = re.sub(r" (Province|Department|Region|Prefecture|Voivodeship|Governorate)$", "", n)
    return n or name


def batch_regional_capitals():
    divs = current_values("divisions", REGIONS.keys(), "P150")
    all_divs = {d for v in divs.values() for d in v}
    dissolved = {qid(r["s"]) for r in sparql("divisions-dissolved", f"""
SELECT ?s WHERE {{ VALUES ?s {{ {' '.join('wd:' + q for q in sorted(all_divs))} }} ?s wdt:P576 [] }}""")}
    caps = current_values("division-capitals", all_divs, "P36")
    capital_of = current_values("division-capital-of", {c for v in caps.values() for c in v}, "P1376")
    labels(all_divs | {c for v in caps.values() for c in v} | set(REGIONS), "regions")
    fwd, rev = [], []
    for country, kind in REGIONS.items():
        cname = country_name(country)
        for d in sorted(divs.get(country, [])):
            if d in dissolved or not L(d) or is_qid(L(d)) or L(d) in NOT_STATES:
                continue
            good = [c for c in caps.get(d, []) if L(c) and d in capital_of.get(c, set())]
            dropped = [c for c in caps.get(d, []) if c not in good]
            for c in dropped:
                report["regional capital dropped (no matching 'capital of')"].append(f"{L(c)} for {L(d)}")
            if len(good) != 1:
                continue
            cap = good[0]
            raw, cn = L(d), L(cap)
            if re.search(r"\bDistrict\b", cn):
                continue  # Chinese municipalities list a district as their "capital"
            dn = tidy_region(raw)
            if fold(cn) in fold(dn) or fold(dn).split(" ")[0] == fold(cn).split(" ")[0]:
                continue  # e.g. "Tokyo" / "Tokyo Metropolis": not a real question
            fwd.append(Q(f"geo-rcap-{d}", "Regional capitals", f"What is the capital of {dn}, in {cname}?",
                         cn, alts_for(cap), diff(SL(cap), 150, 70), f"wikidata:{d} P36"))
            region_alts = alts_for(d, [raw])
            rev.append(Q(f"geo-rcapr-{cap}-{d}", "Regional capitals", f"{cn} is the capital of which {kind}?",
                         dn, region_alts, diff(SL(d), 150, 80), f"wikidata:{cap} P1376"))
    write("regional-capitals", fwd)
    write("regional-capitals-reverse", rev)


JUNK_CURRENCY = re.compile(r"coin|Classifier|centavo|banknote|talonas|^SOV$|Pesewa|ZiG", re.I)


def batch_currencies(cs):
    cur = current_values("currencies", cs, "P38")
    labels({x for v in cur.values() for x in v}, "currencies")
    items = []
    for c in cs:
        vals = ordered(x for x in cur.get(c, []) if L(x) and not is_qid(L(x))
                       and not JUNK_CURRENCY.search(L(x)) and SL(x) >= 10)
        if len(vals) > 3:
            report["currency skipped (too many listed)"].append(f"{L(c)}: {', '.join(L(x) for x in vals)}")
            continue
        if not vals:
            continue
        accepted = []
        for x in vals:
            name = L(x)
            accepted += [name] + alts_for(x)
            words = name.split()
            if len(words) >= 2:
                accepted.append(words[-1])  # "yen" for "Japanese yen", "franc" for "Swiss franc"
        disp = join_or([L(x) for x in vals])
        d = 1 if any(L(x).lower() in ("euro", "united states dollar", "pound sterling") for x in vals) else \
            diff(SL(c), 9999, 250)
        items.append(Q(f"geo-cur-{c}", "Currencies", f"What is the currency of {country_name(c)}?",
                       disp, accepted, d, f"wikidata:{c} P38"))
    write("currencies", items)


def batch_dialling_and_domains(cs):
    codes = current_values("calling-codes", cs, "P474")
    tlds = current_values("tlds", cs, "P78")
    labels({x for v in tlds.values() for x in v}, "tlds")
    users = defaultdict(set)
    for c, vals in codes.items():
        for v in vals:
            users[re.sub(r"\D", "", v)].add(c)
    dial, dom = [], []
    for c in cs:
        nums = sorted({re.sub(r"\D", "", v) for v in codes.get(c, []) if re.sub(r"\D", "", v)})
        nums = [n for n in nums if len(users[n]) == 1]
        if len(nums) == 1:
            n = nums[0]
            spoken = " ".join(n)
            dial.append(Q(f"geo-dial-{c}", "Dialling codes",
                          f"Which country has the international dialling code +{n}?", bare(country_name(c)),
                          country_alts(c), 3, f"wikidata:{c} P474", say=f"Which country has the international dialling code plus {spoken}?"))
            dial.append(Q(f"geo-dialr-{c}", "Dialling codes",
                          f"What is the international dialling code for {country_name(c)}?", n, [f"+{n}", f"00{n}"],
                          3, f"wikidata:{c} P474", sayA=spoken))
        domains = [L(t) for t in tlds.get(c, []) if L(t) and re.fullmatch(r"\.[a-z]{2}", L(t))]
        if len(domains) == 1:
            tld = domains[0]
            letters = ". ".join(tld[1:].upper())
            easy = fold(bare(country_name(c))).startswith(tld[1:])
            dom.append(Q(f"geo-tld-{c}", "Internet domains", f"Which country's internet domain is {tld}?",
                         bare(country_name(c)), country_alts(c), 2 if easy else 3, f"wikidata:{c} P78",
                         say=f"Which country's internet domain is dot {letters}?"))
    write("dialling-codes", dial)
    write("internet-domains", dom)


def batch_languages(cs):
    langs = current_values("official-languages", cs, "P37")
    labels({x for v in langs.values() for x in v}, "languages")
    english = "Q1860"
    items = []
    for c in cs:
        vals = [x for x in langs.get(c, []) if L(x) and not is_qid(L(x)) and not L(x).lower().startswith("languages of")]
        if not vals or english in vals or len(vals) > 6:
            continue
        vals = ordered(vals)
        names = [L(x) for x in vals]
        accepted = names + [n.replace(" language", "") for n in names] + [a for x in vals for a in alts_for(x)]
        stem = fold(bare(country_name(c)))[:4]
        d = 1 if any(fold(n).startswith(stem) for n in names) else 2 if len(vals) > 1 else 3
        q = (f"Name an official language of {country_name(c)}." if len(vals) > 1
             else f"What is the official language of {country_name(c)}?")
        items.append(Q(f"geo-lang-{c}", "Languages", q,
                       join_or([n.replace(" language", "") for n in names[:3]]), accepted, d, f"wikidata:{c} P37"))
    write("languages", items)


# Wikidata's "shares border with" (P47) includes sea borders. Hand-checked corrections so the
# neighbours questions are about land borders only:
NO_LAND_BORDER = {  # island countries with no land border: no "borders" question
    "Madagascar", "Mauritius", "Seychelles", "Comoros", "São Tomé and Príncipe", "Cuba", "Malta", "Cyprus",
    "Australia", "New Zealand", "Tonga", "Samoa", "Vanuatu", "Fiji", "Kiribati", "Micronesia", "Palau",
    "Bahamas", "Bahrain", "Singapore", "Sri Lanka", "Taiwan", "Philippines", "Japan", "Iceland", "Jamaica"}
SEA_ONLY = {frozenset(p) for p in [
    ("Estonia", "Sweden"), ("Norway", "United Kingdom"), ("Belgium", "United Kingdom"), ("Qatar", "Iran"),
    ("Kuwait", "Iran"), ("United Arab Emirates", "Iran"), ("Oman", "Iran"), ("South Korea", "China"),
    ("South Korea", "Japan"), ("Papua New Guinea", "Australia"), ("Papua New Guinea", "Solomon Islands"),
    ("Papua New Guinea", "Micronesia"), ("Dominican Republic", "United States"), ("Haiti", "United States"),
    ("Equatorial Guinea", "São Tomé and Príncipe"), ("Norway", "Denmark"), ("Sweden", "Denmark"), ("Denmark", "United Kingdom")]}
LAND_ADD = [("Suriname", "France")]  # French Guiana; missing from Wikidata
SAME_COUNTRY = {"Q55": "Q29999", "Q35": "Q756617"}  # Netherlands / Denmark vs. the UN-member kingdoms


def batch_neighbours(cs):
    raw = current_values("borders", cs + list(SAME_COUNTRY), "P47")
    borders = defaultdict(set)
    for a, vals in raw.items():
        for b in vals:
            borders[SAME_COUNTRY.get(a, a)].add(SAME_COUNTRY.get(b, b))
    by_name = {bare(country_name(c)): c for c in cs}
    for a, b in LAND_ADD:
        borders[by_name[a]].add(by_name[b]); borders[by_name[b]].add(by_name[a])
    continent = current_values("continents", cs, "P30")
    items = []
    for c in cs:
        if bare(country_name(c)) in NO_LAND_BORDER:
            continue
        ns = []
        for n in sorted(borders.get(c, [])):
            if frozenset((bare(country_name(c)), bare(country_name(n)))) in SEA_ONLY:
                report["neighbour dropped (sea border, hand-checked)"].append(f"{L(c)} / {L(n)}")
                continue
            if n not in cs or n == c:
                continue
            hand_added = frozenset((bare(country_name(c)), bare(country_name(n)))) in {frozenset(p) for p in LAND_ADD}
            if not hand_added and (c not in borders.get(n, set()) or not (continent.get(c, set()) & continent.get(n, set()))):
                report["neighbour dropped (one-way or overseas)"].append(f"{L(c)} / {L(n)}")
                continue
            ns.append(n)
        if not 1 <= len(ns) <= 4:
            continue
        accepted = [a for n in ns for a in [bare(country_name(n))] + country_alts(n)]
        q = "Which country borders" if len(ns) == 1 else "Name a country that borders"
        items.append(Q(f"geo-nb-{c}", "Neighbours", f"{q} {country_name(c)}?",
                       join_or([bare(country_name(n)) for n in ns]), accepted,
                       diff(SL(c), 9999, 200), f"wikidata:{c} P47"))
    write("neighbours", items)


def batch_highest_points(cs):
    hp = current_values("highest-points", cs, "P610")
    labels({x for v in hp.values() for x in v}, "highest")
    items = []
    for c in cs:
        vals = [x for x in hp.get(c, []) if L(x) and not is_qid(L(x))]
        if len(vals) != 1 or SL(vals[0]) < FAME["highest_point"]:
            continue
        x = vals[0]
        name = L(x)
        extra = [re.sub(r"^(Mount|Mt\.?|Monte|Pico|Pic|Mont|Gora|Jabal|Jebel|Kilimanjaro's)\s+", "", name)]
        items.append(Q(f"geo-hp-{c}", "Mountains", f"What is the highest point in {country_name(c)}?",
                       name, extra + alts_for(x), diff(SL(x), 80, 35), f"wikidata:{c} P610"))
    write("highest-points", items)


def where_is(batch, topic, cls_values, min_sl, question, cs, idp, easy, medium, match=None, fame=0):
    """'In which country is X?' for notable items of the given classes (or a custom match)."""
    match = match or f"VALUES ?cls {{ {' '.join('wd:' + q for q in cls_values)} }} ?x wdt:P31 ?cls."
    # hint:runLast makes Wikidata filter by sitelinks *after* finding the items of the class;
    # without it the query planner scans every item in Wikidata and times out.
    rows = sparql(f"{batch}-items", f"""
SELECT DISTINCT ?x WHERE {{
  {match}
  ?x wikibase:sitelinks ?sl. hint:Prior hint:runLast true.
  FILTER(?sl >= {min_sl})
}}""")
    xs = {qid(r["x"]) for r in rows}
    xs -= set(cs)
    where = current_values(f"{batch}-country", xs, "P17")
    labels(xs, batch)
    items = []
    for x in sorted(xs):
        name = L(x)
        ctry = ordered(c for c in where.get(x, []) if c in cs)
        if not name or is_qid(name) or not ctry or len(ctry) > 4 or SL(x) < fame:
            continue
        cnames = [bare(country_name(c)) for c in ctry]
        if gives_away(name, cnames + [L(c) or "" for c in ctry]):
            continue  # "Lake Malawi is in which country?" — too easy
        accepted = [a for c in ctry for a in [bare(country_name(c))] + country_alts(c)]
        text = question.format(name=name)
        if idp == "isl" and re.search(r"\bIsland$", name):
            text = f"Which country does {name} belong to?"
        items.append(Q(f"geo-{idp}-{x}", topic, text, join_or(cnames), accepted,
                       diff(SL(x), easy, medium), f"wikidata:{x} P17"))
    return write(batch, items)


def batch_rivers_through_cities(cs):
    rows = sparql("river-cities", """
SELECT DISTINCT ?city ?river WHERE {
  ?city wdt:P31/wdt:P279* wd:Q515; wikibase:sitelinks ?sl.
  FILTER(?sl >= 90)
  ?city wdt:P206 ?river. ?river wdt:P31 wd:Q4022.
}""")
    pairs = defaultdict(set)
    for r in rows:
        pairs[qid(r["city"])].add(qid(r["river"]))
    labels(set(pairs) | {v for s in pairs.values() for v in s}, "river-cities")
    city_country = current_values("river-city-country", set(pairs), "P17")
    per_country = defaultdict(int)
    items = []
    for city in ordered(pairs):  # best-known cities first
        rivers = pairs[city]
        rv = [r for r in rivers if L(r) and not is_qid(L(r))]
        famous = [r for r in rv if SL(r) >= FAME["river"]]
        if not L(city) or SL(city) < FAME["river_city"] or not famous or len(rv) > 3:
            continue
        country = next(iter(ordered(city_country.get(city, []))), None)
        if country and per_country[country] >= 5:
            continue  # at most 5 cities per country, so no one country dominates
        per_country[country] += 1
        # Read out only the well-known river(s); still accept any river that flows through.
        names = [L(r) for r in rv]
        accepted = names + [re.sub(r"^(River|Rio|Río)\s+|\s+(River|river)$", "", n) for n in names] + \
            [a for r in rv for a in alts_for(r)]
        names = [L(r) for r in ordered(famous)]
        items.append(Q(f"geo-rivc-{city}", "Rivers", f"Which river flows through {L(city)}?", join_or(names),
                       accepted, diff(SL(city), 9999, 180), f"wikidata:{city} P206"))
    write("rivers-through-cities", items)


def batch_river_mouths():
    rows = sparql("river-mouths", """
SELECT DISTINCT ?r ?m ?sl WHERE {
  ?r wdt:P31 wd:Q4022; wikibase:sitelinks ?sl; wdt:P403 ?m.
  FILTER(?sl >= 45)
}""")
    mouth = defaultdict(set)
    for r in rows:
        mouth[qid(r["r"])].add(qid(r["m"]))
    labels(set(mouth) | {m for s in mouth.values() for m in s}, "river-mouths")
    items = []
    for r, ms in sorted(mouth.items()):
        if len(ms) != 1 or not L(r) or SL(r) < FAME["river_mouth"]:
            continue
        m = next(iter(ms))
        if not L(m) or is_qid(L(m)) or SL(m) < FAME["mouth"]:
            continue
        rn = L(r)
        name = f"the {rn}" if re.search(r"\b(river|River)\b", rn) else rn if re.search(r"\b(Rio|Río)\b", rn) else f"the {rn} river"
        items.append(Q(f"geo-mouth-{r}", "Rivers", f"Into which body of water does {name} flow?", L(m),
                       alts_for(m), diff(SL(r), 9999, 120), f"wikidata:{r} P403"))
    write("river-mouths", items, clash="drop")


def batch_big_cities(cs):
    rows = sparql("big-cities", """
SELECT DISTINCT ?x ?pop WHERE {
  ?x wdt:P31/wdt:P279* wd:Q515; wdt:P1082 ?pop.
  FILTER(?pop >= 1000000)
  FILTER NOT EXISTS { ?x wdt:P576 [] }
}""")
    xs = {qid(r["x"]) for r in rows}
    caps = {qid(r["c"]) for r in sparql("all-capital-cities", """
SELECT DISTINCT ?c WHERE { ?country wdt:P31 wd:Q3624078; wdt:P36 ?c }""")}
    xs -= caps
    where = current_values("big-cities-country", xs, "P17")
    labels(xs, "big-cities")
    items = []
    per_country = defaultdict(int)
    for x in sorted(xs, key=lambda x: -SL(x)):
        name = L(x)
        ctry = [c for c in where.get(x, []) if c in cs]
        if ctry and per_country[ctry[0]] >= 25:
            continue
        if ctry:
            per_country[ctry[0]] += 1
        if not name or is_qid(name) or len(ctry) != 1 or SL(x) < FAME["big_city"]:
            continue
        c = ctry[0]
        if gives_away(name, [bare(country_name(c)), L(c) or ""]):
            continue
        items.append(Q(f"geo-city-{x}", "Cities", f"In which country is the city of {name}?",
                       bare(country_name(c)), country_alts(c), diff(SL(x), 160, 70), f"wikidata:{x} P17"))
    write("big-cities", items)


def main():
    cs = countries()
    print(f"{len(cs)} countries")
    batch_world_capitals(cs)
    # batch_regional_capitals()  # removed after play-testing: "not great questions"
    batch_currencies(cs)
    batch_languages(cs)
    batch_neighbours(cs)
    batch_dialling_and_domains(cs)
    batch_highest_points(cs)
    batch_big_cities(cs)
    batch_rivers_through_cities(cs)
    batch_river_mouths()
    where_is("mountains", "Mountains", ["Q8502", "Q8072"], 40, "In which country is {name}?", cs, "mtn", 120, 70, fame=FAME["mountain"])
    where_is("lakes", "Lakes", ["Q23397"], 35, "In which country is {name}?", cs, "lake", 9999, 80, fame=FAME["lake"])
    where_is("islands", "Islands", ["Q23442"], 50, "Which country does the island of {name} belong to?", cs, "isl", 9999, 100, fame=FAME["island"])
    where_is("heritage-sites", "Landmarks", [], 30, "In which country would you find {name}?", cs, "whs", 110, 60,
             match="?x wdt:P1435 wd:Q9259.", fame=FAME["heritage"])  # UNESCO World Heritage Sites
    write_index_and_report()


def write_index_and_report():
    idx_file = ROOT / "questions" / "index.json"
    idx = json.loads(idx_file.read_text()) if idx_file.exists() else {"subjects": []}
    files = sorted(p.name for p in OUT.glob("*.json"))
    subj = next((s for s in idx["subjects"] if s["id"] == "geography"), None)
    if not subj:
        subj = {"id": "geography", "name": "Geography"}
        idx["subjects"].insert(0, subj)
    subj["files"] = files
    idx_file.write_text(json.dumps(idx, indent=2) + "\n")
    total = sum(n for _, n in report["counts"])
    lines = [f"# Geography bank build report\n", f"Built {time.strftime('%Y-%m-%d')} from Wikidata. Total: **{total}** questions.\n",
             "| Batch | Questions |", "|---|---|"] + [f"| {b} | {n} |" for b, n in report["counts"]]
    for k, v in report.items():
        if k == "counts":
            continue
        lines += [f"\n## {k} ({len(v)})\n"] + [f"- {x}" for x in sorted(v)]
    (ROOT / "tools" / "report-geography.md").write_text("\n".join(lines) + "\n")
    print(f"Total {total}. Report: tools/report-geography.md")


if __name__ == "__main__":
    main()
