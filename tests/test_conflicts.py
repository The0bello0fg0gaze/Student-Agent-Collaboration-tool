from app.services.conflicts import find_overlapping_contracts, paths_overlap


def test_exact_and_normalized_path_overlap() -> None:
    assert paths_overlap("src/api/auth.py", "./src//api\\auth.py")
    assert paths_overlap("src/api", "src/api/routes/users.py")
    assert not paths_overlap("src/api/auth.py", "src/worker/jobs.py")


def test_glob_path_overlaps() -> None:
    assert paths_overlap("src/api/*.py", "src/api/auth.py")
    assert paths_overlap("src/**/*.py", "src/api/v1/routes.py")
    assert paths_overlap("src/api/*.py", "src/api/auth_*.py")
    assert not paths_overlap("src/api/*.py", "src/api/*.md")
    assert not paths_overlap("frontend/src/*.ts", "backend/app/*.py")


def test_contract_overlap_case_insensitive() -> None:
    hits = find_overlapping_contracts(
        ["AuthAPI:v2", "BillingWebhook", "  SearchIndex "],
        ["authapi:v2", "searchindex", "AnalyticsEvent"],
    )
    assert hits == ["AuthAPI:v2", "SearchIndex"]
    assert find_overlapping_contracts(["AuthAPI:v2"], ["BillingWebhook"]) == []
