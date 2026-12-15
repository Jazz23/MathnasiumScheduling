# Empirical Evidence on AI Coding Tools and Developer Productivity (as of Dec 2026)

Notes compiled 2026-12-15. "OLDER" marks pre-2025 data or studies whose data predates agentic tools. Vendor conflicts of interest are flagged with **[COI]**.

## 1. METR RCT (July 2025) and follow-ups in 2025-2026

### Takeaway
METR's early-2025 RCT found experienced open-source maintainers were 19% *slower* with AI (Cursor + Claude 3.5/3.7 Sonnet) while believing they were ~20% faster. A late-2025 follow-up (57 devs, 800+ tasks) produced point estimates of 4-18% *speedup*, with CIs spanning zero. METR itself calls those numbers unreliable because of selection effects: many developers now refuse to work without AI. METR has paused that design and is redesigning the study. Its May 2026 risk report describes "small (~4-20%)" benefits that are probably underestimates.

### Cited Findings
**Original RCT (data Feb-Jun 2025, published 10 Jul 2025)**
- Design: 16 experienced OSS developers and 246 real issues (bug fixes, features, refactors), each randomized to AI-allowed or AI-disallowed. Tasks averaged ~2 h. Developers were paid $150/h, screen-recorded their work and self-reported time. — [METR blog](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/)
- Repos averaged 22k+ stars and 1M+ LOC. Developers had ~5 years and ~1,500 commits on their repos, and repos were ~10 years old with >1.1M LOC. — [METR blog](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/); [arXiv HTML](https://arxiv.org/html/2507.09089v2)
- Tools were mainly Cursor Pro with Claude 3.5/3.7 Sonnet (frontier at the time). Developers had dozens to hundreds of hours of LLM prompting experience but typically only a few dozen hours of Cursor use. — [METR blog](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/)
- Result: AI-allowed tasks took 19% longer, 95% CI +2% to +39%. — [METR Feb 2026 update](https://metr.org/blog/2026-02-24-uplift-update/)
- Forecasts: developers predicted a 24% speedup beforehand and estimated a 20% speedup afterwards. Economists predicted 39% and ML experts 38% shorter times. — [arXiv 2507.09089](https://arxiv.org/abs/2507.09089)
- METR examined 20 candidate factors and found 5 likely contributors to the slowdown — [arXiv HTML, Sec. 3.3 / App. C.1](https://arxiv.org/html/2507.09089v2):
  1. Over-optimism about AI usefulness.
  2. High developer familiarity with the repo. The slowdown was larger on issues with high prior exposure and low need for external resources.
  3. Large, complex repos. Developers said AI edited the wrong parts of files.
  4. Low AI reliability. Developers accepted <44% of generations, 56% often made major changes to clean up AI code, and ~9% of time went to reviewing and cleaning AI output.
  5. Implicit repo context that the AI lacked, such as backward-compatibility constraints.
- Time allocation with AI: less time actively coding and reading or searching; more time prompting, waiting (~4% of time), reviewing AI output and idle. — [arXiv HTML](https://arxiv.org/html/2507.09089v2)
- Ruled out as artifacts: model choice, treatment compliance, differential dropping of issues, and PR quality differences. The slowdown held across estimators and data subsets. — [METR blog](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/)
- METR's own caveats: n=16; the setting is unrepresentative (expert maintainers on familiar, mature repos); possible learning effects beyond ~50 h of Cursor; developers did not sample many outputs, so this is not "maximal elicitation". — [METR blog](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/)

**Late-2025 follow-up (started Aug 2025; update published 24 Feb 2026)**
- 57 developers (10 returning, 47 new), 143 repos, 800+ tasks, median 10 years of experience. New recruits came from more diverse repos, including smaller, greenfield and less mature ones. Pay dropped to $50/h. — [METR update](https://metr.org/blog/2026-02-24-uplift-update/)
- Estimates (negative = speedup): returning developers −18% (CI −38% to +9%); new developers −4% (CI −15% to +9%). — [METR update](https://metr.org/blog/2026-02-24-uplift-update/)
- Selection problems:
  - A "significant increase" in developers declining to participate because they did not want to work without AI.
  - 30-50% of participants said they withheld some tasks so they would not have to do them without AI.
  - Task mix shifted toward AI-suited work, and work quality differed between conditions.
  - One developer completed zero AI-disallowed tasks.
  - Time tracking was unreliable when developers ran multiple concurrent agents.
  — [METR update](https://metr.org/blog/2026-02-24-uplift-update/)
- METR's verdict: developers are "probably more sped up" in early 2026 than in early 2025, but the data is "very weak evidence" of the size of the change, and the estimates are probably a lower bound. — [METR update](https://metr.org/blog/2026-02-24-uplift-update/)
- Planned redesign: shorter, better-paid experiments; fixed tasks; developer-level randomization; questionnaires and time-use studies; observational commit and transcript analysis. — [METR update](https://metr.org/blog/2026-02-24-uplift-update/)
- METR's Frontier Risk Report (Feb-Mar 2026, published May 2026) restates "small (~4-20%) productivity benefits, but we expect this to be an underestimate due to selection effects". — [METR Frontier Risk Report](https://metr.org/blog/2026-05-19-frontier-risk-report/)

**METR transcript analysis (Feb 2026), an upper-bound method**
- Data: 5,305 Claude Code transcripts from 7 METR staff in January 2026.
- Metric: a "time savings factor" (TSF) = (GPT-5 judge's estimate of human time without AI) ÷ (active time with AI).
- Results: per-person TSF point estimates were 2.11x-11.62x, and daily estimates ranged ~1.5x-13x. Higher agent concurrency was associated with higher TSF (correlational).
— [METR note](https://metr.org/notes/2026-02-17-exploratory-transcript-analysis-for-estimating-time-savings-from-coding-agents/)
- The author says TSF is an upper bound, not a productivity multiplier, and that true uplift is "substantially lower". Reasons given:
  - Task substitution: ~3.5 of 8 human-labeled PRs were work the person would not have done without AI.
  - Only AI-assisted work is captured.
  - The judge assumes a generic engineer rather than a specialist.
  — [METR note](https://metr.org/notes/2026-02-17-exploratory-transcript-analysis-for-estimating-time-savings-from-coding-agents/)

### Inferences
- The 2025 slowdown fits best as "AI at the time was weakest where expert humans were strongest": familiar, huge, high-standards codebases with lots of tacit context. It is not evidence that AI slows down developers in general.
- The direction has probably flipped to a modest speedup with late-2025/2026 agentic tools. However, no clean RCT has measured the size of that speedup since agents became standard, and the main RCT method is now partly broken by developers refusing the no-AI control.
- METR's two methods bracket the answer. The RCT-style estimate (~4-20%, likely biased low) and transcript TSF (2-12x, explicitly an upper bound) differ by an order of magnitude. That gap shows how much the headline number depends on method.

### Gaps
- No completed redesigned METR study was found as of Dec 2026. "We spent 2 hours working in the future" (Mar 2026, [METR](https://metr.org/notes/2026-03-19-org-uplift-game/)) was not read.
- Clustered SEs and per-factor effect sizes from the 2025 paper's appendix were not extracted.

## 2. Other controlled and large-scale studies

### Takeaway
Controlled and quasi-experimental enterprise studies converge on roughly +20-30% individual throughput:
- Google RCT: ~21% faster.
- Microsoft/Accenture/Fortune-100 field experiments: +26% completed tasks.
- Microsoft's 2026 Claude Code / Copilot CLI rollout: +24% merged PRs.

Telemetry studies show this output gain is offset downstream. Faros found PR size, review time, bugs and incidents rising faster than output, and deployments per week falling. DX finds hours saved that do not show up as more feature work. Stanford finds large gains on simple greenfield tasks and ~0-10% (sometimes negative) on complex brownfield tasks.

### Cited Findings
**Google enterprise RCT (OLDER: 2024 data; ICSE-SEIP 2025)**
- 96 full-time Google engineers on an enterprise-like task. AI-enhanced tools gave an estimated ~21% increase in development speed. The authors caution the true effect is a "moving target" and that the experimental task does not match real work. — [Paradis et al., arXiv 2410.12944](https://arxiv.org/abs/2410.12944)

**Cui, Demirer et al.: three field experiments at Microsoft, Accenture and an anonymous Fortune 100 company (OLDER: GitHub Copilot autocomplete era, 2023-24 data)**
- 4,867 developers. Pooled result: +26.08% (SE 10.3%) completed tasks (PRs). Less experienced developers adopted more and gained more. — [Demirer et al. working paper](https://www.mertdemirer.com/Papers/Demirer_AI_productivity.pdf); summarized in [prompt-to-prototype.com](https://prompt-to-prototype.com/evidence/productivity-studies/)
- A secondary source says this was published in *Management Science* in Feb 2026, and blog summaries disagree on whether senior developers showed any significant gain. I could not verify either point. — [aggregator search results](https://reinvently.co.uk/blog/ai-coding-productivity-evidence/)

**Microsoft early-2026 rollout of Claude Code and GitHub Copilot CLI (arXiv, 1 Jul 2026) [COI: Microsoft owns GitHub]**
- Murphy-Hill, Butler and Savelieva studied "tens of thousands" of Microsoft engineers.
- Adopters merged ~24% more PRs than they would have otherwise, and the lift persisted across a 4-month window.
- First use spread mainly through social networks. Retention was associated with coding activity rather than demographics.
- The authors acknowledge merged PRs ≠ value delivered. The abstract does not cover code quality or review burden.
— [arXiv 2607.01418](https://arxiv.org/abs/2607.01418)

**Stanford Software Engineering Productivity research (Yegor Denisov-Blanch; ~100k-120k developers; talks from 2025)**
- Measures "developer output" from code using an expert-calibrated model, not LOC or self-report.
- Matrix from 136 teams at 27 companies:

  | Task type | Gain |
  |---|---|
  | Low-complexity greenfield | +30-40% |
  | High-complexity greenfield | +10-15% |
  | Low-complexity brownfield | +15-20% |
  | High-complexity brownfield | 0-10%, sometimes negative |

  — [Larridin summary](https://larridin.com/blog/ai-productivity-greenfield-vs-legacy); [AI Engineer World's Fair talk](https://www.ai.engineer/talks/tbDDYKRFjhk-ai-developer-productivity)
- DORA's 2026 ROI report cites this research as 35-40% gains on simple greenfield work versus often ≤10% on complex legacy code. — [InfoQ on DORA ROI](https://www.infoq.com/news/2026/05/dora-roi-ai-assisted-dev-report/)
- Limitation: no peer-reviewed paper or preprint describes the output model, so the results cannot be replicated. — [Larridin summary](https://larridin.com/blog/ai-productivity-greenfield-vs-legacy)

**Faros AI telemetry [COI: Faros sells engineering-analytics software]**
- 2025 "AI Productivity Paradox" (~10,000 developers): high-AI-adoption teams merged +98% PRs, but PR review time rose +91%, average PR size +154%, and bugs per developer +9%. — [Faros 2025](https://www.faros.ai/blog/ai-productivity-paradox-report-2025)
- Q2 2026 "Acceleration Whiplash": ~22,000 developers, ~4,000 teams, two years of telemetry, comparing low vs high adoption within the same organizations. All results are associations — [Faros 2026](https://www.faros.ai/research/ai-acceleration-whiplash):

  | Category | Metric | Change |
  |---|---|---|
  | Throughput | Epics completed | +66.2% |
  | Throughput | Task throughput | +33.7% |
  | Throughput | PR merge rate | +16.2% |
  | Throughput | Deployments per week | **−11.7%** |
  | Quality | PR size | +51% |
  | Quality | Bugs per PR | +28% |
  | Quality | Bugs per developer | +54% |
  | Quality | Median review time | ~5x |
  | Quality | Code churn | ~10x (+861%) |
  | Incidents | Incidents per PR | ~3x (+242.7%) |
  | Incidents | Monthly incidents | +57.9% |

- Faros's conclusions:
  - "Senior engineers don't close the quality gap."
  - "Engineering maturity doesn't protect high performers." Faros says this explicitly contradicts DORA 2025.
  - Quality must be addressed at authoring time, not downstream.
  - A Q3 2026 follow-up, "Speed Trap", exists but was not read.
  — [Faros 2026](https://www.faros.ai/research/ai-acceleration-whiplash)

**DX (getdx.com) [COI: DX sells developer-productivity measurement]**
- Q1 2026: daily AI users saved 4.72 h/week on average, and all users 3.9 h/week. — [DX Q1 2026](https://getdx.com/blog/ai-impact-report-q1-2026/)
- Q2 2026: 500+ companies, Jul 2025-Jun 2026. Heavy users are trending to 6+ h/week saved, but the "innovation ratio" (share of time on new features versus maintenance and overhead) stayed flat. In other words, saved time is not yet converting into new output. — [DX Q2 2026](https://getdx.com/blog/the-state-of-ai-impact-in-engineering-q2-2026/); [DX press release](https://getdx.com/news/dx-releases-q2-2026-state-of-ai-impact-in-engineering-report/)

**Atlassian State of DevEx 2026 [COI: Atlassian sells dev tools]**
- The share of developers reporting 10+ h/week saved by AI fell from 68% to 26% in a year. Seen via search summary only; not verified against the report. — [InfoQ](https://infoq.com/news/2026/10/atlassian-devex-2026)

**OLDER (2024-early 2025) quality-focused studies**
- Uplevel: ~800 developers. Copilot access was associated with 41% more bugs in PRs and no throughput change. The study measured access, not usage. — [CIO](https://www.cio.com/article/3540579/devs-gaining-little-if-anything-from-ai-coding-assistants.html)
- GitClear: 211M changed lines from 2020-2024. Code reuse declined and duplication rose in the AI era. Exact percentages were not verified in this pass. — [TechCrunch](https://techcrunch.com/2025/02/21/report-ai-coding-assistants-arent-a-panacea)
- GitHub's 2022-23 Copilot lab RCT found a ~56% speed increase on a single small greenfield task, as cited in the Google RCT paper. — [Paradis et al.](https://arxiv.org/abs/2410.12944) [COI: GitHub]

### Inferences
- Individual and PR-level throughput gains of ~20-35% are the most replicated finding across independent designs (Google, Cui et al., Microsoft 2026, Faros task throughput).
- Organization-level delivery (deployments, stability, incidents, innovation ratio) has not improved in step, and on several measures it has worsened. The bottleneck has moved to review, verification and integration.
- PRs merged and commits are weak proxies. PR size inflation (+51% to +154%) and churn (~10x) mean "more PRs" overstates delivered value.

### Gaps
- Jellyfish's 2025/2026 reports were not retrieved, so I have no verified figures.
- The Cui et al. heterogeneity numbers by tenure and the journal publication status were not verified because the PDF was not machine-readable here.
- Faros "Speed Trap" (Q3 2026) was not read.
- There are no RCTs of fully agentic workflows (multi-agent, background agents) with fixed tasks and objective quality measures.

## 3. Google DORA: 2025 State of AI-assisted Software Development, the AI Capabilities Model, and the 2026 ROI report

### Takeaway
DORA's core thesis is that AI is an *amplifier*: it magnifies the strengths of organizations with good foundations and the dysfunctions of struggling ones.
- In 2025, AI adoption became positively associated with delivery throughput (reversing 2024's result), but it is still associated with higher instability.
- Seven organizational capabilities predict whether AI gains materialize.
- The January 2026 ROI report frames adoption as a J-curve: an initial dip from learning and the "verification tax", then gains.
- No new 2026 annual survey report was found; the 2026 output is the ROI report.

### Cited Findings
**2025 survey**
- Survey of ~5,000 technology professionals, fielded 13 Jun-21 Jul 2025. The capabilities model also drew on 78 in-depth interviews. — [DORA 2025 report PDF](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf); [DORA AI Capabilities Model PDF](https://services.google.com/fh/files/misc/2025_dora_ai_capabilities_model.pdf)
- Adoption: 90% use AI at work, up 14 points from 2024. Median use is 2 h/day. 65% rely on AI heavily (37% "moderate", 20% "a lot", 8% "a great deal"). — [Google blog](https://blog.google/innovation-and-ai/technology/developers-tools/dora-report-2025/)
- Perceptions: >80% say AI improved their productivity, and 59% report a positive effect on code quality. — [Google blog](https://blog.google/innovation-and-ai/technology/developers-tools/dora-report-2025/)
- Trust: 24% trust AI "a lot" or "a great deal"; 30% trust it "a little" or "not at all". — [Google blog](https://blog.google/innovation-and-ai/technology/developers-tools/dora-report-2025/)
- Delivery: AI adoption is now linked to higher software delivery throughput, reversing 2024. — [Google blog](https://blog.google/innovation-and-ai/technology/developers-tools/dora-report-2025/)
- Stability: "AI improves throughput, but often at the cost of stability if your foundation isn't solid." — [DORA capabilities model](https://services.google.com/fh/files/misc/2025_dora_ai_capabilities_model.pdf) (via search summary)
- The report defines seven team archetypes, for example "Harmonious high-achievers" and "Legacy bottleneck". — [Google blog](https://blog.google/innovation-and-ai/technology/developers-tools/dora-report-2025/)

**OLDER: DORA 2024**
- AI adoption was associated with a ~7.2% reduction in delivery stability per 25% increase in adoption. — [Ajay Kumar summary](https://www.ajayk.sh/blog/devops-still-matters-ai-era-dora-2026/)

**DORA AI Capabilities Model (released Dec 2025)**
- Seven capabilities that amplify AI's benefits — [DORA AI Capabilities Model PDF](https://services.google.com/fh/files/misc/2025_dora_ai_capabilities_model.pdf):
  1. Clear and communicated AI stance/policy
  2. Healthy data ecosystems
  3. AI-accessible internal data
  4. Strong version control practices, including rollback and revert proficiency
  5. Working in small batches
  6. User-centric focus
  7. Quality internal platforms
- Secondary summaries paraphrase these as clarifying and socializing AI policies, connecting AI to internal context, prioritizing foundational practices, fortifying safety nets, investing in the internal platform, and focusing on end users. They also say AI-accessible internal data "magnifies the positive impact" of AI. — [Scrum.org summary](https://www.scrum.org/resources/blog/dora-report-2025-summary-state-ai-assisted-software-development)
- InfoQ independently names three of the seven: quality internal platform, version control practices, and AI-accessible internal data. — [InfoQ](https://www.infoq.com/news/2026/05/dora-roi-ai-assisted-dev-report/)

**"The ROI of AI-assisted Software Development" (2026.01; covered by InfoQ May 2026)**
- J-curve: an initial productivity dip from the learning curve, the "verification tax" of reviewing AI code, and the need to adapt testing and change approval to higher code volume. Leaders who read the dip as failure risk defunding before the payoff. — [InfoQ](https://www.infoq.com/news/2026/05/dora-roi-ai-assisted-dev-report/)
- Recommendations — [InfoQ](https://www.infoq.com/news/2026/05/dora-roi-ai-assisted-dev-report/):
  - Invest in automated testing, CI and small batch sizes to absorb the "instability tax".
  - Budget for governance, verification and upskilling.
  - Retain and train existing staff rather than cutting headcount.
  - Treat year one as foundation-building, with compounding gains in years 2-3.
- The headline ROI figures are illustrative model outputs, not measurements. The example is a 500-person organization with ~$11.6M first-year return on ~$8.4M investment (~39% ROI, ~8-month payback) and a change failure rate assumed to rise from 5% to 6%. DORA calls the model "a high-uncertainty estimate". — [InfoQ](https://www.infoq.com/news/2026/05/dora-roi-ai-assisted-dev-report/); [Google Cloud report page](https://cloud.google.com/resources/content/dora-roi-of-ai-assisted-software-development)
- [COI] DORA is run by Google Cloud, which sells AI coding tools (Gemini). The ROI report also cites Google Cloud's own customer-ROI data (727% average 3-year ROI), which is not a general finding. — [InfoQ](https://www.infoq.com/news/2026/05/dora-roi-ai-assisted-dev-report/)

### Inferences
- DORA's capability list is the best-developed "practices that separate winners from losers" framework. It is cross-sectional survey evidence, though, and Faros's 2026 telemetry claims engineering maturity does *not* protect against the quality and incident costs. The two largest datasets therefore disagree on whether good foundations neutralize the instability tax.
- The capabilities that most directly address the observed failure modes are small batches, strong version control and rollback, and quality internal platforms with automated testing and CI. They counter larger PRs, review overload and incidents.

### Gaps
- No 2026 DORA annual survey report was located. I could not determine whether one was published in fall 2026.
- The exact capability names were verified only partly against the primary PDF (three via InfoQ, the rest via secondary summary).
- Effect sizes for each capability's moderating effect were not extracted.

## 4. Developer surveys: Stack Overflow 2025/2026 and JetBrains 2025/2026

### Takeaway
Usage is near-saturated: ~83-85% of developers use AI, and most of them daily. Trust is low and conditional: developers trust AI mainly when output is easy to verify. Perceived productivity is high, roughly 70-80% of regular users report gains. The 2026 surveys also show the costs: more time reviewing (58%) and rewriting (42%) AI code, and reduced sense of code ownership.

### Cited Findings
**Stack Overflow 2025 (49,000+ responses, 177 countries; released 29 Jul 2025)**
- Adoption: 84% use or plan to use AI tools.
- Trust: 46% distrust AI accuracy and 33% trust it. Distrust rose from 31% in 2024.
- Top frustrations: "AI solutions that are almost right, but not quite" (66%); "debugging AI-generated code is more time-consuming" (~45%).
— [Stack Overflow blog](https://stackoverflow.blog/2025/07/29/developers-remain-willing-but-reluctant-to-use-ai-the-2025-developer-survey-results-are-here/); [The Register](https://www.theregister.com/2025/07/29/coders_are_using_ai_tools/)

**Stack Overflow 2026 (30,000+ respondents, 169 countries; released 6 Oct 2026)**
- Usage — [SO press release](https://stackoverflow.co/company/press/archive/stack-overflow-annual-developer-survey-ai-trust-conditional/); [SO 2026 AI](https://survey.stackoverflow.co/2026/ai):
  - 66% use coding assistants or agents, 63% use chat tools, 26.2% use automated agent workflows, and 17.2% use no AI.
  - Of daily users, 31% spend 4+ h/day with AI and ~80% at least 1 h/day.
- Agent users: Claude Code 66%, GitHub Copilot 59%. — [SO 2026 AI](https://survey.stackoverflow.co/2026/ai)
- Trust is conditional — [SO 2026 AI](https://survey.stackoverflow.co/2026/ai); [SO press release](https://stackoverflow.co/company/press/archive/stack-overflow-annual-developer-survey-ai-trust-conditional/):
  - 48% trust AI only when they can easily validate it.
  - 16% trust it for most tasks that are not important decisions.
  - 6.6% trust it for important decisions.
  - 78.7% say source attribution matters.
- Top uses (n=12,547): code in a familiar area 69.3%, debugging and refactoring 63.8%, tests 58.1%, code in an unfamiliar area 56.0%. — [SO 2026 AI](https://survey.stackoverflow.co/2026/ai)
- Usefulness ratings: implementation ~70-74%, debugging ~66%, design ~49-50%, communication ~35-45%. The press release and the survey page give slightly different numbers. — [SO press release](https://stackoverflow.co/company/press/archive/stack-overflow-annual-developer-survey-ai-trust-conditional/); [SO 2026 AI](https://survey.stackoverflow.co/2026/ai)
- Only 24% say their organization has approved tools or an official AI policy. — [SO press release](https://stackoverflow.co/company/press/archive/stack-overflow-annual-developer-survey-ai-trust-conditional/)
- 17.1% avoid AI out of concern about losing job skills. — [SO 2026 AI](https://survey.stackoverflow.co/2026/ai)
- Conflict on the trust trend: the press release says trust fell for three years and has now shifted to "conditional acceptance", while the survey overview reportedly describes trust rising from 31%. This was not reconciled. — [search summary of SO pages](https://survey.stackoverflow.co/2026/ai/data/ai-trust)

**JetBrains State of Developer Ecosystem 2025 (24,534 developers, 194 countries, fielded Apr-Jun 2025)**
- 85% regularly use AI and ~15% have never used it. — [JetBrains blog](https://blog.jetbrains.com/research/2025/10/state-of-developer-ecosystem-2025/); [heise](https://heise.de/-10771317); [@IT](https://atmarkit.itmedia.co.jp/ait/articles/2510/20/news030.html)
- 62% rely on at least one AI coding assistant. Nearly 90% of users report saving at least 1 h/week, and about 1 in 5 save the equivalent of a full workday (8+ h) per week. — [heise](https://heise.de/-10771317); [daily.dev summary](https://app.daily.dev/posts/the-state-of-developer-ecosystem-2025-coding-in-the-age-of-ai-new-productivity-metrics-and-changi-basmjrpk0)
- [COI] JetBrains sells AI tools (Junie, AI Assistant).

**JetBrains State of Developer Ecosystem 2026 (reported by SD Times, 24 Nov 2026)** — [SD Times](https://sdtimes.com/?p=61858)
- More than half of respondents use coding agents for >60% of their work tasks.
- 58% spend more time reviewing code, and 42% more time correcting or rewriting it.
- About three-quarters of regular AI users report increased productivity.
- 46% say their sense of code ownership decreased over the past year because of AI.
- Belief that AI produces better solutions than their own: 60% of agent users with 1-2 years of experience versus 47% of those with 16+ years.

### Inferences
- The survey picture is "high use, high perceived benefit, low and conditional trust, rising verification burden". The fact that trust tracks verifiability is itself a practice signal: developers get the most from AI where output is cheap to check (tests, familiar code, local runs).
- Junior developers' higher confidence that AI beats their own solutions, combined with Anthropic's skill-formation RCT (Section 5), suggests a risk of over-reliance among less experienced developers.

### Gaps
- Stack Overflow 2025 and 2026 self-reported productivity percentages were not captured.
- JetBrains 2026 sample size and time-saved figures were not in the SD Times summary.

## 5. Vendor-published studies (Anthropic, GitHub, OpenAI) and their credibility

### Takeaway
Anthropic has published the most detailed vendor evidence:
- Self-reported internal productivity gains (~50%).
- An observational fixed-effects study with a 5x rise in commits per engineer and no measured quality drop on revert/deletion proxies.
- A rigorous RCT showing AI *harms skill formation* without a significant speed gain on an unfamiliar library.

All of this comes from a company with an obvious interest in showing benefit and an atypical, AI-saturated workforce. The skill-formation RCT, which cuts against Anthropic's commercial interest, is arguably the most credible.

### Cited Findings
**Anthropic, "How AI is transforming work at Anthropic" (survey Aug 2025; published Dec 2025) [COI]**
- 132 engineers and researchers surveyed, plus 53 interviews and internal Claude Code usage data.
- Self-reported usage rose from 28% of daily work (12 months earlier) to 59%, and the productivity boost from +20% to +50%.
- Engineers can "fully delegate" only 0-20% of their work, mostly easily verifiable or "boring" tasks.
- AI enables new work that was not cost-effective before (papercuts, nice-to-have tools).
- Concerns: skill atrophy and reduced collaboration.
— [Anthropic](https://www.anthropic.com/research/how-ai-is-transforming-work-at-anthropic)

**Anthropic, "Employment at Anthropic" (2026; TechCrunch coverage 17 Oct 2026) [COI]** — [Anthropic](https://www.anthropic.com/research/employment-at-anthropic); [TechCrunch](https://techcrunch.com/2026/10/17/anthropic-says-its-workforce-has-become-less-junior-and-is-spending-more-time-in-meetings/)
- Code commits per engineer are ~5x their level six months earlier. By Aug 2026, agents worked ~6 hours per human work hour in interactive sessions.
- Fixed-effects adopter study: 192 adopters versus 74 non-adopters, with treatment defined as the first month with ≥5 agentic sessions.
  - Code added rose sharply after adoption.
  - Engineers who moved to fully autonomous agents were already on steeper trajectories (selection).
- Quality: agent-written and human-written code by the same person, in the same month and directory, showed no difference in rates of lines removed or reverted. Proxies were 90-day deletions, bug-fix deletions, reverts, lint suppressions and skipped tests. The authors note AI errors may be harder to detect.
- ~80% of interactive Claude session time is idle, waiting for human input. The human is the bottleneck.
- Survey agreement that work processes make them productive rose from 44% (late 2024) to 58% (Nov 2025) to 75% (Apr 2026); the question wording changed, so the figures are not directly comparable. In Apr 2026, 27% described productivity gains and 20% described a shift from doing the work to managing Claudes.
- Junior share of technical hires fell from 27% to 9%. Median meeting time is up 20% year over year.
- Caveats stated by Anthropic: non-random adoption, more code ≠ better outcomes, rapid company growth as a confounder, and an atypical firm.

**Anthropic skill-formation RCT (29 Jan 2026) [COI, but finding is adverse to vendor]** — [Anthropic](https://www.anthropic.com/research/AI-assistance-coding-skills); [arXiv 2601.20245](https://www.arxiv.org/pdf/2601.20245)
- 52 Python engineers learning the unfamiliar Trio async library.
- Quiz scores: AI group ~50% versus hand-coding group ~67% (Cohen's d=0.738, p=0.01). The largest gap was on debugging questions.
- The AI group was ~2 minutes faster, which was not significant.
- Participants who used AI for explanations and conceptual questions scored higher. Heavy delegators (code generation or debugging) averaged <40%.
- Caveats: small sample, short horizon, one library.

**GitHub (Microsoft)**
- The widely cited 2022-23 lab RCT found ~56% faster completion of a single small task. — [cited in Paradis et al.](https://arxiv.org/abs/2410.12944) [COI; OLDER; narrow greenfield task]
- Microsoft researchers' 2026 rollout paper (+24% merged PRs) is the strongest Microsoft-affiliated evidence (Section 2). — [arXiv 2607.01418](https://arxiv.org/abs/2607.01418) [COI]

### Inferences
- Credibility ranking of vendor evidence:
  1. Preregistered-style RCTs whose results cut against the vendor (Anthropic skill formation).
  2. Large quasi-experiments with stated identification strategies (Microsoft rollout; Anthropic fixed effects).
  3. Self-reports from employees of AI companies, which are least credible given METR's and Stanford's documented overestimation.
- "Commits per engineer 5x" and "merged PRs +24%" are output-volume metrics. Given PR-size inflation and the "task substitution" METR found (≈44% of AI-assisted PRs were work that would not otherwise have been done), these overstate value.

### Gaps
- The Anthropic Economic Index coding-specific reports (e.g., automation versus augmentation shares in Claude Code, startup versus enterprise usage) were not retrieved in this pass.
- No OpenAI Codex usage or productivity data was retrieved.
- No independent replication of Anthropic's internal quality-proxy result was found.

## 6. Factors and practices that predict gains or slowdowns

### Takeaway
Gains are largest for the following, and shrink, vanish or reverse otherwise (large, mature, tacit-context codebases worked on by experts; unverified output; big batches; weak review/testing/rollback infrastructure):
- Simple, well-specified, easily verifiable, greenfield or low-context tasks.
- Less experienced developers, or developers in unfamiliar code (for speed; at a cost in learning).
- Teams whose delivery system can absorb more change: small batches, strong version control and rollback, automated testing and CI, good internal platforms, AI-accessible internal context, and a clear AI policy.

Review and verification capacity is the binding constraint in most organizations.

### Cited Findings
**Task type and complexity**
- Stanford: low-complexity greenfield +30-40%; high-complexity brownfield 0-10%, sometimes negative. — [Larridin](https://larridin.com/blog/ai-productivity-greenfield-vs-legacy)
- DORA ROI report: ≥35% gains on simple greenfield work versus ≤10% on complex legacy work. — [InfoQ](https://www.infoq.com/news/2026/05/dora-roi-ai-assisted-dev-report/)
- Anthropic engineers fully delegate mainly "easily verifiable" or "boring" tasks (0-20% of work). — [Anthropic](https://www.anthropic.com/research/how-ai-is-transforming-work-at-anthropic)
- Developers rate AI most useful for implementation and debugging (≥66-74%) and least for design (~50%) and communication. — [SO 2026](https://stackoverflow.co/company/press/archive/stack-overflow-annual-developer-survey-ai-trust-conditional/)

**Codebase familiarity, size and maturity (tacit context)**
- METR 2025: the slowdown was larger where developers had high prior exposure, in repos ~10 years old with >1.1M LOC, and where AI lacked implicit context (e.g., backward compatibility). — [arXiv HTML](https://arxiv.org/html/2507.09089v2)
- DORA: AI-accessible internal data (connecting AI to internal context) is one of the seven amplifying capabilities. — [Scrum.org](https://www.scrum.org/resources/blog/dora-report-2025-summary-state-ai-assisted-software-development); [InfoQ](https://www.infoq.com/news/2026/05/dora-roi-ai-assisted-dev-report/)

**Developer experience and seniority**
- Cui et al.: less experienced developers adopted more and gained more. — [Demirer et al.](https://www.mertdemirer.com/Papers/Demirer_AI_productivity.pdf)
- Faros 2026: senior engineers "don't close the quality gap". — [Faros 2026](https://www.faros.ai/research/ai-acceleration-whiplash)
- JetBrains 2026: 60% of junior agent users versus 47% of 16+-year veterans think AI beats their own solutions. — [SD Times](https://sdtimes.com/?p=61858)
- Anthropic RCT: AI use on an unfamiliar library cut mastery (quiz 50% vs 67%) with no significant speed gain. Conceptual-question usage preserved learning. — [Anthropic](https://www.anthropic.com/research/AI-assistance-coding-skills)

**Review overhead and verification ("verification tax")**
- Faros: PR review time +91% (2025) and ~5x (2026); PR size +51-154%. — [Faros 2025](https://www.faros.ai/blog/ai-productivity-paradox-report-2025); [Faros 2026](https://www.faros.ai/research/ai-acceleration-whiplash)
- JetBrains 2026: 58% spend more time reviewing and 42% more time rewriting. — [SD Times](https://sdtimes.com/?p=61858)
- METR 2025: <44% of generations accepted; ~9% of time spent reviewing and cleaning AI output. — [arXiv HTML](https://arxiv.org/html/2507.09089v2)
- Stack Overflow 2025: 66% cite "almost right" output. — [SO blog](https://stackoverflow.blog/2025/07/29/developers-remain-willing-but-reluctant-to-use-ai-the-2025-developer-survey-results-are-here/)
- Stack Overflow 2026: trust is concentrated where output can be easily validated (48%). — [SO 2026](https://survey.stackoverflow.co/2026/ai)
- Anthropic: ~80% of interactive agent time is idle, waiting on humans. — [Anthropic](https://www.anthropic.com/research/employment-at-anthropic)

**Tool skill, learning curve and workflow**
- METR 2025 developers had only a few dozen hours of Cursor use, and METR flags learning effects as a caveat. — [METR blog](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/)
- DORA ROI: a J-curve dip before gains. — [InfoQ](https://www.infoq.com/news/2026/05/dora-roi-ai-assisted-dev-report/)
- METR transcripts: higher agent concurrency was associated with a higher time-savings factor (correlational). — [METR note](https://metr.org/notes/2026-02-17-exploratory-transcript-analysis-for-estimating-time-savings-from-coding-agents/)
- Microsoft: uptake spreads through social networks, and retention is tied to coding activity. — [arXiv 2607.01418](https://arxiv.org/abs/2607.01418)

**Organizational practices**
- DORA's seven capabilities (AI policy, data ecosystems, AI-accessible internal data, version control and rollback, small batches, user focus, internal platforms) amplify gains. — [DORA AI Capabilities Model](https://services.google.com/fh/files/misc/2025_dora_ai_capabilities_model.pdf)
- DORA recommends automated testing, CI and small batches to absorb instability, plus budget for verification and upskilling. — [InfoQ](https://www.infoq.com/news/2026/05/dora-roi-ai-assisted-dev-report/)
- Contradicting DORA, Faros says maturity does not protect and recommends shifting quality left to the authoring stage. — [Faros 2026](https://www.faros.ai/research/ai-acceleration-whiplash)
- Only 24% of Stack Overflow 2026 respondents report organizational approved tools or an official AI policy. — [SO press release](https://stackoverflow.co/company/press/archive/stack-overflow-annual-developer-survey-ai-trust-conditional/)
- DX: time saved does not automatically become feature output (flat innovation ratio). Organizations must deliberately redeploy the time. — [DX Q2 2026](https://getdx.com/blog/the-state-of-ai-impact-in-engineering-q2-2026/)

### Inferences
- Practical predictors of gain, synthesized across studies:
  1. Decompose work into small, well-specified, independently verifiable tasks.
  2. Invest in fast automated verification (tests, CI, linters) so review is not the bottleneck.
  3. Keep PRs small despite AI's tendency to inflate them.
  4. Give agents explicit codebase context (docs, conventions, internal data) to substitute for tacit knowledge.
  5. Expect and budget for a learning dip.
  6. In learning situations, use AI for explanation rather than wholesale delegation.
- Expert-on-familiar-mature-codebase is the configuration with the weakest evidence of benefit. Those developers should target AI at peripheral, verifiable, or "wouldn't otherwise do it" tasks.

### Gaps
- No study isolates the causal effect of specific practices (e.g., context files, test-first prompting, agent concurrency). All practice evidence is correlational or survey-based.
- Language and ecosystem popularity effects reported in Stanford talks were not verified in this pass.

## 7. Perception vs reality gaps

### Takeaway
Developers and experts systematically overestimate AI speedups. The cleanest example is METR 2025: developers predicted +24%, believed afterwards they were 20% faster, and were measured 19% slower. Stanford reports a ~30-percentage-point average gap between self-reported and measured productivity. At organizational scale, more than 80% perceive productivity gains while delivery stability, incidents and feature-time share fail to improve. There is one counterexample: in METR's Jan 2026 transcript analysis, staff self-estimates were *below* the judge's (upper-bound) estimates.

### Cited Findings
- METR 2025: forecast +24%, post-hoc belief +20%, measured −19%. Economists and ML experts predicted 38-39%. — [arXiv 2507.09089](https://arxiv.org/abs/2507.09089)
- METR 2026: "developer self-reported speedups can be quite unreliable". METR still relied partly on participant interviews to judge that speedups have likely grown. — [METR update](https://metr.org/blog/2026-02-24-uplift-update/)
- Stanford: an average ~30pp gap between self-reported and measured productivity, and only about one-third of developers can correctly estimate their own productivity quartile. — [Larridin](https://larridin.com/blog/ai-productivity-greenfield-vs-legacy)
- DORA 2025: >80% report productivity gains, yet AI remains associated with delivery instability. — [Google blog](https://blog.google/innovation-and-ai/technology/developers-tools/dora-report-2025/); [DORA capabilities model](https://services.google.com/fh/files/misc/2025_dora_ai_capabilities_model.pdf)
- Faros 2026: task throughput +33.7% while deployments per week fell 11.7% and incidents rose. — [Faros 2026](https://www.faros.ai/research/ai-acceleration-whiplash)
- DX Q2 2026: 6+ h/week saved for heavy users, but a flat innovation ratio. — [DX](https://getdx.com/blog/the-state-of-ai-impact-in-engineering-q2-2026/)
- Atlassian 2026: developers reporting 10+ h/week saved fell from 68% to 26% year over year, possibly a recalibration of perception. — [InfoQ](https://infoq.com/news/2026/10/atlassian-devex-2026)
- Anthropic: self-reported +50% (Dec 2025) with no measured time comparison. In the skill-formation RCT, the AI group's speed gain was ~2 minutes and not significant. — [Anthropic work study](https://www.anthropic.com/research/how-ai-is-transforming-work-at-anthropic); [Anthropic skills RCT](https://www.anthropic.com/research/AI-assistance-coding-skills)
- Counterexample: METR's Jan 2026 transcript analysis found all 7 staff self-estimates of daily speedup were *below* the bootstrapped judge estimates. The judge is an acknowledged upper bound biased toward longer no-AI times. — [METR note](https://metr.org/notes/2026-02-17-exploratory-transcript-analysis-for-estimating-time-savings-from-coding-agents/)

### Inferences
- Self-reports and vendor surveys should be discounted heavily. A reasonable prior from the evidence is measured individual gains of ~10-30% on suitable work, set against self-reports of 20-50%+.
- The gap likely comes from several sources:
  - Effort feels lower (less typing and searching) even when wall-clock time does not drop.
  - Waiting and review time goes unnoticed.
  - Developers count "would not have done it" work as speedup.
  - Downstream costs (review, incidents, rework) fall on others or arrive later.
- Organizations should measure outcomes (cycle time, change failure rate, incidents, feature share) rather than adoption, hours saved, or PR counts.

### Gaps
- No 2026 RCT directly compares perceived and measured speed with current agentic tools. METR's redesigned study, which would provide this, had not reported by Dec 2026 as far as I found.
