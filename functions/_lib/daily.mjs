import { getDailyCache, getLatestDailyCache, pruneDailyCache, saveDailyCache } from "./db.mjs";
import {
  extractChatCompletionJson,
  extractResponseJson,
  resolveOpenAIChatCompletionsUrl,
  resolveOpenAIConfig,
  resolveOpenAIResponsesUrl
} from "./openai.mjs";

const DEFAULT_TOPIC = "ai";
const DAILY_WORD_POOL_COUNT = 60;
const DAILY_WORD_SESSION_SIZE = 10;
const DAILY_INTRO_MAX_ITEMS = 8;
const DAILY_CACHE_RETENTION_DAYS = 60;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 8_000;
const DEFAULT_INTRO_TIMEOUT_MS = 15_000;

async function runWithTimeout(timeoutMs, work) {
  const controller = new AbortController();
  const duration = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_UPSTREAM_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), duration);
  try {
    return await work(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
const CET4_WORDS = parseWordList(`
abandon|放弃
ability|能力
abroad|在国外
absence|缺席
absolute|绝对的
absorb|吸收
academic|学术的
access|进入；使用权
accident|事故
account|账户；说明
accurate|准确的
achieve|实现
active|积极的
adapt|适应
advance|前进；进步
advantage|优势
affect|影响
afford|负担得起
agency|机构
agenda|议程
agriculture|农业
alarm|警报
alternative|替代的
amazing|惊人的
amount|数量
analysis|分析
annual|每年的
anxiety|焦虑
apparent|明显的
approach|方法；接近
appropriate|合适的
argument|争论
arrange|安排
article|文章
aspect|方面
assist|帮助
assume|假设
attempt|尝试
attitude|态度
available|可获得的
average|平均的
benefit|好处
biology|生物学
brief|简短的
budget|预算
campaign|活动
capacity|能力；容量
career|职业
challenge|挑战
character|性格；角色
chemical|化学的
circumstance|情况
citizen|公民
combine|结合
comment|评论
commercial|商业的
community|社区
compare|比较
complex|复杂的
concept|概念
concern|担忧；涉及
condition|条件；状况
confidence|信心
confirm|确认
conflict|冲突
consume|消费
contact|联系
context|背景
contrast|对比
contribute|贡献
convenient|方便的
creative|有创造力的
current|当前的
decline|下降；拒绝
define|定义
deliver|递送；发表
demand|需求
depend|依赖
describe|描述
detail|细节
device|设备
digital|数字的
direct|直接的
display|展示
domestic|国内的
economy|经济
effective|有效的
effort|努力
element|元素
emergency|紧急情况
emotion|情绪
encourage|鼓励
energy|能源
environment|环境
evidence|证据
exchange|交换
experience|经验；经历
experiment|实验
expert|专家
explain|解释
feature|特征；功能
financial|金融的
focus|聚焦
frequent|频繁的
function|功能
generation|一代
global|全球的
graduate|毕业
habit|习惯
identify|识别
impact|影响
improve|改善
include|包括
increase|增加
individual|个人
industry|产业
influence|影响
inform|通知
issue|问题
knowledge|知识
local|本地的
maintain|保持
major|主要的
manage|管理
material|材料
method|方法
modern|现代的
obvious|明显的
opportunity|机会
organize|组织
participate|参与
particular|特定的
pattern|模式
performance|表现
policy|政策
population|人口
positive|积极的
practice|实践
pressure|压力
previous|之前的
process|过程
produce|生产
project|项目
purpose|目的
quality|质量
recommend|推荐
reduce|减少
reflect|反映
regular|定期的
relationship|关系
require|需要
resource|资源
respond|回应
responsible|负责的
result|结果
security|安全
significant|重要的
solution|解决方案
specific|具体的
strategy|策略
technology|技术
`)
const CET6_WORDS = parseWordList(`
abrupt|突然的
abstract|抽象的
accelerate|加速
accommodate|容纳；适应
accumulate|积累
acknowledge|承认
adaptation|适应；改编
adequate|足够的
adjacent|相邻的
administration|管理；行政
advocate|提倡
ambiguous|模棱两可的
analogy|类比
anticipate|预期
apparatus|装置
appreciate|欣赏；感激
arbitrary|任意的
architecture|建筑；架构
artificial|人工的
assemble|组装
assert|断言
assessment|评估
attribute|属性；归因于
authentic|真实的
autonomous|自主的
beneficial|有益的
bias|偏见
breakthrough|突破
cease|停止
coherent|连贯的
coincide|同时发生
collaborate|协作
commence|开始
compatible|兼容的
compensate|补偿
compile|编译；汇编
comprehensive|全面的
concede|承认；让步
consequence|后果
conservative|保守的
consistent|一致的
constitute|构成
constraint|限制
contemporary|当代的
contradict|反驳；矛盾
controversial|有争议的
conventional|传统的
coordinate|协调
correspond|对应；通信
crucial|关键的
cumulative|累积的
deduce|推断
deficiency|缺陷
deliberate|故意的；深思熟虑的
demonstrate|证明；展示
denote|表示
derive|获得；源自
detect|检测
deviation|偏离
dilemma|困境
dimension|维度
discrete|离散的
discriminate|区分；歧视
displace|取代
distort|扭曲
diverse|多样的
dominant|占主导的
duration|持续时间
elaborate|详细说明
eliminate|消除
empirical|经验的；实证的
enhance|增强
equivalent|等价的
ethical|伦理的
evaluate|评估
evolve|进化；发展
exclude|排除
explicit|明确的
facilitate|促进
feasible|可行的
fluctuate|波动
framework|框架
fundamental|基本的
generate|生成
hierarchy|层级
hypothesis|假设
identical|相同的
implicit|隐含的
incentive|激励
inevitable|不可避免的
infer|推断
infrastructure|基础设施
inherent|固有的
innovation|创新
integrate|整合
interpret|解释
intervene|干预
intrinsic|内在的
justify|证明合理
manipulate|操控
marginal|边缘的
mechanism|机制
mediate|调解；影响
modify|修改
mutual|相互的
neutral|中立的
notion|概念
objective|客观的；目标
obstacle|障碍
obtain|获得
paradox|悖论
parameter|参数
persist|持续
perspective|视角
phenomenon|现象
preliminary|初步的
priority|优先事项
proportion|比例
protocol|协议
qualitative|定性的
quantitative|定量的
rational|理性的
reinforce|加强
relevant|相关的
reluctant|不情愿的
resolve|解决
restore|恢复
retain|保留
scenario|场景
simulate|模拟
sophisticated|复杂精密的
subsequent|随后的
substitute|替代
subtle|微妙的
substantial|大量的
`)

export async function getDailyData(env, options = {}) {
  const now = options.now || new Date();
  const fetcher = options.fetcher || fetch;
  const upstreamTimeoutMs = Number(options.upstreamTimeoutMs) || DEFAULT_UPSTREAM_TIMEOUT_MS;
  const introTimeoutMs = Number(options.introTimeoutMs) || DEFAULT_INTRO_TIMEOUT_MS;
  const force = Boolean(options.force);
  const allowGenerate = options.allowGenerate !== false;
  const topic = normalizeDailyTopic(options.topic);
  const dateKey = getDateKey(now);
  const githubSource = getTopicCacheSource("github", topic);
  const papersSource = getTopicCacheSource("papers", topic);
  const currentCache = mapCacheRows(await getDailyCache(env, dateKey));
  const pruneCutoff = getDateKey(new Date(now.getTime() - DAILY_CACHE_RETENTION_DAYS * 24 * 60 * 60 * 1000));

  let [, githubResult, papersResult] = await Promise.all([
    pruneDailyCache(env, pruneCutoff),
    resolveDailySource(
      env,
      dateKey,
      githubSource,
      force ? null : currentCache[githubSource],
      () => fetchGithubTrending(env, fetcher, now, topic, upstreamTimeoutMs, introTimeoutMs),
      allowGenerate,
      force ? "refreshed" : "generated"
    ),
    resolveDailySource(
      env,
      dateKey,
      papersSource,
      force ? null : currentCache[papersSource],
      () => fetchPaperRecommendations(env, fetcher, topic, upstreamTimeoutMs, introTimeoutMs),
      allowGenerate,
      force ? "refreshed" : "generated"
    )
  ]);

  const upgradeTasks = [];
  if (githubResult.status === "hit" && needsIntroUpgrade(githubResult.payload)) {
    upgradeTasks.push(
      enrichDailyItemsWithChineseIntro(env, fetcher, "github", topic, githubResult.payload, introTimeoutMs).then(async (upgraded) => {
        if (hasChineseIntro(upgraded)) {
          await saveDailyCache(env, dateKey, githubSource, upgraded);
          githubResult = { payload: upgraded, status: "upgraded" };
        }
      })
    );
  }

  if (papersResult.status === "hit" && needsIntroUpgrade(papersResult.payload)) {
    upgradeTasks.push(
      enrichDailyItemsWithChineseIntro(env, fetcher, "paper", topic, papersResult.payload, introTimeoutMs).then(async (upgraded) => {
        if (hasChineseIntro(upgraded)) {
          await saveDailyCache(env, dateKey, papersSource, upgraded);
          papersResult = { payload: upgraded, status: "upgraded" };
        }
      })
    );
  }
  if (upgradeTasks.length) {
    await Promise.all(upgradeTasks);
  }

  const hasUsableWordsCache = !force && isDailyWordsCacheUsable(currentCache.words);
  const wordsPayload = hasUsableWordsCache ? currentCache.words : buildDailyWords(dateKey);
  if (!hasUsableWordsCache) {
    await saveDailyCache(env, dateKey, "words", wordsPayload);
  }
  const wordsStatus = hasUsableWordsCache ? "hit" : currentCache.words ? (force ? "refreshed" : "upgraded") : "generated";

  return {
    dateKey,
    topic,
    generatedAt: new Date().toISOString(),
    github: githubResult.payload,
    papers: papersResult.payload,
    words: wordsPayload,
    cache: {
      github: githubResult.status,
      papers: papersResult.status,
      words: wordsStatus
    }
  };
}

export function buildDailyWords(dateKey) {
  return {
    dateKey,
    cet4: pickDailyWords(CET4_WORDS, dateKey + ":cet4", DAILY_WORD_POOL_COUNT),
    cet6: pickDailyWords(CET6_WORDS, dateKey + ":cet6", DAILY_WORD_POOL_COUNT),
    examWindow: getNextCetWindow(dateKey),
    note: "CET 笔试通常安排在 6 月和 12 月，具体日期以官方报名通知为准。"
  };
}

async function resolveDailySource(env, dateKey, source, currentPayload, loader, allowGenerate = true, generatedStatus = "generated") {
  if (currentPayload) {
    return { payload: currentPayload, status: "hit" };
  }

  if (!allowGenerate) {
    const latest = await getLatestDailyCache(env, source);
    return {
      payload: latest ? latest.payload : [],
      status: latest ? "stale" : "empty"
    };
  }

  try {
    const payload = await loader();
    // 空结果不写入当日缓存，避免一次抓取失败把整个领域“毒化”一整天。
    if (Array.isArray(payload) && payload.length) {
      await saveDailyCache(env, dateKey, source, payload);
    }
    return { payload, status: generatedStatus };
  } catch (error) {
    const latest = await getLatestDailyCache(env, source);
    return {
      payload: latest ? latest.payload : [],
      status: latest ? "stale" : "empty"
    };
  }
}

async function fetchGithubTrending(env, fetcher, now, topic, upstreamTimeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS, introTimeoutMs = DEFAULT_INTRO_TIMEOUT_MS) {
  const since = getDateKey(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000));
  const queryText = buildPlainSearchQuery(topic);
  const queries = [
    `${queryText} created:>=${since} stars:>10 fork:false archived:false`,
    `${queryText} pushed:>=${since} stars:>30 fork:false archived:false`
  ];
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "SparkBox/1.0"
  };
  if (env && env.GITHUB_TOKEN) {
    headers.Authorization = "Bearer " + env.GITHUB_TOKEN;
  }

  const bodies = await Promise.all(
    queries.map((query) =>
      runWithTimeout(upstreamTimeoutMs, async (signal) => {
        const url =
          "https://api.github.com/search/repositories?q=" +
          encodeURIComponent(query) +
          "&sort=stars&order=desc&per_page=8";
        const response = await fetcher(url, { headers, signal });
        if (!response.ok) {
          throw new Error("GitHub request failed.");
        }
        return response.json();
      })
    )
  );

  const byName = new Map();
  bodies.forEach((body) => {
    (body.items || []).forEach((repo) => {
      if (!repo || repo.fork || repo.archived || byName.has(repo.full_name)) {
        return;
      }
      byName.set(repo.full_name, normalizeGithubRepo(repo));
    });
  });

  const items = Array.from(byName.values())
    .sort((a, b) => b.stars - a.stars || String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, 8);
  return enrichDailyItemsWithChineseIntro(env, fetcher, "github", topic, items, introTimeoutMs);
}

async function fetchPaperRecommendations(env, fetcher, topic, upstreamTimeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS, introTimeoutMs = DEFAULT_INTRO_TIMEOUT_MS) {
  const results = [];
  const arxivError = await appendArxivPapers(fetcher, results, topic, upstreamTimeoutMs);
  const arxivCount = results.length;
  // arXiv 结果足够时只补充少量社区热度论文；arXiv 失败或结果太少时用 Hugging Face 兜底。
  const huggingFaceLimit = arxivCount >= 3 ? 3 : 8;
  const hfError = await appendHuggingFacePapers(fetcher, results, huggingFaceLimit, upstreamTimeoutMs);
  const byUrl = new Map();
  results.forEach((paper) => {
    if (!byUrl.has(paper.url)) {
      byUrl.set(paper.url, paper);
    }
  });

  if (!byUrl.size && arxivError && hfError) {
    throw arxivError;
  }

  return enrichDailyItemsWithChineseIntro(env, fetcher, "paper", topic, Array.from(byUrl.values()).slice(0, 8), introTimeoutMs);
}

async function appendArxivPapers(fetcher, results, topic, upstreamTimeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS) {
  try {
    const query = buildArxivQuery(topic);
    const url =
      "https://export.arxiv.org/api/query?search_query=" +
      encodeURIComponent(query) +
      "&start=0&max_results=8&sortBy=submittedDate&sortOrder=descending";
    const xml = await runWithTimeout(upstreamTimeoutMs, async (signal) => {
      const response = await fetcher(url, {
        headers: { "User-Agent": "SparkBox/1.0" },
        signal
      });
      if (!response.ok) {
        throw new Error("arXiv request failed.");
      }
      return response.text();
    });
    parseArxivEntries(xml).forEach((paper) => results.push(paper));
    return null;
  } catch (error) {
    return error;
  }
}

async function appendHuggingFacePapers(fetcher, results, limit, upstreamTimeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS) {
  try {
    const list = await runWithTimeout(upstreamTimeoutMs, async (signal) => {
      const response = await fetcher("https://huggingface.co/api/daily_papers", {
        headers: { "User-Agent": "SparkBox/1.0", Accept: "application/json" },
        signal
      });
      if (!response.ok) {
        throw new Error("Hugging Face JSON failed.");
      }
      return response.json();
    });
    parseHuggingFaceJsonPapers(list, limit || 4).forEach((paper) => results.push(paper));
    return null;
  } catch (error) {
    // JSON 接口失败时退回网页版解析。
  }
  try {
    const html = await runWithTimeout(upstreamTimeoutMs, async (signal) => {
      const response = await fetcher("https://huggingface.co/papers", {
        headers: { "User-Agent": "SparkBox/1.0" },
        signal
      });
      if (!response.ok) {
        throw new Error("Hugging Face request failed.");
      }
      return response.text();
    });
    parseHuggingFacePapers(html)
      .slice(0, Math.min(4, limit || 4))
      .forEach((paper) => results.push(paper));
    return null;
  } catch (error) {
    return error;
  }
}

function parseHuggingFaceJsonPapers(list, limit) {
  const papers = [];
  (Array.isArray(list) ? list : []).forEach((row) => {
    const paper = row && row.paper ? row.paper : row;
    const arxivId = String(paper.id || "").trim();
    const title = cleanText(paper.title || "");
    if (!title || !arxivId || !/^\d+(\.\d+)?(v\d+)?$/.test(arxivId)) {
      return;
    }
    const url = "https://arxiv.org/abs/" + arxivId;
    const summary = cleanText(paper.summary || "Hugging Face Daily Papers 社区热度推荐。").slice(0, 600);
    papers.push({
      id: url,
      source: "huggingface",
      title,
      authors: Array.isArray(paper.authors)
        ? paper.authors.map((author) => (author && author.name) || String(author || "")).filter(Boolean).slice(0, 6)
        : [],
      summary,
      originalSummary: summary,
      introZh: "",
      reasonZh: "",
      url,
      publishedAt: paper.publishedAt || ""
    });
  });
  return papers.slice(0, limit);
}

function normalizeGithubRepo(repo) {
  const description = cleanText(repo.description || "No description.");
  return {
    id: String(repo.id || repo.full_name),
    name: repo.name || repo.full_name,
    fullName: repo.full_name || repo.name || "",
    description,
    originalSummary: description,
    introZh: "",
    reasonZh: "",
    url: repo.html_url,
    stars: Number(repo.stargazers_count || 0),
    language: repo.language || "",
    updatedAt: repo.updated_at || "",
    owner: repo.owner && repo.owner.login ? repo.owner.login : ""
  };
}

function parseArxivEntries(xml) {
  const entries = String(xml || "").match(/<entry>[\s\S]*?<\/entry>/g) || [];
  return entries.map((entry) => {
    const id = getXmlText(entry, "id");
    const summary = cleanText(getXmlText(entry, "summary")).slice(0, 360);
    return {
      id,
      source: "arxiv",
      title: cleanText(getXmlText(entry, "title")),
      authors: (entry.match(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/g) || [])
        .map((author) => cleanText(getXmlText(author, "name")))
        .filter(Boolean)
        .slice(0, 4),
      summary,
      originalSummary: summary,
      introZh: "",
      reasonZh: "",
      url: id,
      publishedAt: getXmlText(entry, "published")
    };
  });
}

function parseHuggingFacePapers(html) {
  const matches = Array.from(String(html || "").matchAll(/href="(\/papers\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g));
  const papers = [];
  const seen = new Set();
  matches.forEach((match) => {
    const url = "https://huggingface.co" + match[1];
    const title = cleanText(stripTags(match[2]));
    if (!title || seen.has(url) || title.length < 8) {
      return;
    }
    seen.add(url);
    papers.push({
      id: url,
      source: "huggingface",
      title,
      authors: [],
      summary: "Hugging Face Daily Papers 社区热度推荐。",
      originalSummary: "Hugging Face Daily Papers 社区热度推荐。",
      introZh: "",
      reasonZh: "",
      url,
      publishedAt: ""
    });
  });
  return papers.slice(0, 4);
}

async function enrichDailyItemsWithChineseIntro(env, fetcher, type, topic, items, introTimeoutMs = DEFAULT_INTRO_TIMEOUT_MS) {
  const normalized = (items || []).map((item) => withOriginalSummary(item, type));
  if (!normalized.length) {
    return [];
  }

  let config;
  try {
    config = resolveOpenAIConfig(env || {}, {});
  } catch (error) {
    return normalized;
  }

  if (!config.apiKey) {
    return normalized;
  }

  try {
    const result = await runWithTimeout(introTimeoutMs, (signal) =>
      requestDailyChineseIntros(config, fetcher, type, topic, normalized.slice(0, DAILY_INTRO_MAX_ITEMS), signal)
    );
    const byId = new Map(
      (result.items || []).map((item) => [
        String(item.id || ""),
        {
          introZh: cleanText(String(item.introZh || "")).slice(0, 180),
          reasonZh: cleanText(String(item.reasonZh || "")).slice(0, 120)
        }
      ])
    );

    return normalized.map((item) => {
      const intro = byId.get(String(item.id || ""));
      return intro && intro.introZh
        ? Object.assign({}, item, {
            introZh: intro.introZh,
            reasonZh: intro.reasonZh
          })
        : item;
    });
  } catch (error) {
    return normalized;
  }
}

function withOriginalSummary(item, type) {
  const originalSummary = cleanText(item.originalSummary || item.description || item.summary || "");
  return Object.assign({}, item, {
    originalSummary,
    introZh: cleanText(item.introZh || ""),
    reasonZh: cleanText(item.reasonZh || ""),
    description: type === "github" ? cleanText(item.description || originalSummary) : item.description,
    summary: type === "paper" ? cleanText(item.summary || originalSummary) : item.summary
  });
}

function needsIntroUpgrade(items) {
  return (items || []).some(
    (item) => item && (typeof item.originalSummary === "undefined" || !cleanText(item.introZh || ""))
  );
}

function hasChineseIntro(items) {
  return (items || []).some((item) => item && cleanText(item.introZh || ""));
}

function isDailyWordsCacheUsable(payload) {
  return (
    payload &&
    typeof payload === "object" &&
    Array.isArray(payload.cet4) &&
    Array.isArray(payload.cet6) &&
    payload.cet4.length > DAILY_WORD_SESSION_SIZE &&
    payload.cet6.length > DAILY_WORD_SESSION_SIZE
  );
}

async function requestDailyChineseIntros(config, fetcher, type, topic, items, signal) {
  if (config.mode !== "chat") {
    try {
      return await requestDailyIntroResponses(config, fetcher, type, topic, items, signal);
    } catch (error) {
      if (config.mode === "responses" || signal?.aborted) {
        throw error;
      }
    }
  }

  return requestDailyIntroChat(config, fetcher, type, topic, items, signal);
}

async function requestDailyIntroResponses(config, fetcher, type, topic, items, signal) {
  const response = await fetcher(resolveOpenAIResponsesUrl(config), {
    method: "POST",
    signal,
    headers: {
      Authorization: "Bearer " + config.apiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: config.model,
      input: [
        { role: "system", content: getDailyIntroSystemPrompt() },
        { role: "user", content: getDailyIntroUserPrompt(type, topic, items) }
      ],
      text: {
        format: {
          type: "json_schema",
          name: "daily_radar_intro",
          strict: true,
          schema: dailyIntroSchema
        }
      }
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error("Daily intro OpenAI request failed.");
  }
  return extractResponseJson(payload);
}

async function requestDailyIntroChat(config, fetcher, type, topic, items, signal) {
  const response = await fetcher(resolveOpenAIChatCompletionsUrl(config), {
    method: "POST",
    signal,
    headers: {
      Authorization: "Bearer " + config.apiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: getDailyIntroSystemPrompt() },
        { role: "user", content: getDailyIntroUserPrompt(type, topic, items) }
      ],
      response_format: { type: "json_object" }
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error("Daily intro OpenAI request failed.");
  }
  return extractChatCompletionJson(payload);
}

const dailyIntroSchema = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      maxItems: DAILY_INTRO_MAX_ITEMS,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "introZh", "reasonZh"],
        properties: {
          id: { type: "string" },
          introZh: { type: "string", minLength: 1, maxLength: 180 },
          reasonZh: { type: "string", minLength: 1, maxLength: 120 }
        }
      }
    }
  }
};

function getDailyIntroSystemPrompt() {
  return [
    "你是一个中文技术雷达编辑。",
    "请根据项目或论文的标题、来源、作者和英文摘要，生成中文短介绍和推荐理由。",
    "不要编造未提供的具体数据，不要夸大效果。",
    "introZh 用 80 到 140 个中文字符说明它是什么、适合做什么。",
    "reasonZh 用一句中文说明为什么值得看。",
    "必须只输出 JSON：{\"items\":[{\"id\":\"...\",\"introZh\":\"...\",\"reasonZh\":\"...\"}]}。"
  ].join("");
}

function getDailyIntroUserPrompt(type, topic, items) {
  return JSON.stringify({
    type,
    topic,
    items: items.map((item) => ({
      id: String(item.id || ""),
      title: item.fullName || item.title || item.name || "",
      source: item.source || (type === "github" ? "github" : "paper"),
      authors: item.authors || [],
      meta: [item.language, item.stars ? `${item.stars} stars` : "", item.updatedAt, item.publishedAt]
        .filter(Boolean)
        .join(" · "),
      summary: String(item.originalSummary || item.description || item.summary || "").slice(0, 700)
    }))
  });
}

function getXmlText(xml, tag) {
  const match = String(xml || "").match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? decodeHtmlEntities(stripTags(match[1])) : "";
}

function stripTags(value) {
  return String(value || "").replace(/<[^>]*>/g, " ");
}

function cleanText(value) {
  return decodeHtmlEntities(String(value || "").replace(/\s+/g, " ").trim());
}

function decodeHtmlEntities(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function mapCacheRows(rows) {
  return (rows || []).reduce((map, row) => {
    map[row.source] = row.payload;
    return map;
  }, {});
}

export function normalizeDailyTopic(value) {
  const topic = String(value || DEFAULT_TOPIC)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 48);
  return topic || DEFAULT_TOPIC;
}

function getTopicCacheSource(source, topic) {
  const slug = normalizeDailyTopic(topic)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `${source}:${slug || hashString(topic).toString(36)}`;
}

function buildPlainSearchQuery(topic) {
  return normalizeDailyTopic(topic)
    .replace(/[():"'\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildArxivQuery(topic) {
  const normalized = normalizeDailyTopic(topic);
  const terms = normalized
    .split(/\s+/)
    .map((term) => term.replace(/[():"'\\]/g, "").trim())
    .filter(Boolean)
    .slice(0, 4);

  if (isAiTopic(normalized)) {
    // AI 类领域保留具体领域词（如 agent、llm、vla），只在 AI 相关分类里检索；
    // 单纯输入 ai/人工智能 时退回最新 AI 论文。
    const specific = terms.filter((term) => !/^(ai|人工智能)$/i.test(term));
    const categories = "(cat:cs.AI OR cat:cs.CL OR cat:cs.LG)";
    return specific.length
      ? specific.map((term) => `all:${term}`).join(" AND ") + " AND " + categories
      : "(cat:cs.AI OR cat:cs.CL OR cat:cs.LG OR all:ai)";
  }

  return terms.length ? terms.map((term) => `all:${term}`).join(" AND ") : "all:research";
}

function isAiTopic(topic) {
  return /(^|\s)(ai|llm|agent|machine learning|deep learning|人工智能)(\s|$)/i.test(normalizeDailyTopic(topic));
}

function parseWordList(text) {
  return String(text || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [word, meaning] = line.split("|");
      return {
        word: word.trim(),
        meaning: (meaning || "").trim()
      };
    });
}

function pickDailyWords(words, seed, count) {
  const start = hashString(seed) % words.length;
  const picks = [];
  for (let offset = 0; picks.length < count && offset < words.length * 2; offset += 1) {
    const item = words[(start + offset * 7) % words.length];
    if (!picks.some((pick) => pick.word === item.word)) {
      picks.push({
        id: item.word,
        word: item.word,
        meaning: item.meaning
      });
    }
  }
  return picks;
}

function hashString(value) {
  return Array.from(String(value || "")).reduce((hash, char) => {
    return (hash * 31 + char.charCodeAt(0)) >>> 0;
  }, 2166136261);
}

function getDateKey(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

function getNextCetWindow(dateKey) {
  const [yearText, monthText] = String(dateKey).split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  if (month < 6) {
    return `${year}年6月`;
  }
  if (month < 12) {
    return `${year}年12月`;
  }
  return `${year + 1}年6月`;
}
