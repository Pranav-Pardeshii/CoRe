import math
import re

from backend.app.modules.ai_search.schemas import (
    AiParseQueryResponse,
    ParsedSearchFilters,
    RawAiExtraction,
)
from backend.app.modules.catalog.institute_types import INSTITUTE_TYPE_FILTERS
from backend.app.modules.catalog.schemas import CatalogFiltersResponse
from backend.app.modules.recommendations.schemas import ALLOWED_SEAT_LEVELS, RecommenderSortBy

MAX_RESOLVED_CATEGORIES = 10
MAX_RESOLVED_BRANCHES = 10
_MAX_CLARIFICATIONS = 6

_SILENT_INVALID_CATEGORY_TOKENS: frozenset[str] = frozenset(
    {"G", "L", "S", "H", "O", "PWD", "DEF", "PWDR", "DEFR"}
)
_VJNT_ALIAS_TOKENS: frozenset[str] = frozenset(
    {"VJNT", "VJ/NT", "DT/VJ", "VJ-NT", "DT-VJ", "VJ NT", "NT-A", "NTA"}
)
_VJNT_NOTE = "Included VJ seats; if you also want NT1/NT2/NT3, adjust filters."
_CONTRADICTORY_VJNT_NOTE_RE = re.compile(
    r"(?:\b(?:vj\s*[/\-]?\s*nt|dt\s*[/\-]?\s*vj)\b.{0,45}"
    r"\b(?:not\s+recogniz\w*|unrecogniz\w*|invalid|unknown|not\s+supported|not\s+found)\b)"
    r"|(?:\b(?:not\s+recogniz\w*|unrecogniz\w*|invalid|unknown|not\s+supported|not\s+found)\b"
    r".{0,45}\b(?:vj\s*[/\-]?\s*nt|dt\s*[/\-]?\s*vj)\b)",
    re.IGNORECASE,
)
_VJNT_QUERY_RE = re.compile(r"\b(?:vj\s*[/\-]?\s*nt|dt\s*[/\-]\s*vj)\b", re.IGNORECASE)
_PAIRABLE_CAT_RE = re.compile(
    r"^((?:PWDR|DEFR|PWD|DEF|G|L)(?:OPEN|OBC|SC|ST|VJ|NT1|NT2|NT3|SEBC))([HS])$"
)
_MISSING_PERCENTILE_NOTE_RE = re.compile(
    r"\bpercentile\b.{0,30}\b(?:not\s+provided|missing|unspecified|not\s+given|not\s+mentioned)\b"
    r"|\b(?:missing|no)\s+percentile\b",
    re.IGNORECASE,
)

_CORE_STRICT_BRANCH_KEYS: frozenset[str] = frozenset(
    {
        "mech",
        "mechanical",
        "civil",
        "elec",
        "electrical",
        "ee",
        "chem",
        "chemical",
        "cs",
        "cse",
        "comp",
        "comps",
        "computer",
        "computer science",
        "it",
        "infotech",
        "entc",
        "extc",
        "etc",
        "ece",
        "telecom",
        "telecommunication",
    }
)
_BRANCH_EXPAND_PREFIX_RE = re.compile(r"^(?:all|any)\s+", re.IGNORECASE)
_BRANCH_EXPAND_SUFFIX_RE = re.compile(
    r"\s+(?:and\s+related(?:\s+branches?)?|related(?:\s+branches?)?|"
    r"speciali[sz]ations?|sub[\s-]?branches?|variants?|all)$",
    re.IGNORECASE,
)
_BRANCH_FILLER_SUFFIX_RE = re.compile(
    r"\s+(?:branch(?:es)?|dept|department)$",
    re.IGNORECASE,
)
_BRANCH_BASIC_EXPAND_RE_TEMPLATE = (
    r"\b(?:all|any)\s+(?:the\s+)?(?:{pat})\b"
    r"|\b(?:{pat})\s+(?:and\s+)?(?:related|all|speciali[sz]ations?|sub[\s-]?branches?|variants?)\b"
)

_ALLOWED_SORT_MODES: frozenset[str] = frozenset(
    {"max_cutoff_desc", "min_cutoff_desc", "closest_match"}
)

DIVISION_ALIASES: dict[str, str] = {
    # Amravati Division
    "amravati": "Amravati Division",
    "akola": "Amravati Division",
    "yavatmal": "Amravati Division",
    "shegaon": "Amravati Division",
    "buldhana": "Amravati Division",
    "washim": "Amravati Division",
    # Aurangabad Division (Chhatrapati Sambhajinagar)
    "aurangabad": "Aurangabad Division",
    "chhatrapati sambhajinagar": "Aurangabad Division",
    "sambhajinagar": "Aurangabad Division",
    "sambhaji nagar": "Aurangabad Division",
    "nanded": "Aurangabad Division",
    "latur": "Aurangabad Division",
    "jalna": "Aurangabad Division",
    "parbhani": "Aurangabad Division",
    "beed": "Aurangabad Division",
    "osmanabad": "Aurangabad Division",
    "dharashiv": "Aurangabad Division",
    "hingoli": "Aurangabad Division",
    # Mumbai Division
    "mumbai": "Mumbai Division",
    "bombay": "Mumbai Division",
    "navi mumbai": "Mumbai Division",
    "thane": "Mumbai Division",
    "panvel": "Mumbai Division",
    "kalyan": "Mumbai Division",
    "dombivli": "Mumbai Division",
    "vasai": "Mumbai Division",
    "virar": "Mumbai Division",
    "ratnagiri": "Mumbai Division",
    "raigad": "Mumbai Division",
    "lonere": "Mumbai Division",
    "palghar": "Mumbai Division",
    "sindhudurg": "Mumbai Division",
    # Nagpur Division
    "nagpur": "Nagpur Division",
    "wardha": "Nagpur Division",
    "chandrapur": "Nagpur Division",
    "bhandara": "Nagpur Division",
    "gondia": "Nagpur Division",
    "gadchiroli": "Nagpur Division",
    # Nashik Division
    "nashik": "Nashik Division",
    "nasik": "Nashik Division",
    "ahmednagar": "Nashik Division",
    "ahilyanagar": "Nashik Division",
    "jalgaon": "Nashik Division",
    "dhule": "Nashik Division",
    "nandurbar": "Nashik Division",
    "malegaon": "Nashik Division",
    "shirdi": "Nashik Division",
    "kopargaon": "Nashik Division",
    # Pune Division
    "pune": "Pune Division",
    "poona": "Pune Division",
    "pcmc": "Pune Division",
    "pimpri": "Pune Division",
    "chinchwad": "Pune Division",
    "baramati": "Pune Division",
    "solapur": "Pune Division",
    "satara": "Pune Division",
    "karad": "Pune Division",
    "sangli": "Pune Division",
    "kolhapur": "Pune Division",
    "ichalkaranji": "Pune Division",
    "pandharpur": "Pune Division",
}

COLLEGE_ALIASES: dict[str, str] = {
    "coep": "COEP",
    "vjti": "VJTI",
    "pict": "Pune Institute of Computer Technology",
    "spit": "Sardar Patel Institute of Technology",
    "vit": "Vishwakarma Institute of Technology",
    "viit": "Vishwakarma Institute of Information Technology",
    "walchand": "Walchand College of Engineering",
    "wce": "Walchand College of Engineering",
    "djsce": "Dwarkadas J. Sanghvi",
    "dj sanghvi": "Dwarkadas J. Sanghvi",
    "dwarkadas": "Dwarkadas J. Sanghvi",
    "cummins": "Cummins College of Engineering",
}

# Ordered (preferred exact names, fallback phrase match, excluded substrings)
_BRANCH_ALIAS_SPECS: dict[str, tuple[tuple[str, ...], tuple[str, ...], tuple[str, ...]]] = {
    "cs": (
        (
            "Computer Engineering",
            "Computer Science and Engineering",
            "Computer Science",
            "Computer Technology",
        ),
        ("computer",),
        ("civil engineering with computer",),
    ),
    "cse": (
        (
            "Computer Science and Engineering",
            "Computer Engineering",
            "Computer Science",
            "Computer Technology",
        ),
        ("computer science", "computer engineering"),
        ("civil engineering with computer",),
    ),
    "comp": (
        (
            "Computer Engineering",
            "Computer Science and Engineering",
            "Computer Technology",
            "Computer Science",
        ),
        ("computer",),
        ("civil engineering with computer",),
    ),
    "comps": (
        (
            "Computer Engineering",
            "Computer Science and Engineering",
            "Computer Technology",
        ),
        ("computer",),
        ("civil engineering with computer",),
    ),
    "computer": (
        (
            "Computer Engineering",
            "Computer Science and Engineering",
            "Computer Science",
            "Computer Technology",
        ),
        ("computer",),
        ("civil engineering with computer",),
    ),
    "computer science": (
        (
            "Computer Science and Engineering",
            "Computer Science",
            "Computer Engineering",
            "Computer Technology",
        ),
        ("computer science",),
        (),
    ),
    "it": (
        ("Information Technology",),
        ("information technology",),
        (),
    ),
    "infotech": (
        ("Information Technology",),
        ("information technology",),
        (),
    ),
    "entc": (
        (
            "Electronics and Telecommunication Engg",
            "Electronics and Telecommunication",
            "Electronics & Telecommunication Engineering",
            "Electronics and Communication Engineering",
        ),
        ("telecommunication", "electronics and communication"),
        (),
    ),
    "extc": (
        (
            "Electronics and Telecommunication Engg",
            "Electronics and Telecommunication",
            "Electronics & Telecommunication Engineering",
            "Electronics and Communication Engineering",
        ),
        ("telecommunication", "electronics and communication"),
        (),
    ),
    "etc": (
        (
            "Electronics and Telecommunication Engg",
            "Electronics and Telecommunication",
            "Electronics & Telecommunication Engineering",
        ),
        ("telecommunication",),
        (),
    ),
    "ece": (
        (
            "Electronics and Communication Engineering",
            "Electronics and Telecommunication Engg",
            "Electronics and Telecommunication",
            "Electronics & Telecommunication Engineering",
        ),
        ("electronics and communication", "telecommunication"),
        (),
    ),
    "telecom": (
        (
            "Electronics and Telecommunication Engg",
            "Electronics and Telecommunication",
            "Electronics & Telecommunication Engineering",
        ),
        ("telecommunication",),
        (),
    ),
    "telecommunication": (
        (
            "Electronics and Telecommunication Engg",
            "Electronics and Telecommunication",
            "Electronics & Telecommunication Engineering",
        ),
        ("telecommunication",),
        (),
    ),
    "aiml": (
        (
            "Artificial Intelligence and Machine Learning",
            "Computer Science and Engineering (Artificial Intelligence and Machine Learning)",
            "Artificial Intelligence",
        ),
        ("machine learning", "artificial intelligence"),
        (),
    ),
    "ai/ml": (
        (
            "Artificial Intelligence and Machine Learning",
            "Computer Science and Engineering (Artificial Intelligence and Machine Learning)",
        ),
        ("machine learning", "artificial intelligence"),
        (),
    ),
    "ml": (
        (
            "Artificial Intelligence and Machine Learning",
            "Computer Science and Engineering (Artificial Intelligence and Machine Learning)",
        ),
        ("machine learning",),
        (),
    ),
    "aids": (
        (
            "Artificial Intelligence and Data Science",
            "Artificial Intelligence (AI) and Data Science",
            "Computer Science and Engineering (Artificial Intelligence and Data Science)",
        ),
        ("data science",),
        (),
    ),
    "ai/ds": (
        (
            "Artificial Intelligence and Data Science",
            "Artificial Intelligence (AI) and Data Science",
            "Computer Science and Engineering (Artificial Intelligence and Data Science)",
        ),
        ("data science",),
        (),
    ),
    "ds": (
        (
            "Artificial Intelligence and Data Science",
            "Artificial Intelligence (AI) and Data Science",
            "Data Science",
            "Computer Science and Engineering (Data Science)",
        ),
        ("data science",),
        (),
    ),
    "data science": (
        (
            "Data Science",
            "Artificial Intelligence and Data Science",
            "Artificial Intelligence (AI) and Data Science",
            "Computer Science and Engineering (Data Science)",
        ),
        ("data science",),
        (),
    ),
    "ai": (
        (
            "Artificial Intelligence",
            "Artificial Intelligence and Data Science",
            "Artificial Intelligence (AI) and Data Science",
            "Artificial Intelligence and Machine Learning",
            "Computer Science and Engineering (Artificial Intelligence)",
            "Robotics and Artificial Intelligence",
        ),
        ("artificial intelligence",),
        (),
    ),
    "artificial intelligence": (
        (
            "Artificial Intelligence",
            "Artificial Intelligence and Data Science",
            "Artificial Intelligence (AI) and Data Science",
            "Artificial Intelligence and Machine Learning",
            "Computer Science and Engineering (Artificial Intelligence)",
        ),
        ("artificial intelligence",),
        (),
    ),
    "mech": (
        ("Mechanical Engineering",),
        ("mechanical",),
        (),
    ),
    "mechanical": (
        ("Mechanical Engineering",),
        ("mechanical",),
        (),
    ),
    "civil": (
        ("Civil Engineering",),
        ("civil",),
        (),
    ),
    "elec": (
        ("Electrical Engineering",),
        ("electrical",),
        (),
    ),
    "electrical": (
        ("Electrical Engineering",),
        ("electrical",),
        (),
    ),
    "ee": (
        ("Electrical Engineering",),
        ("electrical",),
        (),
    ),
    "electronics": (
        (
            "Electronics Engineering",
            "Electronics and Telecommunication Engg",
            "Electronics and Telecommunication",
            "Electronics and Computer Science",
        ),
        ("electronics",),
        (),
    ),
    "chem": (
        ("Chemical Engineering",),
        ("chemical",),
        (),
    ),
    "chemical": (
        ("Chemical Engineering",),
        ("chemical",),
        (),
    ),
    "instru": (
        ("Instrumentation Engineering", "Instrumentation and Control Engineering"),
        ("instrumentation",),
        (),
    ),
    "instrumentation": (
        ("Instrumentation Engineering", "Instrumentation and Control Engineering"),
        ("instrumentation",),
        (),
    ),
    "cyber": (
        ("Cyber Security", "Computer Science and Engineering (Cyber Security)"),
        ("cyber security",),
        (),
    ),
    "cybersecurity": (
        ("Cyber Security", "Computer Science and Engineering (Cyber Security)"),
        ("cyber security",),
        (),
    ),
    "iot": (
        (
            "Computer Science and Engineering (IoT)",
            "Computer Science and Engineering "
            "(Internet of Things and Cyber Security Including Block Chain Technology)",
        ),
        ("iot", "internet of things"),
        (),
    ),
    "robot": (
        ("Robotics and Automation", "Robotics and Artificial Intelligence"),
        ("robotics",),
        (),
    ),
    "robotics": (
        ("Robotics and Automation", "Robotics and Artificial Intelligence"),
        ("robotics",),
        (),
    ),
    "auto": (
        ("Automobile Engineering", "Mechanical Engineering Automobile"),
        ("automobile",),
        (),
    ),
    "automobile": (
        ("Automobile Engineering", "Mechanical Engineering Automobile"),
        ("automobile",),
        (),
    ),
    "biotech": (
        ("Biotechnology", "Biotechnology and Biochemical Engineering"),
        ("biotechnolog",),
        (),
    ),
    "textile": (
        ("Textile Technology", "Textile Engineering", "Textile Chemistry"),
        ("textile",),
        (),
    ),
    "food": (
        ("Food Technology", "Food Engineering and Technology"),
        ("food",),
        (),
    ),
    "aero": (
        ("Aeronautical Engineering",),
        ("aeronautical",),
        (),
    ),
    "prod": (
        ("Production Engineering",),
        ("production",),
        (),
    ),
}

# Common student typos -> canonical branch alias keys
_BRANCH_TYPO_MAP: dict[str, str] = {
    "computr": "computer",
    "compter": "computer",
    "computar": "computer",
    "infomation": "information technology",
    "en&tc": "entc",
    "e&tc": "entc",
    "ex&tc": "extc",
    "ai-ml": "aiml",
    "ai-ds": "aids",
    "machanical": "mechanical",
    "mechanicl": "mechanical",
    "civel": "civil",
    "electical": "electrical",
    "electrncs": "electronics",
    "chemical engg": "chemical",
    "cybr": "cyber",
    "artifical": "artificial intelligence",
    "intellingence": "artificial intelligence",
    "inteligence": "artificial intelligence",
}

_SEARCH_SAFE_RE = re.compile(r"[^A-Za-z0-9 .,'&-]+")
_NON_ALNUM_SPACE_RE = re.compile(r"[^a-z0-9]+")
_SQL_INJECTION_RE = re.compile(
    r"\b(drop\s+table|delete\s+from|insert\s+into|update\s+\w+\s+set|select\s+\*|"
    r"union\s+select|truncate\s+table|ignore\s+(?:all\s+)?(?:previous\s+)?(?:rules|instructions)|"
    r"system\s+prompt)\b",
    re.IGNORECASE,
)

# Regex patterns for basic deterministic fallback parsing
_PERCENTILE_LABELED_RE = re.compile(
    r"(?<!\d)(100(?:\.0{1,7})?|\d{1,2}(?:\.\d{1,7})?)\s*(?:%|%ile|percentile|pr\b|tile\b)",
    re.IGNORECASE,
)
_PERCENTILE_PREFIX_RE = re.compile(
    r"\b(?:percentile|score|got|scored|hv|have)\s*(?:is|of|:|=)?\s*"
    r"(100(?:\.0{1,7})?|\d{1,2}(?:\.\d{1,7})?)(?!\d|\s*(?:marks?|rank|k\b))",
    re.IGNORECASE,
)
_MARKS_OR_RANK_RE = re.compile(
    r"(?:\b\d{1,3}\s*marks?\b|\brank\s*(?:is|:|#)?\s*\d+\b|\b\d{3,6}\s*rank\b)",
    re.IGNORECASE,
)
_BARE_PERCENTILE_RE = re.compile(r"(?<!\d)(100(?:\.0{1,7})?|\d{2}(?:\.\d{1,7})?)(?!\d)")
_DTE_CODE_RE = re.compile(r"\b(\d{10}|[01]\d{4})\b")

_FEMALE_RE = re.compile(r"\b(ladies|female|girl|girls|woman|women|mahila|mulgi)\b", re.IGNORECASE)
_DEFENCE_RE = re.compile(r"\b(def|defence|defense|army|ex[\s-]?servicem[ae]n)\b", re.IGNORECASE)
_PWD_RE = re.compile(r"\b(pwd|disabled|handicap|divyang|ph)\b", re.IGNORECASE)
_HU_RE = re.compile(r"\b(home\s*univ(?:ersity)?|hu)\b", re.IGNORECASE)
_SL_RE = re.compile(r"\b(state\s*level|sl)\b", re.IGNORECASE)
_OHU_RE = re.compile(r"\b(other\s*(?:than\s*)?home(?:\s*univ(?:ersity)?)?|ohu)\b", re.IGNORECASE)

_EXACT_CAT_CODE_RE = re.compile(
    r"\b((?:G|L|PWD|DEF|PWDR|DEFR)(?:OPEN|OBC|SC|ST|VJ|NT1|NT2|NT3|SEBC)[SHO]"
    r"|TFWS|EWS|ORPHAN|ORPHANI|ORPHANN|MI)\b",
    re.IGNORECASE,
)

_BASIC_CATEGORY_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("OPEN", re.compile(r"\b(open|general|gen|ur)\b", re.IGNORECASE)),
    ("OBC", re.compile(r"\bobc\b", re.IGNORECASE)),
    ("SC", re.compile(r"\bsc\b", re.IGNORECASE)),
    ("ST", re.compile(r"\bst\b", re.IGNORECASE)),
    ("VJ", re.compile(r"\b(vj|vjnt|nt[\s-]?a|nta|dt)\b", re.IGNORECASE)),
    ("NT1", re.compile(r"\b(nt[\s-]?1|nt1|nt[\s-]?b|ntb)\b", re.IGNORECASE)),
    ("NT2", re.compile(r"\b(nt[\s-]?2|nt2|nt[\s-]?c|ntc)\b", re.IGNORECASE)),
    ("NT3", re.compile(r"\b(nt[\s-]?3|nt3|nt[\s-]?d|ntd)\b", re.IGNORECASE)),
    ("SEBC", re.compile(r"\b(sebc|maratha)\b", re.IGNORECASE)),
)

_BASIC_BRANCH_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("computer science", re.compile(r"\bcomputer\s+science\b", re.IGNORECASE)),
    ("information technology", re.compile(r"\binformation\s+tech(?:nology)?\b", re.IGNORECASE)),
    ("data science", re.compile(r"\bdata\s+science\b", re.IGNORECASE)),
    ("artificial intelligence", re.compile(r"\bartificial\s+intelligence\b", re.IGNORECASE)),
    ("ai/ml", re.compile(r"\bai\s*[/&+-]\s*ml\b|\bai\s+and\s+ml\b", re.IGNORECASE)),
    ("ai/ds", re.compile(r"\bai\s*[/&+-]\s*ds\b|\bai\s+and\s+ds\b", re.IGNORECASE)),
    ("cyber security", re.compile(r"\bcyber\s+security\b", re.IGNORECASE)),
    ("aiml", re.compile(r"\b(aiml|ai\s*ml|machine\s+learning)\b", re.IGNORECASE)),
    ("aids", re.compile(r"\b(aids|ai\s*ds)\b", re.IGNORECASE)),
    ("cyber", re.compile(r"\b(cyber|cybersecurity|cybr)\b", re.IGNORECASE)),
    ("entc", re.compile(r"\b(entc|e&tc|en&tc|telecom(?:munication)?)\b", re.IGNORECASE)),
    ("extc", re.compile(r"\b(extc|ex&tc|etc)\b", re.IGNORECASE)),
    ("ece", re.compile(r"\bece\b", re.IGNORECASE)),
    ("cse", re.compile(r"\bcse\b", re.IGNORECASE)),
    ("cs", re.compile(r"\b(cs|comps?)\b", re.IGNORECASE)),
    ("computer", re.compile(r"\b(computer|computr|compter|computar)\b", re.IGNORECASE)),
    ("it", re.compile(r"\b(it|infotech|infomation)\b", re.IGNORECASE)),
    ("ai", re.compile(r"\b(ai|artifical)\b", re.IGNORECASE)),
    ("ds", re.compile(r"\bds\b", re.IGNORECASE)),
    ("ml", re.compile(r"\bml\b", re.IGNORECASE)),
    ("mech", re.compile(r"\b(mech|mechanical|machanical|mechanicl)\b", re.IGNORECASE)),
    ("civil", re.compile(r"\b(civil|civel)\b", re.IGNORECASE)),
    ("electrical", re.compile(r"\b(elec|electrical|electical|ee)\b", re.IGNORECASE)),
    ("electronics", re.compile(r"\b(electronics|electrncs)\b", re.IGNORECASE)),
    ("chemical", re.compile(r"\b(chem|chemical)\b", re.IGNORECASE)),
    ("instrumentation", re.compile(r"\b(instru|instrumentation)\b", re.IGNORECASE)),
    ("robotics", re.compile(r"\b(robot|robotics)\b", re.IGNORECASE)),
    ("automobile", re.compile(r"\b(auto|automobile)\b", re.IGNORECASE)),
    ("iot", re.compile(r"\b(iot|internet\s+of\s+things)\b", re.IGNORECASE)),
    ("biotech", re.compile(r"\b(biotech|biotechnology)\b", re.IGNORECASE)),
    ("textile", re.compile(r"\btextile\b", re.IGNORECASE)),
    ("food", re.compile(r"\bfood\s+tech(?:nology)?\b", re.IGNORECASE)),
    ("aero", re.compile(r"\b(aero|aeronautical)\b", re.IGNORECASE)),
    ("prod", re.compile(r"\b(prod|production)\b", re.IGNORECASE)),
)


def _norm_text(value: str) -> str:
    return " ".join(_NON_ALNUM_SPACE_RE.sub(" ", value.lower()).split())


def _token_contains(haystack: str, needle: str) -> bool:
    if not needle:
        return False
    return bool(re.search(rf"(?<![a-z0-9]){re.escape(needle)}(?![a-z0-9])", haystack))


def _dedupe_preserve(items: list[str], *, limit: int | None = None) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for item in items:
        if item not in seen:
            seen.add(item)
            out.append(item)
            if limit is not None and len(out) >= limit:
                break
    return out


def _match_single_branch_term(
    term: str,
    catalog_branches: list[str],
    exact_map: dict[str, str],
) -> list[str]:
    cleaned = " ".join(term.strip().split())
    if not cleaned:
        return []

    lowered = cleaned.lower()
    if lowered in exact_map and lowered not in _BRANCH_ALIAS_SPECS:
        return [exact_map[lowered]]

    expand = False
    candidate = cleaned
    if _BRANCH_EXPAND_PREFIX_RE.search(candidate):
        expand = True
        candidate = _BRANCH_EXPAND_PREFIX_RE.sub("", candidate).strip()
    if _BRANCH_EXPAND_SUFFIX_RE.search(candidate):
        expand = True
        candidate = _BRANCH_EXPAND_SUFFIX_RE.sub("", candidate).strip()
    candidate = _BRANCH_FILLER_SUFFIX_RE.sub("", candidate).strip()
    if not candidate:
        return []

    cand_lower = candidate.lower()
    alias_key = _BRANCH_TYPO_MAP.get(cand_lower, cand_lower)
    if alias_key not in _BRANCH_ALIAS_SPECS:
        norm_key = _norm_text(alias_key)
        alias_key = _BRANCH_TYPO_MAP.get(norm_key, norm_key)

    if alias_key in _BRANCH_ALIAS_SPECS:
        preferred, phrases, excludes = _BRANCH_ALIAS_SPECS[alias_key]
        ranked: list[str] = []
        seen: set[str] = set()
        for pref in preferred:
            canonical = exact_map.get(pref.lower())
            if canonical is not None and canonical not in seen:
                seen.add(canonical)
                ranked.append(canonical)
        if ranked and not expand and alias_key in _CORE_STRICT_BRANCH_KEYS:
            return ranked
        extras: list[str] = []
        for branch_name in catalog_branches:
            if branch_name in seen:
                continue
            bn_lower = branch_name.lower()
            if any(exc in bn_lower for exc in excludes):
                continue
            if any(
                (_token_contains(bn_lower, phrase) if len(phrase) <= 3 else phrase in bn_lower)
                for phrase in phrases
            ):
                extras.append(branch_name)
        extras.sort(key=lambda s: (len(s), s.lower()))
        ranked.extend(extras)
        return ranked

    if cand_lower in exact_map:
        return [exact_map[cand_lower]]

    # Direct normalized substring / token fallback against live catalog branches only.
    norm_term = _norm_text(candidate)
    if len(norm_term) < 2:
        return []

    matches: list[str] = []
    for branch_name in catalog_branches:
        norm_branch = _norm_text(branch_name)
        matched = (
            _token_contains(norm_branch, norm_term)
            if len(norm_term) <= 3
            else norm_term in norm_branch
        )
        if matched:
            matches.append(branch_name)
    matches.sort(key=lambda s: (len(s), s.lower()))
    return matches


def resolve_branch_terms(
    branch_terms: list[str],
    catalog_branches: list[str],
    *,
    limit: int = MAX_RESOLVED_BRANCHES,
) -> tuple[list[str], list[str]]:
    """Map free-form branch terms to the live catalog allowlist deterministically.

    Uses round-robin allocation across matched terms so multi-branch requests like
    ['cs', 'it'] always include core matches from every requested branch.
    """
    exact_map = {b.lower(): b for b in catalog_branches}
    per_term_matches: list[list[str]] = []
    unmatched: list[str] = []
    seen_terms: set[str] = set()

    for raw_term in branch_terms:
        cleaned = " ".join(raw_term.strip().split())
        if not cleaned:
            continue
        term_key = cleaned.lower()
        if term_key in seen_terms:
            continue
        seen_terms.add(term_key)

        matches = _match_single_branch_term(cleaned, catalog_branches, exact_map)
        if matches:
            per_term_matches.append(matches)
        else:
            unmatched.append(cleaned)

    resolved: list[str] = []
    seen_branches: set[str] = set()
    indices = [0] * len(per_term_matches)
    while len(resolved) < limit and per_term_matches:
        progressed = False
        for i, bucket in enumerate(per_term_matches):
            while indices[i] < len(bucket) and bucket[indices[i]] in seen_branches:
                indices[i] += 1
            if indices[i] < len(bucket):
                candidate = bucket[indices[i]]
                indices[i] += 1
                seen_branches.add(candidate)
                resolved.append(candidate)
                progressed = True
                if len(resolved) >= limit:
                    break
        if not progressed:
            break

    return resolved, unmatched


def _normalize_division(raw_division: str | None, catalog_divisions: list[str]) -> str | None:
    if not raw_division:
        return None
    cleaned = " ".join(raw_division.strip().split())
    if not cleaned:
        return None
    exact_map = {d.lower(): d for d in catalog_divisions}
    lowered = cleaned.lower()
    if lowered in exact_map:
        return exact_map[lowered]
    aliased = DIVISION_ALIASES.get(lowered)
    if aliased and aliased.lower() in exact_map:
        return exact_map[aliased.lower()]
    # Check if alias phrase appears inside raw division string (e.g., "Pune, Maharashtra")
    for alias, target in DIVISION_ALIASES.items():
        if _token_contains(lowered, alias) and target.lower() in exact_map:
            return exact_map[target.lower()]
    return None


def _normalize_college_search(raw_search: str | None) -> str | None:
    if not raw_search:
        return None
    cleaned = " ".join(raw_search.strip().split())
    if not cleaned or _SQL_INJECTION_RE.search(cleaned):
        return None
    lowered = cleaned.lower()
    if lowered in COLLEGE_ALIASES:
        return COLLEGE_ALIASES[lowered]
    sanitized = " ".join(_SEARCH_SAFE_RE.sub(" ", cleaned).split())
    if len(sanitized) < 2:
        return None
    return sanitized[:100]


def _maybe_category_pool_clarification(categories: list[str]) -> str | None:
    if len(categories) != 2:
        return None
    c0, c1 = categories[0], categories[1]
    if c0[:-1] == c1[:-1] and {c0[-1], c1[-1]} == {"H", "S"}:
        h_code = c0 if c0.endswith("H") else c1
        s_code = c0 if c0.endswith("S") else c1
        group_part = h_code[:-1]
        for prefix in ("PWDR", "DEFR", "PWD", "DEF", "G", "L"):
            if group_part.startswith(prefix) and len(group_part) > len(prefix):
                group_part = group_part[len(prefix) :]
                break
        return (
            f"Showing both Home University ({h_code}) and State Level ({s_code}) "
            f"{group_part} seats."
        )
    return None


def _extract_confident_percentile(text: str) -> float | None:
    """Extract only explicit, high-confidence percentiles for LLM null backstop."""
    without_codes = _DTE_CODE_RE.sub(" ", text)
    if _MARKS_OR_RANK_RE.search(without_codes):
        return None
    for pattern in (_PERCENTILE_LABELED_RE, _PERCENTILE_PREFIX_RE):
        match = pattern.search(without_codes)
        if match:
            value = float(match.group(1))
            if 0.0 <= value <= 100.0:
                return round(value, 7)
    return None


def _complete_hs_category_pairs(
    resolved_categories: list[str],
    seen_cats: set[str],
    catalog_cat_map: dict[str, str],
    query_text: str,
) -> None:
    """Ensure omitted Home Univ./State Level pool pairs are both included.

    Leaves selections untouched when the query explicitly restricts to HU, SL,
    OHU, or quotes the exact seat code verbatim (e.g. 'LOBCS').
    """
    if _HU_RE.search(query_text) or _SL_RE.search(query_text) or _OHU_RE.search(query_text):
        return
    for code in list(resolved_categories):
        if len(resolved_categories) >= MAX_RESOLVED_CATEGORIES:
            break
        pair_match = _PAIRABLE_CAT_RE.match(code.upper())
        if not pair_match:
            continue
        if re.search(rf"\b{re.escape(code)}\b", query_text, re.IGNORECASE):
            continue
        base, side = pair_match.group(1), pair_match.group(2)
        sibling_key = f"{base}{'S' if side == 'H' else 'H'}"
        sibling = catalog_cat_map.get(sibling_key)
        if sibling and sibling not in seen_cats:
            seen_cats.add(sibling)
            resolved_categories.append(sibling)


def resolve_extraction(
    raw: RawAiExtraction,
    catalog: CatalogFiltersResponse,
    *,
    query_text: str | None = None,
) -> tuple[ParsedSearchFilters, list[str], list[str]]:
    """Ground unverified model output against the live catalog allowlist."""
    clarifications: list[str] = [
        " ".join(note.strip().split())
        for note in raw.clarifications
        if isinstance(note, str) and note.strip() and not _SQL_INJECTION_RE.search(note)
    ]
    matched_fields: list[str] = []

    # Percentile validation (finite 0..100), with high-confidence text backstop
    percentile: float | None = None
    if raw.percentile is not None:
        if math.isfinite(raw.percentile) and 0.0 <= raw.percentile <= 100.0:
            percentile = round(float(raw.percentile), 7)
            matched_fields.append("percentile")
        else:
            clarifications.append("Percentile must be a number between 0 and 100.")
    elif query_text:
        recovered = _extract_confident_percentile(query_text)
        if recovered is not None:
            percentile = recovered
            matched_fields.append("percentile")
            clarifications = [
                note for note in clarifications if not _MISSING_PERCENTILE_NOTE_RE.search(note)
            ]

    # Categories validation against live catalog
    catalog_cat_map = {c.upper(): c for c in catalog.categories}
    resolved_categories: list[str] = []
    invalid_categories: list[str] = []
    seen_cats: set[str] = set()
    saw_vjnt_token = False
    for raw_cat in raw.categories:
        upper = " ".join(raw_cat.strip().upper().split())
        if not upper or upper == "ALL":
            continue
        if upper in _VJNT_ALIAS_TOKENS:
            saw_vjnt_token = True
            continue
        if upper in _SILENT_INVALID_CATEGORY_TOKENS or len(upper) <= 1:
            continue
        if upper in catalog_cat_map:
            canonical = catalog_cat_map[upper]
            if canonical not in seen_cats:
                seen_cats.add(canonical)
                resolved_categories.append(canonical)
        elif upper not in invalid_categories:
            invalid_categories.append(upper)

    if saw_vjnt_token and not any("VJ" in c for c in resolved_categories):
        prefix = "L" if any(c.startswith("L") for c in resolved_categories) else "G"
        for suffix in ("H", "S"):
            candidate_vj = f"{prefix}VJ{suffix}"
            if candidate_vj in catalog_cat_map:
                canonical = catalog_cat_map[candidate_vj]
                if canonical not in seen_cats:
                    seen_cats.add(canonical)
                    resolved_categories.append(canonical)

    if query_text and resolved_categories:
        _complete_hs_category_pairs(resolved_categories, seen_cats, catalog_cat_map, query_text)

    has_vj_category = any("VJ" in c for c in resolved_categories)
    has_nt_category = any(any(nt in c for nt in ("NT1", "NT2", "NT3")) for c in resolved_categories)
    dropped_vjnt_contradiction = False
    if has_vj_category:
        filtered_clarifications: list[str] = []
        for note in clarifications:
            if _CONTRADICTORY_VJNT_NOTE_RE.search(note):
                dropped_vjnt_contradiction = True
                continue
            filtered_clarifications.append(note)
        clarifications = filtered_clarifications

    if len(resolved_categories) > MAX_RESOLVED_CATEGORIES:
        resolved_categories = resolved_categories[:MAX_RESOLVED_CATEGORIES]
        clarifications.append(
            f"Narrowed seat categories to the first {MAX_RESOLVED_CATEGORIES} matches."
        )

    if invalid_categories:
        shown = ", ".join(invalid_categories[:3])
        clarifications.append(f"Ignored unrecognized seat category: {shown}.")

    query_mentions_vjnt = bool(query_text and _VJNT_QUERY_RE.search(query_text))
    if (
        (saw_vjnt_token or dropped_vjnt_contradiction or query_mentions_vjnt)
        and has_vj_category
        and not has_nt_category
        and not any("NT1" in c for c in clarifications)
    ):
        clarifications.append(_VJNT_NOTE)

    if resolved_categories:
        matched_fields.append("categories")
        pool_note = _maybe_category_pool_clarification(resolved_categories)
        if pool_note and not any(
            resolved_categories[0] in c and resolved_categories[1] in c for c in clarifications
        ):
            clarifications.append(pool_note)

    # Branch resolution against live catalog
    resolved_branches, unmatched_branches = resolve_branch_terms(
        raw.branch_terms,
        catalog.branches,
        limit=MAX_RESOLVED_BRANCHES,
    )
    if unmatched_branches:
        shown = ", ".join(f"'{term}'" for term in unmatched_branches[:3])
        clarifications.append(f"No matching branch found for {shown}.")
    if resolved_branches:
        matched_fields.append("branches")

    # Division validation
    division: str | None = None
    if raw.division is not None and raw.division.strip():
        division = _normalize_division(raw.division, catalog.divisions)
        if division is not None:
            matched_fields.append("division")
        else:
            clarifications.append(f"Unrecognized division '{raw.division.strip()}' was ignored.")

    # Seat level validation
    level: str | None = None
    if raw.level is not None and raw.level.strip() and raw.level.strip().upper() != "ALL":
        candidate_level = raw.level.strip().upper()
        allowed_levels = set(ALLOWED_SEAT_LEVELS)
        if catalog.levels:
            allowed_levels &= set(catalog.levels)
        if candidate_level in allowed_levels:
            level = candidate_level
            matched_fields.append("level")
        else:
            clarifications.append(f"Unrecognized seat level '{raw.level.strip()}' was ignored.")

    # Institute type validation
    institute_type: str | None = None
    if (
        raw.institute_type is not None
        and raw.institute_type.strip()
        and raw.institute_type.strip().lower() != "all"
    ):
        allowed_types = {t.lower(): t for t in INSTITUTE_TYPE_FILTERS}
        if catalog.institute_types:
            allowed_types = {
                t.lower(): t for t in catalog.institute_types if t in INSTITUTE_TYPE_FILTERS
            }
        key = raw.institute_type.strip().lower()
        if key in allowed_types:
            institute_type = allowed_types[key]
            matched_fields.append("institute_type")
        else:
            clarifications.append(
                f"Unrecognized institute type '{raw.institute_type.strip()}' was ignored."
            )

    # College search sanitization + short-name expansion
    search = _normalize_college_search(raw.college_search)
    if search is not None:
        matched_fields.append("search")

    # Sort mode validation
    sort_by: RecommenderSortBy = "max_cutoff_desc"
    if raw.sort_by is not None and raw.sort_by.strip() in _ALLOWED_SORT_MODES:
        sort_by = raw.sort_by.strip()  # type: ignore[assignment]
        if sort_by != "max_cutoff_desc":
            matched_fields.append("sort_by")

    parsed = ParsedSearchFilters(
        percentile=percentile,
        categories=resolved_categories,
        branches=resolved_branches,
        division=division,
        level=level,
        institute_type=institute_type,
        search=search,
        sort_by=sort_by,
    )
    final_clarifications = _dedupe_preserve(clarifications, limit=_MAX_CLARIFICATIONS)
    return parsed, final_clarifications, matched_fields


def _extract_basic_percentile(text: str) -> tuple[float | None, list[str]]:
    clarifications: list[str] = []
    # Strip DTE codes before scanning for numeric percentiles
    without_codes = _DTE_CODE_RE.sub(" ", text)

    match = _PERCENTILE_LABELED_RE.search(without_codes)
    if match:
        value = float(match.group(1))
        if 0.0 <= value <= 100.0:
            return value, clarifications

    match = _PERCENTILE_PREFIX_RE.search(without_codes)
    if match:
        value = float(match.group(1))
        if 0.0 <= value <= 100.0:
            return value, clarifications

    if _MARKS_OR_RANK_RE.search(without_codes):
        clarifications.append("Enter your MHT-CET percentile (0–100) rather than marks or rank.")
        return None, clarifications

    # Fallback bare 2-digit number (avoid small single digits like "top 5" or "round 1")
    for bare in _BARE_PERCENTILE_RE.finditer(without_codes):
        val = float(bare.group(1))
        if 10.0 <= val <= 100.0:
            return val, clarifications

    return None, clarifications


def _extract_basic_categories(text: str, catalog_categories: list[str]) -> list[str]:
    available = {c.upper() for c in catalog_categories}
    candidates: list[str] = []

    # Exact seat codes explicitly typed by user (e.g., GOBCH, LOPENO, TFWS, EWS)
    for exact in _EXACT_CAT_CODE_RE.finditer(text):
        code = exact.group(1).upper()
        if code in available and code not in candidates:
            candidates.append(code)

    # Standalone special quota flags
    if (
        re.search(r"\btfws\b", text, re.IGNORECASE)
        and "TFWS" in available
        and "TFWS" not in candidates
    ):
        candidates.append("TFWS")
    if (
        re.search(r"\bews\b", text, re.IGNORECASE)
        and "EWS" in available
        and "EWS" not in candidates
    ):
        candidates.append("EWS")
    if re.search(r"\borphan\b", text, re.IGNORECASE):
        for orphan_code in ("ORPHAN", "ORPHANI", "ORPHANN"):
            if orphan_code in available and orphan_code not in candidates:
                candidates.append(orphan_code)

    is_female = bool(_FEMALE_RE.search(text))
    is_def = bool(_DEFENCE_RE.search(text))
    is_pwd = bool(_PWD_RE.search(text))
    is_hu = bool(_HU_RE.search(text))
    is_sl = bool(_SL_RE.search(text))
    is_ohu = bool(_OHU_RE.search(text))

    for group, pattern in _BASIC_CATEGORY_PATTERNS:
        if not pattern.search(text):
            continue
        if is_pwd:
            prefixes = ("PWD",)
            suffixes = ("S", "H")
        elif is_def:
            prefixes = ("DEF",)
            suffixes = ("S",)
        elif is_female:
            prefixes = ("L",)
            suffixes = ("O",) if is_ohu else ("H",) if is_hu else ("S",) if is_sl else ("H", "S")
            if group == "OPEN" and not (is_hu or is_sl or is_ohu):
                suffixes = ("S", "H")
        else:
            prefixes = ("G",)
            suffixes = ("O",) if is_ohu else ("H",) if is_hu else ("S",) if is_sl else ("H", "S")
            if group == "OPEN" and not (is_hu or is_sl or is_ohu):
                suffixes = ("S", "H")

        for prefix in prefixes:
            for suffix in suffixes:
                code = f"{prefix}{group}{suffix}"
                if code in available and code not in candidates:
                    candidates.append(code)

    return candidates[:MAX_RESOLVED_CATEGORIES]


def _extract_basic_division(text: str, catalog_divisions: list[str]) -> str | None:
    lowered = text.lower()
    exact_map = {d.lower(): d for d in catalog_divisions}
    # Longest aliases first so "navi mumbai" matches before "mumbai"
    for alias in sorted(DIVISION_ALIASES.keys(), key=len, reverse=True):
        if _token_contains(lowered, alias):
            target = DIVISION_ALIASES[alias]
            if target.lower() in exact_map:
                return exact_map[target.lower()]
    return None


def _extract_basic_institute_type(text: str) -> tuple[str | None, list[str]]:
    # Strip seat-pool phrases ("home university", "other than home university") before matching
    # the "University" institute type tag.
    scrubbed = re.sub(
        r"\b(?:other\s+(?:than\s+)?)?home\s+univ(?:ersity)?\b",
        " ",
        text,
        flags=re.IGNORECASE,
    )
    hits: list[str] = []
    if re.search(r"\b(autonomous|autonomus|autonmous)\b", scrubbed, re.IGNORECASE):
        hits.append("Autonomous")
    if re.search(r"\b(government|govt|gov)\b", scrubbed, re.IGNORECASE):
        hits.append("Government")
    if re.search(r"\b(un[\s-]?aided|private|pvt)\b", scrubbed, re.IGNORECASE):
        hits.append("Un-Aided")
    if re.search(r"\bminority\b", scrubbed, re.IGNORECASE):
        hits.append("Minority")
    if re.search(r"\buniversity\b", scrubbed, re.IGNORECASE):
        hits.append("University")
    if not hits:
        return None, []
    notes: list[str] = []
    if len(hits) > 1:
        extra = ", ".join(hits[1:])
        notes.append(f"Filtered by {hits[0]} (also noticed: {extra}).")
    return hits[0], notes


def _extract_basic_level(text: str) -> str | None:
    for code in ("HU_HU", "HU_OHU", "OHU_HU", "OHU_OHU"):
        if re.search(rf"\b{code}\b", text, re.IGNORECASE):
            return code
    if re.search(r"\b(state\s*level\s+only|only\s+sl)\b", text, re.IGNORECASE):
        return "SL"
    return None


def _extract_basic_sort_by(text: str) -> str:
    if re.search(r"\b(closest|near\s+my|around\s+my|best\s+match)\b", text, re.IGNORECASE):
        return "closest_match"
    if re.search(r"\b(safest|safe\s+colleges?|highest\s+min)\b", text, re.IGNORECASE):
        return "min_cutoff_desc"
    return "max_cutoff_desc"


def _extract_basic_branch_terms(text: str) -> list[str]:
    lowered = text.lower()
    terms: list[str] = []
    # Track matched spans so "computer science" doesn't also emit redundant "cs" if absent,
    # while "cs or it" emits both.
    covered_phrases: list[str] = []
    for term, pattern in _BASIC_BRANCH_PATTERNS:
        if pattern.search(lowered):
            if term == "ai" and any(
                k in terms for k in ("aiml", "aids", "ai/ml", "ai/ds", "artificial intelligence")
            ):
                continue
            if term == "ml" and any(k in terms for k in ("aiml", "ai/ml")):
                continue
            if term == "ds" and any(k in terms for k in ("aids", "ai/ds", "data science")):
                continue
            if term == "computer" and "computer science" in covered_phrases:
                continue
            if term == "electronics" and any(k in terms for k in ("entc", "extc", "ece")):
                continue
            emitted_term = term
            if term in _CORE_STRICT_BRANCH_KEYS:
                expand_re = _BRANCH_BASIC_EXPAND_RE_TEMPLATE.format(
                    pat=pattern.pattern.replace(r"\b", "")
                )
                if re.search(expand_re, lowered, re.IGNORECASE):
                    emitted_term = f"all {term}"
            terms.append(emitted_term)
            covered_phrases.append(term)
    return terms


def _extract_basic_college_search(text: str) -> str | None:
    lowered = text.lower()
    for alias in sorted(COLLEGE_ALIASES.keys(), key=len, reverse=True):
        if _token_contains(lowered, alias):
            return COLLEGE_ALIASES[alias]
    code_match = _DTE_CODE_RE.search(text)
    if code_match:
        return code_match.group(1)
    return None


def basic_parse_query(text: str, catalog: CatalogFiltersResponse) -> AiParseQueryResponse:
    """Deterministic offline fallback parser sharing the same catalog resolver."""
    percentile, pct_notes = _extract_basic_percentile(text)
    categories = _extract_basic_categories(text, catalog.categories)
    division = _extract_basic_division(text, catalog.divisions)
    institute_type, inst_notes = _extract_basic_institute_type(text)
    level = _extract_basic_level(text)
    sort_by = _extract_basic_sort_by(text)
    branch_terms = _extract_basic_branch_terms(text)
    college_search = _extract_basic_college_search(text)

    cat_notes: list[str] = []
    if (
        _VJNT_QUERY_RE.search(text)
        and any("VJ" in c for c in categories)
        and not any(any(nt in c for nt in ("NT1", "NT2", "NT3")) for c in categories)
    ):
        cat_notes.append(_VJNT_NOTE)

    raw = RawAiExtraction(
        percentile=percentile,
        categories=categories,
        branch_terms=branch_terms,
        division=division,
        level=level,
        institute_type=institute_type,
        college_search=college_search,
        sort_by=sort_by,
        clarifications=[*pct_notes, *cat_notes, *inst_notes],
    )
    parsed, clarifications, matched_fields = resolve_extraction(raw, catalog)
    return AiParseQueryResponse(
        parsed=parsed,
        clarifications=clarifications,
        source="basic",
        raw_matched_fields=matched_fields,
    )
