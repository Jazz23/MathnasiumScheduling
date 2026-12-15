# Cost, Token, and Time Efficiency Techniques for AI Coding Agents (as of December 2026)

Research date: 2026-12-15. Evidence-strength labels used throughout:
- **[MEASURED-IND]**: measured by an independent party (academic paper, third-party benchmark)
- **[MEASURED-VENDOR]**: measured by the vendor on its own product/benchmarks
- **[CLAIMED]**: stated without a published measurement, or an illustrative example
- **[DOC]**: product behavior documented by the vendor (mechanism fact, not a savings measurement)
- **[SECONDARY]**: taken from a search-result summary or press coverage of a source I could not open; treat with caution

Pricing and model names change fast; every price below has its date and source.

## Model selection and routing (small vs. frontier, planner/executor, cheaper subagents, reasoning effort)

### Takeaway
The vendor guidance from late 2026 is to tune **effort on one strong model first** and switch models second. Anthropic's measurements show that a frontier model at lower effort often matches or beats a cheaper model, or a multi-model cascade, on cost per *solved* task. Cheaper models pay off for bounded, checkable, high-volume subtasks: subagents, search and reading work, or workers under an orchestrator when the work splits into many independent pieces. On subscription plans, model choice changes rate-limit burn by roughly 10-20x. Codex Plus allows 18-150 messages per 5 hours on its top model and 350-3,000 on its small model.

### Cited Findings
**Prices (date-stamped)**
- Anthropic API list prices, per million tokens input/output, from Anthropic's model table cached 2026-11-03: Claude Opus 5.5 $4/$20 (cache read $0.20); Sonnet 5.5 $2/$10 (cache read $0.10); Haiku 5.5 $0.10/$0.50 (up to 100K-token prompts); Fable 5.2 $8/$40; Opus 4.8 $5/$25; Haiku 4.5 $1/$5. Fast mode on Opus 5.5 costs $8/$40, which is 2x standard. **[DOC]** — [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing) (figures taken from Anthropic's bundled claude-api reference, cached 2026-11-03, not from a live fetch of the page)
- OpenAI Codex credit rates per 1M tokens (input / cached input / output) at Standard speed, Dec 2026: GPT-6.3 Astra 200/10/1,000; GPT-6.2 Sol 50/2.5/250; GPT-6.1 Terra 25/1.25/125; GPT-6 Luna 2.5/0.25/12.5. "A typical Codex task with GPT-6.2 Sol uses about 2–15 credits." **[DOC]** — [OpenAI Codex pricing](https://learn.chatgpt.com/docs/pricing)
- Codex Plus/Business local messages per 5-hour window (estimates): GPT-6.3 Astra 18–150; GPT-6.2 Sol 17–180; GPT-6.1 Terra 35–285; GPT-6 Luna 350–3,000. "Cloud tasks use more of your allowance than local messages." GPT-6.2 Astra/Sol overages paid with credits cost 3x the Standard rate through 2027-02-28, then 6x. **[DOC]** — [OpenAI Codex pricing](https://learn.chatgpt.com/docs/pricing)
- Cursor (docs, late 2026): Auto has three modes, Cost (the default and the only one on individual plans), Balance, and Intelligence. Cost mode bills at fixed rates of $1.25/1M input, $6.00/1M output, and $0.25/1M cache read from the included pool, whichever model serves the request. Balance and Intelligence bill at the served model's API rates, plus a $0.25/1M "Cursor Token Rate" on third-party models. Auto does not guarantee which model serves a request. **[DOC/SECONDARY]**, from search summaries of the docs — [Cursor Models & Pricing](https://cursor.com/docs/models-and-pricing); [Cursor forum, Aug 2026](https://forum.cursor.com/t/cursor-auto-mode-in-2026-aug/167118)

**Vendor guidance on routing**
- Claude Code docs: "Start with Opus for most coding and other complex, multi-step work, and switch to Sonnet... for lighter, well-scoped tasks." For simple subagent tasks, set `model: haiku`. A `/model` switch to Opus also applies to subagents that inherit the session model. **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- Claude Code agent teams: "Use Sonnet for teammates." Agent teams use "approximately 7x more tokens than standard sessions when teammates run in plan mode." **[DOC/CLAIMED]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- `opusplan` uses Opus during plan mode and Sonnet during execution. Each plan-mode toggle is therefore a model switch and starts a fresh (uncached) prompt cache. **[DOC]** — [Claude Code: prompt caching](https://code.claude.com/docs/en/prompt-caching)
- Anthropic's cost guide (late 2026) puts model choice *last*, after effort tuning. In Anthropic's runs on one coding subset, "a model with twice the token prices of the tier below it, run at `low` effort, matched that lower model at its default effort for about 7% more per solved task." **[MEASURED-VENDOR]** — [Anthropic: Optimizing for cost and intelligence](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence.md) (via Anthropic's claude-api cost-optimization reference)
- Anthropic on newer vs. older models: "on a coding benchmark Claude Fable 5.2 at its default effort cost more per solved task than Claude Fable 5.1." Per Anthropic, upgrading is often but not always cheaper, so measure it. **[MEASURED-VENDOR]** — same source
- Anthropic on the **advisor** pattern (a cheap executor that consults a frontier model): "on Anthropic's coding benchmark the flagship pairing landed about on the executor model's own effort curve - the advisor bought roughly what more effort did." The consult rate is fragile: at lower effort a pairing can stop consulting and score below the executor alone. **[MEASURED-VENDOR]** — same source
- Anthropic on the **orchestrator/worker** pattern: "On work larger than any context window it cost about half as much as the frontier model solo, for a lower score." On single dependent chains of work, "in every such case measured, the coordinator's model alone at lower effort came out ahead." **[MEASURED-VENDOR]** — same source
- Anthropic: "Price the tail, not the median... on one 20-problem research run, two problems carried 43% of the spend." **[MEASURED-VENDOR]** — same source

**Reasoning effort / thinking budget**
- Effort defaults as of late 2026: `medium` on Claude Opus 5.5 and Haiku 5.5, `high` on the other current models. Anthropic calls `xhigh` "the best setting for most coding and agentic use cases" on Fable 5 / Opus 4.7/4.8 / Sonnet 5, and it is the Claude Code default on those models. Thinking can no longer be disabled on Opus 5.5, Sonnet 5.5, Haiku 5.5, or Fable, so effort is the main control. **[DOC]** — [Anthropic effort docs](https://platform.claude.com/docs/en/build-with-claude/effort.md); [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- Claude Code: "Thinking tokens are billed as output tokens, and the default budget can be tens of thousands of tokens per request." Lower effort with `/effort` for simpler tasks. `MAX_THINKING_TOKENS` applies only to models with fixed thinking budgets. **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- Measured effort curves (Anthropic): on long-horizon coding, "each step down gave up a few points of pass rate (single digits in the published runs) for a substantially lower cost per task, and the highest settings bought little for a large multiple of the cost." On research and knowledge work, "`low` gave up a few points for a third to a half off cost per task, `medium` matched `high`'s accuracy." **[MEASURED-VENDOR]** — [Anthropic: Optimizing for cost and intelligence](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence.md)
- **Run cheap first, then re-run only the failures at higher effort:** "in Anthropic's coding runs this held the pass rate of running everything at the higher setting, or slightly beat it, for a little over half the cost, counting the failed cheap attempts." This requires a failure signal such as tests. **[MEASURED-VENDOR]** — same source
- Thinking defaults inside a harness can move costs sharply. Claude Opus 5 on an older Claude Code release (extended thinking off by default) solved 34/45 hard SWE-bench Verified tasks at $0.73 per trial. A newer release solved 35–36/45 at about $1.65 per trial. **[MEASURED-IND]** — [VentureBeat, 2026-10-23, Shandong Univ. study](https://venturebeat.com/orchestration/a-coding-agents-harness-can-triple-its-cost-without-making-it-more-accurate-study-finds) (arXiv 2610.04433, per the article)
- The same study found that turning thinking off for Qwen3.6 dropped mini-SWE-agent's pass rate by 11 points. The researchers recommend tuning thinking "per model-harness pair, not per model." **[MEASURED-IND]** — same source
- Changing effort mid-session invalidates the prompt cache on most models. On Fable 5.1+, Opus 5.5, Sonnet 5.5, and Haiku 5.5 via API key or Claude subscription, the cache now survives an effort change, but not on Bedrock, Vertex, or gateways. **[DOC]** — [Claude Code: prompt caching](https://code.claude.com/docs/en/prompt-caching)

**Rate-limit fallbacks by model**
- Claude subscriptions: the session and weekly limits are "shared across all models, so the developer can't restore access by switching models." After a model-specific message ("You've hit your Opus limit"), "switching to a model outside that family with `/model` does keep the developer working." **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)

### Inferences
- The best-supported routing rule for late 2026: (1) pick one strong model, (2) sweep effort down until quality drops, (3) delegate only bounded, verifiable subtasks (search, log reading, test running) to cheaper subagents. Planner/executor splits like `opusplan` lose cache on every toggle. They pay off only when the plan phase is short and the execution phase is long.
- Model-family rate limits are separate pools on Claude subscriptions. Mixing families (for example, an Opus main session with Sonnet or Haiku subagents) stretches model-specific limits but not the shared session or weekly allowance.
- On Codex, choosing a small model (Luna/Terra) for routine edits is by far the largest lever on the subscription allowance, at roughly 20x more messages.

### Gaps
- I found no independent (non-vendor) controlled study of `opusplan`-style planner/executor splits versus a single model on cost per resolved task.
- I could not fetch current Gemini CLI or GitHub Copilot model-multiplier docs, so their routing and premium-request economics are not covered.
- Artificial Analysis cost-per-task data for coding agents was not retrieved.

## Prompt caching (how agents use it, what breaks it, measured savings)

### Takeaway
Caching is the largest single cost lever. Agents resend the whole conversation on every turn, and caching reprices the repeated prefix to about 10% of input price on Anthropic and about 5% on Codex credits. Healthy agent sessions see 90%+ cache hit rates; one independent study measured 96–99%. User actions that change the prefix force one full-price turn: switching model, changing effort on older models, toggling fast mode, adding or removing tools when tool search is off, compacting, upgrading the CLI, and idling past the TTL. In Claude Code, editing CLAUDE.md mid-session does **not** break the cache, but the edit also does not take effect until `/clear` or `/compact`.

### Cited Findings
- Mechanism: the cache matches the request *prefix* exactly, and "a change anywhere in the prefix recomputes everything after it. There is no per-file or per-segment caching." Claude Code orders requests as system prompt + tool definitions → project context (CLAUDE.md, memory) → conversation. **[DOC]** — [Claude Code: prompt caching](https://code.claude.com/docs/en/prompt-caching)
- Anthropic cache pricing: cache writes cost about 1.25x base input with the 5-minute TTL and 2x with the 1-hour TTL. Reads cost about 0.1x. Batch's 50% discount stacks with cache reads and writes. **[DOC]** — [Anthropic prompt caching docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching.md) (via Anthropic's claude-api reference)
- Codex credits price cached input at 1/20 of uncached input for every listed model (for example, GPT-6.2 Sol 50 vs. 2.5 credits per 1M). **[DOC]** — [OpenAI Codex pricing](https://learn.chatgpt.com/docs/pricing)
- Anthropic: caching is "the largest single lever on every model and benchmark Anthropic measured - it cut agent-loop cost several-fold at high hit rates." Without caching, a 40-turn task sends its first turn 40 times, so cost grows roughly with the square of turn count. **[MEASURED-VENDOR]** — [Anthropic: Optimizing for cost and intelligence](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence.md)
- Independent study: 96–99% of input tokens hit the provider cache across Claude Code, OpenCode, and mini-SWE-agent. "Cache repricing changed the bill size but not which harness was most expensive." **[MEASURED-IND]** — [VentureBeat, 2026-10-23](https://venturebeat.com/orchestration/a-coding-agents-harness-can-triple-its-cost-without-making-it-more-accurate-study-finds)
- Claude Code's example `/usage` output: "claude-sonnet-4-6: 1.2k input, 5.3k output, 940.0k cache read, 50.0k cache write ($0.55)", with a "91% of input tokens from cache" summary line. These are illustrative docs examples. **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- **Actions that invalidate the cache** in Claude Code: switching models; changing effort (except on Fable 5.1+/Opus 5.5/Sonnet 5.5/Haiku 5.5 via API or subscription); turning fast mode on or off, where the first enable re-bills the whole conversation as a cache write at fast-mode prices; connecting or removing an MCP server *when tools are loaded upfront*; enabling a plugin that provides MCP servers; denying an entire tool when tool search is off; compaction; accumulating many images (old ones are dropped in batches); upgrading Claude Code (the next session has an uncached first turn). Skills and commands that set a different `model` also force an uncached turn. **[DOC]** — [Claude Code: prompt caching](https://code.claude.com/docs/en/prompt-caching)
- **Actions that keep the cache**: editing repository files; editing CLAUDE.md mid-session, which is "held in memory" and reloads only on `/clear`, `/compact`, or restart; changing permission mode (except under opusplan); changing output style; invoking skills or commands; `/recap`; `/rewind`; spawning subagents, whose own caches are separate. With tool search on (the default), MCP servers connecting or disconnecting mid-session do not disturb the cache. **[DOC]** — same source
- TTL defaults: on a Claude subscription within plan limits, the main conversation gets a **1-hour** TTL. Past the plan limit (usage credits), on an API key, or on a cloud provider, it gets **5 minutes**. Subagents, compaction, and similar requests get 5 minutes. These can be overridden with `promptCacheTtl` / `CLAUDE_CODE_PROMPT_CACHE_TTL` (v2.1.242+). **[DOC]** — same source
- Anthropic: the 1-hour TTL "writes at 2x instead of 1.25x, so it pays only through the misses it prevents." Use it when gaps between turns regularly exceed 5 minutes, such as a human reviewing between turns. A `max_tokens: 0` keep-alive request can beat it for shorter pauses. **[DOC/MEASURED-VENDOR]** — [Anthropic: Optimizing for cost and intelligence](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence.md)
- `/compact` is cheap while the cache is warm because the summarization request reads the prefix from cache. It is most expensive when you resume an old session after the TTL expired. `/clear` "costs nothing." `/rewind` truncates back to an already-cached prefix, which is better than compacting when abandoning a path. **[DOC]** — [Claude Code: prompt caching](https://code.claude.com/docs/en/prompt-caching); [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- Cache scope: the cache is effectively per machine and directory. Parallel sessions in the same directory share a prefix. Sequential sessions share it only if the git-status snapshot matches. Gateways that strip `cache_control` markers cause "your entire conversation history [to bill] as uncached input on every turn." **[DOC]** — [Claude Code: prompt caching](https://code.claude.com/docs/en/prompt-caching)
- Diagnostics: `/usage` shows a "Prompt cache (main)" line with hit %, misses, likely cause of the last miss (v2.1.260+), and warm/cold state. Status-line scripts can read `cache_read_input_tokens` and `cache_creation_input_tokens`. **[DOC]** — same source
- Anthropic: "Context editing [clearing old tool results] is a context-window tool, not a savings lever... in the run measured for the platform docs, context editing cost more than it saved" because each clear rewrites the cached prefix. **[MEASURED-VENDOR]** — [Anthropic: Optimizing for cost and intelligence](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence.md)

### Inferences
- User habits that save the most: pick model and effort at session start, don't toggle fast mode or opusplan mid-task, batch MCP and plugin changes between sessions, and come back within the TTL. If you will idle more than 5 minutes on an API key, set a 1-hour TTL.
- The common belief that "editing CLAUDE.md mid-session breaks the cache" is **wrong for Claude Code** per its docs. The real cost is that the edit silently doesn't apply until `/clear` or `/compact`. I could not verify the equivalent behavior for Codex (AGENTS.md) or Cursor rules.

### Gaps
- I found no vendor doc listing Codex CLI or Cursor cache-invalidating actions as detailed as Claude Code's.
- I found no independent measurement of real-world cache hit rates across many users, beyond the single study above (96–99%).

## Context hygiene for cost (clear/compact, tool-output trimming, MCP limits, CLI vs MCP, code-execution/tool search, subagents)

### Takeaway
Input tokens, mostly re-sent context, dominate agent cost. The best-evidenced context levers are (1) deferring tool definitions through tool search (85% fewer tool-definition tokens, vendor-measured, with *higher* accuracy), (2) keeping intermediate data out of context through code execution or programmatic tool calling (37% fewer tokens measured by the vendor; the 98.7% figure is an illustrative claim), (3) clearing between unrelated tasks, and (4) pushing verbose output into subagents or filtering hooks. CLI tools are still more context-efficient than MCP servers.

### Cited Findings
- Agentic coding consumption is dominated by **input tokens rather than output tokens**. Similarly accurate models differ by up to 3x in consumption, and runs on the same task differ by about 2x. **[MEASURED-IND]** — [Bai et al., "How Do AI Agents Spend Your Money?", arXiv 2604.22750 (v4, Dec 2026)](https://arxiv.org/abs/2604.22750)
- Search summaries of an earlier version of that paper (v2, OpenHands on SWE-bench Verified, eight frontier LLMs) reported that agentic coding uses "about 1000x more tokens than code reasoning or code chat" and that accuracy peaks at intermediate cost. I could not confirm these figures in the current abstract. **[SECONDARY]** — [arXiv 2604.22750v2](https://arxiv.org/pdf/2604.22750v2); [Stanford DEL summary](https://digitaleconomy.stanford.edu/publication/how-do-ai-agents-spend-your-money-analyzing-and-predicting-token-consumption-in-agentic-coding-tasks/)
- "Tokenomics" (Jan 2026; ChatDev multi-agent pipeline with a GPT-5 reasoning model, 30 tasks): input tokens average about 53.9% of usage, and most cost falls on refinement and verification rather than initial code generation. **[SECONDARY]** — [arXiv 2601.14470](https://arxiv.org/abs/2601.14470)
- **Tool Search Tool** (Anthropic, 2025-11-24): 58 tools across 5 MCP servers consumed about 55K tokens before the conversation started, and Anthropic has seen tool definitions reach 134K tokens. The traditional approach used about 77K tokens; tool search used about 8.7K, an "85%" reduction. MCP-eval accuracy rose from 49% to 74% on Opus 4 and from 79.5% to 88.1% on Opus 4.5. **[MEASURED-VENDOR]** — [Anthropic: Advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use)
- **Programmatic Tool Calling** (same post): average tokens on complex research tasks fell from 43,588 to 27,297 (37%). In one example, 200 KB of raw expense data was reduced to about 1 KB in context. Accuracy rose on internal knowledge retrieval (25.6→28.5%) and GIA (46.5→51.2%). Tool Use Examples raised accuracy on complex parameters from 72% to 90%. **[MEASURED-VENDOR]** — [Anthropic: Advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use)
- Anthropic's later cost guide: programmatic tool calling gave "24% fewer input tokens on agentic search benchmarks, with a higher score." Tool search "pays once schemas run past roughly 10K tokens"; below that, the search step is overhead. **[MEASURED-VENDOR]** — [Anthropic: Optimizing for cost and intelligence](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence.md)
- **Code execution with MCP** (Anthropic, Nov 2025): presenting MCP servers as code APIs reduced an example workflow "from 150,000 tokens to 2,000 tokens—a 98.7% reduction." This is an illustrative example, not a benchmark. **[CLAIMED]** — [Anthropic: Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp); quoted in [Miessler](https://danielmiessler.com/blog/thoughts-on-anthropics-code-execution-article)
- An independent test of code execution versus direct MCP tool calls (GPT-4.1 with Bright Data's MCP server) measured 78.5% fewer input tokens (165K vs. 771K). **[MEASURED-IND, single practitioner test]** — [AIMultiple](https://aimultiple.com/code-execution-with-mcp)
- Claude Code (late 2026): MCP tool definitions are **deferred by default**, so only tool names and server instructions enter context until a tool is used. "Prefer CLI tools when available: Tools like `gh`, `aws`, `gcloud`, and `sentry-cli` are still more context-efficient than MCP servers because they don't add any per-tool listing." Disable unused servers with `/mcp`, and check usage with `/context`. **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- Codex's tips to make limits last: "Shorten AGENTS.md files, or nest them within your repository"; "Disable MCP servers you aren't using"; "Provide only relevant files"; check `/status`. **[DOC]** — [OpenAI Codex pricing](https://learn.chatgpt.com/docs/pricing)
- Claude Code: "Aim to keep CLAUDE.md under 200 lines." Move workflow-specific instructions into **skills**, which load on demand. The `/usage` breakdown flags rows such as "Trim ~/code/api/CLAUDE.md · 49k tokens per request." **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- **Hooks for output trimming**: a PreToolUse hook can rewrite test commands to `| tail -n 100`, or grep logs for ERROR. The docs claim this reduces context "from tens of thousands of tokens to hundreds." **[CLAIMED]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- **Code intelligence (LSP) plugins**: "A single 'go to definition' call replaces what might otherwise be a grep followed by reading multiple candidate files." **[CLAIMED]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- **Subagents**: delegate tests, doc fetching, and log processing "so the verbose output stays in the subagent's context while only a summary returns." The subagent's own tokens still count against usage, so give it a smaller model. Each subagent starts its own cache with a 5-minute TTL by default. Forks reuse the parent's cache. **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs); [Claude Code: prompt caching](https://code.claude.com/docs/en/prompt-caching)
- **Clear vs. compact**: use `/clear` between unrelated tasks, because "stale context wastes tokens on every subsequent message." `/compact <focus>` keeps chosen details. Unexpectedly high API spend "usually traces back to long sessions that were never cleared or to Opus left as the default model." **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- Server-side compaction "on the long run measured for the platform docs... took roughly a third off the bill, and on the short run it saved nothing." **[MEASURED-VENDOR]** — [Anthropic: Optimizing for cost and intelligence](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence.md)
- Removing Claude Code's file-editing tools, which shrinks the turn-one tool schema, "left Opus 5's success rate within the control range." **[MEASURED-IND]** — [VentureBeat, 2026-10-23](https://venturebeat.com/orchestration/a-coding-agents-harness-can-triple-its-cost-without-making-it-more-accurate-study-finds)
- Specific prompts beat vague ones: "Vague requests like 'improve this codebase' trigger broad scanning." Plan mode and early Escape or `/rewind` avoid expensive rework. **[DOC/CLAIMED]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)

### Inferences
- In practice, order the context levers this way: (1) `/clear` between tasks, (2) trim always-loaded instruction files and move rarely used guidance into skills, (3) keep MCP servers minimal and prefer CLIs, (4) filter verbose tool output with hooks or subagents, (5) compact at natural breaks rather than mid-task.
- The headline 98.7% code-execution figure is an illustrative best case. Independent replication shows about 78%, and Anthropic's own benchmarked numbers for related techniques are 24–37% (programmatic tool calling) and 85% of *tool-definition* tokens (tool search).

### Gaps
- I found no independent measurement of savings from Claude Code skills vs. CLAUDE.md, LSP plugins, or output-filtering hooks. These are vendor claims only.
- I found no controlled study isolating subagent delegation's net cost effect: the main context saves tokens, but the subagent adds requests and its own cache writes.

## Agent harness efficiency (harness/tool design, Terminal-Bench/SWE-bench comparisons, mini-SWE-agent, Aider repo map and edit formats)

### Takeaway
2026 independent studies agree: **with the same model, harness choice changes cost per task 3–5x while moving accuracy only a few points.** Most of the extra cost comes from large fixed turn-one context (system prompt and tool schemas) multiplied by step count. Minimal harnesses such as mini-SWE-agent (about 100 lines, a single bash tool) match heavyweight harnesses on accuracy at lower or similar cost. On Terminal-Bench, harness engineering can still move *scores* by more than 10 points.

### Cited Findings
- **Shandong University study** (reported 2026-10-23; arXiv 2610.04433 per the article). Harnesses: Claude Code, OpenCode, mini-SWE-agent. Models: Qwen3.6-35B-A3B, Qwen3.8-27B, DeepSeek-V4-Flash, GLM-5.3-Flash, HY4-Preview, with Claude Opus 5 as anchor. Benchmark: SWE-bench Verified (492 tasks). Findings:
  - "cost per task differs by up to 3x across harnesses" with the same model, tasks, and price list.
  - Turn-one fixed context: **16,581 tokens for Claude Code, 7,025 for OpenCode, 829 for mini-SWE-agent.**
  - Claude Code and mini-SWE-agent scored within 2 points of each other on 447 tasks. OpenCode trailed by up to 9 points, about half of that from runs truncated at a 32K output cap.
  - "A vendor's own harness on its own model buys no score advantage."
  - The cost ranking depends on the model. On DeepSeek-V4-Flash, mini-SWE-agent cost about 15.2¢ per trial over 141 calls versus about 14.6¢ over 104 calls for Claude Code. On GLM-5.3-Flash, Claude Code cost about 2x mini-SWE-agent and more than 3x OpenCode.
  - Recommended comparison metrics: "the first call, the growth per step, and the step count."
  **[MEASURED-IND, via press coverage]** — [VentureBeat](https://venturebeat.com/orchestration/a-coding-agents-harness-can-triple-its-cost-without-making-it-more-accurate-study-finds)
- **HarnessTax** (UC Berkeley Sky Computing Lab + Arena): seven models across Claude Code, Codex CLI, and Pi. Harness choice shifted pass rates by a few points while multiplying inference cost up to 5x. Claude Code's initial context averaged more than 10x Pi's. **[MEASURED-IND, via press coverage; primary page could not be read]** — [VentureBeat](https://venturebeat.com/orchestration/a-coding-agents-harness-can-triple-its-cost-without-making-it-more-accurate-study-finds); [Arena blog](https://arena.ai/blog/coding-agents-harness-tax/)
- **22-configuration benchmark**: five open-weight models (GLM-5.3, GLM-5.3 Flash, DeepSeek V4.1 Flash, Muse Spark Open, Kimi-K3) served via Baseten. The same model cost up to 5x more depending on harness, but the model explained 92.8% of cost differences. Step count was the only factor significantly correlated with cost per successful task (r = 0.51). **[SECONDARY]** — [The New Stack](https://thenewstack.io/coding-agent-harness-costs/) (page returned 403; figures from search summary)
- Bai et al.: "The harness can change consumption several-fold and can reorder models." Agents that explore the repo before predicting their own usage are the best pre-execution predictors. Budget alerts based on those predictions avoid about 31% of execution cost. **[MEASURED-IND]** — [arXiv 2604.22750](https://arxiv.org/abs/2604.22750)
- **Terminal-Bench 2.0**: GPT-5.3-Codex scores 64.7% with Terminus 2 but 78.4% with SageAgent, a 13.7-point harness effect. The authors say most gaps exceed the reported standard errors. **[MEASURED-IND]** — [Survey on agent harness design, arXiv 2606.20683](https://arxiv.org/pdf/2606.20683)
- Vals.ai's archived Terminal-Bench 2 results report cost per test: GPT 5.5 + Terminus 2 scored 73.20% at $0.76 per test, 241.81K tokens, 7m43s. Claude Opus 4.8 + Terminus 2 scored 70.04% at $0.88. Vals no longer runs the benchmark because "performance on this benchmark has saturated." **[MEASURED-IND]** — [Vals.ai Terminal-Bench 2](https://www.vals.ai/benchmarks/terminal-bench-2)
- An audit of Terminal-Bench found task defects in 28 of 89 tasks (31%) and produced TB 2.1. Agent rankings stayed stable (Spearman ρ = 0.958). **[MEASURED-IND]** — [ICML 2026: Benchmarks as Software](https://icml.cc/virtual/2026/82793)
- The **SWE-bench Bash Only** leaderboard runs every model through mini-SWE-agent ("No tools, no special scaffold structure; just a simple ReAct agent loop") on the 500 Verified instances, so model costs are compared under one harness. **[DOC]** — [SWE-bench Bash Only](https://www.swebench.com/bash-only.html)
- On SWE-bench Lite, a 2026 paper found mini-SWE-agent statistically indistinguishable in accuracy from the SPELL harness, at 15.2% lower total cost. **[SECONDARY]** — [arXiv 2605.06898](https://arxiv.org/pdf/2605.06898)
- **Aider edit formats** (older, 2024–2025): the "whole" format returns full files; "diff" uses search/replace blocks and returns only the changed parts, which is "more efficient." Aider picks the best format per model. **[DOC]** — [Aider edit formats](https://aider.chat/docs/more/edit-formats.html)
- Aider polyglot leaderboard costs per full 225-problem run (**2025 data; the board was last updated 2025-11-20 and is stale for 2026 models**): o3 (diff) $13.75 at 76.9%; DeepSeek-V3.2-Exp (Reasoner) $1.30 at 74.2%; claude-opus-4-20250514 (32K thinking) $65.75 at 72.0%. A mirror lists gpt-5 (medium) at 88.4% for about $17.69. Mirrors disagree on some rows. **[MEASURED-IND, older]** — [Aider leaderboards](https://aider.chat/docs/leaderboards); [steel.dev mirror](https://leaderboard.steel.dev/leaderboards/aider/); [developersdigest](https://www.developersdigest.tech/benchmarks/aider-polyglot)

### Inferences
- For heavy or automated usage, a lean harness (or a lean configuration of a rich one, with fewer tools, a shorter system prompt, and fewer MCP servers) is a 2–5x cost lever with little measured accuracy loss. The cost driver is fixed context × steps, so reducing turn-one context and step count matters more than per-token price.
- Single-run benchmark gaps of 2–3 points are within noise; about 13% of the hardest tasks flip pass/fail between identical reruns. Harness or model comparisons need multiple runs.
- The Aider leaderboard shows a 50x cost spread ($1.30–$65.75) among models within about 5 points of each other. The data is 2025, but the pattern matches the 2026 harness studies.

### Gaps
- I could not open the primary Shandong paper (arXiv 2610.04433), the HarnessTax post, or The New Stack article; their figures come from press coverage or search summaries.
- I did not retrieve per-instance costs from the SWE-bench Bash Only leaderboard or Artificial Analysis coding-agent cost indices.
- I found no measured token savings for Aider's repo map in 2025–2026 sources.

## Usage limits and plans (staying within subscription limits; tracking token spend)

### Takeaway
Subscription plans meter usage in rolling 5-hour plus weekly windows (Claude, Codex). The most effective in-plan levers are model choice, clearing context, and avoiding idle background turns. Long-lived sessions burn quota even when idle, through scheduled tasks, check-ins, and post-TTL cache misses. Tracking options range from built-in `/usage` and `/status` to local log analyzers (ccusage), OpenTelemetry export, vendor analytics APIs, and LLM gateways.

### Cited Findings
- Benchmarks for Claude Code spend (enterprise deployments): "average cost is around $13 per developer per active day and $150-250 per developer per month, with costs remaining below $30 per active day for 90% of users." **[MEASURED-VENDOR]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- Claude Team/Enterprise seats draw on an allowance that "resets on a rolling five-hour window and a weekly window," shared with Claude chat and Cowork. Anthropic says to budget more for a coding seat than a chat seat: "one debugging session can consume more than a day of chat." **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- **Why usage climbs in long sessions** (Claude Code docs):
  - full-context re-reads on every tool call
  - cache misses after the TTL
  - session-scoped scheduled tasks or `/loop` firing while idle
  - background-command check-ins
  - cross-session messages
  - goal check-ins (capped at 3 idle check-ins since v2.1.246)
  - subagents, workflows, and teammates
  - compaction itself
  
  Session recap, idle compaction, and prompt suggestions also spend tokens in the background, and each can be turned off. **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- `/usage` on subscription plans shows attribution by skill, subagent, plugin, and MCP server, plus recommendation rows covering ≥10% of usage (for example, "Switch from max to high effort · /effort high", "Compact before you step away"). Pressing `f` auto-applies some fixes (v2.1.305+). **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- When a Claude subscription limit hits, Claude Code v2.1.234+ can wait and continue the interrupted task automatically after the reset (`autoContinueAtUsageLimit`). Usage credits extend past plan limits, with spend caps. **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- Codex: Plus is $20/month; Pro starts at $100/month in tiers of $100, $200, and $500, with "no five-hour limit... currently listed"; Business is $20–25/user/month. Credits extend usage. The page lists GPT-6 Luna at 350–3,000 local messages per 5 hours vs. 18–150 for GPT-6.3 Astra. "Cloud tasks use more of your allowance than local messages." Check `/status` or the usage dashboard. **[DOC]** — [OpenAI Codex pricing](https://learn.chatgpt.com/docs/pricing)
- Team API rate-limit sizing (Claude Console) recommends TPM per user by org size: 200K–300K TPM for 1–5 users, falling to 10K–15K for 500+ users, because concurrency drops as teams grow. **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- **Tracking options** (Claude Code): `/usage` (session cost, cache line, plan breakdown); status line `cost` and `prompt_cache` fields; `/insights` HTML report; OpenTelemetry export, which the docs call "the only option that streams per-user token and cost metrics into your own observability stack in near real time"; Console dashboard and Claude Code Analytics API; Enterprise Analytics API; Team/Enterprise spend-report CSV; LiteLLM or other gateways for Bedrock, Vertex, or Foundry; the `modelPricing` managed setting so reported costs match contracted rates. `--max-budget-usd` caps headless runs. **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs)
- **ccusage** analyzes Claude Code usage from local JSONL logs (daily and monthly reports, `blocks --live` monitoring). A companion `@ccusage/codex` covers Codex. Community alternatives include tokenusage (Rust, with an author-claimed 131x speedup), tokscale, and coding-agent-usage (Claude Code, Gemini CLI, Codex CLI, with OTel export). **[DOC/CLAIMED, community tools]** — [ccusage fork](https://github.com/humanwritten/ccusage); [tokenusage](https://docs.rs/crate/tokenusage/1.5.1); [tokscale](https://github.com/junhoyeo/tokscale); [coding-agent-usage](https://socket.dev/npm/package/coding-agent-usage); [freeCodeCamp: Claude Code OTel](https://freecodecamp.org/news/claude-code-observability-with-opentelemetry)

### Inferences
- Practical habits for staying within limits: (1) default to the cheapest model or effort that works and escalate per task; (2) `/clear` or end sessions rather than leaving them open with loops or background commands; (3) return within the cache TTL or deliberately `/clear`; (4) watch `/usage` attribution for runaway MCP servers, subagents, or loops; (5) prefer local over cloud tasks on Codex when quota-bound.
- For teams, OpenTelemetry or a gateway is the only provider-agnostic way to get per-user cost. ccusage-style tools are single-machine views.

### Gaps
- I found no current GitHub Copilot premium-request multiplier table or Gemini CLI quota docs (late 2026).
- The ccusage canonical repo URL was not confirmed; search returned forks only.

## Batch and background work (headless, cloud agents, batch APIs, scheduling)

### Takeaway
Batch APIs give a 50% discount that stacks with caching, but they are single-shot: no interactive tool loops. Background, cloud, and scheduled agent work saves *human* time but does not save tokens, and on subscriptions it often costs more allowance (Codex cloud tasks count more than local ones; idle scheduled loops resend full context each time).

### Cited Findings
- Anthropic Batch: "50% off every token in the request, including cache reads and writes - the discounts stack." Results arrive within 24 hours, and "that window is an expiry, not an SLA." Batch requests are single-shot, with no mid-batch tool loop. Flattening a tool loop into one pre-fetched request ran at "roughly half the interactive config's cost" in Anthropic's cookbook, but "held its pass rate less firmly." Batch is not available for Managed Agents sessions. **[DOC/MEASURED-VENDOR]** — [Anthropic batch processing](https://platform.claude.com/docs/en/build-with-claude/batch-processing.md); [Anthropic: Optimizing for cost and intelligence](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence.md)
- Fast mode is the opposite trade: up to 2.5x output speed at 2x price on Opus 5.5 ($8/$40). It is not available with Batch, and toggling it splits the cache. **[DOC]** — [Anthropic fast mode](https://platform.claude.com/docs/en/build-with-claude/fast-mode.md)
- Codex: cloud tasks consume more allowance than local messages. Code Review run through GitHub counts separately; reviews run elsewhere count toward general limits. **[DOC]** — [OpenAI Codex pricing](https://learn.chatgpt.com/docs/pricing)
- Claude Code: scheduled tasks and `/loop` fire "even while the session is idle, sending your full context each time." `/usage` lists the heaviest loops with per-run tokens (v2.1.242+). On a subscription, subagents and workflows get a 5-minute cache TTL by default, versus 1 hour for the main conversation. **[DOC]** — [Claude Code: Manage costs](https://code.claude.com/docs/en/costs); [Claude Code: prompt caching](https://code.claude.com/docs/en/prompt-caching)
- Claude Code workflow fan-outs hold all but the first same-prefix agent for up to 5 seconds so they can read the first agent's cached prefix. **[DOC]** — [Claude Code: prompt caching](https://code.claude.com/docs/en/prompt-caching)
- Telling the model that time matters, and showing it elapsed time, made published runs "finish sooner and cost less per task for a small score cost." **[MEASURED-VENDOR]** — [Anthropic: Optimizing for cost and intelligence](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence.md)

### Inferences
- Batch fits non-interactive LLM steps around coding (bulk code review, classification, eval runs, doc generation), not the agent loop itself.
- For scheduled or headless agents, start each run fresh (a new session, a short prompt, a cheap model) rather than pinging a long-lived session. A fresh run avoids resending a large accumulated context on every firing.

### Gaps
- I did not retrieve OpenAI Batch API or Flex processing discounts for 2026 models, or Gemini batch pricing.
- I found no measurement comparing cloud-agent and local-agent token use for the same task.

## Studies of tokens per task and cost per resolved issue across tools and models

### Takeaway
Credible 2026 measurements show: (1) agent runs vary about 2x in tokens on the same task; (2) similarly accurate models differ up to 3x; (3) harnesses differ 3–5x with the same model; (4) model choice explains most cost variance (about 93% in one study); (5) more spending does not reliably buy accuracy. Cost per task on hard benchmarks for frontier models in late 2026 is roughly $0.75–$1.65 per task (Terminal-Bench 2 and hard SWE-bench Verified subsets).

### Cited Findings
- Bai et al. (arXiv 2604.22750, v1 Apr 2026, v4 Dec 2026; authors include Brynjolfsson and Pentland; NeurIPS 2026). Up to 12 frontier LLMs, 2 harnesses, 4 environments, repeated runs: input tokens dominate cost; same-task runs vary about 2x; "Higher usage does not guarantee higher accuracy"; human-labeled difficulty only weakly predicts consumption; similarly accurate models differ up to 3x; budget alerts from pre-execution prediction avoid about 31% of execution cost. **[MEASURED-IND]** — [arXiv 2604.22750](https://arxiv.org/abs/2604.22750); [NeurIPS 2026 listing](https://neurips.cc/virtual/2026/170688)
- Earlier-version figures (v2): a "self-prediction correlations up to about 0.39" result, and frontier models "systematically underestimate their own token costs." **[SECONDARY]** — [arXiv 2604.22750v2](https://arxiv.org/pdf/2604.22750v2)
- Per-task costs on hard benchmarks:
  - Claude Opus 5 in Claude Code: $0.73 per trial (older release) to about $1.65 per trial (newer release), on the 45 hardest SWE-bench Verified tasks. **[MEASURED-IND]** — [VentureBeat](https://venturebeat.com/orchestration/a-coding-agents-harness-can-triple-its-cost-without-making-it-more-accurate-study-finds)
  - GPT 5.5 at $0.76 per test (73.2%) and Opus 4.8 at $0.88 per test (70.0%) on Terminal-Bench 2 with Terminus 2. **[MEASURED-IND]** — [Vals.ai](https://www.vals.ai/benchmarks/terminal-bench-2)
  - Cheap open-weight models in agent harnesses cost about 15¢ per trial (DeepSeek-V4-Flash). **[MEASURED-IND]** — [VentureBeat](https://venturebeat.com/orchestration/a-coding-agents-harness-can-triple-its-cost-without-making-it-more-accurate-study-finds)
- Model explains 92.8% of cost differences; step count correlates with cost per success at r = 0.51 (22 configurations, 5 open-weight models). **[SECONDARY]** — [The New Stack](https://thenewstack.io/coding-agent-harness-costs/)
- Anthropic's own claim, using `max_tokens` caps as an example of misleading per-attempt savings: "capped runs spent less per attempt and bought proportionally fewer solves, so cost per solved task didn't improve." Judge "cost per completed task, not per request." **[MEASURED-VENDOR]** — [Anthropic: Optimizing for cost and intelligence](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence.md)
- Princeton HAL's SWE-bench Verified Mini (50 tasks) reports total cost per configuration, for example $259.20 for SWE-Agent with o4-mini Low. **[MEASURED-IND]** — [HAL SWE-bench Verified Mini](https://hal.cs.princeton.edu/swebench_verified_mini)
- Aider polyglot (2025, stale): a 50x cost spread across models within about 5 points of accuracy (DeepSeek-V3.2-Exp $1.30 at 74.2% vs. Opus 4 with 32K thinking $65.75 at 72.0%). **[MEASURED-IND, older]** — [Aider leaderboards](https://aider.chat/docs/leaderboards)

### Inferences
- Measure **cost per resolved task** on your own workload, not per-token price. Per-token price, per-attempt cost, and benchmark score each mislead on their own.
- Tail tasks drive the bill (43% of spend on 2 of 20 problems in one Anthropic run). Cap or flag runaway runs, using predicted-budget alerts, `--max-budget-usd`, or task budgets, rather than lowering effort globally.

### Gaps
- I did not retrieve Artificial Analysis coding-agent cost indices or current SWE-bench leaderboard cost columns, so there is no standardized late-2026 cross-vendor "cost per resolved issue" table here.
- I found no credible public per-task token comparisons for Cursor, Copilot, or Gemini CLI under controlled conditions.
