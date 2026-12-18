#!/usr/bin/env tsx
/**
 * Maintainer throughput metrics.
 *
 * Reads open/closed issues and pull requests from the GitHub REST API and
 * prints a backlog + review-pipeline report.
 *
 * Usage:
 *   GITHUB_TOKEN=ghp_... npx tsx scripts/repo-metrics.ts --repo owner/name
 *   GITHUB_TOKEN=... npx tsx scripts/repo-metrics.ts --repo owner/name --json
 *
 * Token: `GITHUB_TOKEN` or `GH_TOKEN` from the environment (required).
 * Output: Markdown to stdout by default; `--json` emits a JSON document.
 */

type ItemKind = "issue" | "pr";

interface GhUser {
  login: string;
}

interface GhLabel {
  name: string;
}

interface GhIssue {
  number: number;
  title: string;
  state: string;
  created_at: string;
  closed_at: string | null;
  updated_at: string;
  labels: GhLabel[];
  pull_request?: { url: string };
  user: GhUser;
}

interface GhComment {
  user: GhUser;
  created_at: string;
}

interface GhReview {
  user: GhUser;
  submitted_at: string;
}

interface Metrics {
  repo: string;
  generated_at: string;
  open_issues_by_label: { label: string; count: number }[];
  open_issues_by_age_days: { bucket: string; count: number }[];
  time_to_first_response_hours: SummaryStats | null;
  time_to_merge_hours: SummaryStats | null;
  prs_awaiting_review: {
    number: number;
    title: string;
    age_days: number;
  }[];
  closed_per_week: { week_start: string; count: number }[];
}

interface SummaryStats {
  count: number;
  median_hours: number;
  p90_hours: number;
  mean_hours: number;
}

const API = "https://api.github.com";

function parseArgs(argv: string[]): { repo: string; json: boolean } {
  let repo = "";
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--repo") repo = argv[++i] ?? "";
    else if (a === "--json") json = true;
    else if (a === "--help" || a === "-h") {
      console.error(
        "Usage: GITHUB_TOKEN=... npx tsx scripts/repo-metrics.ts --repo owner/name [--json]",
      );
      process.exit(0);
    }
  }
  if (!repo || !repo.includes("/")) {
    console.error("error: --repo owner/name is required");
    process.exit(1);
  }
  return { repo, json };
}

function token(): string {
  const t = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!t) {
    console.error("error: set GITHUB_TOKEN or GH_TOKEN");
    process.exit(1);
  }
  return t;
}

async function gh<T>(path: string, tok: string): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${tok}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "stellar-defi-vault-repo-metrics",
    },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GET ${path} -> ${res.status}: ${body.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

/** Paginate a list endpoint until exhausted (or `maxPages`). */
async function ghList<T>(path: string, tok: string, maxPages = 10): Promise<T[]> {
  const sep = path.includes("?") ? "&" : "?";
  const out: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const batch = await gh<T[]>(`${path}${sep}per_page=100&page=${page}`, tok);
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out;
}

function hoursBetween(a: string, b: string): number {
  return (Date.parse(b) - Date.parse(a)) / 3_600_000;
}

function stats(values: number[]): SummaryStats | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];
  const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
  const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length;
  return {
    count: sorted.length,
    median_hours: round(median),
    p90_hours: round(p90),
    mean_hours: round(mean),
  };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function ageDays(created: string, now: number): number {
  return round((now - Date.parse(created)) / 86_400_000);
}

function weekStart(iso: string): string {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - day);
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 10);
}

function ageBucket(days: number): string {
  if (days < 7) return "0-7d";
  if (days < 30) return "7-30d";
  if (days < 90) return "30-90d";
  return "90d+";
}

async function buildMetrics(repo: string, tok: string): Promise<Metrics> {
  const now = Date.now();
  const [openIssues, closedIssues, openPrs, closedPrs] = await Promise.all([
    ghList<GhIssue>(`/repos/${repo}/issues?state=open`, tok),
    ghList<GhIssue>(`/repos/${repo}/issues?state=closed`, tok),
    ghList<GhIssue>(`/repos/${repo}/pulls?state=open`, tok),
    ghList<GhIssue>(`/repos/${repo}/pulls?state=closed`, tok),
  ]);

  const isPr = (i: GhIssue) => Boolean(i.pull_request);
  const openIssueOnly = openIssues.filter((i) => !isPr(i));
  const closedIssueOnly = closedIssues.filter((i) => !isPr(i));

  // Open issues by label (issues with no labels counted as "(unlabeled)").
  const labelCounts = new Map<string, number>();
  for (const issue of openIssueOnly) {
    if (issue.labels.length === 0) {
      labelCounts.set("(unlabeled)", (labelCounts.get("(unlabeled)") ?? 0) + 1);
    } else {
      for (const l of issue.labels) {
        labelCounts.set(l.name, (labelCounts.get(l.name) ?? 0) + 1);
      }
    }
  }
  const open_issues_by_label = [...labelCounts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  // Open issues by age bucket.
  const bucketCounts = new Map<string, number>();
  for (const issue of openIssueOnly) {
    const b = ageBucket(ageDays(issue.created_at, now));
    bucketCounts.set(b, (bucketCounts.get(b) ?? 0) + 1);
  }
  const open_issues_by_age_days = ["0-7d", "7-30d", "30-90d", "90d+"].map(
    (bucket) => ({ bucket, count: bucketCounts.get(bucket) ?? 0 }),
  );

  // Time to first response: first comment or review on issues/PRs (last 100 closed).
  const ttfr: number[] = [];
  const recentClosed = [...closedIssueOnly, ...closedPrs]
    .sort((a, b) => Date.parse(b.closed_at ?? b.updated_at) - Date.parse(a.closed_at ?? a.updated_at))
    .slice(0, 50);
  for (const item of recentClosed) {
    const kind: ItemKind = isPr(item) ? "pr" : "issue";
    const path =
      kind === "pr"
        ? `/repos/${repo}/issues/${item.number}/comments`
        : `/repos/${repo}/issues/${item.number}/comments`;
    const comments = await ghList<GhComment>(path, tok, 2);
    let first: string | null = comments.length ? comments[0].created_at : null;
    if (kind === "pr") {
      const reviews = await ghList<GhReview>(
        `/repos/${repo}/pulls/${item.number}/reviews`,
        tok,
        2,
      );
      for (const r of reviews) {
        if (!first || r.submitted_at < first) first = r.submitted_at;
      }
    }
    // Ignore author self-replies as the first "response" when possible.
    const responders = comments.filter((c) => c.user.login !== item.user.login);
    const firstExternal = responders.length ? responders[0].created_at : first;
    const responseAt = firstExternal ?? first;
    if (responseAt && responseAt > item.created_at) {
      ttfr.push(hoursBetween(item.created_at, responseAt));
    }
  }

  // Time to merge for merged PRs (treat closed PRs as merged-proxy: use closed_at).
  const ttm: number[] = [];
  for (const pr of closedPrs.slice(0, 50)) {
    if (!pr.closed_at) continue;
    ttm.push(hoursBetween(pr.created_at, pr.closed_at));
  }

  // PRs awaiting review: open PRs whose only comments/reviews are from the author.
  const prs_awaiting_review: Metrics["prs_awaiting_review"] = [];
  for (const pr of openPrs) {
    const comments = await ghList<GhComment>(
      `/repos/${repo}/issues/${pr.number}/comments`,
      tok,
      1,
    );
    const reviews = await ghList<GhReview>(
      `/repos/${repo}/pulls/${pr.number}/reviews`,
      tok,
      1,
    );
    const hasExternalReview = reviews.some((r) => r.user.login !== pr.user.login);
    const hasExternalComment = comments.some((c) => c.user.login !== pr.user.login);
    if (!hasExternalReview && !hasExternalComment) {
      prs_awaiting_review.push({
        number: pr.number,
        title: pr.title,
        age_days: ageDays(pr.created_at, now),
      });
    }
  }
  prs_awaiting_review.sort((a, b) => b.age_days - a.age_days);

  // Closed per week (last 8 weeks of issues + PRs).
  const weekCounts = new Map<string, number>();
  for (const item of [...closedIssueOnly, ...closedPrs]) {
    if (!item.closed_at) continue;
    const wk = weekStart(item.closed_at);
    weekCounts.set(wk, (weekCounts.get(wk) ?? 0) + 1);
  }
  const closed_per_week = [...weekCounts.entries()]
    .map(([week_start, count]) => ({ week_start, count }))
    .sort((a, b) => a.week_start.localeCompare(b.week_start))
    .slice(-8);

  return {
    repo,
    generated_at: new Date(now).toISOString(),
    open_issues_by_label,
    open_issues_by_age_days,
    time_to_first_response_hours: stats(ttfr),
    time_to_merge_hours: stats(ttm),
    prs_awaiting_review,
    closed_per_week,
  };
}

function toMarkdown(m: Metrics): string {
  const lines: string[] = [];
  lines.push(`# Repo metrics: ${m.repo}`);
  lines.push("");
  lines.push(`Generated: ${m.generated_at}`);
  lines.push("");
  lines.push("## Open issues by label");
  lines.push("");
  lines.push("| Label | Count |");
  lines.push("| --- | ---: |");
  for (const row of m.open_issues_by_label) {
    lines.push(`| ${row.label} | ${row.count} |`);
  }
  lines.push("");
  lines.push("## Open issues by age");
  lines.push("");
  lines.push("| Age | Count |");
  lines.push("| --- | ---: |");
  for (const row of m.open_issues_by_age_days) {
    lines.push(`| ${row.bucket} | ${row.count} |`);
  }
  lines.push("");
  lines.push("## Time to first response (hours)");
  lines.push("");
  lines.push(m.time_to_first_response_hours ? statsLine(m.time_to_first_response_hours) : "_no data_");
  lines.push("");
  lines.push("## Time to merge (hours)");
  lines.push("");
  lines.push(m.time_to_merge_hours ? statsLine(m.time_to_merge_hours) : "_no data_");
  lines.push("");
  lines.push("## PRs awaiting review");
  lines.push("");
  if (m.prs_awaiting_review.length === 0) {
    lines.push("_none_");
  } else {
    lines.push("| PR | Title | Age (days) |");
    lines.push("| ---: | --- | ---: |");
    for (const pr of m.prs_awaiting_review) {
      lines.push(`| #${pr.number} | ${pr.title} | ${pr.age_days} |`);
    }
  }
  lines.push("");
  lines.push("## Closed per week");
  lines.push("");
  if (m.closed_per_week.length === 0) {
    lines.push("_none_");
  } else {
    lines.push("| Week (UTC) | Closed |");
    lines.push("| --- | ---: |");
    for (const row of m.closed_per_week) {
      lines.push(`| ${row.week_start} | ${row.count} |`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

function statsLine(s: SummaryStats): string {
  return `n=${s.count} · median=${s.median_hours} · p90=${s.p90_hours} · mean=${s.mean_hours}`;
}

async function main(): Promise<void> {
  const { repo, json } = parseArgs(process.argv.slice(2));
  const tok = token();
  const metrics = await buildMetrics(repo, tok);
  process.stdout.write(json ? JSON.stringify(metrics, null, 2) + "\n" : toMarkdown(metrics));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
