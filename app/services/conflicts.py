import fnmatch
import re
from typing import Any

_GLOB_CHARS = set("*?[]")


def normalize_path(path: str) -> str:
    """Normalize a file path or glob into a clean POSIX relative representation."""
    cleaned = path.strip().replace("\\", "/")
    cleaned = re.sub(r"/+", "/", cleaned)
    while cleaned.startswith("./"):
        cleaned = cleaned[2:]
    if len(cleaned) > 1 and cleaned.endswith("/"):
        cleaned = cleaned[:-1]
    return cleaned


def _has_glob(path: str) -> bool:
    return any(ch in _GLOB_CHARS for ch in path)


def _static_prefix(path: str) -> str:
    """Return the longest leading directory/prefix before any glob metacharacter."""
    parts = path.split("/")
    static_parts: list[str] = []
    for part in parts:
        if _has_glob(part):
            break
        static_parts.append(part)
    return "/".join(static_parts)


def _glob_to_regex(pattern: str) -> re.Pattern[str]:
    """Translate a glob pattern supporting `**`, `*`, `?`, and `[...]` into a regex."""
    regex_parts: list[str] = ["^"]
    i = 0
    n = len(pattern)
    while i < n:
        ch = pattern[i]
        if ch == "*":
            if i + 1 < n and pattern[i + 1] == "*":
                if i + 2 < n and pattern[i + 2] == "/":
                    regex_parts.append("(?:.*/)?")
                    i += 3
                else:
                    regex_parts.append(".*")
                    i += 2
            else:
                regex_parts.append("[^/]*")
                i += 1
        elif ch == "?":
            regex_parts.append("[^/]")
            i += 1
        elif ch == "[":
            end = pattern.find("]", i + 1)
            if end == -1:
                regex_parts.append(re.escape(ch))
                i += 1
            else:
                regex_parts.append(pattern[i : end + 1])
                i = end + 1
        else:
            regex_parts.append(re.escape(ch))
            i += 1
    regex_parts.append("$")
    return re.compile("".join(regex_parts))


def _matches_glob(path: str, pattern: str) -> bool:
    if fnmatch.fnmatchcase(path, pattern):
        return True
    return bool(_glob_to_regex(pattern).match(path))


def _is_dir_prefix(prefix: str, target: str) -> bool:
    if not prefix:
        return False
    return target == prefix or target.startswith(prefix + "/")


def paths_overlap(left: str, right: str) -> bool:
    """Advisory overlap check between two file paths, directories, or globs."""
    a = normalize_path(left)
    b = normalize_path(right)
    if not a or not b:
        return False
    if a == b:
        return True

    a_glob = _has_glob(a)
    b_glob = _has_glob(b)

    if not a_glob and not b_glob:
        return _is_dir_prefix(a, b) or _is_dir_prefix(b, a)

    if a_glob and not b_glob:
        return _matches_glob(b, a) or _is_dir_prefix(b, _static_prefix(a))
    if b_glob and not a_glob:
        return _matches_glob(a, b) or _is_dir_prefix(a, _static_prefix(b))

    # Both are globs: compare direct matches and static directory prefixes.
    if _matches_glob(a, b) or _matches_glob(b, a):
        return True
    pa = _static_prefix(a)
    pb = _static_prefix(b)
    if pa and pb and (_is_dir_prefix(pa, pb) or _is_dir_prefix(pb, pa)):
        # If one uses recursive `**`, any nested prefix under it can overlap.
        if "**" in a or "**" in b:
            return True
        # Same directory level with distinct literal extensions (e.g., *.py vs *.md) doesn't collide
        a_dir, _, a_base = a.rpartition("/")
        b_dir, _, b_base = b.rpartition("/")
        if a_dir == b_dir:
            a_suffix = a_base.rsplit(".", 1)[1] if "." in a_base else ""
            b_suffix = b_base.rsplit(".", 1)[1] if "." in b_base else ""
            a_ext = a_suffix if a_suffix and not _has_glob(a_suffix) else None
            b_ext = b_suffix if b_suffix and not _has_glob(b_suffix) else None
            if a_ext and b_ext and a_ext != b_ext:
                return False
            return True
        return _is_dir_prefix(pa, b) or _is_dir_prefix(pb, a)
    if (not pa and "**" in a) or (not pb and "**" in b):
        return True
    return False


def find_overlapping_paths(left: list[str], right: list[str]) -> list[dict[str, str]]:
    overlaps: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for lp in left:
        for rp in right:
            if paths_overlap(lp, rp):
                pair = (normalize_path(lp), normalize_path(rp))
                if pair not in seen:
                    seen.add(pair)
                    overlaps.append({"requested": lp, "existing": rp})
    return overlaps


def find_overlapping_contracts(left: list[str], right: list[str]) -> list[str]:
    right_map = {c.strip().lower(): c.strip() for c in right if c and c.strip()}
    result: list[str] = []
    seen: set[str] = set()
    for c in left:
        key = c.strip().lower()
        if key and key in right_map and key not in seen:
            seen.add(key)
            result.append(c.strip())
    return result


def detect_lease_conflicts(
    candidate_paths: list[str],
    candidate_contracts: list[str],
    existing_leases: list[Any],
) -> list[dict[str, Any]]:
    """Return advisory conflict descriptors for all overlapping active leases."""
    conflicts: list[dict[str, Any]] = []
    for lease in existing_leases:
        path_hits = find_overlapping_paths(candidate_paths, lease.paths or [])
        contract_hits = find_overlapping_contracts(candidate_contracts, lease.contracts or [])
        if path_hits or contract_hits:
            conflicts.append(
                {
                    "lease_id": str(lease.id),
                    "task_id": str(lease.task_id),
                    "owner": lease.owner,
                    "mode": lease.mode,
                    "expires_at": lease.expires_at.isoformat(),
                    "overlapping_paths": path_hits,
                    "overlapping_contracts": contract_hits,
                }
            )
    return conflicts
