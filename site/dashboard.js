/* Crawl metrics dashboard. Reads the data files written by export.py and renders the sections in SECTIONS.
   To add a chart, add an entry to SECTIONS: every key is a W&B history key (the "Everything logged" table at the
   bottom of the page lists them all). */
"use strict";

const { html, formats: F } = Charts;

// ---- What to show ---------------------------------------------------------------------------------------------------
// Series forms:
//   { label, key }                    one key with no cumulative twin
//   { label, per, cum }               a per-cycle key and its cumulative twin; the View toggle picks one
//   { label, sum: [...], sumCum }     the sum of several keys (e.g. HTTP 404 + 410)
//   { label, per, perFn, cumFn }      a key, plus functions that derive the value for runs that don't log it
// Chart types: line, stack (stacked columns), hist, bars (top-N lists from a per-cycle table), note.

// Tiles follow the View toggle like the charts: per is the cycle's own value, cum the running value (shown when the
// run logs it). A tile with only per stays per cycle in both views; its scope label says so.
const KPIS = [
  // wall/ and fetch/ hold the same running total; wall/ is the one every run has (the prod baseline has no fetch/
  // total, and crawl 239994's fetch/ total repeats cycle 1 at cycle 2). W&B's wall/ first, cycle by cycle; fetch/pages
  // then fills the cycles W&B has none for with our count from the crawl (prod 10-64, the CC-style crawl 185-236).
  {
    label: "Pages fetched", per: ["wall/pages", "fetch/pages"], cum: ["wall/pages_cumulative", "fetch/pages_cumulative"], unit: "count", good: "up",
    cumAdded: { key: ["wall/pages", "fetch/pages"], text: "this cycle" },
  },
  { label: "fastText quality, mean", per: "text/fasttext_quality_score_mean_per_cycle", cum: "text/fasttext_quality_score_mean_cumulative", unit: "score", good: "up" },
  { label: "Pages ≥ DCLM threshold", per: "text/fasttext_quality_score_ge_0p018112_pct_per_cycle", cum: "text/fasttext_quality_score_ge_0p018112_pct_cumulative", unit: "pct", good: "up" },
  { label: "FineWeb-Edu, mean", per: "text/fineweb_edu_score_mean_per_cycle", cum: "text/fineweb_edu_score_mean_cumulative", unit: "score", good: "up" },
  { label: "English share", per: "text/english_pct", cum: "text/english_pct_cumulative", unit: "pct", good: "up" },
  {
    label: "Domains", per: "domains/domains", cum: "domains/domains_total", unit: "count", good: "up",
    cumAdded: { key: "domains/new_domains", text: "new this cycle" },
  },
  { label: "Priority ↔ score Spearman", per: "frontier/priority_vs_page_score_spearman", unit: "corr", good: "up" },
  { label: "Pages per hour", per: "speed/pages_per_hour", unit: "count", good: "up" },
];

// Footnote for the charts read from a crawl's quality-<job> run, which export.py folds into the crawl's cycles.
const QUALITY_SAMPLE = "From the crawl's offline quality sample: 20,000 pages per cycle, DataMan on 5,000 of the English ones.";

// Domains grouped by rank (most HTTP 200 pages first), for the rank charts in Domain diversity; keys from extra.py.
const RANK_GROUPS = [["top10", "Top 10"], ["11_100", "11–100"], ["101_1k", "101–1,000"], ["1k_10k", "1,001–10,000"], ["rest", "10,001 and below"]];
// Mean page score over several rank groups, weighted by their English pages, read from the per-cycle rank table.
function rankScore(rows) {
  const fn = (d) => d.cycles.map((c) => {
    const t = (d.tables["domains/score_by_rank"] || {})[c];
    if (!t) return null;
    const si = t.columns.indexOf("page score mean"), ni = t.columns.indexOf("English scored pages");
    let sw = 0, w = 0;
    for (const r of rows) {
      const row = t.data[r];
      if (row && row[si] != null && row[ni]) {
        sw += row[si] * row[ni];
        w += row[ni];
      }
    }
    return w ? sw / w : null;
  });
  fn.key = "domains/score_by_rank"; // for the card's source note and its expected keys
  return fn;
}

// Jerry's pretraining pipeline (extra.py pipeline/ keys): every page of a cycle that has text, in his main-content
// extraction -> English filter -> DCLM-Baseline rules (a page counts under the first rule it fails) -> dedup -> fastText cut.
const PIPELINE_SERIES = [
  { label: "Kept for training", per: "pipeline/kept_pct", cum: "pipeline/kept_pct_cumulative", slot: 1 },
  { label: "Below the fastText cut", per: "pipeline/below_fasttext_pct", cum: "pipeline/below_fasttext_pct_cumulative", slot: 2 },
  { label: "Duplicate", per: "pipeline/duplicate_pct", cum: "pipeline/duplicate_pct_cumulative", slot: 3 },
  { label: "Junk: repetitive", per: "pipeline/junk_repetition_pct", cum: "pipeline/junk_repetition_pct_cumulative", slot: 4 },
  { label: "Junk: too short or long", per: "pipeline/junk_length_pct", cum: "pipeline/junk_length_pct_cumulative", slot: 5 },
  { label: "Junk: line cleanup removed too much", per: "pipeline/junk_line_cleanup_pct", cum: "pipeline/junk_line_cleanup_pct_cumulative", slot: 6 },
  { label: "Junk: other DCLM rules", per: "pipeline/junk_other_pct", cum: "pipeline/junk_other_pct_cumulative", slot: 7 },
  { label: "Not English or no main text", per: "pipeline/not_english_pct", cum: "pipeline/not_english_pct_cumulative", slot: "muted" },
];
const PIPELINE_CHARTS = [
  {
    type: "pie", title: "Through Jerry's pipeline: where every page goes", sliceHead: "Where the page went",
    sub: "every page with text, exact counts",
    series: PIPELINE_SERIES, total: { per: "pipeline/docs", cum: "pipeline/docs_cumulative" },
  },
  {
    type: "line", title: "Junk share of everything crawled", sub: "% of pages failing at least one DCLM-Baseline rule", unit: "pct",
    series: [
      { label: "Of all pages", per: "pipeline/junk_pct", cum: "pipeline/junk_pct_cumulative" },
      { label: "Of English pages", per: "pipeline/junk_pct_of_english", cum: "pipeline/junk_pct_of_english_cumulative" },
    ],
  },
  { type: "stack", title: "Where every crawled page goes, per cycle", sub: "% of the cycle's pages with text", unit: "pct", series: PIPELINE_SERIES, height: 330 },
];

const SECTIONS = [
  {
    id: "quality",
    title: "Page quality",
    blurb: "Content scores of the English pages fetched. Higher is better for every score.",
    charts: [
      {
        type: "line", title: "fastText quality score (DCLM oh_eli5)", sub: "Mean over English pages", unit: "score",
        series: [{ label: "Mean", per: "text/fasttext_quality_score_mean_per_cycle", cum: "text/fasttext_quality_score_mean_cumulative" }],
      },
      {
        type: "line", title: "Pages above the DCLM-Baseline threshold", sub: "% of English pages with fastText ≥ 0.018112", unit: "pct",
        series: [{ label: "fastText ≥ 0.018112", per: "text/fasttext_quality_score_ge_0p018112_pct_per_cycle", cum: "text/fasttext_quality_score_ge_0p018112_pct_cumulative" }],
      },
      // fastText score distribution (score_bins.py): ranges that follow the score's scale, since over half the whole-page
      // scores are exactly 0 and equal-width bins put 91-97% of pages in the first one
      {
        type: "bars", title: "fastText score distribution", sub: "% of English pages in each score range",
        table: "text/fasttext_score_bins", tableCum: "text/fasttext_score_bins_cumulative", label: "fastText score", value: "share %", unit: "pct",
        labelHead: "fastText score", valueHead: "Share of English pages", extras: [{ col: "pages sampled", head: "Pages sampled", unit: "count" }], allRows: true,
        foot: "fastText gives the chance a page reads like DCLM's good examples. For most pages it is tiny, and the crawler stores it to 6 decimals, so it reads 0.",
      },
      // After Jerry's DCLM processing steps 3 + 4 (rules, BFF dedup): the pages that go into the fastText cut (s4_fasttext.py)
      {
        type: "line", title: "fastText quality after DCLM rules and dedup (steps 3+4)", sub: "Main-content pages left after Jerry's DCLM-Baseline rules and dedup, before the fastText cut", unit: "score",
        series: [
          { label: "Mean", per: "pipeline/fasttext_after_dedup_mean", cum: "pipeline/fasttext_after_dedup_mean_cumulative" },
          { label: "Median", per: "pipeline/fasttext_after_dedup_median" },
        ],
        compareKeep: ["Mean"],
        foot: "Our scores of the pages his step 5 keeps match the ones it saved to within 0.00001. The two charts above score the crawler's whole-page text of every English page, before any of these steps.",
      },
      {
        type: "line", title: "Pages above the DCLM-Baseline threshold after rules and dedup", sub: "% of the pages left after steps 3+4 with fastText ≥ 0.018112 (what the fastText cut keeps)", unit: "pct",
        series: [{ label: "fastText ≥ 0.018112", per: "pipeline/above_cut_after_dedup_pct", cum: "pipeline/above_cut_after_dedup_pct_cumulative" }],
      },
      {
        type: "line", title: "FineWeb-Edu score", sub: "Mean and median over English pages; the band spans p10 to p90", unit: "score",
        series: [
          { label: "Mean", per: "text/fineweb_edu_score_mean_per_cycle", cum: "text/fineweb_edu_score_mean_cumulative" },
          { label: "Median", per: "text/fineweb_edu_score_p50_per_cycle", cum: "text/fineweb_edu_score_p50_cumulative" },
        ],
        band: {
          label: "p10–p90", loLabel: "p10", hiLabel: "p90",
          lo: { per: "text/fineweb_edu_score_p10_per_cycle", cum: "text/fineweb_edu_score_p10_cumulative" },
          hi: { per: "text/fineweb_edu_score_p90_per_cycle", cum: "text/fineweb_edu_score_p90_cumulative" },
        },
      },
      {
        type: "line", title: "Pages above FineWeb-Edu 0.6", sub: "% of English pages with FineWeb-Edu ≥ 0.6, the cut the run's text_summary reports", unit: "pct",
        series: [{ label: "FineWeb-Edu ≥ 0.6", per: "text/fineweb_edu_score_ge_0p6_pct_per_cycle", cum: "text/fineweb_edu_score_ge_0p6_pct_cumulative" }],
      },
      { type: "hist", title: "FineWeb-Edu score distribution", per: "text/fineweb_edu_score_hist_per_cycle", cum: "text/fineweb_edu_score_hist_cumulative" },
      {
        type: "line", title: "DataMan and Nemotron scores", sub: "Means over the quality sample's English pages", unit: "num", gap: "Quality sample",
        series: [
          { label: "DataMan overall", key: "quality/dataman_overall_mean" },
          { label: "Nemotron quality", key: "quality/nemotron_quality_mean" },
          { label: "Nemotron educational", key: "quality/nemotron_educational_mean" },
          { label: "Nemotron informational", key: "quality/nemotron_informational_mean" },
        ],
        foot: QUALITY_SAMPLE,
      },
      {
        type: "line", title: "Sampled pages above each model's cut", sub: "% of the quality sample's English pages, bot checks left out", unit: "pct", gap: "Quality sample",
        series: [
          { label: "fastText ≥ 0.018112", perFn: scaled("quality/fasttext_quality_share_above", 100) },
          { label: "FineWeb-Edu ≥ 3", perFn: scaled("quality/fineweb_edu_share_above", 100) },
          { label: "Nemotron quality ≥ 3", perFn: scaled("quality/nemotron_quality_share_above", 100) },
          { label: "Nemotron educational ≥ 3", perFn: scaled("quality/nemotron_educational_share_above", 100) },
          { label: "Nemotron informational ≥ 3", perFn: scaled("quality/nemotron_informational_share_above", 100) },
          { label: "DataMan ≥ 4", perFn: scaled("quality/dataman_overall_share_above", 100) },
        ],
        foot: QUALITY_SAMPLE + " FineWeb-Edu here is on its 0–5 scale, not the crawler's 0–1.",
      },
      {
        type: "line", title: "What the quality sample holds", sub: "% of the sampled pages", unit: "pct", gap: "Quality sample",
        series: [
          { label: "English", perFn: scaled("quality/english_share", 100) },
          { label: "Bot-protection pages", perFn: scaled("quality/interstitial_share", 100) },
        ],
        foot: QUALITY_SAMPLE,
      },
    ],
  },
  {
    id: "language",
    title: "Language",
    blurb: "How much of the crawl is English. Only English pages get quality scores.",
    charts: [
      {
        type: "line", title: "English share", sub: "% of all parsed pages, and of pages whose language is known", unit: "pct",
        series: [
          { label: "Of all pages", per: "text/english_pct", cum: "text/english_pct_cumulative" },
          {
            label: "Of known-language pages", per: "text/english_pct_of_language_known",
            perFn: (d) => englishOfKnown(d, "text/languages"), cumFn: (d) => englishOfKnown(d, "text/languages_cumulative"),
          },
        ],
        foot: "Where a run doesn't log the known-language share, it is computed from the language table: English ÷ (all − unknown), as newer runs log it.",
      },
      {
        type: "bars", title: "Languages", sub: "% of parsed pages; “unknown” and “interstitial” are not languages",
        table: "text/languages", tableCum: "text/languages_cumulative", label: "language", value: "share %", unit: "pct",
        labelHead: "Language", valueHead: "Share of pages", extras: [{ col: "pages", head: "Pages", unit: "count" }],
        muted: ["unknown", "interstitial"],
      },
    ],
  },
  {
    id: "usability",
    title: "Text usability",
    blurb: "Whether fetched pages turn into usable text. Lower is better for the empty, interstitial, failure and duplicate rates.",
    charts: [
      { type: "line", title: "Pages parsed", unit: "count", series: [{ label: "Pages parsed", per: "text/pages_parsed", cum: "text/pages_parsed_cumulative" }] },
      {
        type: "line", title: "Pages with little or no text", sub: "% of pages", unit: "pct",
        series: [
          { label: "Near-empty", key: "text/page_near_empty_pct" },
          { label: "Empty", key: "text/page_empty_pct" },
          { label: "Interstitial (cookie or login wall)", key: "text/interstitial_pct" },
          { label: "Parse failures", key: "text/parse_failed_pct" },
        ],
      },
      {
        type: "line", title: "Characters per page", unit: "count",
        series: [{ label: "Mean", key: "text/page_chars_mean" }, { label: "Median", key: "text/page_chars_p50" }],
      },
      { type: "line", title: "Raw size per page", sub: "Mean KB fetched per page", unit: "kb", series: [{ label: "Raw KB", key: "text/page_raw_KB_mean" }] },
      {
        type: "line", title: "Duplicate content", sub: "% of pages whose text repeats a page from this cycle or an earlier one", unit: "pct",
        series: [{ label: "Duplicates", key: "dup/content_duplicate_pct" }],
      },
    ],
  },
  {
    id: "junk",
    title: "Junk check",
    blurb: "How much of the crawl is junk, on the text you pick: the whole page as the crawler parses it, or the main content Jerry's pipeline keeps for training. First every crawled page by DCLM-Baseline's rules, then sampled pages by DCLM's rules plus two of ours, and how that changes with the fastText, FineWeb-Edu and page scores and with priority.",
    charts: [],
  },
  {
    id: "explorer",
    title: "Domain explorer",
    blurb: "Inspect individual sites, investigate download failures, and compare link contributions and priority accuracy.",
    charts: [],
  },
  {
    id: "raw",
    title: "Raw data check",
    blurb: "Read straight from the crawl's segments and WARC index on the cluster, not from W&B: why a domain's counts disagree, how priority relates to the page score, fetch outcomes, links, and example pages with their text.",
    charts: [],
  },
  {
    id: "domains",
    title: "Domain diversity",
    blurb: "How many sites the crawl reaches and how concentrated it is. Click a domain in any list for its numbers across cycles.",
    // The fetch-side domain numbers come from the WARC index, and pages replayed from the fetch cache get no WARC record.
    cacheNote: "This crawl replays some pages from the fetch cache, and those have no WARC record, so the domain counts, hosts and fetched-page lists here only cover pages actually requested.",
    charts: [
      {
        type: "line", title: "Domains and hosts", sub: "Distinct domains and hosts with fetched pages", unit: "count",
        series: [
          { label: "Domains", per: "domains/domains", cum: "domains/domains_total" },
          { label: "Hosts", per: "domains/hosts", cum: "domains/hosts_total" },
        ],
      },
      { type: "line", title: "Newly discovered domains", sub: "Domains seen for the first time in the cycle", unit: "count", series: [{ label: "New domains", key: "domains/new_domains" }] },
      { type: "line", title: "Pages on newly discovered domains", sub: "% of the cycle's pages", unit: "pct", series: [{ label: "On new domains", key: "domains/pages_on_new_domains_pct" }] },
      {
        type: "line", title: "Concentration on the biggest domains", sub: "% of pages on the top 1, 10 and 20 domains", unit: "pct",
        series: [
          { label: "Top 20", per: "domains/top20_share_pct", cum: "domains/top20_share_pct_cumulative" },
          { label: "Top 10", per: "domains/top10_share_pct", cum: "domains/top10_share_pct_cumulative" },
          { label: "Top 1", per: "domains/top1_share_pct", cum: "domains/top1_share_pct_cumulative" },
        ],
      },
      {
        type: "bars", title: "Page score by domain rank", table: "domains/score_by_rank", label: "domains ranked by pages", labelHead: "Domains, by rank", allRows: true,
        sub: "Domains grouped by how many pages they got in the cycle, most first: the mean page score of their English pages",
        value: "page score mean", unit: "score", valueHead: "Page score", max: 1,
        extras: [{ col: "% of pages", head: "Pages", unit: "pct" }, { col: "FineWeb-Edu mean", head: "Edu", unit: "score" }, { col: "fastText quality mean", head: "fastText", unit: "score" }],
      },
      {
        type: "line", title: "Page score by domain rank, per cycle", sub: "Mean page score of the English pages on each group of domains", unit: "score",
        series: [
          { label: "Top 100", perFn: rankScore([0, 1]) },
          { label: "101–10,000", perFn: rankScore([2, 3]) },
          { label: "10,001 and below", perFn: rankScore([4]) },
        ],
        compareKeep: ["Top 100", "10,001 and below"], // two lines per run when runs are compared
      },
      {
        type: "stack", title: "Share of pages by domain rank", sub: "% of the cycle's fetched pages on each group of domains", unit: "pct",
        series: RANK_GROUPS.map(([k, label]) => ({ label, key: `domains/rank_${k}_pages_pct` })),
      },
      {
        // Counts HTTP 200 records in the WARC index, plus fetch-cache replays where extra.py added them (the note says
        // which). No line at TOPN_PER_DOMAIN: until 2026-10-22 the fetcher followed redirects to other domains inline,
        // past the target domain's limit (fetcher.redirect.follow.other.domain).
        type: "bars", title: "Top domains by pages fetched", sub: "Pages fetched per domain",
        table: "domains/top_domains", tableCum: "domains/top_domains_cumulative",
        value: "pages", unit: "count", valueHead: "Pages fetched", extras: [{ col: "share %", head: "Share", unit: "pct" }], clickable: true,
      },
      {
        type: "bars", title: "Top domains by English pages, with quality", table: "text/top_domains_by_pages", tableCum: "text/top_domains_by_pages_cumulative",
        value: "English scored pages", unit: "count", valueHead: "English pages",
        extras: [{ col: "FineWeb-Edu mean", head: "Edu", unit: "score" }, { col: "fastText quality mean", head: "fastText", unit: "score" }],
        emptyWhy: "It counts the English pages the crawler scored, and this crawl doesn't score pages.", clickable: true,
      },
      { type: "bars", title: "Top newly discovered domains", table: "domains/top_new_domains", value: "pages", unit: "count", valueHead: "Pages fetched", clickable: true },
      {
        type: "bars", title: "Domains with the highest FineWeb-Edu", table: "text/top_domains_by_fineweb_edu",
        value: "FineWeb-Edu mean", unit: "score", valueHead: "FineWeb-Edu mean", max: 1,
        extras: [{ col: "English scored pages", head: "Pages", unit: "count" }, { col: "fastText quality mean", head: "fastText", unit: "score" }],
        emptyWhy: "It ranks the domains of the pages the crawler scored, and this crawl doesn't score pages.", clickable: true,
      },
    ],
  },
  {
    id: "priority",
    title: "Prioritization quality",
    tab: "Prioritization",
    blurb: "Does the crawler pick good pages? Cycle 1 fetches the seed list, so it has no priorities. No random-priority baseline is logged yet, so there is nothing to compare these numbers against.",
    charts: [
      {
        type: "line", title: "Priority vs. fetched page score: correlation", sub: "Between a URL's priority and the score of the page it returned; higher is better", unit: "corr",
        series: [
          { label: "Spearman", key: "frontier/priority_vs_page_score_spearman" },
          { label: "Pearson", key: "frontier/priority_vs_page_score_pearson" },
          { label: "Spearman, per domain", key: "frontier/priority_vs_page_score_domain_spearman" },
          { label: "Pearson, per domain", key: "frontier/priority_vs_page_score_domain_pearson" },
        ],
      },
      { type: "line", title: "Priority vs. fetched page score: MSE", sub: "Lower is better", unit: "num", series: [{ label: "MSE", key: "frontier/priority_vs_page_score_mse" }] },
      {
        type: "line", title: "Priority of selected, fetched and frontier URLs", sub: "Selected URLs only log percentiles, so their median is shown", unit: "score",
        series: [
          { label: "Selected (median)", key: "frontier/selected_priority_p50", zeroIsMissing: true },
          { label: "Fetched (mean)", key: "frontier/fetched_priority_mean", zeroIsMissing: true },
          { label: "Whole frontier (mean)", key: "frontier/crawldb_mean_priority" },
        ],
        foot: "Priorities logged as 0 (the seed cycle) are left out.",
      },
      {
        // The prod baseline was logged by a different script (monitoring/dash.py), which kept its stats file's names.
        type: "line", title: "Outlinks found", unit: "count",
        series: [
          { label: "Outlinks", key: ["frontier/outlinks", "frontier/outlinks_total"] },
          { label: "Distinct outlinks", key: ["frontier/outlinks_distinct", "frontier/distinct_urls"] },
          { label: "Outlink votes", key: "frontier/outlink_votes" },
        ],
      },
      { type: "line", title: "Mean in-degree", unit: "num", series: [{ label: "Mean in-degree", key: "frontier/indegree_mean" }] },
    ],
  },
  {
    id: "fetch",
    title: "Fetch outcomes",
    blurb: "What happened to each fetch attempt. Deferred URLs weren't fetched in the cycle; failed ones returned an error.",
    charts: [
      {
        type: "line", title: "Fetch attempts and pages fetched", unit: "count",
        series: [
          { label: "Attempts", per: "fetch/attempts", cum: "fetch/attempts_cumulative" },
          { label: "Pages fetched", per: ["wall/pages", "fetch/pages"], cum: ["wall/pages_cumulative", "fetch/pages_cumulative"] },
        ],
      },
      {
        type: "line", title: "Failure and deferral rates", sub: "% of fetch attempts", unit: "pct",
        series: [
          { label: "Failed", per: "fetch/failure_rate_pct", cum: "fetch/failure_rate_pct_cumulative" },
          { label: "Deferred", per: "fetch/deferred_rate_pct", cum: "fetch/deferred_rate_pct_cumulative" },
        ],
      },
      {
        type: "stack", title: "Why fetches were deferred", sub: "% of fetch attempts", unit: "pct",
        series: [
          { label: "Host exceptions", key: "fetch/deferred_host_exceptions_pct" },
          { label: "Fetch time limit", key: "fetch/deferred_time_limit_pct" },
          { label: "Low throughput", key: "fetch/deferred_low_throughput_pct" },
          { label: "robots.txt queue", key: "fetch/deferred_robots_queue_pct" },
          { label: "Redirect limit", key: "fetch/deferred_redirect_limit_pct" },
          { label: "Stalled", key: "fetch/deferred_stalled_pct" },
        ],
      },
      {
        type: "stack", title: "Why fetches failed", sub: "% of fetch attempts", unit: "pct",
        series: [
          { label: "HTTP 404 or 410", sum: ["fetch/failed_http_404_pct", "fetch/failed_http_410_pct"] },
          { label: "robots.txt denied", key: "fetch/failed_robots_denied_pct" },
          { label: "Network error", key: "fetch/failed_network_pct" },
          { label: "HTTP 403", key: "fetch/failed_http_403_pct" },
          { label: "HTTP 429", key: "fetch/failed_http_429_pct" },
          { label: "Other 4xx or 5xx", sum: ["fetch/failed_http_other_4xx_pct", "fetch/failed_http_5xx_pct"] },
        ],
      },
      {
        type: "stack", title: "HTTP status mix", sub: "% of responses to the requests sent; pages replayed from the fetch cache weren't requested (see Fetch cache)", unit: "pct",
        series: [
          { label: "2xx", sum: ["fetch/http_200_pct", "fetch/http_2xx_pct"], sumCum: ["fetch/http_200_pct_cumulative", "fetch/http_2xx_pct_cumulative"] },
          {
            label: "3xx", sum: ["fetch/http_301_pct", "fetch/http_302_pct", "fetch/http_3xx_pct"],
            sumCum: ["fetch/http_301_pct_cumulative", "fetch/http_302_pct_cumulative", "fetch/http_3xx_pct_cumulative"],
          },
          {
            label: "4xx", sum: ["fetch/http_403_pct", "fetch/http_404_pct", "fetch/http_410_pct", "fetch/http_429_pct", "fetch/http_4xx_pct"],
            sumCum: ["fetch/http_403_pct_cumulative", "fetch/http_404_pct_cumulative", "fetch/http_410_pct_cumulative", "fetch/http_429_pct_cumulative", "fetch/http_4xx_pct_cumulative"],
          },
          { label: "5xx", sum: ["fetch/http_5xx_pct"], sumCum: ["fetch/http_5xx_pct_cumulative"] },
          { label: "Other", sum: ["fetch/http_other_pct"], sumCum: ["fetch/http_other_pct_cumulative"] },
        ],
      },
      { type: "line", title: "HTTP 429 (Too Many Requests)", sub: "% of responses", unit: "pct", series: [{ label: "429", per: "fetch/http_429_pct", cum: "fetch/http_429_pct_cumulative" }] },
      {
        type: "line", title: "Domains returning error statuses", sub: "Distinct domains with at least one such response", unit: "count",
        series: [
          { label: "403", key: "fetch/domains_with_http_403" },
          { label: "404", key: "fetch/domains_with_http_404" },
          { label: "429", key: "fetch/domains_with_http_429" },
          { label: "5xx", key: "fetch/domains_with_http_5xx" },
        ],
      },
      {
        type: "bars", title: "Domains with the most error responses", table: "fetch/top_failing_domains",
        value: "4xx/5xx responses", unit: "count", valueHead: "4xx/5xx responses",
        extras: [
          { col: "403", head: "403", unit: "count" },
          { col: "404", head: "404", unit: "count" },
          { col: "429", head: "429", unit: "count" },
          { cols: ["410", "other 4xx", "5xx"], head: "Other", unit: "count" },
        ],
        clickable: true,
      },
      { type: "stack", title: "Hung threads at the fetch time limit", unit: "count", height: 140, series: [{ label: "Hung threads", key: "fetch/hung_threads" }] },
    ],
  },
  {
    id: "cache",
    title: "Fetch cache",
    blurb: "Pages replayed from the fetch cache instead of being fetched again.",
    charts: [
      {
        type: "line", title: "Cache hit rate and replayed pages", sub: "Hit rate, and replayed pages as % of all pages", unit: "pct", gap: "Fetch cache",
        series: [
          { label: "Hit rate", key: "cache/hit_rate_pct" },
          { label: "Replayed", key: "cache/replayed_pct_of_pages" },
        ],
      },
      { type: "line", title: "Replay errors", unit: "count", gap: "Fetch cache", series: [{ label: "Replay errors", key: "cache/replay_errors" }] },
    ],
  },
  {
    id: "speed",
    title: "Speed",
    blurb: "Crawl throughput and where the wall-clock time went. The wall-clock charts are logged for every cycle, including ones whose other metrics aren't in yet.",
    charts: [
      {
        type: "line", title: "Pages fetched over time", sub: "Running total by hours since the crawl started; flat stretches are downtime", unit: "count",
        x: { key: "wall/elapsed_hours", title: "Hours since the crawl started" },
        series: [{ label: "Pages fetched", key: "wall/pages_cumulative", cum: "wall/pages_cumulative" }],
      },
      {
        type: "line", title: "Pages per hour", sub: "Fetch stage alone vs. the whole pipeline", unit: "count",
        series: [
          { label: "Fetch stage", key: "speed/pages_per_hour" },
          { label: "Whole pipeline", key: "speed/pipeline_pages_per_hour" },
        ],
      },
      {
        type: "line", title: "Speed of each cycle", sub: "Pages per hour from the cycle's start to its end", unit: "count",
        series: [{ label: "Pages per hour", perFn: scaled("wall/cycle_pages_per_hour_millions", 1e6) }],
      },
      {
        type: "line", title: "Average speed so far", sub: "Pages per hour since the crawl started", unit: "count",
        series: [
          { label: "Hours inside cycles", perFn: scaled("wall/pages_per_crawl_hour_millions", 1e6) },
          { label: "All hours, downtime included", perFn: scaled("wall/pages_per_wall_hour_millions", 1e6) },
        ],
      },
      {
        type: "tableLine", title: "Pages per day", sub: "Day 1 is the crawl's first 24 hours; a cycle's pages are split over the days it ran", unit: "count",
        table: "wall/pages_per_day", x: { col: "day of the crawl", title: "Day of the crawl" },
        series: [{ label: "Pages", col: "pages (millions)", factor: 1e6 }],
      },
      {
        type: "tableLine", title: "Hours crawled per day", sub: "Hours of each day inside kept cycles; the rest of the 24 was downtime", unit: "hours",
        table: "wall/pages_per_day", x: { col: "day of the crawl", title: "Day of the crawl" },
        series: [{ label: "Hours", col: "hours in kept cycles" }],
      },
      { type: "line", title: "Hours per cycle", sub: "From the cycle's start to its end", unit: "hours", series: [{ label: "Hours", key: "wall/cycle_hours" }] },
      {
        type: "line", title: "Crawling vs. downtime", sub: "Hours so far; downtime is job start-up, restarts and outages", unit: "hours",
        series: [
          { label: "Crawling", key: "wall/crawl_hours" },
          { label: "Downtime", key: "wall/downtime_hours" },
        ],
      },
      { type: "line", title: "Pages per second per fetch task", sub: "Mean over fetch tasks", unit: "num", series: [{ label: "Pages/s per task", key: "speed/pages_per_s_per_fetch_task_mean" }] },
      { type: "line", title: "Download rate", sub: "MB/s", unit: "mbps", series: [{ label: "Downloaded", key: "speed/downloaded_MBps" }] },
      { type: "line", title: "Bandwidth per fetcher thread", sub: "Mean kbps", unit: "kbps", series: [{ label: "Per thread", key: "speed/bandwidth_per_thread_kbps_mean" }] },
      {
        type: "line", title: "Request latency", sub: "Milliseconds", unit: "ms",
        series: [
          { label: "p99", key: "speed/request_latency_p99_ms" },
          { label: "p95", key: "speed/request_latency_p95_ms" },
          { label: "Mean", key: "speed/request_latency_mean_ms" },
          { label: "Median", key: "speed/request_latency_p50_ms" },
        ],
      },
    ],
  },
  {
    id: "storage",
    title: "Storage",
    blurb: "Disk written per cycle.",
    charts: [
      {
        type: "stack", title: "Data written per cycle", sub: "GB", unit: "gb",
        series: [
          { label: "WARC", key: "storage/warc_GB" },
          { label: "Segments", key: "storage/segments_GB" },
          { label: "Checkpoint", key: "storage/checkpoint_GB" },
        ],
      },
      {
        type: "line", title: "Storage per million pages", sub: "GB", unit: "gb",
        series: [
          { label: "All data", per: "storage/GB_per_million_pages", cum: "storage/GB_per_million_pages_cumulative" },
          { label: "WARC only", key: "storage/warc_GB_per_million_pages" },
        ],
      },
      { type: "line", title: "NAS drain rate", sub: "MB/s", unit: "mbps", series: [{ label: "Drain", key: "storage/drain_MBps" }] },
    ],
  },
  {
    id: "downstream",
    title: "Downstream results",
    tab: "Downstream",
    blurb: "The final measure of crawl quality.",
    charts: [
      {
        type: "note", title: "Pretraining results aren't in W&B yet", gap: "Downstream pretraining results",
        text:
          "This section should show tokens after the English filter per cycle (from the 53B runs), and DCLM Core with its 5 category " +
          "scores for the 1B-1x pretrain next to the prod rows in the sheet. Once they're logged to this W&B project, add a chart here.",
      },
    ],
  },
];

// ---- State and data access ------------------------------------------------------------------------------------------

const RUNS = window.CRAWL_RUNS || [];
const state = { run: null, view: "per", cycle: null, tab: SECTIONS[0].id, compare: [] };
let DATA = null;
const LOADED = new Map(); // run id -> its data (W&B plus extra-<id>.js), for the compared runs
let LATEST = null; // the newest cycle with full metrics; see latestCompleteCycle
let DOMAINS = new Map();
let allQuery = "";
let closeDrawer = null;

const has = (v) => Array.isArray(v) && v.some((x) => x != null);
// A key can be a list of names for the same metric, when runs logged it under different names; the first one wins.
// Several names are taken cycle by cycle, the first that has a value in each: W&B's own count where it logged one,
// ours from the crawl for the cycles W&B has none (prod's pages fetched after cycle 9).
const metric = (key) => {
  if (!Array.isArray(key)) return (key && DATA.metrics[key]) || null;
  const all = key.map(metric).filter(Boolean);
  if (all.length < 2) return all[0] || null;
  return all[0].map((_, i) => all.map((s) => s[i]).find((v) => v != null) ?? null);
};
const cycleIndex = () => DATA.cycles.indexOf(state.cycle);
const cell = (v, fmt) => (v == null || v === "" ? "—" : fmt(v));
const tableFmt = (unit) => (unit === "count" ? F.int : F[unit]);

function sumOf(keys) {
  const arrays = (keys || []).map(metric).filter(Boolean);
  if (!arrays.length) return null;
  return DATA.cycles.map((_, i) => arrays.reduce((t, a) => (a[i] == null ? t : (t || 0) + a[i]), null));
}

// For keys logged in other units: the wall/ speeds in millions (factor 1e6), the quality sample's shares as 0-1 (100).
function scaled(key, factor) {
  const fn = (d) => d.metrics[key]?.map((v) => (v == null ? null : v * factor)) ?? null;
  fn.key = key; // for the key lists of cards a run doesn't log
  return fn;
}

// Values for a series in the given view; falls back to per-cycle values when there is no cumulative twin.
function pick(s, view) {
  if (view === "cum") {
    const v = metric(s.cum) || sumOf(s.sumCum) || (s.cumFn ? s.cumFn(DATA) : null);
    if (has(v)) return { values: v, cum: true };
  }
  const v = metric(s.key) || metric(s.per) || sumOf(s.sum) || (s.perFn ? s.perFn(DATA) : null);
  return has(v) ? { values: v, cum: false } : null;
}

// A chart goes cumulative only when every series it has data for has a cumulative version, so no chart mixes the two.
function chartView(spec) {
  if (state.view !== "cum") return "per";
  const allCum = spec.series.every((s) => {
    const r = pick(s, "cum");
    return !r || r.cum;
  });
  return allCum ? "cum" : "per";
}

function specKeys(spec) {
  return [spec.table, spec.tableCum, spec.per, spec.cum, spec.x?.key,
    ...(spec.series || []).flatMap((s) => [s.key, s.per, s.cum, s.perFn?.key, ...(s.sum || []), ...(s.sumCum || [])].flat())].filter(Boolean);
}

// Matches how newer runs compute text/english_pct_of_language_known: English share of pages whose language isn't "unknown".
function englishOfKnown(d, tableKey) {
  const perCycle = d.tables[tableKey];
  if (!perCycle) return null;
  return d.cycles.map((c) => {
    const t = perCycle[c];
    if (!t) return null;
    const li = t.columns.indexOf("language");
    const si = t.columns.indexOf("share %");
    let en = null;
    let unknown = 0;
    for (const row of t.data) {
      if (row[li] === "en") en = row[si];
      else if (row[li] === "unknown") unknown = row[si];
    }
    return en == null || unknown >= 100 ? null : (100 * en) / (100 - unknown);
  });
}

// Every per-cycle domain table, folded into domain -> cycle -> fields, for the details panel.
function buildDomainIndex(d) {
  const index = new Map();
  const visit = (key, fn) => {
    for (const [c, t] of Object.entries(d.tables[key] || {})) {
      const col = (name) => t.columns.indexOf(name);
      const di = col("domain");
      for (const row of t.data) {
        if (!index.has(row[di])) index.set(row[di], new Map());
        const byCycle = index.get(row[di]);
        if (!byCycle.has(+c)) byCycle.set(+c, {});
        fn(byCycle.get(+c), (name) => (col(name) < 0 ? null : row[col(name)]));
      }
    }
  };
  visit("domains/top_domains", (r, get) => (r.pages = get("pages")));
  visit("domains/top_new_domains", (r) => (r.isNew = true));
  for (const key of ["text/top_domains_by_pages", "text/top_domains_by_fineweb_edu"]) {
    visit(key, (r, get) => {
      r.en = get("English scored pages");
      r.edu = get("FineWeb-Edu mean");
      r.ft = get("fastText quality mean");
    });
  }
  visit("fetch/top_failing_domains", (r, get) => (r.errors = get("4xx/5xx responses")));
  for (const cycle of d.cycles) {
    for (const r of DomainMetrics.domains(d, cycle)) {
      if (!index.has(r.domain)) index.set(r.domain, new Map());
      const byCycle = index.get(r.domain);
      byCycle.set(cycle, { ...byCycle.get(cycle), ...r });
    }
  }
  return index;
}

// ---- Chart builders: each returns { draw, table, height, sub, badge, foot } or { empty, gap } -------------------------

function emptyCard(spec, reason) {
  return { empty: reason || "Not logged in this run.", keys: specKeys(spec), gap: true };
}

// Short names for legends, badges and notes, from what each run does; the run picker keeps the full W&B description.
// A run not listed here falls back to the start of its W&B name.
const RUN_NAMES = {
  // The names Jerry's reports use (11-19, monthly); the two crawls of 11-26 follow the same pattern
  "crawl-233150": "Baseline Crawl4LLM re-run",
  "crawl-237653": "Baseline CC",
  "baseline-148132": "Baseline Crawl4LLM",
  "crawl-259887": "Quality OPIC + harmonic",
  "crawl-265639": "Quality OPIC + 250",
  "crawl-269821": "TrustRank OPIC + 250",
  "crawl-271533": "Plain OPIC + 250",
  "crawl-279280": "Quality OPIC + 250, mapped score",
  "crawl-282768": "Quality OPIC + 250, fastText only",
  "crawl-282769": "Quality OPIC + adaptive caps, mapped score",
};
function runLabel(id) {
  if (RUN_NAMES[id]) return RUN_NAMES[id];
  const r = RUNS.find((x) => x.id === id);
  return r ? r.name.replace(/ · crawl \d+\s*$/, "").split(/[:,·]/)[0].trim() : id;
}
const runsWith = (has) => RUNS.filter((r) => has(r.id)).map((r) => runLabel(r.id));

// Each run keeps one color (its place in the run list) on every chart, whichever runs are compared.
// The palette's eight colors are checked only against their neighbors, and some far-apart pairs look alike (slots 5
// and 8: 265639 and the next run would be pink and coral). So runs after the first seven get a color picked to stand
// apart from the flat-250 crawls they are compared with (265639 slot 5, 269821 slot 6, 271533 slot 7, and each other),
// and share it with an older run they are rarely compared with.
const RUN_SLOT = { "crawl-279280": 4, "crawl-282768": 1, "crawl-282769": 3 };   // crawl 3: apart from its control 279280 (4)
const runSlot = (id) => RUN_SLOT[id] || (RUNS.findIndex((r) => r.id === id) % 8) + 1;
// A run sharing its color with an older one is also drawn with diamond markers (lines), a dashed outline
// (histograms) and a diamond swatch.
const runWraps = (id) => id in RUN_SLOT || RUNS.findIndex((r) => r.id === id) >= 8;
const runSymbol = (id) => (runWraps(id) ? "diamond" : "circle");

function withData(d, fn) {
  const keep = DATA;
  DATA = d;
  try {
    return fn();
  } finally {
    DATA = keep;
  }
}

const comparedRuns = () => state.compare.filter((id) => id !== state.run && LOADED.has(id));

// Compare mode: the open run and the compared ones on one chart, one color per run; a chart with several series
// (mean and median, say) tells them apart by dash. Cycles are the union of the runs' cycles.
function buildCompareLine(spec) {
  const runs = [state.run, ...comparedRuns()].map((id) => ({ id, d: id === state.run ? DATA : LOADED.get(id) }));
  const view = state.view;
  const x = [...new Set(runs.flatMap((r) => r.d.cycles))].sort((a, b) => a - b);
  const dashes = ["solid", "dot", "dash", "dashdot"];
  const series = [];
  const missing = [];
  let mixed = false;
  const kept = spec.compareKeep ? spec.series.filter((s) => spec.compareKeep.includes(s.label)) : spec.series;
  for (const r of runs) {
    let any = false;
    kept.forEach((s, k) => {
      const got = withData(r.d, () => pick(s, view));
      if (!got) return;
      any = true;
      if (view === "cum" && !got.cum) mixed = true;
      const at = new Map(r.d.cycles.map((c, i) => [c, got.values[i]]));
      const values = x.map((c) => (at.has(c) ? at.get(c) : null)).map((v) => (s.zeroIsMissing && v === 0 ? null : v));
      const label = runLabel(r.id) + (kept.length > 1 ? ` · ${s.label}` : "") + (view === "cum" && !got.cum ? " (per cycle)" : "");
      series.push({ label, values, slot: runSlot(r.id), symbol: runSymbol(r.id), dash: dashes[k % dashes.length] });
    });
    if (!any) missing.push(runLabel(r.id));
  }
  if (!series.length) return emptyCard(spec);
  const fmt = F[spec.unit];
  const tf = tableFmt(spec.unit);
  const height = (spec.height || 210) + 24 + (series.length > 4 ? 24 : 0);
  return {
    compared: true,
    badge: mixed ? "some runs per cycle only" : null,
    height,
    foot: [missing.length ? `Not logged for ${missing.join(", ")}.` : "", spec.foot || ""].filter(Boolean).join(" "),
    draw: (host) => Charts.line(host, { name: spec.title, x, series, unit: spec.unit, fmt, zero: spec.zero, height, legend: true }),
    table: {
      columns: ["Cycle", ...series.map((s) => s.label)],
      rows: x.map((c, i) => [String(c), ...series.map((s) => cell(s.values[i], tf))]),
    },
  };
}

function buildLine(spec) {
  if (comparedRuns().length && !spec.x) return buildCompareLine(spec);
  const view = chartView(spec);
  const series = [];
  const missing = [];
  spec.series.forEach((s, k) => {
    const r = pick(s, view);
    if (!r) return missing.push(s.label);
    const values = s.zeroIsMissing ? r.values.map((v) => (v === 0 ? null : v)) : r.values;
    series.push({ label: s.label, values, slot: k + 1 }); // color follows the series, not its rank
  });
  if (!series.length) return emptyCard(spec);
  // Charts with spec.x plot against that metric (hours since the start, say) instead of the cycle number.
  const x = spec.x ? metric(spec.x.key) : DATA.cycles;
  if (!has(x)) return emptyCard(spec);
  let band = null;
  if (spec.band) {
    const lo = pick(spec.band.lo, view);
    const hi = pick(spec.band.hi, view);
    if (lo && hi) band = { ...spec.band, lo: lo.values, hi: hi.values, slot: 1 };
  }
  const fmt = F[spec.unit];
  const tf = tableFmt(spec.unit);
  const legend = series.length + (band ? 1 : 0) > 1;
  const height = (spec.height || 210) + (legend ? 24 : 0);
  return {
    badge: state.view !== view ? "per cycle only" : null,
    height,
    foot: [missing.length ? `Not logged in this run: ${missing.join(", ")}.` : "", spec.foot || ""].filter(Boolean).join(" "),
    draw: (host) =>
      Charts.line(host, {
        name: spec.title, x, xTitle: spec.x?.title, series, band, unit: spec.unit, fmt, zero: spec.zero, height, legend,
        selectedX: spec.x ? null : state.cycle,
      }),
    table: {
      columns: ["Cycle", ...(spec.x ? [spec.x.title] : []), ...series.map((s) => s.label), ...(band ? [band.loLabel, band.hiLabel] : [])],
      rows: DATA.cycles.map((c, i) => [
        String(c),
        ...(spec.x ? [cell(x[i], F.num)] : []),
        ...series.map((s) => cell(s.values[i], tf)),
        ...(band ? [cell(band.lo[i], tf), cell(band.hi[i], tf)] : []),
      ]),
    },
  };
}

function buildStack(spec) {
  const view = chartView(spec);
  const series = [];
  spec.series.forEach((s, k) => {
    const r = pick(s, view);
    if (r) series.push({ label: s.label, values: r.values, slot: s.slot ?? k + 1 });
  });
  if (!series.length) return emptyCard(spec);
  const fmt = F[spec.unit];
  const tf = tableFmt(spec.unit);
  const multi = series.length > 1;
  const height = (spec.height || 210) + (multi ? 24 : 0);
  const x = DATA.cycles; // this run's cycles, kept for the (lazy) draw: compare mode builds other runs' stacks too
  const totals = x.map((_, i) => series.reduce((t, s) => t + (s.values[i] > 0 ? s.values[i] : 0), 0));
  const built = {
    badge: state.view !== view ? "per cycle only" : null,
    height,
    max: Math.max(0, ...totals),
    yMax: null, // compare mode sets one scale for every run's stack
    draw: (host) => Charts.stack(host, { name: spec.title, x, series, unit: spec.unit, fmt, height, legend: multi, selectedX: state.cycle, yMax: built.yMax }),
    table: {
      columns: ["Cycle", ...series.map((s) => s.label), ...(multi ? ["Total"] : [])],
      rows: x.map((c, i) => {
        const vals = series.map((s) => s.values[i]);
        const total = vals.reduce((t, v) => (v == null ? t : (t || 0) + v), null);
        return [String(c), ...vals.map((v) => cell(v, tf)), ...(multi ? [cell(total, tf)] : [])];
      }),
    },
  };
  return built;
}

// A part-to-whole for the selected cycle, or for every cycle up to it in the Cumulative view. Slices are % keys that add
// up to 100; spec.total is the count key the percentages are of, so the hover and the table also give page counts.
function buildPie(spec) {
  const view = state.view === "cum" ? "cum" : "per";
  const i = cycleIndex();
  const slices = [];
  let cum = view === "cum";
  for (const s of spec.series) {
    const r = pick(s, view);
    if (!r) continue;
    cum = cum && r.cum;
    slices.push({ label: s.label, value: r.values[i], slot: s.slot });
  }
  if (!slices.length) return { empty: spec.emptyText || "Not available for this run.", gap: false };
  if (slices.every((s) => s.value == null)) return { empty: `Nothing for cycle ${state.cycle}.`, gap: false };
  const tot = pick(spec.total, cum ? "cum" : "per");
  const total = tot ? tot.values[i] : null;
  for (const s of slices) s.count = total != null && s.value != null ? Math.round((total * s.value) / 100) : null;
  const first = DATA.cycles.find((c, k) => (pick(spec.total, "per")?.values[k] ?? null) != null);
  const height = spec.height || 300;
  return {
    badge: state.view === "cum" && !cum ? "per cycle only" : null,
    sub: (cum ? `Cycles ${first}–${state.cycle}` : `Cycle ${state.cycle}`) + (spec.sub ? ` · ${spec.sub}` : ""),
    height,
    draw: (host) => Charts.pie(host, { name: spec.title, slices, height, center: total != null ? `<b>${F.count(total)}</b><br>pages` : "" }),
    table: {
      columns: [spec.sliceHead || "Slice", "% of pages", "Pages"],
      rows: slices.map((s) => [s.label, cell(s.value, F.pct), cell(s.count, F.int)]),
    },
  };
}

function buildHist(spec) {
  const key = state.view === "cum" && DATA.histograms[spec.cum] ? spec.cum : spec.per;
  const all = DATA.histograms[key];
  const i = cycleIndex();
  if (!all) return { empty: "Not logged in this run.", keys: [spec.per], gap: true };
  if (!all[i]) return { empty: `Not logged for cycle ${state.cycle}.`, keys: [spec.per] };
  const toPct = (h) => {
    const total = h.values.reduce((a, b) => a + b, 0);
    return h.values.map((v) => (total ? (100 * v) / total : 0));
  };
  const edgesOf = (h) => (h.bins ? h.bins : h.values.map((_, j) => h.min + j * h.size).concat(h.min + h.values.length * h.size));
  const edges = edgesOf(all[i]);
  const bins = all[i].values.map((_, j) => ({ lo: edges[j], hi: edges[j + 1] }));
  const cum = key === spec.cum;
  const name = (c) => (cum ? `Cycles ${DATA.cycles[0]}–${c}` : `Cycle ${c}`);
  const series = { label: name(state.cycle), values: toPct(all[i]), slot: 1 };
  const ref = i > 0 && all[0] ? { label: name(DATA.cycles[0]), values: toPct(all[0]), slot: "muted" } : null;
  const width = +(bins[0].hi - bins[0].lo).toFixed(4);
  const height = 210 + (ref ? 24 : 0);
  return {
    sub: `% of English pages per ${width} bin` + (ref ? `, ${series.label.toLowerCase()} against ${ref.label.toLowerCase()}` : ""),
    badge: state.view === "cum" && !cum ? "per cycle only" : null,
    height,
    draw: (host) => Charts.hist(host, { name: spec.title, bins, series, ref, fmt: F.pct, height, legend: !!ref }),
    table: {
      columns: ["Score", series.label, ...(ref ? [ref.label] : [])],
      rows: bins.map((b, j) => [`${b.lo.toFixed(2)}–${b.hi.toFixed(2)}`, F.pct(series.values[j]), ...(ref ? [F.pct(ref.values[j])] : [])]),
    },
  };
}

function buildBars(spec) {
  const useCum = state.view === "cum" && spec.tableCum && DATA.tables[spec.tableCum];
  const key = useCum ? spec.tableCum : spec.table;
  if (!DATA.tables[key]) return { empty: "Not logged in this run.", keys: [spec.table], gap: true };
  const t = DATA.tables[key][state.cycle];
  if (!t) return { empty: `Not logged for cycle ${state.cycle}.`, keys: [spec.table] };
  if (!t.data.length) {
    const never = Object.values(DATA.tables[key]).every((x) => !x.data.length);
    if (!never) return { empty: `Logged, but empty for cycle ${state.cycle}.` };
    return { empty: ["Logged every cycle, but always empty in this run.", spec.emptyWhy].filter(Boolean).join(" "), gap: true };
  }
  const col = (name) => t.columns.indexOf(name);
  const li = col(spec.label || "domain");
  const vi = col(spec.value);
  // An extra column shows one table column, or the sum of several ({ cols: [...] }).
  const extras = (spec.extras || []).map((e) => ({ ...e, idx: (e.cols || [e.col]).map(col).filter((i) => i >= 0) }));
  const extraValue = (r, e) => {
    const vals = e.idx.map((i) => r[i]).filter((v) => v != null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  };
  const rows = t.data.map((r) => ({
    label: String(r[li]),
    value: r[vi],
    muted: (spec.muted || []).includes(r[li]),
    extras: extras.map((e) => cell(extraValue(r, e), F[e.unit])),
  }));
  const limit = spec.limit || 12;
  const fmt = F[spec.unit];
  const scope = useCum ? `Cycles ${DATA.cycles[0]}–${state.cycle}` : `Cycle ${state.cycle}`;
  return {
    sub: [spec.sub, spec.allRows ? scope : `${scope}, top ${Math.min(limit, rows.length)} of ${rows.length}`].filter(Boolean).join(". "),
    badge: state.view === "cum" && !useCum ? "per cycle only" : null,
    foot: spec.foot || null,
    html: true,
    draw: (host) =>
      Charts.bars(host, {
        rows: rows.slice(0, limit), fmt, max: spec.max,
        labelHead: spec.labelHead || "Domain", valueHead: spec.valueHead, extras: extras.map((e) => e.head),
        onSelect: spec.clickable ? safely(openDomain) : null,
      }),
    table: {
      columns: [spec.labelHead || "Domain", spec.valueHead, ...extras.map((e) => e.head)],
      rows: t.data.map((r, k) => [rows[k].label, cell(r[vi], tableFmt(spec.unit)), ...extras.map((e) => cell(extraValue(r, e), tableFmt(e.unit)))]),
    },
  };
}

// A line over the rows of the run's newest copy of a table (wall/pages_per_day: one row per day of the crawl).
// spec: { table, x: {col, title}, series: [{label, col, factor}], unit }
function buildTableLine(spec) {
  const byCycle = DATA.tables[spec.table];
  const t = byCycle && byCycle[Math.max(...Object.keys(byCycle).map(Number))];
  if (!t || !t.data.length) return emptyCard(spec);
  if (t.data.length < 2) return { empty: "The crawl ran less than two days.", keys: specKeys(spec) }; // logged, so no gap
  const col = (name) => t.columns.indexOf(name);
  const x = t.data.map((r) => r[col(spec.x.col)]);
  const series = spec.series.map((s, k) => ({
    label: s.label, slot: k + 1, values: t.data.map((r) => (r[col(s.col)] == null ? null : r[col(s.col)] * (s.factor || 1))),
  }));
  const fmt = F[spec.unit];
  const height = (spec.height || 210) + (series.length > 1 ? 24 : 0);
  // The newest day is still running; its "to" column says "(so far)".
  const partial = String(t.data.at(-1)[col("to")] || "").includes("so far");
  return {
    height,
    badge: state.view === "cum" ? "per day" : null,
    foot: [partial ? `Day ${x.at(-1)} is still in progress.` : "", spec.foot || ""].filter(Boolean).join(" "),
    draw: (host) => Charts.line(host, { name: spec.title, x, xTitle: spec.x.title, series, unit: spec.unit, fmt, height, legend: series.length > 1, selectedX: null }),
    table: {
      columns: [spec.x.title, "From", "To", ...series.map((s) => s.label)],
      rows: t.data.map((r, i) => [String(x[i]), r[col("from (US Eastern)")], r[col("to")], ...series.map((s) => cell(s.values[i], tableFmt(spec.unit)))]),
    },
  };
}

const BUILDERS = {
  line: buildLine, stack: buildStack, pie: buildPie, hist: buildHist, bars: buildBars, tableLine: buildTableLine,
  note: (spec) => ({ note: spec.text, gap: true }),
};

// ---- Compare mode for every chart kind --------------------------------------------------------------------------
// Lines over cycles overlay the runs (buildCompareLine). Lines over hours or days overlay them too, each run on its own
// x. Histograms overlay each run's shape as an outline. Pies, stacked columns and top-domain lists can't share axes:
// one small chart per run, side by side or one under the other, stacked columns on one scale.

const runData = (id) => (id === state.run ? DATA : LOADED.get(id));
const shownRuns = () => [state.run, ...comparedRuns()];
const DASHES = ["solid", "dot", "dash", "dashdot"];
const runSwatch = (id) => {
  const s = html("span", { class: runWraps(id) ? "swatch swatch-wrap" : "swatch" });
  s.style.background = `var(--s${runSlot(id)})`;
  return s;
};
const notFor = (names) => (names.length ? `Not available for ${names.join(", ")}.` : "");

// One table for several runs: a Run column, then the union of their columns.
function joinTables(parts) {
  const cols = [];
  for (const p of parts) for (const c of p.table.columns) if (!cols.includes(c)) cols.push(c);
  const rows = parts.flatMap((p) => p.table.rows.map((r) => [runLabel(p.id), ...cols.map((c) => {
    const j = p.table.columns.indexOf(c);
    return j < 0 ? "—" : r[j];
  })]));
  return { columns: ["Run", ...cols], rows };
}

function buildCompareMulti(spec) {
  const parts = shownRuns().map((id) => {
    // only the open run's domain list opens the domain panel (it reads the open run's data); lists stay short
    const s = { ...spec, clickable: spec.clickable && id === state.run, limit: spec.type === "bars" ? Math.min(spec.limit || 12, 8) : spec.limit };
    return { id, built: withData(runData(id), () => BUILDERS[spec.type](s)) };
  });
  const shown = parts.filter((p) => !p.built.empty && !p.built.note);
  if (!shown.length) return parts[0].built;
  const missing = parts.filter((p) => !shown.includes(p)).map((p) => runLabel(p.id));
  if (spec.type === "stack") {
    const yMax = Math.max(0, ...shown.map((p) => p.built.max || 0));
    for (const p of shown) p.built.yMax = yMax;
  }
  const side = spec.type === "pie";
  const heights = shown.map((p) => (p.built.height || 220) + 28);
  return {
    compared: true,
    wide: true,
    html: spec.type === "bars",
    sub: shown[0].built.sub,
    // the HTML lists size themselves; the charts hold their space until drawn
    height: spec.type === "bars" ? null : side ? Math.max(...heights) : heights.reduce((a, b) => a + b, 0),
    foot: [notFor(missing), spec.type === "stack" && shown.length > 1 ? "Every run's columns on the same scale." : "",
      spec.type === "bars" && spec.clickable ? `Only ${runLabel(state.run)}'s list opens a domain.` : "", spec.type === "bars" ? spec.foot || "" : ""].filter(Boolean).join(" "),
    draw: (host) => {
      host.textContent = "";
      const wrap = html("div", { class: "multi " + (side ? "multi-side" : "multi-stack") });
      host.append(wrap);
      for (const p of shown) {
        const sub = html("div", { class: "multi-chart" });
        if (p.built.height) sub.style.minHeight = p.built.height + "px";
        wrap.append(html("div", { class: "multi-panel" }, html("div", { class: "multi-head" }, runSwatch(p.id), html("span", { text: runLabel(p.id) })), sub));
        p.built.draw(sub);
      }
    },
    table: joinTables(shown.map((p) => ({ id: p.id, table: p.built.table }))),
  };
}

// Histograms: the open run's bars (or the first run that has the cycle), the other runs as outlines in their colors.
function buildCompareHist(spec) {
  const got = [];
  for (const id of shownRuns()) {
    const d = runData(id);
    const key = state.view === "cum" && d.histograms[spec.cum] ? spec.cum : spec.per;
    const h = (d.histograms[key] || [])[d.cycles.indexOf(state.cycle)];
    if (h) got.push({ id, h, cum: key === spec.cum });
  }
  if (!got.length) return BUILDERS.hist(spec);
  const edgesOf = (h) => (h.bins ? h.bins : h.values.map((_, j) => h.min + j * h.size).concat(h.min + h.values.length * h.size));
  const toPct = (h) => {
    const total = h.values.reduce((a, b) => a + b, 0);
    return h.values.map((v) => (total ? (100 * v) / total : 0));
  };
  const edges = edgesOf(got[0].h);
  const same = got.filter((g) => edgesOf(g.h).length === edges.length && edgesOf(g.h).every((e, j) => Math.abs(e - edges[j]) < 1e-9));
  const bins = got[0].h.values.map((_, j) => ({ lo: edges[j], hi: edges[j + 1] }));
  const name = (g) => `${runLabel(g.id)}${g.cum ? "" : state.view === "cum" ? " (cycle only)" : ""}`;
  const [first, ...rest] = same;
  const series = { label: name(first), values: toPct(first.h), slot: runSlot(first.id) };
  const refs = rest.map((g) => ({ label: name(g), values: toPct(g.h), slot: runSlot(g.id), dash: runWraps(g.id) ? "dash" : "solid" }));
  const missing = shownRuns().filter((id) => !same.some((g) => g.id === id)).map(runLabel);
  const width = +(bins[0].hi - bins[0].lo).toFixed(4);
  return {
    compared: true,
    sub: `% of English pages per ${width} bin, ${state.view === "cum" ? `every cycle up to ${state.cycle}` : `cycle ${state.cycle}`}`,
    height: 234,
    foot: notFor(missing),
    draw: (host) => Charts.hist(host, { name: spec.title, bins, series, ref: refs, fmt: F.pct, height: 234, legend: true }),
    table: {
      columns: ["Score", series.label, ...refs.map((r) => r.label)],
      rows: bins.map((b, j) => [`${b.lo.toFixed(2)}–${b.hi.toFixed(2)}`, F.pct(series.values[j]), ...refs.map((r) => F.pct(r.values[j]))]),
    },
  };
}

// Lines over another x (hours since the start) or over a table's rows (days): every run on its own x.
function buildCompareXLine(spec) {
  const series = [];
  const missing = [];
  const rows = [];
  const kept = spec.compareKeep ? spec.series.filter((s) => spec.compareKeep.includes(s.label)) : spec.series;
  for (const id of shownRuns()) {
    const d = runData(id);
    const got = withData(d, () => {
      if (spec.type === "tableLine") {
        const byCycle = DATA.tables[spec.table];
        const t = byCycle && byCycle[Math.max(...Object.keys(byCycle).map(Number))];
        if (!t || !t.data.length) return null;
        const col = (n) => t.columns.indexOf(n);
        const x = t.data.map((r) => r[col(spec.x.col)]);
        return { x, lines: spec.series.map((s) => ({ s, values: t.data.map((r) => (r[col(s.col)] == null ? null : r[col(s.col)] * (s.factor || 1))) })) };
      }
      const x = metric(spec.x.key);
      if (!has(x)) return null;
      const view = chartView(spec);
      return { x, lines: kept.map((s) => ({ s, values: pick(s, view)?.values })).filter((l) => l.values) };
    });
    if (!got || !got.lines.length) {
      missing.push(runLabel(id));
      continue;
    }
    got.lines.forEach((l, k) => {
      const label = runLabel(id) + (got.lines.length > 1 ? ` · ${l.s.label}` : "");
      series.push({ label, values: l.values, x: got.x, slot: runSlot(id), symbol: runSymbol(id), dash: DASHES[k % DASHES.length] });
      got.x.forEach((xv, i) => rows.push([runLabel(id), l.s.label, cell(xv, F.num), cell(l.values[i], tableFmt(spec.unit))]));
    });
  }
  if (!series.length) return BUILDERS[spec.type](spec);
  const height = (spec.height || 210) + 24 + (series.length > 4 ? 24 : 0);
  return {
    compared: true,
    height,
    foot: [notFor(missing), spec.foot || ""].filter(Boolean).join(" "),
    draw: (host) => Charts.line(host, { name: spec.title, x: series[0].x, xTitle: spec.x.title, xHoverFormat: spec.type === "tableLine" ? "d" : ".1f", series, unit: spec.unit, fmt: F[spec.unit], zero: spec.zero, height, legend: true, selectedX: null }),
    table: { columns: ["Run", "Series", spec.x.title, "Value"], rows },
  };
}

// The builder for a chart: the compare version when runs are compared and the chart kind has one.
function buildFor(spec) {
  if (comparedRuns().length) {
    if (spec.type === "pie" || spec.type === "stack" || spec.type === "bars") return buildCompareMulti(spec);
    if (spec.type === "hist") return buildCompareHist(spec);
    if (spec.type === "tableLine" || (spec.type === "line" && spec.x)) return buildCompareXLine(spec);
  }
  return BUILDERS[spec.type](spec);
}

// ---- Rendering ------------------------------------------------------------------------------------------------------

const drawFns = new WeakMap();

// Plotly charts are drawn when they come near the viewport, so re-rendering after a filter change stays quick.
const lazy = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      lazy.unobserve(e.target);
      drawInto(e.target);
    }
  },
  { rootMargin: "800px 0px" }
);

// The HTML bar lists redraw when their width changes, to fit as many extra columns as there is room for.
const resizer = new ResizeObserver((entries) => {
  for (const e of entries) {
    const w = Math.round(e.contentRect.width);
    if (!w) {
      e.target._w = 0;
      continue;
    }
    if (w !== e.target._w) {
      e.target._w = w;
      drawInto(e.target);
    }
  }
});

function schedule(host, draw, observer) {
  drawFns.set(host, draw);
  observer.observe(host);
}

// A chart that fails to draw says so in its own card, with the browser's message, instead of breaking the page.
function drawInto(host) {
  if (!host.isConnected) return; // the page re-rendered after this chart was queued
  try {
    drawFns.get(host)(host);
  } catch (err) {
    Charts.failed(host, err);
  }
}

function renderCard(spec, gaps) {
  const built = buildFor(spec);
  if (built.gap) gaps.add(spec.gap || spec.title);
  if (!built.empty && !built.note) {
    // Say where the numbers come from when a run doesn't log them (each compared run, too).
    const shown = built.compared ? shownRuns() : [state.run];
    const notes = new Map();
    for (const id of shown) {
      const n = sourceNote(id === state.run ? DATA : LOADED.get(id), specKeys(spec));
      if (n) notes.set(n, [...(notes.get(n) || []), runLabel(id)]);
    }
    const src = [...notes].map(([n, who]) => (shown.length > 1 ? `${who.join(", ")}: ${n}` : capital(n))).join(" ");
    if (src) built.foot = [built.foot, src].filter(Boolean).join(" ");
  }
  // A chart kind with no compare version stays on the open run, and says so.
  if (comparedRuns().length && !built.empty && !built.note && !built.compared) built.badge = `${runLabel(state.run)} only`;
  const fig = html("figure", { class: "card" + (built.empty || built.note ? " quiet" : "") + (built.wide ? " wide" : "") });
  const h3 = html("h3", { text: spec.title }, built.badge && html("span", { class: "badge", text: built.badge }));
  const titles = html("div", {}, h3, (built.sub || spec.sub) && html("p", { class: "sub", text: built.sub || spec.sub }));
  const head = html("div", { class: "card-head" }, titles);
  fig.append(head);
  if (built.note) {
    fig.append(html("p", { class: "empty", text: built.note }));
    return fig;
  }
  if (built.empty) {
    fig.append(html("p", { class: "empty", text: built.empty }));
    if (built.keys && built.keys.length) fig.append(html("p", { class: "foot" }, "Expected W&B keys: ", html("code", { text: built.keys.join(", ") })));
    return fig;
  }
  const chartHost = html("div", { class: "chart", role: "group", "aria-label": `${spec.title}. The Table button lists every value.` });
  if (built.height) chartHost.style.minHeight = built.height + "px"; // hold the space until the chart is drawn
  const tableHost = html("div", { hidden: true });
  const toggle = html("button", { type: "button", class: "tbtn", "aria-pressed": "false", text: "Table" });
  toggle.addEventListener("click", safely(() => {
    const showTable = tableHost.hidden;
    if (showTable && !tableHost.firstChild) Charts.table(tableHost, built.table);
    tableHost.hidden = !showTable;
    chartHost.hidden = showTable;
    if (!showTable) Charts.resize(chartHost); // in case the window changed size while the chart was hidden
    toggle.textContent = showTable ? "Chart" : "Table";
    toggle.setAttribute("aria-pressed", String(showTable));
  }));
  head.append(toggle);
  fig.append(chartHost, tableHost);
  if (built.foot) fig.append(html("p", { class: "foot", text: built.foot }));
  schedule(chartHost, built.draw, built.html ? resizer : lazy);
  return fig;
}

// How the run ranks and picks pages (runinfo.js, from Jerry's experiment configs and crawl list).
const RUN_INFO_ROWS = [
  ["what", "What it tests"], ["pageScore", "Page score"], ["priority", "Priority (what is fetched first)"],
  ["perSite", "Per site"], ["perCycle", "Per cycle"], ["seeds", "Seeds"], ["fetching", "Fetching"], ["cycles", "Cycles"],
];
function renderRunInfo() {
  const dl = document.getElementById("run-info");
  dl.textContent = "";
  const info = (window.RUN_INFO || {})[state.run];
  dl.hidden = !info;
  if (!info) return;
  for (const [k, label] of RUN_INFO_ROWS) if (info[k]) dl.append(html("dt", { text: label }), html("dd", { text: info[k] }));
  dl.append(html("dt", { text: "Source" }), html("dd", { text: info.config
    ? `Jerry's experiment config ${info.config} and crawl list (webcrawler-progress).`
    : "Jerry's crawl list (webcrawler-progress); the team's own crawl has no experiment config there." }));
}

function renderHeader() {
  document.getElementById("run-name").textContent = DATA.name;
  renderRunInfo();
  const meta = document.getElementById("run-meta");
  meta.textContent = "";
  const cfg = DATA.config || {};
  const drv = cfg.driver || {};
  const items = [
    cfg.crawl_job && `Crawl job ${cfg.crawl_job}`,
    `${DATA.cycles.length} cycles`,
    DATA.state,
    drv.TOPN && `TOPN ${F.count(+drv.TOPN)}`,
    drv.TOPN_RAMP && drv.TOPN_RAMP !== "<off>" && `TOPN ramp ${drv.TOPN_RAMP}`,
    drv.TOPN_PER_DOMAIN && `${drv.TOPN_PER_DOMAIN} per domain`,
    drv.TOPN_PER_HOST && `${drv.TOPN_PER_HOST} per host`,
    drv.NODE_COUNT && `${drv.NODE_COUNT} nodes`,
    `exported ${new Date(DATA.exported_at).toLocaleString()}`,
    DATA.extraSource && (DATA.extraOnly ? DATA.extraSource : `HTTP, domain, text and score charts: ${DATA.extraSource.charAt(0).toLowerCase() + DATA.extraSource.slice(1)}`),
  ].filter(Boolean);
  for (const t of items) meta.append(html("li", { text: t }));
  if (/^https:\/\//.test(DATA.url || "")) {
    meta.append(html("li", {}, html("a", { href: DATA.url, target: "_blank", rel: "noopener noreferrer", text: "Open in W&B ↗" })));
  }
}

function renderFilters() {
  const runSel = document.getElementById("f-run");
  runSel.textContent = "";
  // The picker shows the short names the charts use (RUN_NAMES): the W&B names of the flat-250 quality crawls share a
  // long start and cut off alike in the closed picker. The W&B name, which ends in the crawl job number, is on hover;
  // the W&B id is only added to tell same-named runs apart.
  const sameName = (r) => RUNS.filter((o) => runLabel(o.id) === runLabel(r.id)).length > 1;
  const pickName = (r) => (sameName(r) ? `${runLabel(r.id)} (${r.id})` : runLabel(r.id));
  for (const r of RUNS) {
    runSel.append(html("option", { value: r.id, selected: r.id === state.run, text: pickName(r), title: r.name }));
  }
  runSel.title = (RUNS.find((r) => r.id === state.run) || {}).name || "";
  const cycleSel = document.getElementById("f-cycle");
  cycleSel.textContent = "";
  // Only cycles with the full metrics: newer ones have just the wall-clock keys, which the Speed charts show anyway.
  for (const c of DATA.cycles.filter((c) => c <= LATEST).reverse()) {
    cycleSel.append(html("option", { value: c, selected: c === state.cycle, text: c === LATEST ? `${c} (latest)` : String(c) }));
  }
  for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === state.view));
  const list = document.getElementById("f-compare-list");
  list.textContent = "";
  for (const r of RUNS) {
    if (r.id === state.run) continue;
    const box = html("input", { type: "checkbox", value: r.id });
    box.checked = state.compare.includes(r.id);
    box.addEventListener("change", () => {
      state.compare = box.checked ? [...state.compare, r.id] : state.compare.filter((id) => id !== r.id);
      loadCompared();
    });
    list.append(html("label", { class: "compare-item", title: r.name }, box, runSwatch(r.id), html("span", { text: pickName(r) })));
  }
  const n = comparedRuns().length;
  document.getElementById("f-compare-label").textContent = n ? `${n} run${n > 1 ? "s" : ""}` : "off";
}

async function loadCompared() {
  document.body.classList.add("loading");
  try {
    for (const id of state.compare) {
      if (!LOADED.has(id)) LOADED.set(id, await loadRun(RUNS.find((r) => r.id === id)));
    }
  } catch (err) {
    showError(err.message);
  } finally {
    document.body.classList.remove("loading");
  }
  render();
}

function renderKpis() {
  const i = cycleIndex();
  const newest = DATA.cycles.at(-1);
  document.getElementById("kpi-title").textContent =
    `Cycle ${state.cycle} summary` + (state.cycle === LATEST ? "" : ` · latest complete: ${LATEST}`) +
    (newest > LATEST ? ` · cycles ${LATEST + 1}–${newest} have only timing so far (see Speed)` : "");
  const box = document.getElementById("kpis");
  box.textContent = "";
  const tileNotes = new Map();
  for (const k of KPIS) {
    // Also the running value when the run has no per-cycle one (the scope label says which it is).
    const cum = (state.view === "cum" || !has(metric(k.per))) && has(metric(k.cum));
    const values = metric(cum ? k.cum : k.per);
    if (!has(values)) continue;
    const v = values[i];
    const delta = html("div", { class: "delta" });
    const added = cum && k.cumAdded && metric(k.cumAdded.key);
    if (added && added[i] != null) {
      delta.append(`+${F[k.unit](added[i])} ${k.cumAdded.text}`);
    } else if (i > 0 && v != null && values[i - 1] != null) {
      const d = v - values[i - 1];
      const better = d === 0 ? null : (d > 0) === (k.good === "up");
      if (better != null) {
        delta.append(html("span", { class: "arrow " + (better ? "good" : "bad"), "aria-label": better ? "better" : "worse", text: d > 0 ? "▲" : "▼" }));
      }
      delta.append(`${Charts.signed(d, k.unit)} vs. cycle ${DATA.cycles[i - 1]}`);
    }
    const used = [cum ? k.cum : k.per].flat().find((x) => x && DATA.metrics[x]);
    const n = used ? sourceNote(DATA, [used]) : "";
    if (n) tileNotes.set(n, [...(tileNotes.get(n) || []), k.label]);
    const sparkHost = html("div", { class: "spark-host" });
    const label = html("div", { class: "label" }, k.label, html("span", { class: "scope", text: cum ? " · so far" : " · this cycle" }));
    // Compare mode: each compared run's value at the same cycle, the same way (so far / this cycle) where it has it.
    const cmp = comparedRuns().map((id) => {
      const d = LOADED.get(id);
      const j = d.cycles.indexOf(state.cycle);
      const vals = withData(d, () => metric(cum && has(metric(k.cum)) ? k.cum : k.per));
      return html("li", {}, runSwatch(id), html("span", { class: "tile-cmp-run", text: runLabel(id) }),
        html("span", { text: j >= 0 && has(vals) ? cell(vals[j], F[k.unit]) : "—" }));
    });
    box.append(html("div", { class: "tile" }, label, html("div", { class: "value", text: cell(v, F[k.unit]) }), delta, sparkHost,
      cmp.length ? html("ul", { class: "tile-cmp", "aria-label": "Compared runs, same cycle" }, ...cmp) : null));
    schedule(sparkHost, (host) => Charts.spark(host, values, i), resizer);
  }
  // Tiles this run doesn't log to W&B, and where their numbers come from.
  let note = document.getElementById("kpi-note");
  if (!note) {
    note = html("p", { id: "kpi-note", class: "foot kpi-note" });
    box.after(note);
  }
  note.textContent = [...tileNotes].map(([n, labels]) => `${labels.join(", ")}: ${n}`).join(" ");
  note.hidden = !tileNotes.size;
}

const button = (attrs, onClick) => {
  const b = html("button", { type: "button", ...attrs });
  b.addEventListener("click", safely(onClick));
  return b;
};

// One tab per section, plus every logged metric; the page shows one tab at a time.
const TABS = [...SECTIONS.map((sec, n) => ({ id: sec.id, label: sec.tab || sec.title, sec, n })), { id: "all", label: "All metrics" }];

// Which charts a run can't fill and whether a section has anything to show, without drawing the other tabs.
function sectionStatus() {
  const gaps = new Map(); // gap name -> section id
  const hasData = new Set();
  for (const sec of SECTIONS) {
    for (const spec of sec.charts) {
      const built = BUILDERS[spec.type](spec);
      if (built.gap) gaps.set(spec.gap || spec.title, sec.id);
      if (!built.empty && !built.note) hasData.add(sec.id);
    }
  }
  if (DomainMetrics.domains(DATA, state.cycle).length) hasData.add("explorer");
  if (Raw.has(state.run)) hasData.add("raw");
  if (Junk.has(state.run) || has(metric("pipeline/docs"))) hasData.add("junk");
  return { gaps, hasData };
}

function renderSections() {
  const { gaps, hasData } = sectionStatus();
  const main = document.getElementById("sections");
  main.textContent = "";
  main.setAttribute("aria-labelledby", "tab-" + state.tab);
  const i = TABS.findIndex((t) => t.id === state.tab);
  const tab = TABS[i];
  if (tab.sec) {
    const sec = tab.sec;
    main.append(
      html(
        "section",
        { class: "sec", id: sec.id, "aria-labelledby": sec.id + "-h" },
        html("h2", { id: sec.id + "-h", text: sec.title }),
        sec.blurb && html("p", { class: "blurb", text: sec.blurb }),
        // runs whose domain keys already add the replayed pages (extra.py) don't need the warning
        sec.cacheNote && has(metric("cache/replayed_pct_of_pages")) && !DATA.replays && html("p", { class: "blurb", text: sec.cacheNote }),
        sec.id === "explorer" ? renderExplorer() : sec.id === "raw" ? renderRaw() : sec.id === "junk" ? renderJunkSection() : renderSectionFigures(sec)
      )
    );
  } else {
    main.append(renderAllMetrics());
  }
  // Previous / next, so a reader can go through the sections in order without going back up to the tabs.
  const step = (t, text) => t && button({ class: "tbtn step", text }, () => selectTab(t.id));
  const prev = TABS[i - 1];
  const next = TABS[i + 1];
  main.append(html("div", { class: "pager" }, step(prev, prev && `← ${prev.label}`) || html("span"), step(next, next && `${next.label} →`)));

  renderGaps(gaps);
  renderTabs(hasData);
}

// Keep unlogged figures accessible without letting placeholders dominate the section.
function renderSectionFigures(sec) {
  const available = [];
  const missing = [];
  sec.charts.forEach((spec, i) => {
    const built = buildFor(spec);
    const card = renderCard(spec, new Set());
    card.id = `figure-${sec.id}-${i}`;
    card.tabIndex = -1;
    (built.empty ? missing : available).push(card);
  });
  const content = html("div", {}, html("div", { class: "grid" }, ...available));
  if (missing.length) {
    content.append(html("details", { class: "unavailable", open: !available.length },
      html("summary", { text: `${missing.length} unavailable figure${missing.length === 1 ? "" : "s"}` }),
      html("div", { class: "grid" }, ...missing)));
  }
  return content;
}

// What this run doesn't log, grouped by section; expand only on request.
let gapsOpen = null; // the reader's own choice, once they've opened or closed the list
function renderGaps(gaps) {
  const note = document.getElementById("gaps");
  note.textContent = "";
  note.hidden = !gaps.size;
  if (!gaps.size) return;
  const bySection = new Map();
  for (const [name, id] of gaps) bySection.set(id, [...(bySection.get(id) || []), name]);
  const summary = html("summary", {}, html("strong", { text: "Not logged in this run: " }), `${gaps.size} chart${gaps.size > 1 ? "s" : ""} in ${bySection.size} section${bySection.size > 1 ? "s" : ""}`);
  summary.addEventListener("click", () => (gapsOpen = !note.open));
  const list = html("ul", {});
  for (const [id, names] of bySection) {
    const tab = TABS.find((t) => t.id === id);
    list.append(html("li", {}, button({ class: "linkish", text: tab.sec.title }, () => selectTab(id)), ": " + names.join(" · ")));
  }
  note.append(summary, list, html("p", { text: "Their cards list the W&B keys they expect." }));
  note.open = gapsOpen ?? false;
}

const NAV_GROUPS = [
  { label: "Content", ids: ["quality", "language", "usability", "junk"] },
  { label: "Domains", ids: ["explorer", "raw", "domains", "priority"] },
  { label: "Crawl operations", ids: ["fetch", "cache", "speed", "storage"] },
  { label: "Reference", ids: ["downstream", "all"] },
];

function renderTabs(hasData) {
  const bar = document.getElementById("tabs");
  const picker = document.getElementById("f-section");
  bar.textContent = "";
  picker.textContent = "";
  for (const group of NAV_GROUPS) {
    const items = TABS.filter((t) => group.ids.includes(t.id));
    const navGroup = html("div", { class: "nav-group", role: "presentation" }, html("p", { class: "nav-label", "aria-hidden": "true", text: group.label }));
    const options = html("optgroup", { label: group.label });
    for (const t of items) {
      const selected = t.id === state.tab;
      const empty = t.sec && !hasData.has(t.id);
      navGroup.append(button({
        role: "tab", id: "tab-" + t.id, class: "tab" + (empty ? " nodata" : ""), "aria-selected": String(selected), "aria-controls": "sections",
        tabindex: selected ? "0" : "-1", title: empty ? "Nothing logged for this section in this run" : null, text: t.label,
      }, () => selectTab(t.id)));
      options.append(html("option", { value: t.id, selected, text: t.label }));
    }
    bar.append(navGroup);
    picker.append(options);
  }
}

function selectTab(id, focus) {
  if (!TABS.some((t) => t.id === id)) return;
  if (closeDrawer) closeDrawer(false);
  state.tab = id;
  render();
  if (focus) document.getElementById("tab-" + id).focus();
  // If the reader had scrolled down into the previous tab, bring the top of the new one into view under the sticky bar.
  const top = document.getElementById("sections").getBoundingClientRect().top;
  const bar = document.querySelector(".filters").offsetHeight;
  if (top < bar) window.scrollTo(0, window.scrollY + top - bar - 12);
}

function renderAllMetrics() {
  const keys = Object.keys(DATA.metrics).sort();
  const shown = DATA.cycles.slice(-12);
  const offset = DATA.cycles.length - shown.length;
  const input = html("input", { type: "search", class: "search", value: allQuery, placeholder: "Filter keys, e.g. robots/ or latency", "aria-label": "Filter metrics by W&B key" });
  const count = html("span", { class: "count", "aria-live": "polite" });
  const rows = keys.map((k) =>
    html("tr", {}, html("th", { scope: "row", text: k }), ...shown.map((_, j) => html("td", { text: cell(DATA.metrics[k][offset + j], F.auto) })))
  );
  const header = html("tr", {}, html("th", { scope: "col", text: "W&B key" }), ...shown.map((c) => html("th", { scope: "col", text: `Cycle ${c}` })));
  const update = () => {
    allQuery = input.value;
    const q = allQuery.trim().toLowerCase();
    let n = 0;
    rows.forEach((tr, k) => {
      tr.hidden = q !== "" && !keys[k].toLowerCase().includes(q);
      if (!tr.hidden) n++;
    });
    count.textContent = `${n} of ${keys.length} metrics` + (offset ? `, last ${shown.length} cycles` : "");
  };
  input.addEventListener("input", update);
  update();
  return html(
    "section",
    { class: "sec", id: "all", "aria-labelledby": "all-h" },
    html("h2", { id: "all-h", text: "Everything logged" }),
    html("p", { class: "blurb", text: "Every numeric metric in this run, by W&B key, exactly as logged. Use it to find a metric that isn't charted above." }),
    html("div", { class: "search-row" }, input, count),
    html("div", { class: "card" }, html("div", { class: "tbl-wrap" }, html("table", { class: "data all" }, html("thead", {}, header), html("tbody", {}, ...rows))))
  );
}

// ---- Domain details panel -------------------------------------------------------------------------------------------

function openDomain(domain, opener) {
  if (closeDrawer) closeDrawer(false);
  const rec = DOMAINS.get(domain) || new Map();
  const drawer = document.getElementById("drawer");
  drawer.textContent = "";
  const close = html("button", { type: "button", class: "tbtn", text: "Close" });
  drawer.append(html("div", { class: "drawer-head" }, html("h2", { id: "drawer-title", text: domain }), close));
  if (/^[a-z0-9.-]+$/i.test(domain)) {
    drawer.append(html("p", {}, html("a", { href: "https://" + domain, target: "_blank", rel: "noopener noreferrer", text: `Open ${domain} ↗` })));
  }

  const listed = DATA.cycles.filter((c) => rec.has(c));
  const lines = [`Appears in this run's exported domain tables in ${listed.length} of ${DATA.cycles.length} cycles.`];
  const scored = listed.filter((c) => rec.get(c).edu != null && rec.get(c).en);
  const crawlMean = metric("text/fineweb_edu_score_mean_per_cycle");
  const crawlFt = metric("text/fasttext_quality_score_mean_per_cycle");
  const crawlEn = metric("text/english_scored_pages");
  if (scored.length) {
    const own = (f) => DomainMetrics.weightedMean(scored.map((c) => rec.get(c)), f, "en");
    const crawl = (m) => DomainMetrics.weightedMean(scored.map((c) => {
      const i = DATA.cycles.indexOf(c);
      return { value: m?.[i], weight: crawlEn?.[i] };
    }), "value", "weight");
    let line = `FineWeb-Edu mean on its English pages: ${cell(own("edu"), F.score)}`;
    if (crawl(crawlMean) != null) line += ` (whole crawl, same listed cycles: ${F.score(crawl(crawlMean))})`;
    line += `. fastText mean: ${cell(own("ft"), F.score)}`;
    if (crawl(crawlFt) != null) line += ` (whole crawl: ${F.score(crawl(crawlFt))})`;
    lines.push(line + ".");
  }
  const firstNew = listed.find((c) => rec.get(c).isNew);
  if (firstNew != null) lines.push(`Listed among newly discovered domains in cycle ${firstNew}.`);
  for (const t of lines) drawer.append(html("p", { text: t }));

  const tableBox = html("div");
  const history = html("details", { class: "domain-history" }, html("summary", { text: "History across cycles" }), tableBox);
  drawer.append(history);
  Charts.table(tableBox, {
    columns: ["Cycle", "Pages fetched", "English pages", "FineWeb-Edu", "fastText", "New", "4xx/5xx"],
    rows: DATA.cycles.map((c) => {
      const r = rec.get(c) || {};
      return [String(c), cell(r.pages, F.int), cell(r.en, F.int), cell(r.edu, F.score), cell(r.ft, F.score), r.isNew ? "yes" : "—", cell(r.errors, F.int)];
    }),
  });
  history.append(html("p", { class: "foot", text: "A dash means no exported value for that cycle and column, not zero. Original domain lists contain only the top 50." }));

  appendDomainDetails(drawer, domain);
  Raw.appendDomain(drawer, state.run, state.cycle, domain); // example pages with text, where the run has them
  drawer.hidden = false;
  close.focus();
  const onKey = (e) => e.key === "Escape" && closeDrawer();
  closeDrawer = (restoreFocus = true) => {
    drawer.hidden = true;
    document.removeEventListener("keydown", onKey);
    closeDrawer = null;
    if (restoreFocus && opener && opener.isConnected) opener.focus();
  };
  close.addEventListener("click", () => closeDrawer());
  document.addEventListener("keydown", onKey);
}

// A side panel with a title and a Close button; fill adds the content. Used by the raw-data section.
function openPanel(title, fill, opener) {
  if (closeDrawer) closeDrawer(false);
  const drawer = document.getElementById("drawer");
  drawer.textContent = "";
  const close = html("button", { type: "button", class: "tbtn", text: "Close" });
  drawer.append(html("div", { class: "drawer-head" }, html("h2", { id: "drawer-title", text: title }), close));
  fill(drawer);
  drawer.hidden = false;
  close.focus();
  const onKey = (e) => e.key === "Escape" && closeDrawer();
  closeDrawer = (restoreFocus = true) => {
    drawer.hidden = true;
    document.removeEventListener("keydown", onKey);
    closeDrawer = null;
    if (restoreFocus && opener && opener.isConnected) opener.focus();
  };
  close.addEventListener("click", () => closeDrawer());
  document.addEventListener("keydown", onKey);
}

// Junk check: the pipeline counts over every crawled page (when Jerry's pipeline processed this crawl), then the
// per-page junk analysis of the sampled text.
function renderJunkSection() {
  // A run with sampled pages: one switch (whole page / main content) runs the whole section, every-page part included
  if (Junk.has(state.run)) return renderJunk();
  const parts = [];
  if (has(metric("pipeline/docs"))) {
    parts.push(html("h3", { class: "subhead", text: "Every crawled page, from Jerry's pretraining pipeline" }));
    parts.push(renderSectionFigures({ id: "junk-pipeline", charts: PIPELINE_CHARTS }));
  } else {
    parts.push(html("p", { class: "empty", text: "Jerry's pretraining pipeline hasn't counted this run's pages through its rules, so there is no every-page breakdown here." }));
  }
  parts.push(html("h3", { class: "subhead", text: "Sampled pages, by score and priority" }));
  parts.push(renderJunk());
  return html("div", {}, ...parts);
}

function renderJunk() {
  if (!Junk.has(state.run)) {
    return html("p", { class: "empty", text: `No page-text sample for this run. The junk check covers ${runsWith(Junk.has).join("; ")}, every cycle.` });
  }
  // Ticking a rule redraws the section and keeps the choice in the link.
  const rerender = () => {
    renderSections();
    syncUrl();
  };
  // Main content view only: Jerry's exact counts over every page (his DCLM rules, dedup and fastText cut), which no
  // toggle changes; the toggled pies above them come from the sample (junk.js)
  const exact = (view) => {
    if (view !== "resil") return null;
    return html("div", { class: "junk-exact" }, html("h3", { class: "subhead", text: "Exact counts from Jerry's pretraining pipeline" }),
      html("p", { class: "explorer-note", text: "Every page with text, counted by Jerry's pipeline: his English filter, DCLM-Baseline's rules as written (a page under the first rule it fails), dedup and the fastText cut. These are exact and don't change with the toggles above." }),
      has(metric("pipeline/docs")) ? renderSectionFigures({ id: "junk-pipeline", charts: PIPELINE_CHARTS })
        : html("p", { class: "empty", text: "Jerry's pretraining pipeline hasn't counted this run's pages through its rules." }));
  };
  const valueAt = (key, cycle) => {
    const i = DATA.cycles.indexOf(cycle);
    const v = DATA.metrics[key];
    return i < 0 || !v ? null : v[i] ?? null;
  };
  // Compare mode: the compared runs' pies and junk trend beside the open run's (their own metrics for the English share)
  const valueAtRun = (id, key, cycle) => {
    const d = runData(id);
    const i = d ? d.cycles.indexOf(cycle) : -1;
    const v = d && d.metrics[key];
    return i < 0 || !v ? null : v[i] ?? null;
  };
  const compare = comparedRuns().map((id) => ({ id, label: runLabel(id), slot: runSlot(id), symbol: runSymbol(id) }));
  return Junk.render({ run: state.run, label: runLabel(state.run), slot: runSlot(state.run), symbol: runSymbol(state.run), cycle: state.cycle, cum: state.view === "cum",
    valueAt, valueAtRun, compare, exact, button, schedule: (host, draw) => schedule(host, draw, lazy), rerender });
}

let rawProbe = null; // the other runs' raw-data indexes, loaded once to say which runs have the section
function renderRaw() {
  if (!Raw.has(state.run)) {
    if (!rawProbe) rawProbe = Promise.all(RUNS.map((r) => Raw.loadIndex(r.id))).then(() => state.tab === "raw" && renderSections());
    const list = runsWith(Raw.has);
    return html("p", { class: "empty", text: "This run hasn't been read from the raw crawl data." + (list.length ? ` These runs have: ${list.join("; ")}.` : "") });
  }
  const view = Raw.render({ run: state.run, label: runLabel(state.run), cycle: state.cycle, button, openPanel, schedule: (host, draw) => schedule(host, draw, lazy), rerender: renderSections });
  return comparedRuns().length ? html("div", {}, singleRunNote(), view) : view;
}

// The per-domain tabs show one run's domains: compare mode leaves them on the open run and says so.
const singleRunNote = () => html("p", { class: "blurb compare-note",
  text: `This tab shows one run's domains: ${runLabel(state.run)}. Compared runs show on the other tabs; pick a run at the top to see its domains here.` });

// ---- Search and domain investigation -------------------------------------------------------------------------------
const explorerState = { mode: "overview", query: "", sort: "pages", ascending: false };
const EXPLORER_MODES = {
  overview: { label: "Overview", fields: ["pages", "en", "edu", "ft"] },
  failures: { label: "Download failures", fields: ["httpErrors", "failures", "failureRate", "attempts", "budget", "budgetUse"] },
  links: { label: "Links by source", fields: ["outlinks", "distinctOutlinks"] },
  correlation: { label: "Priority correlation", fields: ["spearman", "pearson", "pairs"] },
};
const DOMAIN_FIELDS = {
  pages: ["Pages fetched", "count"], en: ["English pages (parsed)", "count"], edu: ["FineWeb-Edu", "score"], ft: ["fastText", "score"],
  httpErrors: ["HTTP 4xx/5xx", "count"], failures: ["Failed attempts", "count"], failureRate: ["Failure rate", "pct"],
  attempts: ["Attempts", "count"], budget: ["Allocated budget", "count"], budgetUse: ["Budget attempted", "pct"],
  outlinks: ["Outlinks", "count"], distinctOutlinks: ["Distinct outlinks", "count"],
  spearman: ["Spearman ρ", "corr"], pearson: ["Pearson r", "corr"], pairs: ["Scored pairs", "count"],
};
function domainValue(record, key) {
  const v = record?.[key];
  if (["spearman", "pearson"].includes(key) && (!(record.pairs >= 3) || Math.abs(v) > 1)) return "—";
  return cell(v, F[DOMAIN_FIELDS[key][1]]);
}

// Fields with a value in any cycle of the run. Modes and columns the run never logs stay hidden, so the explorer
// doesn't fill up with empty views; a cycle that lacks a logged field still shows dashes.
const loggedFieldsCache = new WeakMap();
function loggedFields(data) {
  if (!loggedFieldsCache.has(data)) {
    const fields = new Set();
    for (const c of data.cycles) {
      for (const r of DomainMetrics.domains(data, c)) for (const k in DOMAIN_FIELDS) if (DomainMetrics.finite(r[k])) fields.add(k);
    }
    loggedFieldsCache.set(data, fields);
  }
  return loggedFieldsCache.get(data);
}

function renderExplorer() {
  const box = html("div", { class: "domain-explorer" });
  if (comparedRuns().length) box.append(singleRunNote());
  const logged = loggedFields(DATA);
  const fieldsOf = (m) => m.fields.filter((k) => logged.has(k));
  const shown = Object.entries(EXPLORER_MODES).filter(([, m]) => fieldsOf(m).length);
  if (!shown.some(([id]) => id === explorerState.mode)) {
    explorerState.mode = shown[0]?.[0] ?? "overview";
    explorerState.sort = fieldsOf(EXPLORER_MODES[explorerState.mode])[0];
  }
  const modes = html("div", { class: "explorer-modes", role: "group", "aria-label": "Domain investigation" });
  for (const [id, mode] of shown.length > 1 ? shown : []) {
    modes.append(button({ class: "tab", "data-mode": id, "aria-pressed": String(id === explorerState.mode), text: mode.label }, () => {
      explorerState.mode = id;
      explorerState.sort = fieldsOf(mode)[0];
      explorerState.ascending = false;
      renderSections();
      document.querySelector(`[data-mode="${id}"]`).focus({ preventScroll: true });
    }));
  }
  const mode = EXPLORER_MODES[explorerState.mode];
  const fields = fieldsOf(mode).length ? fieldsOf(mode) : mode.fields;
  if (!fields.includes(explorerState.sort)) explorerState.sort = fields[0];
  const records = DomainMetrics.domains(DATA, state.cycle);
  // Legacy runs may have scored-domain tables without any fetched-domain table.
  if (explorerState.mode === "overview" && !DomainMetrics.rank(records, explorerState.sort).length) {
    explorerState.sort = fields.find((key) => DomainMetrics.rank(records, key).length) || fields[0];
  }
  const context = html("p", { class: "blurb", text: `Cycle ${state.cycle} · Per-cycle records · Select a domain for details` });
  const search = html("input", { type: "search", class: "search", placeholder: "Filter domains…", "aria-label": "Filter domains", value: explorerState.query });
  const sort = html("select", { "aria-label": "Rank domains by" });
  for (const key of fields) sort.append(html("option", { value: key, selected: key === explorerState.sort, text: DOMAIN_FIELDS[key][0] }));
  const order = button({ class: "tbtn", text: explorerState.ascending ? "Lowest first" : "Highest first" }, () => {
    explorerState.ascending = !explorerState.ascending;
    order.textContent = explorerState.ascending ? "Lowest first" : "Highest first";
    update();
  });
  const status = html("span", { class: "count", role: "status" });
  const output = html("div");
  const explanations = {
    overview: "The two page counts come from different files. Pages fetched are the HTTP 200s in the cycle's WARC index, plus, where the domain charts' note says so, the pages replayed from the fetch cache (they have no WARC record); English pages are parsed pages the scorer rated English. They don't always agree per domain: some domains show more English pages than pages fetched (igenea.com in crawl 233150, for example), because a page is counted again each time another URL redirects to it; the Raw data check section shows this per domain. Each list is a top 50, so a dash means the domain wasn't in that list, not zero.",
    failures: "HTTP errors cover recorded 4xx/5xx responses only. Failed attempts also include other download failures when logged. Failure rate = failed attempts ÷ attempts; budget attempted = attempts ÷ allocated budget. No per-domain budget is inferred from the run-wide cap.",
    links: "Outlinks are links extracted from pages on the source domain, not inbound links to that domain. Counts alone do not measure content quality; distinct outlinks indicate breadth.",
    correlation: "Priority versus fetched-page score within each domain. Signed correlations range from −1 to +1; lowest means most negative. Rankings require at least 3 scored pairs. They are descriptive, not a significance test; pair counts matter.",
  };
  const sources = {
    overview: "domains/top_domains and text/top_domains_by_pages",
    failures: "domains/diagnostics (attempts, failures, allocated budget)",
    links: "frontier/links_by_domain (outlinks, distinct outlinks)",
    correlation: "frontier/priority_score_by_domain (spearman, pearson, scored pairs)",
  };
  const update = () => {
    explorerState.query = search.value;
    explorerState.sort = sort.value;
    const ranked = DomainMetrics.rank(records, sort.value, explorerState.ascending);
    const filtered = ranked.filter((r) => r.domain.toLowerCase().includes(search.value.trim().toLowerCase()));
    status.textContent = `${filtered.length} of ${ranked.length} ranked domains`;
    output.textContent = "";
    if (!ranked.length) {
      output.append(html("div", { class: "explorer-empty" },
        html("h3", { text: `No ${DOMAIN_FIELDS[sort.value][0].toLowerCase()} records for cycle ${state.cycle}` }),
        html("p", { text: "This snapshot does not contain eligible records for this ranking. Choose another metric or cycle." }),
        html("p", { class: "foot" }, "To populate this view, log and export ", html("code", { text: sources[explorerState.mode] }), ".")));
      return;
    }
    if (!filtered.length) {
      output.append(html("p", { class: "empty", text: "No domains match your search. Clear the filter or try a shorter name." }));
      return;
    }
    const body = html("tbody");
    for (const r of filtered) {
      body.append(html("tr", {}, html("th", { scope: "row" }, button({ class: "domain-link", text: r.domain }, (e) => openDomain(r.domain, e.currentTarget))),
        ...fields.map((key) => html("td", { class: key === sort.value ? "ranked-value" : "", text: domainValue(r, key) }))));
    }
    output.append(html("p", { class: "table-scroll-hint", text: "Scroll the table horizontally to compare all columns." }), html("div", { class: "tbl-wrap", tabindex: "0", role: "region", "aria-label": "Domain rankings, scroll horizontally for more columns" }, html("table", { class: "data explorer-table" },
      html("thead", {}, html("tr", {}, html("th", { scope: "col", text: "Domain" }), ...fields.map((key) => html("th", { scope: "col", "aria-sort": key === sort.value ? (explorerState.ascending ? "ascending" : "descending") : null, text: DOMAIN_FIELDS[key][0] })))), body)));
  };
  search.addEventListener("input", update);
  sort.addEventListener("change", update);
  box.append(modes, context, html("p", { class: "explorer-note", text: explanations[explorerState.mode] }),
    html("div", { class: "search-row" }, search, html("label", { class: "field" }, "Rank by", sort), order, status), output);
  update();
  return box;
}

function appendDomainDetails(drawer, domain) {
  const r = DomainMetrics.domains(DATA, state.cycle).find((r) => r.domain === domain);
  drawer.append(html("h3", { text: `Cycle ${state.cycle} diagnostics` }));
  if (r) {
    const details = html("dl", { class: "domain-facts" });
    for (const key of ["pages", "en", "edu", "ft", "httpErrors", "attempts", "failures", "failureRate", "budget", "budgetUse", "outlinks", "distinctOutlinks", "spearman", "pearson", "pairs"]) {
      if (domainValue(r, key) === "—") continue;
      details.append(html("dt", { text: DOMAIN_FIELDS[key][0] }), html("dd", { text: domainValue(r, key) }));
    }
    drawer.append(details.childElementCount ? details : html("p", { class: "empty", text: "No diagnostics exported for this cycle." }));
  }
  const logged = loggedFields(DATA);
  if (logged.has("budget") || logged.has("spearman")) {
    drawer.append(html("details", { class: "metric-help" }, html("summary", { text: "About these metrics" }),
      html("p", { class: "foot", text: "Only exported values are shown. Budget is the actual domain allocation, not the configured domain cap. Correlations need at least 3 scored pairs." })));
  }
  // Only runs that log page examples get this section.
  if (!DATA.tables?.["domains/page_examples"]) return;
  drawer.append(html("h3", { text: "Example crawled pages" }));
  const examples = DomainMetrics.examples(DATA, domain, state.cycle);
  if (!examples.length) {
    drawer.append(html("p", { class: "empty", text: `No page examples exported for this domain in cycle ${state.cycle}.` }));
  } else {
    const list = html("ul", { class: "page-examples" });
    for (const page of examples.slice(0, 20)) {
      const facts = [];
      if (DomainMetrics.finite(page.status)) facts.push(`HTTP ${page.status}`);
      if (DomainMetrics.finite(page["FineWeb-Edu"])) facts.push(`FineWeb-Edu ${F.score(page["FineWeb-Edu"])}`);
      if (DomainMetrics.finite(page["fastText quality"])) facts.push(`fastText ${F.score(page["fastText quality"])}`);
      list.append(html("li", {}, html("a", { href: page.url, target: "_blank", rel: "noopener noreferrer", text: page.title || page.url }),
        page.title && html("div", { class: "example-url", text: page.url }), html("p", { class: "foot", text: facts.join(" · ") })));
    }
    drawer.append(html("p", { class: "foot", text: `${Math.min(examples.length, 20)} exported examples for cycle ${state.cycle}. Links open the current web page; content may have changed since the crawl.` }), list);
  }
}

function renderFigureSearch() {
  const query = document.getElementById("figure-search").value.trim().toLowerCase();
  const results = document.getElementById("figure-results");
  const status = document.getElementById("figure-count");
  results.textContent = "";
  results.hidden = !query;
  status.textContent = "";
  if (!query) return;
  const matches = SECTIONS.flatMap((sec) => sec.charts.map((spec, i) => ({ sec, spec, i })))
    .filter(({ sec, spec }) => [sec.title, spec.title, spec.sub, spec.foot, ...specKeys(spec)].filter(Boolean).join(" ").toLowerCase().includes(query));
  status.textContent = `${matches.length} figure${matches.length === 1 ? "" : "s"} found`;
  if (!matches.length) results.append(html("p", { class: "empty", text: "No figures match. Try a metric such as quality, failures, or outlinks." }));
  for (const { sec, spec, i } of matches) {
    results.append(button({ class: "figure-result" }, () => {
      document.getElementById("figure-search").value = "";
      renderFigureSearch();
      selectTab(sec.id);
      const card = document.getElementById(`figure-${sec.id}-${i}`);
      const disclosure = card.closest("details");
      if (disclosure) disclosure.open = true;
      card.scrollIntoView({ block: "start" });
      card.focus({ preventScroll: true });
    }));
    results.lastChild.append(html("strong", { text: spec.title }), html("span", { text: sec.title }));
  }
}

// ---- Wiring ---------------------------------------------------------------------------------------------------------

function showError(message) {
  const el = document.getElementById("error");
  el.hidden = false;
  el.textContent = message;
}

// The dashboard catches its own errors where they happen, so the banner can show the real message: for a page opened
// from disk, the browser hides the details of anything that escapes to window.onerror ("Script error.").
function reportError(err) {
  console.error(err);
  showError(`Something broke while drawing the page: ${(err && err.message) || err}`);
}

const safely = (fn) => (...args) => {
  try {
    return fn(...args);
  } catch (err) {
    reportError(err);
  }
};

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = reject;
    document.head.append(s);
  });
}

// Keys a run doesn't log to W&B, read from the crawl data by extra.py (data/raw/extra-<id>.js, optional). W&B values
// always win: only keys the run lacks are added, and cycles W&B doesn't have yet are appended.
function mergeExtra(d, x) {
  const cycles = [...new Set([...d.cycles, ...x.cycles])].sort((a, b) => a - b);
  const remap = (values, from) => {
    const at = new Map(from.map((c, i) => [c, values[i]]));
    return cycles.map((c) => (at.has(c) ? at.get(c) : null));
  };
  // W&B's own keys win, except under the extra file's override prefixes (its values replace W&B's in every cycle; W&B
  // keys there that the file lacks go too, so one chart never mixes the two counts) and fill prefixes (its values go
  // only where W&B has none: d.filledFrom[k] = the first such cycle).
  const under = (list, k) => (list || []).some((p) => k.startsWith(p));
  d.extraKeys = [];
  d.overriddenKeys = [];
  d.filledFrom = {};
  for (const part of ["metrics", "histograms"]) {
    for (const k of Object.keys(d[part])) {
      if (under(x.override, k)) {
        delete d[part][k];
        d.overriddenKeys.push(k);
      } else d[part][k] = remap(d[part][k], d.cycles);
    }
    for (const [k, v] of Object.entries(x[part] || {})) {
      const ours = remap(v, x.cycles);
      if (k in d[part]) {
        if (!under(x.fill, k)) continue;
        const i = d[part][k].findIndex((w, j) => w == null && ours[j] != null);
        if (i < 0) continue;
        d[part][k] = d[part][k].map((w, j) => (w == null ? ours[j] : w));
        d.filledFrom[k] = cycles[i];
        continue;
      }
      d[part][k] = ours;
      d.extraKeys.push(k);
    }
  }
  for (const k of Object.keys(d.tables)) {
    if (under(x.override, k)) {
      delete d.tables[k];
      d.overriddenKeys.push(k);
    }
  }
  for (const [k, v] of Object.entries(x.tables || {})) {
    if (!(k in d.tables)) {
      d.tables[k] = v;
      d.extraKeys.push(k);
    } else if (under(x.fill, k)) {
      const add = Object.keys(v).filter((c) => !(c in d.tables[k])).map(Number);
      if (!add.length) continue;
      d.tables[k] = { ...v, ...d.tables[k] };
      d.filledFrom[k] = Math.min(...add);
    }
  }
  d.cycles = cycles;
  d.overriddenKeySet = new Set(d.overriddenKeys);
  // the extra file's own newest complete cycle (half its keys or more): a run whose W&B logging stopped early (the
  // CC-style crawl logs only timing after cycle 72) is complete as far as the crawl was read
  const xm = Object.values(x.metrics || {});
  const have = (x.cycles || []).map((_, i) => xm.filter((v) => v[i] != null).length);
  const most = Math.max(0, ...have);
  const lastFull = have.findLastIndex((n) => most && n >= most / 2);
  d.extraLatest = lastFull >= 0 ? x.cycles[lastFull] : null;
  d.extraSource = x.source;
  d.extraOnly = x.only || null;
  d.extraKeySet = new Set(d.extraKeys);
  d.textSample = x.text_sample || null;
  d.textNote = x.text_note || null; // a run whose text keys come from another sample says so itself
  d.replays = !!x.replays; // domain keys include the pages replayed from the fetch cache
  d.pipelinePartial = x.pipeline_partial || []; // cycles Jerry's pipeline holds only part of: no per-cycle values
  d.gaps = x.gaps || {}; // key family -> cycles with no input: its running totals stop there
  d.overrideNote = x.override_note || null; // why the overridden keys (other than domains/) replace W&B's
}

// Where a chart's numbers come from when the run doesn't log them to W&B: the text keys from each cycle's pages (every
// part, or every 10th with counts scaled up, as text_sample says), the HTTP and domain keys from the whole WARC index, priority vs score
// from the whole fetch list and parse data. Empty when every key is the run's own W&B key.
function sourceNote(d, keys) {
  if (!d || !d.extraKeySet) return "";
  const used = keys.filter((k) => d.extraKeySet.has(k));
  const filled = keys.filter((k) => d.filledFrom && k in d.filledFrom);
  if (!used.length && !filled.length) return "";
  if (used.length && used.every((k) => k.startsWith("text/fasttext_score_bins"))) {
    return "not logged to W&B; counted from a sample, 1 in 10 English pages of every 10th part of each cycle, scored on the whole page as the crawler scores it (ours, with the crawler's model, where the crawl stored no scores).";
  }
  const fastTextAfterDedup = used.length && used.every((k) => k.startsWith("pipeline/fasttext_"));
  const aboveCut = used.length && used.every((k) => k.startsWith("pipeline/above_cut_"));
  if (fastTextAfterDedup || aboveCut) {
    const part = d.pipelinePartial || [];
    return (fastTextAfterDedup
      // s4_fasttext.py: our scores of the pages his steps 3+4 leave, a sample of shards
      ? "scored by us from Jerry's pretraining pipeline: every 10th shard of each cycle, the pages left after his English filter, DCLM-Baseline rules and dedup, with his step 5's fastText model and text preparation (main-content text, no language gate)."
      : "counted from Jerry's pretraining pipeline: his fastText step's own count of the pages it took in (left after his English filter, DCLM-Baseline rules and dedup) and kept, over every page of the cycle.")
      + (part.length ? ` His pipeline holds only a small part of cycle${part.length > 1 ? "s" : ""} ${part.join(" and ")}, so ${part.length > 1 ? "they have" : "it has"} no per-cycle values; ${part.length > 1 ? "their" : "its"} pages still count in the cumulative view.` : "");
  }
  if (used.some((k) => k.startsWith("pipeline/"))) {
    const part = d.pipelinePartial || [];
    const partNote = part.length
      ? ` His pipeline holds only a small part of cycle${part.length > 1 ? "s" : ""} ${part.join(" and ")}, so ${part.length > 1 ? "they have" : "it has"} no per-cycle values; ${part.length > 1 ? "their" : "its"} pages still count in the cumulative view.`
      : "";
    return "counted from Jerry's pretraining pipeline over every page of the cycle that has text (his main-content extraction, fetch-cache pages included). DCLM-Baseline's rules run in DCLM's order, so a page counts under the first rule it fails; duplicates are from his dedup over the whole cycle group." + partNote;
  }
  const ours = used.length ? used : filled;
  let lead;
  if (used.some((k) => d.overriddenKeySet && d.overriddenKeySet.has(k))) {
    lead = used.some((k) => k.startsWith("domains/")) && d.replays
      ? "the run's W&B values count only pages with a WARC record, so these are counted again: "
      : `${d.overrideNote || "recounted in place of the run's W&B values"}: `;
  } else if (used.length) lead = "not logged to W&B; ";
  else {
    const from = Math.min(...filled.map((k) => d.filledFrom[k]));
    lead = `as logged to W&B where the run logged them; the other cycles (from cycle ${from}) `;
  }
  let note = lead + extraOrigin(d, ours);
  // a family missing a cycle of input: its running totals can't go on past it (extra.py leaves them out)
  const why = { "fetch/": "no WARC index survives for", "domains/": "no WARC index or replay count exists for", "text/": "no page text was read for" };
  for (const [fam, missing] of Object.entries(d.gaps || {})) {
    const cum = keys.filter((k) => k.startsWith(fam) && k.endsWith("_cumulative") && d.metrics[k]);
    if (!cum.length) continue;
    const last = Math.max(...cum.map((k) => d.cycles[d.metrics[k].findLastIndex((v) => v != null)] || 0));
    note += ` Running totals end at cycle ${last}: ${why[fam] || "there is no input for"} cycle${missing.length > 1 ? "s" : ""} ${cycleRanges(missing)}.`;
  }
  return note;
}

// Where the extra file's keys come from, as the end of a sentence.
function extraOrigin(d, used) {
  const text = used.some((k) => /^text(_summary)?\//.test(k));
  // textNote describes the second text source, which gives only the page-score keys (extra.py TEXT_SCORE_KEYS)
  if (d.textNote && used.some((k) => /^text\/(fasttext_quality|fineweb_edu)/.test(k))) return d.textNote;
  const s = d.textSample;
  if (s && text) {
    if (s.parts >= s.parts_total) return "read from every part of each cycle's pages: every page the crawl parsed.";
    const f = s.parts_total / s.parts;
    return `read from ${s.parts} of ${s.parts_total} parts (about 1 in ${Math.round(f)}) of each cycle's pages, with counts scaled up ×${f.toFixed(1)}, and means and shares as in the sample.`;
  }
  if (used.some((k) => k.startsWith("frontier/"))) return "read from each cycle's whole fetch list and parse data.";
  const plusCache = d.replays ? " plus the pages replayed from the fetch cache, which have no WARC record" : "";
  if (used.some((k) => k.startsWith("domains/rank_") || k === "domains/score_by_rank")) {
    return `ranks and page shares from each cycle's whole WARC index${plusCache}, page scores from every parsed page of the domains with 3 or more pages.`;
  }
  if (used.some((k) => k.startsWith("cache/"))) return "counted from every parse record of the cycle: pages with no WARC record were replayed from the fetch cache.";
  if (used.some((k) => k.startsWith("domains/"))) return `read from each cycle's whole WARC index${plusCache}.`;
  return "read from each cycle's whole WARC index.";
}

// [30, 31, 32, 65, 68] -> "30–32, 65 and 68"
function cycleRanges(cs) {
  const parts = [];
  for (const c of [...cs].sort((a, b) => a - b)) {
    const last = parts[parts.length - 1];
    if (last && c === last[1] + 1) last[1] = c;
    else parts.push([c, c]);
  }
  const t = parts.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`));
  return t.length > 1 ? `${t.slice(0, -1).join(", ")} and ${t[t.length - 1]}` : t[0];
}
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);

async function loadRun(entry) {
  const ready = () => window.CRAWL_DATA && window.CRAWL_DATA[entry.id];
  if (!ready()) {
    try {
      await loadScript(entry.file);
    } catch {
      throw new Error(`Couldn't load ${entry.file}. Run "python export.py ${entry.id}" to create it.`);
    }
    if (!ready()) throw new Error(`${entry.file} loaded but held no data for ${entry.id}.`);
  }
  const d = ready();
  if (!d.extraChecked) {
    d.extraChecked = true;
    try {
      await loadScript(`data/raw/extra-${entry.id}.js`);
    } catch {
      // Most runs log everything to W&B and have no extra file.
    }
    const x = (window.CRAWL_EXTRA || {})[entry.id];
    if (x) mergeExtra(d, x);
  }
  return d;
}

function syncUrl() {
  const p = new URLSearchParams();
  p.set("run", state.run);
  if (state.view === "cum") p.set("view", "cum");
  if (state.cycle !== LATEST) p.set("cycle", state.cycle);
  if (state.tab !== TABS[0].id) p.set("tab", state.tab);
  if (state.tab === "junk" && Junk.param()) p.set("junk", Junk.param());
  const cmp = comparedRuns();
  if (cmp.length) p.set("compare", cmp.join(","));
  try {
    history.replaceState(null, "", "?" + p);
  } catch {
    // Some browsers refuse URL updates for pages opened from disk; the page works the same without it.
  }
}

const render = safely(() => {
  Charts.destroyAll();
  lazy.disconnect();
  resizer.disconnect();
  renderHeader();
  renderFilters();
  renderKpis();
  renderSections();
  syncUrl();
});

async function switchRun() {
  const entry = RUNS.find((r) => r.id === state.run);
  document.body.classList.add("loading"); // keep the old render, dimmed, until the new run is in
  try {
    DATA = await loadRun(entry);
    LOADED.set(entry.id, DATA);
    for (const id of state.compare) if (!LOADED.has(id)) LOADED.set(id, await loadRun(RUNS.find((r) => r.id === id)));
    await Raw.loadIndex(entry.id); // optional: only runs read from the raw crawl data have it
    await Junk.load(); // optional, one file for every run that has a page-text sample
  } catch (err) {
    showError(err.message);
    return;
  } finally {
    document.body.classList.remove("loading");
  }
  try {
    if (closeDrawer) closeDrawer(false);
    DOMAINS = buildDomainIndex(DATA);
  } catch (err) {
    reportError(err);
  }
  LATEST = latestCompleteCycle(DATA);
  if (!DATA.cycles.includes(state.cycle) || state.cycle > LATEST) state.cycle = LATEST;
  render();
}

// A running crawl logs a few wall-clock keys for its newest cycles before the rest (crawl 239994 had 15 of ~290 keys
// for cycles 73-88), so the page opens on the last cycle with at least half of the run's usual number of metrics.
function latestCompleteCycle(data) {
  const counts = data.cycles.map((_, i) => Object.values(data.metrics).filter((v) => v[i] != null).length);
  const full = Math.max(...counts);
  const own = data.extraLatest || 0; // newest cycle the extra file (our read of the crawl) has complete
  for (let i = counts.length - 1; i >= 0; i--) if (counts[i] >= full / 2) return Math.max(data.cycles[i], own);
  return data.cycles.at(-1);
}

function initTheme() {
  const root = document.documentElement;
  const button = document.getElementById("theme");
  const current = () => root.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const label = () => (button.textContent = current() === "dark" ? "Light mode" : "Dark mode");
  try {
    const saved = localStorage.getItem("theme");
    if (saved === "light" || saved === "dark") root.dataset.theme = saved;
  } catch {
    // Storage can be blocked (private windows, pages opened from disk); fall back to the system theme.
  }
  label();
  // Plotly takes its colors from the CSS variables when a chart is drawn, so a theme change redraws the page.
  button.addEventListener("click", () => {
    root.dataset.theme = current() === "dark" ? "light" : "dark";
    try {
      localStorage.setItem("theme", root.dataset.theme);
    } catch {
      // Not remembered across visits, but the switch still applies.
    }
    label();
    if (DATA) render();
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    label();
    if (!root.dataset.theme && DATA) render();
  });
}

function main() {
  initTheme();
  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--filter-height", document.querySelector(".filters").offsetHeight + "px");
  }).observe(document.querySelector(".filters"));
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest(".figure-finder")) document.getElementById("figure-results").hidden = true;
    if (!e.target.closest(".run-details")) document.querySelector(".run-details").open = false;
    if (!e.target.closest(".compare")) document.querySelector(".compare").open = false;
  });
  document.addEventListener("keydown", (e) => {
    const details = document.querySelector(".run-details");
    if (e.key === "Escape" && details.open) {
      details.open = false;
      details.querySelector("summary").focus();
    }
  });
  window.addEventListener("error", (e) => {
    // Two reports are noise. The ResizeObserver notice is harmless: the resize lands a frame later. A bare "Script
    // error." has no details to show and usually comes from a browser extension; the dashboard reports its own errors.
    if (/ResizeObserver loop/.test(e.message || "") || (e.message === "Script error." && !e.filename)) {
      console.warn("Ignored:", e.message);
      return;
    }
    showError(`Something broke while drawing the page: ${e.message}`);
  });
  if (!window.Plotly) {
    showError("Couldn't load the chart library (Plotly) from cdn.jsdelivr.net, so the charts are blank. The headline numbers, domain lists and Table buttons still work; check the internet connection and reload.");
  }
  if (!RUNS.length) {
    showError('No exported runs yet. Run "python export.py" in the project folder, then reload.');
    return;
  }
  const p = new URLSearchParams(location.search);
  state.run = RUNS.some((r) => r.id === p.get("run")) ? p.get("run") : RUNS[0].id;
  state.view = p.get("view") === "cum" ? "cum" : "per";
  state.cycle = parseInt(p.get("cycle"), 10);
  const wanted = p.get("tab") || location.hash.slice(1); // links from before the tabs pointed at #<section>
  if (TABS.some((t) => t.id === wanted)) state.tab = wanted;
  state.compare = (p.get("compare") || "").split(",").filter((id) => id && id !== state.run && RUNS.some((r) => r.id === id));

  // Arrow keys, Home and End move between tabs, as in any tab list.
  document.getElementById("tabs").addEventListener("keydown", (e) => {
    const i = TABS.findIndex((t) => t.id === state.tab);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key];
    if (to == null || !TABS[to]) return;
    e.preventDefault();
    selectTab(TABS[to].id, true);
  });

  document.getElementById("f-run").addEventListener("change", (e) => {
    state.run = e.target.value;
    switchRun();
  });
  document.getElementById("f-cycle").addEventListener("change", (e) => {
    if (closeDrawer) closeDrawer(false);
    state.cycle = +e.target.value;
    render();
  });
  for (const b of document.querySelectorAll("[data-view]")) {
    b.addEventListener("click", () => {
      state.view = b.dataset.view;
      render();
    });
  }
  document.getElementById("figure-search").addEventListener("input", renderFigureSearch);
  document.getElementById("figure-search").addEventListener("focus", renderFigureSearch);
  document.querySelector(".figure-finder").addEventListener("focusout", (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) document.getElementById("figure-results").hidden = true;
  });
  document.getElementById("figure-search").addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.currentTarget.value = "";
      renderFigureSearch();
    }
    if (e.key === "ArrowDown") {
      const first = document.querySelector(".figure-result");
      if (first) { e.preventDefault(); first.focus(); }
    }
  });
  document.getElementById("f-section").addEventListener("change", (e) => selectTab(e.target.value));
  switchRun();
}

main();
