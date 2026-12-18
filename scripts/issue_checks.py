"""GitHub issue checks. Local batch mode takes two JSON arrays and never posts."""
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path


def api(path, *args):
    result = subprocess.check_output(
        ["gh", "api", "repos/" + os.environ["GITHUB_REPOSITORY"] + path, *args],
        text=True,
    )
    return json.loads(result)


def reference(pr, lookup):
    if any(label["name"] == "no-issue" for label in pr["labels"]):
        return
    body = re.sub(r"<!--.*?-->|```.*?```|`[^`]*`", "", pr.get("body") or "", flags=re.S)
    numbers = re.findall(r"\b(?:closes|fixes|resolves)\s+#([1-9]\d*)\b", body, re.I)
    hint = "Use Closes #123, Fixes #123 or Resolves #123 in the PR body."
    if not numbers:
        raise ValueError(hint)
    for number in dict.fromkeys(numbers):
        try:
            issue = lookup(number)
        except subprocess.CalledProcessError as exc:
            raise ValueError(f"Cannot verify issue #{number}. {hint}") from exc
        assignees = {user["login"].casefold() for user in issue["assignees"]}
        if ("pull_request" in issue or issue["state"] != "open" or
                (assignees and pr["user"]["login"].casefold() not in assignees)):
            raise ValueError(f"#{number} must be an open issue assigned to you or unassigned. {hint}")


def tokens(text):
    return set(re.findall(r"[^\W_]+", text.casefold())) - {"a", "an", "the", "for", "to", "and"}


def summary(item):
    text = item.get("summary") or item.get("body") or ""
    parts = re.split(r"(?im)^#+\s*summary\s*$", text, maxsplit=1)
    return re.split(r"(?m)^#+\s", parts[-1].strip(), maxsplit=1)[0][:1500]


def similarity(left, right):
    a, b = tokens(left), tokens(right)
    return len(a & b) / max(1, len(a | b))


def matches(draft, candidates, threshold):
    if not 0 < threshold <= 1:
        raise ValueError("DUPLICATE_THRESHOLD must be in (0, 1]")
    cutoff = (datetime.now(timezone.utc) - timedelta(days=90)).isoformat()
    ranked = []
    for other in candidates:
        if "pull_request" in other or other["number"] == draft.get("number"):
            continue
        if other.get("state") == "closed" and (other.get("closed_at") or "") < cutoff:
            continue
        score = similarity(draft["title"], other["title"])
        if summary(draft) and summary(other):
            score = .75 * score + .25 * similarity(summary(draft), summary(other))
        if score >= threshold:
            ranked.append((score, other["number"]))
    return sorted(ranked, key=lambda pair: (-pair[0], str(pair[1])))[:3]


def main():
    mode = sys.argv[1]
    threshold = float(os.getenv("DUPLICATE_THRESHOLD", "0.65"))
    if mode == "batch":
        drafts, existing = [json.loads(Path(p).read_text()) for p in sys.argv[2:4]]
        for i, draft in enumerate(drafts, 1):
            print(json.dumps({"draft": i, "matches": matches(draft, existing, threshold)}))
            existing.append(dict(draft, number=f"draft-{i}"))
        return
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    if mode == "reference":
        reference(event["pull_request"], lambda n: api("/issues/" + n))
        return
    if mode != "duplicates":
        raise ValueError("Expected reference, duplicates or batch")
    draft = event["issue"]
    since = (datetime.now(timezone.utc) - timedelta(days=90)).strftime("%Y-%m-%dT%H:%M:%SZ")
    candidates = {}
    for query in ("state=open", "state=closed&since=" + since):
        for page in api("/issues?per_page=100&" + query, "--paginate", "--slurp"):
            candidates.update({item["number"]: item for item in page})
    hits = matches(draft, candidates.values(), threshold)
    if hits:
        lines = [f"- #{number} ({score:.0%} similarity)" for score, number in hits]
        api(f"/issues/{draft['number']}/comments", "-f",
            "body=Possible duplicates for review (no automatic closure)\n\n" + "\n".join(lines))


if __name__ == "__main__":
    try:
        main()
    except ValueError as error:
        sys.exit(str(error))
