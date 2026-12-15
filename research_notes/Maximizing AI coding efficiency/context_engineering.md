# Context Engineering for AI Coding Agents: What the Evidence Says (as of Dec 2026)

Evidence-strength tags used below:
- **[Peer-reviewed]**: accepted at a venue (ICML/EMNLP/COLM/TACL/NeurIPS workshop).
- **[arXiv]**: preprint with a stated method and data, not yet peer-reviewed.
- **[Vendor-measured]**: a company's own eval, method partly disclosed, no independent replication.
- **[Vendor guidance]**: documentation or advice without a published measurement.
- **[Practitioner/anecdote]**: blog posts, talks, social media, or "vibes".

Dates matter here. Items from before 2025 are marked **(older)**.

---

## 1. How does performance degrade as context grows, and does it carry over to coding agents?

### Takeaway
Every long-context study found accuracy falls as input length grows. This holds well inside advertised context windows, and even when retrieval is perfect or the extra tokens are whitespace. Coding-specific benchmarks show steep drops: on LongCodeBench, Claude 3.5 Sonnet fell from 29% to 3% between 32K and 256K tokens. 2026 work on coding agents shows the decay is real but uneven. It depends on the model and task, with no universal "cliff" token count. The practical response is to keep the working context small and focused, not to rely on large windows.

### Cited Findings
- **Chroma "Context Rot" (Hong, Troynikov, Huber; July 14, 2025)** tested 18 LLMs, including GPT-4.1, Claude 4, Gemini 2.5 and Qwen3. Performance became "increasingly unreliable as input length grows" even on simple tasks. [Vendor-measured; Chroma sells retrieval, but the method and code are public] — [Chroma](https://www.trychroma.com/research/context-rot)
  - Lower needle-question semantic similarity made accuracy decay faster as input grew. — [Chroma](https://www.trychroma.com/research/context-rot)
  - A single distractor reduced accuracy versus baseline, and four distractors reduced it further. Claude models abstained more when uncertain. GPT models gave the most confident wrong answers. — [Chroma](https://www.trychroma.com/research/context-rot)
  - Across all 18 models, shuffled (incoherent) haystacks scored *better* than coherent ones. — [Chroma](https://www.trychroma.com/research/context-rot)
  - LongMemEval: every model family did better with focused prompts (~300 tokens) than with full prompts (~113K tokens) that contained the same answer-relevant information. — [Chroma](https://www.trychroma.com/research/context-rot)
- **NoLiMa (Adobe; ICML 2025)** uses needle tasks that require a latent association rather than literal matching. At 32K tokens, 11 of 13 models scored only half their short-context performance. GPT-4o dropped from 99.3% to 69.7%. Effective length is defined as the longest context that keeps ≥85% of the base score. [Peer-reviewed] — [arXiv 2502.05167](https://arxiv.org/abs/2502.05167)
- **"Context Length Alone Hurts LLM Performance Despite Perfect Retrieval" (EMNLP Findings 2025)** tested 5 models on math, QA and coding. Performance fell 13.9%–85% as input length grew, even with perfect retrieval of the relevant information. The drop persisted when filler tokens were replaced by whitespace, and when they were masked so the model attended only to relevant tokens. Having the model recite the retrieved evidence before answering improved GPT-4o by up to 4% on RULER. [Peer-reviewed] — [arXiv 2510.05381](https://arxiv.org/abs/2510.05381)
- **LongCodeBench (COLM 2025):** Claude 3.5 Sonnet on LongSWE-Bench fell from 29% to 3% between 32K and 256K tokens. Qwen2.5 fell from 70.2% to 40%. The authors conclude "long-context remains a weakness for all models." [Peer-reviewed] — [arXiv 2505.07897](https://arxiv.org/abs/2505.07897)
- **(older) RULER (NVIDIA, 2024):** of models claiming ≥32K context, only about half kept satisfactory performance at 32K. [Peer-reviewed] — [arXiv 2404.06654](https://arxiv.org/abs/2404.06654)
- **(older) "Lost in the Middle" (Liu et al., TACL 2024):** accuracy follows a U-shape over the position of the relevant information. It is highest at the start or end of the context and lowest in the middle. [Peer-reviewed] — [arXiv 2307.03172](https://arxiv.org/abs/2307.03172)
  - Counterpoint: Chroma (2025) found that needle position had no notable effect for current models. This suggests the positional effect has weakened while the length effect has not. — [Chroma](https://www.trychroma.com/research/context-rot)
- **Coding-agent-specific 2026 work:**
  - **White-box study of agent skills in code auditing (arXiv 2607.17937, 2026):** degradation appeared only at high context stress (~299K tokens) on one susceptible model–task pair. The authors could not find a universal onset point. They describe context rot as a *distribution of reliability* rather than a single window limit, and say it often does not make the agent globally incoherent. [arXiv] — [arXiv 2607.17937](https://arxiv.org/abs/2607.17937)
  - **"Classifier Context Rot" (arXiv 2605.12366, 2026):** frontier-model monitors missed subtly dangerous coding-agent actions 2× to 30× more often when the actions came after ~800K tokens of benign activity. This matters for long sessions that rely on LLM review or guardrails. [arXiv] — [arXiv 2605.12366](https://arxiv.org/abs/2605.12366)
  - **"Instruction Adherence in Coding Agent Configuration Files" (McMillan, May 2026):** 1,650 Claude Code sessions with 16,050 function-level observations. Each extra function the agent generated in a session was associated with ~5.6% lower odds of following a CLAUDE.md instruction (OR = 0.944). The relationship was non-monotonic. It replicated on a second codebase and on Opus 4.6. The authors note this result came from post-hoc analysis, not a pre-specified test. [arXiv] — [arXiv 2605.10039](https://arxiv.org/abs/2605.10039)
- **Anthropic's framing (Sep 29, 2025):** context is a finite "attention budget". Attention creates n² pairwise relationships, and models see fewer long sequences in training, so the goal is "the smallest possible set of high-signal tokens." [Vendor guidance] — [Anthropic](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)

### Inferences
- Degradation depends on length, not just retrieval. Filler, whitespace and old tool output all cost accuracy, which supports aggressively removing stale tool output, logs and large file dumps from coding sessions.
- No reliable universal threshold (such as "compact at X%") is supported. The evidence points to "less is better" with model- and task-specific onset. Very long sessions (hundreds of thousands of tokens) are where effects are documented for current coding agents.
- Instruction adherence decays *within* a session as work accumulates. This argues for fresh sessions per task and for re-stating key constraints near the end of context (recitation), not only in a file loaded at the start.
- Distractors that resemble the target are worst. Old versions of a file, near-duplicate code or superseded plans left in context are likely more harmful than unrelated noise.

### Gaps
- I did not verify current Fiction.LiveBench numbers for 2026 models, so there are no figures from it here.
- I found no standard 2026 benchmark that sweeps coding-agent success rate (SWE-bench-style) against session context size for current frontier models. The SSRN "Context Rot and MCP Tool Attrition" paper (Aug 2026) is a study *proposal* with no results.
- There is no public evidence on whether 1M-token windows (Sonnet/Opus 4.x, GPT-5.x) change these curves for agentic coding specifically.

---

## 2. What does the evidence say about repository instruction files (AGENTS.md, CLAUDE.md, .cursorrules, copilot-instructions.md)?

### Takeaway
Controlled studies in 2026 find that context files have **small or statistically non-significant effects on task correctness**. Their larger effect is on *cost and behavior*, and that effect cuts both ways. ETH Zurich found context files raised inference cost ~20% with no accuracy gain, and LLM-generated files did worse than hand-written ones. Lulla et al. found AGENTS.md cut runtime ~29% and output tokens ~17%. Agents do follow specific instructions such as "use uv" or "run tool X". Repository overviews and directory tours do not help. File structure (size within the tested range, position, architecture) showed no detectable effect on adherence.

### Cited Findings
**Effect on success and cost**
- **ETH Zurich / LogicStar, "Evaluating AGENTS.md" (Gloaguen, Mündler-Sasahara, Vechev, Müller, Raychev; arXiv 2602.11988, Feb 2026; v3 Sep 2026)** [arXiv]:
  - Benchmarks: SWE-bench Lite (300 tasks) and the new CTXbench (138 instances from 12 repos with developer-committed context files; mean file 641 words, 9.7 sections). Agents: Claude Code with Sonnet-4.5, Codex with GPT-5.2 and GPT-5.1 mini, and Qwen Code with Qwen3-30b-coder. — [arXiv 2602.11988](https://arxiv.org/abs/2602.11988)
  - LLM-generated context files changed success by −0.5% (SWE-bench) and −2% (CTXbench), which was not significant. Developer-written files added +2.4% on average, also not significant. Developer-written files were significantly better than LLM-generated ones (p = 0.038). — [arXiv 2602.11988 v3](https://arxiv.org/html/2602.11988v3)
  - Cost rose ~20% (SWE-bench) and ~23% (CTXbench) with LLM-generated files (p < 0.001), and by up to 19% with developer files. Agents took 2.45–3.92 more steps. Example: Sonnet-4.5 on CTXbench cost $1.15 with no file, $1.33 with an LLM-generated file and $1.30 with a developer file. — [arXiv 2602.11988 v3](https://arxiv.org/html/2602.11988v3)
  - Agents followed instructions. Mentioning `uv` raised its use from <0.01 to 1.6 calls per instance, and mentioning repo-specific tools raised their use from <0.05 to 2.5 calls. — [arXiv 2602.11988 v3](https://arxiv.org/html/2602.11988v3)
  - **Overviews did not help.** 95–100% of generated files included one, and they did not reduce the steps needed to reach relevant files. The files caused more testing and exploration, which raised cost without improving accuracy. Removing the "testing" section from LLM-generated files cut cost significantly without hurting accuracy. — [arXiv 2602.11988 v3](https://arxiv.org/html/2602.11988v3)
  - When the repository's own docs were removed, LLM-generated files *helped* (+2.7%). This suggests their content mostly duplicates the README and docs. — [arXiv 2602.11988 v3](https://arxiv.org/html/2602.11988v3)
  - File length showed no clear correlation with success or cost. Using a stronger model to generate the file did not produce a better file. — [arXiv 2602.11988 v3](https://arxiv.org/html/2602.11988v3)
  - Authors' recommendation: omit LLM-generated context files for now. Limit human-written files to information not already in the README, such as non-standard conventions and tooling. — [arXiv 2602.11988 v3](https://arxiv.org/html/2602.11988v3)
  - Note: earlier summaries of v1 circulated different headline numbers. The abstract states that context files "tend to reduce task success rates… while also increasing inference cost by over 20%." Use the v3 figures above. — [arXiv abs](https://arxiv.org/abs/2602.11988)
- **Lulla et al., "On the Impact of AGENTS.md Files on the Efficiency of AI Coding Agents" (arXiv 2601.20404, Jan 2026):** 10 repositories and 124 PRs. AGENTS.md was associated with ~28.6% lower median runtime and ~16.6% fewer output tokens, with task completion roughly unchanged. It is a 5-page workshop paper on Codex-family agents. [arXiv] — [arXiv 2601.20404](https://arxiv.org/abs/2601.20404)
- **Khatri, "Do Context Files Help Coding Agents? A Two-Agent Ablation" (arXiv 2607.27250, Jul 2026):** Claude Code (Sonnet 4.6) and Codex CLI (GPT-5.5), 17 real tasks, 291 runs, comparing no file, always-on AGENTS.md and selectively retrieved wiki files. [arXiv] — [arXiv 2607.27250](https://arxiv.org/abs/2607.27250)
  - Pass rates for Claude were 53.3% / 55.6% / 55.6% (p = 1.0). For Codex they were 58.8% / 56.9% / 52.9% (p = 0.66). There was no measurable effect on correctness. — [arXiv 2607.27250](https://arxiv.org/html/2607.27250v1)
  - On one repo, Claude ran blind full-suite test runs less often with context (3.67 → 2.44 → 1.67 per cell) and was ~24% faster in wall-clock time. These results are exploratory and not significant. — [arXiv 2607.27250](https://arxiv.org/html/2607.27250v1)
  - Near-miss failures came from implementation skill, not missing repository facts. The real AGENTS.md never turned a near-miss into a pass. — [arXiv 2607.27250](https://arxiv.org/html/2607.27250v1)
  - Statistical power: detecting a 10 percentage-point effect at 80% power needs ~120–200 tasks. More tasks help more than more repeats. — [arXiv 2607.27250](https://arxiv.org/html/2607.27250v1)
- **Agentic AI Foundation case study:** a single-website test with 3 tasks. AGENTS.md runs were 9/9 correct versus 7/9 without, with ~36% fewer tokens and ~32% less time. A companion post shows that *one run per condition* gave the opposite, misleading picture until five runs were done. [Practitioner/anecdote, small n] — [AAIF](https://aaif.io/blog/devex-for-your-agents-how-agents-md-cut-token-usage-and-cost); [AAIF measurement post](https://aaif.io/blog/measuring-agents-md-what-five-runs-show-that-one-doesn-t)

**What the files contain and how they are maintained**
- **"Agent READMEs" (Chatlatanagulchai et al.; arXiv 2511.12884, Nov 2025; rev. Aug 2026):** 2,303 context files from 1,925 repos. The files are "complex, difficult-to-read artifacts" that change like configuration code, through frequent small additions. Instruction-type prevalence: test procedures 75.9%, implementation details 70.8%, architecture 68.1%. Only 14.8% cover security and 14.5% performance. [arXiv] — [arXiv 2511.12884](https://arxiv.org/abs/2511.12884)
- **Shanto et al. (arXiv 2611.02383, Nov 2026):** 3,387 instruction files from 1,000 repos across AGENTS.md, CLAUDE.md, Copilot instructions and Cursor rules. 42.2% of instruction-bearing repos in the higher-popularity cohort maintain multiple formats. 16.1% of corresponding section pairs give *divergent* guidance. 40.4% of files have only one recorded modification. In an exploratory generation experiment, an explicit template raised structural coverage from 18.7% to 82.8%. Only 19.4% of generated category instances fully preserved developer intent. [arXiv] — [arXiv 2611.02383](https://arxiv.org/abs/2611.02383)

**Structure and length**
- **McMillan factorial study (arXiv 2605.10039, May 2026):** tested file size, instruction position, file architecture and contradictions in adjacent files across 1,650 Claude Code sessions (Sonnet 4.6 primary). None had a detectable effect on compliance after correction. Bayes factors *supported* the null for size and conflict (BF10 0.05–0.10). Compliance varied by task and by position in the session's sequence of generated functions. [arXiv] — [arXiv 2605.10039](https://arxiv.org/abs/2605.10039)
- **Anthropic Claude Code docs (current):** "target under 200 lines per CLAUDE.md file. Longer files consume more context and reduce adherence." `@imports` "don't reduce its context cost". Path-scoped `.claude/rules/` load only when matching files are touched. Skills load only when invoked or judged relevant. CLAUDE.md is "context… not enforced configuration"; use hooks to block actions. "The more specific and concise your instructions, the more consistently Claude follows them." Auto-memory loads the first 200 lines or 25KB of MEMORY.md. [Vendor guidance] — [Claude Code docs: memory](https://code.claude.com/docs/en/memory)
- **HumanLayer "Writing a good CLAUDE.md" (Nov 25, 2025):** "< 300 lines is best, and shorter is even better". Their own root file is under 60 lines. They estimate Claude Code's system prompt already holds ~50 instructions. Claude Code wraps CLAUDE.md in a reminder that it "may or may not be relevant", so non-universal content may be ignored. They advise against auto-generating the file, against using it as a linter (use deterministic tools and hooks instead), and recommend progressive disclosure through an `agent_docs/` folder with `file:line` pointers. [Practitioner] — [HumanLayer](https://www.humanlayer.dev/blog/writing-a-good-claude-md)

**Always-on file vs on-demand skills**
- **Vercel (Jan 2026), Next.js 16 API evals:** with no docs the pass rate was 53%. A skill under default behavior also scored 53%, because the skill was often never invoked. A skill plus an explicit AGENTS.md instruction to use it scored 79%. A compressed ~8KB docs *index* embedded in AGENTS.md scored 100%. Vercel's explanation is that with always-on context the agent does not have to decide to look something up. [Vendor-measured; single benchmark] — [Vercel](https://vercel.com/blog/agents-md-outperforms-skills-in-our-agent-evals)

### Inferences
- An instruction file is mainly a **behavior and cost lever, not a correctness lever**. Specific, actionable, non-inferable instructions work: exact build and test commands, required tools (uv, pnpm, bun), forbidden actions and unusual conventions. Generic overviews, architecture tours and anything already in the README add tokens and steps without improving results.
- "Run all the tests" or extensive testing instructions measurably inflate cost (ETH). Give the *targeted* test command (single file or package) rather than an instruction to run everything.
- Do not ship an `/init`-style auto-generated file unedited. Hand-written beats LLM-generated (ETH, p = 0.038). If you generate one, prune it to non-obvious facts.
- Length guidance is a consensus of vendors and practitioners: Anthropic says under 200 lines, HumanLayer under 300 and ideally around 60. The tested range showed no length effect on single-instruction adherence (McMillan) or on success (ETH), so the stronger reason to keep files short is token cost plus the IFScale-style instruction-count ceiling (see §3).
- If a repo has several formats (AGENTS.md, CLAUDE.md, Cursor rules), use one source of truth via import or symlink. 16% of parallel sections diverge in the wild.
- Measuring the effect of your own file needs repeated runs: at least 5 per condition per the AAIF post, and on the order of 100+ tasks to see ~10 percentage-point effects.

### Gaps
- None of the studies isolates the effect of a *well-pruned* hand-written file (for example, 30–60 lines of non-inferable facts) against a long one on the same repo. Length effects remain under-tested beyond McMillan's single-instruction adherence probe.
- There are no published controlled numbers specific to `.cursorrules` or `copilot-instructions.md` (only prevalence data).
- The studies use mostly Python repos and SWE-bench-style bug fixes. Evidence for greenfield feature work or frontend/TypeScript projects is thin.

---

## 3. How many instructions can models reliably follow at once?

### Takeaway
Adherence declines as instruction count grows. At 500 simultaneous instructions, the best frontier models reached only 68% accuracy. Models favor earlier instructions, and reasoning models hold up better but become more variable. The widely quoted "~150–200 instructions" ceiling is a practitioner extrapolation, not a measured threshold.

### Cited Findings
- **IFScale, "How Many Instructions Can LLMs Follow at Once?" (Distyl AI; arXiv 2507.11538, July 2025; listed at NeurIPS 2025):** 20 models from 7 providers. The task is writing a business report that must include keywords, with instruction density from 10 to 500 in steps of 10, averaged over 5 runs. The best frontier models reached only 68% accuracy at 500 instructions. The authors identify three degradation patterns: threshold, linear and exponential decay. There is a primacy bias toward earlier instructions that grows until a saturation point. Reasoning models perform best but show higher variance at extreme density. [arXiv / workshop] — [arXiv 2507.11538](https://arxiv.org/abs/2507.11538); [IFScale site](https://distylai.github.io/IFScale)
- HumanLayer's heuristic: frontier thinking models follow "~150–200 instructions with reasonable consistency", and Claude Code's system prompt already uses ~50. [Practitioner extrapolation, not a benchmark] — [HumanLayer](https://www.humanlayer.dev/blog/writing-a-good-claude-md)
- In a coding-agent setting, adherence to even a *single* trivial CLAUDE.md rule decays as the session generates more code (~5.6% lower odds per function). — [arXiv 2605.10039](https://arxiv.org/abs/2605.10039)
- Agents reliably follow specific tool instructions placed in AGENTS.md (the uv and repo-tool examples). — [arXiv 2602.11988 v3](https://arxiv.org/html/2602.11988v3)

### Inferences
- Count instructions, not just lines. Each "always/never" rule draws on a shared budget that also holds the harness system prompt, tool descriptions, skills metadata and MCP server instructions.
- Put the most important rules early in the file (primacy bias). For must-never-violate rules, use deterministic enforcement through hooks, linters, CI and permission deny rules rather than prose.

### Gaps
- IFScale uses a keyword-inclusion task, not coding. I found no benchmark measuring how many *coding-convention* instructions an agent follows at once.

---

## 4. Does loading many tools or MCP servers hurt accuracy and cost?

### Takeaway
Yes, on both counts, with strong vendor evidence and supporting academic evidence. Tool definitions alone can use 55K–134K tokens before any work starts. Tool-selection accuracy falls as the catalog grows. Every lever that reduced visible tools improved results: retrieval, tool search, clustering, trimming defaults, and exposing tools as files or code.

### Cited Findings
- **Anthropic "Advanced tool use" (Nov 24, 2025)** [Vendor-measured]:
  - Five MCP servers with 58 tools took ~55K tokens up front, and Jira alone ~17K. Anthropic's internal peak was 134K tokens of tool definitions before optimization. — [Anthropic](https://www.anthropic.com/engineering/advanced-tool-use)
  - Tool Search (deferred loading) cut overhead from ~77K to ~8.7K tokens, about 85% less, and raised MCP-eval accuracy for Opus 4 from 49% to 74% and for Opus 4.5 from 79.5% to 88.1%. — [Anthropic](https://www.anthropic.com/engineering/advanced-tool-use)
  - Guidance: use tool search when definitions exceed 10K tokens or there are 10+ tools, and keep the 3–5 most-used tools always loaded. — [Anthropic](https://www.anthropic.com/engineering/advanced-tool-use)
  - Programmatic tool calling, where code orchestrates the tools, cut average tokens on complex research from 43,588 to 27,297 (−37%) and raised accuracy on knowledge retrieval from 25.6% to 28.5% and on GIA from 46.5% to 51.2%. Adding tool-use examples raised accuracy on complex parameters from 72% to 90%. — [Anthropic](https://www.anthropic.com/engineering/advanced-tool-use)
- **Anthropic "Code execution with MCP" (Nov 4, 2025):** presenting MCP servers as code APIs or files that the agent explores on demand, and filtering data in the sandbox, cut one Drive-to-Salesforce workflow from ~150,000 to ~2,000 tokens (−98.7%). The main costs come from loading all tool definitions up front and passing every intermediate result through the model. [Vendor-measured, single example] — [Anthropic](https://www.anthropic.com/engineering/code-execution-with-mcp)
- **GitHub Copilot (Nov 2025):** trimming the default built-in tools from 40 to 13 and adding embedding-guided tool routing and adaptive clustering gave +2 to +5 percentage points on SWE-Lancer and SWE-bench Verified (GPT-5, Sonnet 4.5) and ~400 ms lower latency. Tool-use coverage was 94.5% for embedding routing, 87.5% for LLM-based selection and 69.0% for the static list. [Vendor-measured] — [GitHub Blog](https://github.blog/ai-and-ml/github-copilot/how-were-making-github-copilot-smarter-with-fewer-tools/)
- **Cursor "Dynamic context discovery" (Jan 6, 2026):** syncing MCP tool descriptions to files, so only tool names stay in static context, cut total agent tokens by 46.9% in runs that called an MCP tool (A/B test, high variance by number of installed MCPs). Cursor also writes long tool and terminal outputs to files for the agent to `tail` or grep, instead of truncating or summarizing them. [Vendor-measured] — [Cursor](https://cursor.com/blog/dynamic-context-discovery)
- **RAG-MCP (arXiv 2505.03275, May 2025):** with all MCP tool definitions in the prompt, tool-selection accuracy was 13.62%. Retrieving relevant tools first raised it to 43.13% and cut prompt tokens by more than half. [arXiv] — [arXiv 2505.03275](https://arxiv.org/abs/2505.03275); figures confirmed via [secondary summary](https://getunblocked.com/blog/mcp-tool-overload/)
- **HumanMCP (arXiv 2602.23367, Feb 2026):** tool-retrieval hit rates for three models dropped ~9–10 points going from 10 to 100 tools. This measures retrieval hit rate, not end-to-end task success. [arXiv] — [arXiv 2602.23367](https://arxiv.org/abs/2602.23367)
- **Anthropic context-engineering guidance:** bloated tool sets with overlapping function create ambiguous decision points. "If a human engineer can't definitively say which tool should be used… an AI agent can't be expected to do better." [Vendor guidance] — [Anthropic](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- **Manus (Jul 18, 2025):** do not add or remove tools mid-task. Doing so breaks the KV-cache and confuses the model when earlier actions reference missing tools. Manus masks token logits instead and uses consistent tool-name prefixes (`browser_`, `shell_`). [Vendor/practitioner] — [Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
- Several blogs repeat a ceiling of "30–50 tools" or "5–7 servers". I found no primary source for these specific numbers. [Unverified] — [Unblocked summary](https://getunblocked.com/blog/mcp-tool-overload/)

### Inferences
- Treat each MCP server as a recurring per-turn token tax. Enable servers per project or per task, not globally.
- Once you pass ~10 tools or ~10K tokens of definitions, use deferred loading (tool search). Claude Code and Copilot now ship this. Otherwise trim the set.
- Overlap between tools likely hurts more than raw count. Remove MCP tools that duplicate built-ins or CLIs the agent already has, such as a GitHub MCP alongside `gh`.
- For data-heavy tool calls (logs, DB dumps, API listings), filter in code or write to a file and grep it, rather than letting the raw output enter context.

### Gaps
- I did not verify numbers from LiveMCPBench ([arXiv 2508.01780](https://arxiv.org/abs/2508.01780)) or Microsoft Research's "tool-space interference" analysis, so they are not quantified here.
- There is no independent, controlled study measuring end-to-end coding-agent success as a function of the number of MCP servers installed.

---

## 5. What evidence exists for compaction, summarization, subagents, external memory and progressive disclosure?

### Takeaway
The best-measured result is that **simply dropping old tool outputs ("observation masking") roughly halves cost and matches LLM summarization on SWE-bench Verified**. Summarization can make trajectories longer. Compaction quality differs between vendors, but all of them lose track of *which files were touched*. External memory files plus clearing stale tool results gave large gains in Anthropic's internal evals. Multi-agent or subagent isolation helps breadth-first research at roughly 15× the token cost, and is considered a weaker fit for tightly coupled coding. Progressive disclosure (skills, tool search) saves tokens, but on-demand items often never get loaded.

### Cited Findings
**Compaction vs masking**
- **JetBrains "The Complexity Trap" (Lindenbauer et al.; arXiv 2508.21433; NeurIPS 2025 DL4C workshop):** SWE-agent on SWE-bench Verified (n = 500). [Peer-reviewed workshop]
  - Environment observations are ~84% of tokens in an average turn. — [arXiv 2508.21433](https://arxiv.org/abs/2508.21433)
  - Observation masking (keep the last 10 turns' outputs) cut cost ~50–57% versus the raw agent for most models, with solve rates statistically similar to LLM summarization. Qwen3-Coder 480B went from 53.4% to 54.8% (masking) or 53.8% (summary). Gemini 2.5 Flash went from 32.8% to 35.6% (masking) or 36.0% (summary), at $0.18 versus $0.24 per instance. — [arXiv 2508.21433 v3](https://arxiv.org/html/2508.21433v3)
  - Summarization made trajectories longer. Qwen3-Coder runs were ~15% longer than raw and ~13% longer than masking, and Gemini 2.5 Flash ~15% longer than masking. The summary calls themselves were up to ~7% of API cost. — [arXiv 2508.21433 v3](https://arxiv.org/html/2508.21433v3)
  - A hybrid (masking plus occasional summary) cost 7% less than masking alone and 11% less than summarization alone. Badly tuned hyperparameters erased the benefit. — [arXiv 2508.21433 v3](https://arxiv.org/html/2508.21433v3)
- **Factory "Evaluating context compression" (Dec 16, 2025):** 36,611 messages from production SWE sessions, probe-based grading by a GPT-5.2 judge. Overall scores: Factory anchored iterative summary 3.70/5, Anthropic 3.44, OpenAI 3.35, at similar compression (98.6–99.3%). **Artifact trail** (which files were created, modified or read) scored 2.19–2.45/5 for all methods. Factory recommends optimizing tokens *per task*, not per request, because lost details force re-fetching. [Vendor-measured; Factory evaluated its own method] — [Factory](https://factory.ai/news/evaluating-compression)
- **Cursor:** when summarizing, give the agent a reference to the full chat-history file so it can search for details the summary lost. [Vendor practice, no metric] — [Cursor](https://cursor.com/blog/dynamic-context-discovery)

**Context editing and external memory**
- **Anthropic context management (Sep 29, 2025):** context editing (automatically clearing stale tool calls and results) alone gave +29% on an internal agentic-search eval. Adding the file-based memory tool gave +39%. In a 100-turn web-search eval, context editing cut token use by 84% and let agents finish workflows that would otherwise run out of context. [Vendor-measured] — [Anthropic/Claude blog](https://claude.com/blog/context-management)
- Anthropic recommends structured note-taking (persistent notes outside context) for iterative, milestone-based work. In the Pokémon example, notes carried progress across more than 1,000 game steps. [Vendor guidance/anecdote] — [Anthropic](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- **Manus:** treat the file system as unlimited external memory, and make compression *restorable* by keeping the URL or path while dropping the content. Rewriting a `todo.md` keeps the goal at the end of context over ~50 tool calls, countering drift and lost-in-the-middle effects. Keep errors in context so the model avoids repeating them. Avoid repetitive few-shot patterns that make the agent mimic itself. [Vendor/practitioner] — [Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
- **ACE "Agentic Context Engineering" (Stanford/SambaNova; arXiv 2510.04618, Oct 2025):** treats context as an evolving "playbook" updated incrementally rather than rewritten. The authors report +10.6% on agent benchmarks (AppWorld) and +8.6% on finance, and identify "brevity bias" and "context collapse" as failure modes of repeated whole-context rewriting. [arXiv; figures from abstract, not re-verified in full text this session] — [arXiv 2510.04618](https://arxiv.org/abs/2510.04618)

**Subagents and multi-agent isolation**
- **Anthropic multi-agent research system (Jun 13, 2025):** an Opus 4 lead with Sonnet 4 subagents outperformed a single Opus 4 by 90.2% on an internal research eval. Token usage alone explained 80% of the performance variance (BrowseComp). Agents use ~4× the tokens of chat, and multi-agent systems ~15×. Coding is a poorer fit because it has "fewer truly parallelizable tasks than research". [Vendor-measured] — [Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)
- Subagents should return condensed summaries, "often 1,000–2,000 tokens", from exploration done in a clean context. [Vendor guidance] — [Anthropic](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- **Cognition "Don't Build Multi-Agents" (Jun 2025):** argues that parallel subagents working without shared full context make conflicting implicit decisions. It favors single-threaded agents with shared traces and compression for long tasks. [Vendor opinion, no metric] — [Cognition](https://cognition.ai/blog/dont-build-multi-agents)

**Progressive disclosure (skills, scoped rules, tool search)**
- Claude Code: path-scoped rules load only when matching files are touched, and skills load only when invoked or judged relevant. Imports do *not* reduce context cost. [Vendor docs] — [Claude Code docs](https://code.claude.com/docs/en/memory)
- Tool search (−85% tool tokens, plus accuracy gains) and Cursor's MCP-as-files (−46.9% tokens) are measured progressive-disclosure wins for tools. — [Anthropic](https://www.anthropic.com/engineering/advanced-tool-use); [Cursor](https://cursor.com/blog/dynamic-context-discovery)
- Counter-evidence for *knowledge*: in Vercel's eval, an on-demand skill was often not invoked and scored the same as no docs (53%). An always-on compressed index in AGENTS.md scored 100%. [Vendor-measured] — [Vercel](https://vercel.com/blog/agents-md-outperforms-skills-in-our-agent-evals)
- In the two-agent ablation, selective (on-demand) wiki retrieval did not beat always-on AGENTS.md on correctness, but cut Claude's cache-creation tokens (11/11 tasks, p_Holm = 0.012). [arXiv] — [arXiv 2607.27250](https://arxiv.org/html/2607.27250v1)

**KV-cache and prefix stability**
- Manus calls KV-cache hit rate "the most important metric" for production agents. Input-to-output token ratio is ~100:1, and cached Claude Sonnet input costs $0.30/MTok versus $3/MTok uncached (10×). Keep prompt prefixes stable (even a timestamp breaks caching), make context append-only and serialize deterministically. — [Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)

### Inferences
- Order of preference for long sessions: (1) clear or mask old tool outputs; (2) keep durable state in files such as a plan or todo, a progress log and a list of files touched; (3) compact or summarize only when needed, with structured sections for files, decisions and next steps; (4) start a fresh session for a new task.
- Because every compaction method loses the artifact trail, keep an explicit list of files modified and commit often. Git history is a lossless artifact log.
- Use subagents for *read-heavy exploration* (codebase search, doc lookup, log triage) that returns a short summary. Avoid parallel subagents *writing* interdependent code. Expect roughly 4–15× token cost.
- Put frequently needed knowledge (APIs the model is likely to get wrong, version-specific gotchas) in an always-on *compressed index* pointing to files. Put rarely needed procedures in skills or scoped rules, and name explicit triggers ("when X, read Y"), since agents often fail to self-invoke skills.
- Do not edit the instruction file or toggle tools mid-session if prompt caching matters. Changes invalidate the cached prefix.

### Gaps
- No public controlled study compares Claude Code's or Codex's built-in auto-compact against starting a fresh session (with a handoff note) on coding success rates.
- "Self-Compacting Language Model Agents" ([arXiv 2606.23525](https://arxiv.org/abs/2606.23525)) and CORVUS ([arXiv 2607.22711](https://arxiv.org/abs/2607.22711)) surfaced in search, but I did not read their results.
- I found no measured skill-metadata token overhead per skill, and no study of how many installed skills degrade selection, analogous to the tool-count studies.

---

## 6. Agentic search (grep/glob) vs vector/embedding retrieval for code context

### Takeaway
Leading coding agents default to agentic, just-in-time search. Claude Code dropped its early RAG approach, but the evidence for that is mostly internal "vibes". The best quantified comparison, Cursor's, finds **grep plus semantic search beats grep alone** (+12.5% on average). The emerging consensus is a hybrid: exact symbols via grep, concepts via semantic search. Academic work shows coding agents working over a file system with tools can beat specialized long-context and RAG systems.

### Cited Findings
- **Claude Code (Boris Cherny, via HN and talks):** early Claude Code used RAG with a local vector DB, and agentic search "outperformed everything… by a lot." When asked for benchmarks, he reportedly said the result was mostly "internal vibes" plus some internal benchmarks. He cited the indexing burden, staleness and security of RAG, and acknowledged agentic search costs more latency and tokens. [Practitioner/anecdote; secondary reporting] — [OfficeChai](https://officechai.com/ai/claude-researcher-explains-how-agentic-search-performed-better-than-rag-for-code-generation/); [AI Engineer Europe 2026 talk](https://ai.engineer/talks/UM6sFg_jdlE-rag-is-dead-right-kuba-rogut)
- **Anthropic:** Claude Code is a deliberate hybrid. It loads CLAUDE.md up front, then uses glob and grep just in time and keeps references (paths, queries) rather than content. Runtime exploration is slower and needs good tools. [Vendor guidance] — [Anthropic](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- **Cursor (Nov 2025):** adding semantic search to grep gave ~12.5% higher accuracy on codebase QA on average, ranging from 6.5% to 23.5% by model, on Cursor Context Bench. In a live A/B test, more agent-written code was retained and users made fewer dissatisfied follow-up requests, with a smaller effect because it covered all queries. Cursor reports the combination of grep and semantic search performs best. [Vendor-measured; Cursor sells indexing] — [Cursor](https://cursor.com/blog/semsearch); [Cursor docs](https://cursor.com/docs/agent/tools/search.md)
- **"Coding Agents are Effective Long-Context Processors" (Cao, Yin, Dhingra, Zhou; arXiv 2603.20432, Mar 2026):** off-the-shelf coding agents that organize text as files and use terminal tools beat published state of the art by 17.3% on average across long-context reasoning, RAG and open-domain QA, over corpora of up to 3 trillion tokens. The authors credit native tool use and file-system familiarity. A related summary notes that adding retrieval tools did not consistently help and sometimes hurt. [arXiv] — [arXiv 2603.20432](https://arxiv.org/abs/2603.20432)

### Inferences
- For small to medium repos like this one, grep/glob agentic search is sufficient and avoids index staleness. Semantic indexes matter more in large or unfamiliar codebases and for conceptual queries ("where do we handle auth?").
- Help agentic search by making the repo greppable: descriptive file and folder names, consistent naming, and an index of key entry points in the instruction file (paths, not prose overviews).

### Gaps
- There is no independent (non-vendor) head-to-head study of grep versus embeddings versus hybrid for SWE-bench-style coding success. A claimed benchmark on 116 code-search questions favoring grep (Chinese-language source) could not be verified.

---

## 7. Synthesis: what practical rules follow from the evidence?

### Takeaway
The evidence supports "minimal, specific, non-inferable, and deterministic where possible" over "comprehensive". Most rules below rest on vendor measurements plus a handful of 2025–2026 arXiv studies. Effects on correctness tend to be small, and effects on cost and latency are larger and more reliable.

### Cited Findings
- Instruction files change behavior and cost more than correctness. Hand-written beats generated, overviews do not help, and specific tool instructions are followed. — [arXiv 2602.11988](https://arxiv.org/html/2602.11988v3); [arXiv 2607.27250](https://arxiv.org/html/2607.27250v1); [arXiv 2601.20404](https://arxiv.org/abs/2601.20404)
- Anthropic says to keep CLAUDE.md under 200 lines, and HumanLayer says under 300 with ~60 ideal. — [Claude Code docs](https://code.claude.com/docs/en/memory); [HumanLayer](https://www.humanlayer.dev/blog/writing-a-good-claude-md)
- At 500 instructions, the best models follow only 68%. — [IFScale](https://arxiv.org/abs/2507.11538)
- Length alone degrades performance. — [arXiv 2510.05381](https://arxiv.org/abs/2510.05381); [Chroma](https://www.trychroma.com/research/context-rot)
- Use tool search above ~10 tools or 10K tokens, and keep the 3–5 core tools loaded. — [Anthropic](https://www.anthropic.com/engineering/advanced-tool-use)
- Observation masking halves cost at equal solve rate. — [arXiv 2508.21433](https://arxiv.org/html/2508.21433v3)
- Context editing plus memory gave +39% and −84% tokens in Anthropic's evals. — [Claude blog](https://claude.com/blog/context-management)

### Inferences (practical rules, with confidence)
1. **Instruction file length:** aim for roughly 50–200 lines, under ~2–3K tokens, of *non-inferable* facts. These are exact build, test, lint and typecheck commands, required package managers or tools, non-standard conventions, forbidden actions and pointers to deeper docs. *Confidence: moderate*. The length thresholds are vendor and practitioner guidance. The content rules are supported by the ETH data.
2. **Leave out:** directory tours, architecture essays duplicating the README, generic advice ("write clean code"), style rules a linter can enforce, and "run the full test suite" defaults. *Confidence: moderate* (ETH cost data, Anthropic docs).
3. **Do not commit unedited `/init` or LLM-generated files.** *Confidence: moderate* (ETH p = 0.038 for developer-written over generated).
4. **Enforce hard rules deterministically:** hooks, linters, CI, permission deny lists. Prose rules decay over a session and compete for a finite instruction budget. *Confidence: moderate-high* (McMillan within-session decay, IFScale, Anthropic docs).
5. **Progressive disclosure:** scope path-specific guidance (`.claude/rules/` with `paths`, nested AGENTS.md) and put procedures in skills. Critical, often-needed knowledge should stay always-on as a compressed index, because skills are often not triggered. *Confidence: moderate* (Vercel, Anthropic and Cursor vendor data).
6. **One task, one session.** Clear context between unrelated tasks, and use a handoff file (plan, progress, files touched) rather than relying on auto-compaction for continuity. *Confidence: moderate* (context-rot literature, Factory artifact-trail weakness, McMillan within-session adherence decay, Manus/Anthropic file-based memory practice). There is no direct controlled coding study on clear-versus-compact.
7. **Prefer pruning tool output over summarizing.** Truncate or mask old outputs and write large outputs to files to grep. *Confidence: moderate-high* (JetBrains peer-reviewed workshop paper, Anthropic +29%/−84%, Cursor).
8. **Tools and MCP:** load only the servers needed for the project. Enable deferred tool loading or tool search once over ~10 tools or ~10K tokens of definitions. Remove tools that overlap with each other or with existing CLIs. *Confidence: high on direction, moderate on thresholds* (Anthropic, GitHub, Cursor and RAG-MCP all agree).
9. **Subagents:** use them for exploratory reads that return 1–2K-token summaries. Avoid parallel agents editing coupled code. Budget roughly 4–15× tokens. *Confidence: moderate* (Anthropic vendor data; Cognition opinion).
10. **Prompt-cache hygiene:** keep instruction files and tool sets stable during a session, and put volatile content (timestamps, dynamic state) late in context. *Confidence: moderate-high on cost* (Manus; 10× cached versus uncached price).
11. **Measure before believing:** one run per condition is misleading. Use repeated runs (≥5) and many tasks (~100+ to detect ~10 percentage-point effects). *Confidence: high* (2607.27250 power analysis, AAIF).

### Gaps
- No study ties a specific CLAUDE.md or AGENTS.md line or token count to a measured success-rate inflection. Length thresholds remain guidance, not findings.
- I found no Terminal-Bench or SWE-bench harness ablation write-up that isolates context-management choices for current (late-2026) frontier agents.
- Claude Code's current auto-compact trigger threshold was not verified this session. No rule here depends on a specific percentage.
