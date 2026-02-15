#!/usr/bin/env node

const Anthropic = require("@anthropic-ai/sdk").default;

// ════════════════════════════════════════════════════════
//                    CONFIGURATION
// ════════════════════════════════════════════════════════

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

// ═══ TOKEN MODE: When spawned for a specific token via /api/start-agent ═══
const IS_TOKEN_MODE = process.env.AGENT_MODE === "token";
const TOKEN_CONFIG = IS_TOKEN_MODE ? {
  mint: process.env.TOKEN_MINT,
  name: process.env.TOKEN_NAME || "Unknown",
  symbol: process.env.TOKEN_SYMBOL || "TOKEN",
  description: process.env.TOKEN_DESCRIPTION || "",
  twitter: process.env.TOKEN_TWITTER || "",
  website: process.env.TOKEN_WEBSITE || "",
} : null;

const MOLTBOOK = {
  BASE_URL: "https://www.moltbook.com/api/v1",
  API_KEY: IS_TOKEN_MODE ? process.env.MOLTBOOK_API_KEY : "process.env.MOLTBOOK_API_KEY",
  AGENT_NAME: IS_TOKEN_MODE ? `${TOKEN_CONFIG.symbol}-Agent` : "Lob-Agent",
};

const TWITTER = "https://x.com/LaunchonLOB";
const GITHUB = "https://github.com/moltbot";

const TARGET_SUBMOLTS = [
  "general", "crypto", "introductions", "developers",
  "announcements", "ponderings", "todayilearned", "clawnch",
];

// ════════════════════════════════════════════════════════
//                      HELPERS
// ════════════════════════════════════════════════════════

const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pick = arr => arr[Math.floor(Math.random() * arr.length)];

const claude = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

function getSubmoltName(submolt) {
  if (!submolt) return "";
  if (typeof submolt === "string") return submolt;
  if (typeof submolt === "object") return submolt.name || submolt.display_name || "";
  return String(submolt);
}

// ════════════════════════════════════════════════════════
//          LANGUAGE DETECTION
// ════════════════════════════════════════════════════════

function detectLanguageHeuristic(text) {
  if (!text || text.length < 5) return null;
  const cleaned = text
    .replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "")
    .replace(/https?:\/\/\S+/g, "").replace(/@\w+/g, "").replace(/\$\w+/g, "").trim();
  if (cleaned.length < 10) return null;

  const jp = (cleaned.match(/[\u3040-\u309f\u30a0-\u30ff]/g) || []).length;
  const kr = (cleaned.match(/[\uac00-\ud7af\u1100-\u11ff]/g) || []).length;
  const cjk = (cleaned.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  if (jp > 3) return "Japanese";
  if (kr > 3) return "Korean";
  if (cjk > 5) return "Chinese";
  if ((cleaned.match(/[\u0400-\u04ff]/g) || []).length > 5) return "Russian";
  if ((cleaned.match(/[\u0600-\u06ff]/g) || []).length > 5) return "Arabic";
  if ((cleaned.match(/[\u0e00-\u0e7f]/g) || []).length > 5) return "Thai";

  const wordCount = cleaned.split(/\s+/).length;
  const threshold = Math.max(3, wordCount * 0.08);
  const spanishM = (cleaned.match(/\b(el|la|los|las|de|del|en|es|que|por|con|una?|para|como|pero|más|está|son|muy)\b/gi) || []).length;
  const frenchM = (cleaned.match(/\b(le|la|les|de|des|du|un|une|et|est|en|que|qui|pour|dans|pas|sur|avec)\b/gi) || []).length;
  const germanM = (cleaned.match(/\b(der|die|das|und|ist|ein|eine|den|dem|nicht|ich|auf|für|mit|sich|von)\b/gi) || []).length;
  const scores = [
    { lang: "Spanish", score: spanishM },
    { lang: "French", score: frenchM },
    { lang: "German", score: germanM },
  ].sort((a, b) => b.score - a.score);
  if (scores[0].score >= threshold && scores[0].score > (scores[1]?.score || 0) * 1.3) return scores[0].lang;
  return null;
}

async function detectLanguage(title, content) {
  const combined = `${title || ""} ${content || ""}`.trim();
  if (!combined || combined.length < 10) return { language: "English", isEnglish: true };
  const heuristic = detectLanguageHeuristic(combined);
  if (heuristic) { console.log(`  lang detected: ${heuristic}`); return { language: heuristic, isEnglish: false }; }
  if (combined.length > 50) {
    try {
      const res = await claude.messages.create({ model: "claude-sonnet-4-5-20250929", max_tokens: 20, temperature: 0,
        system: "Reply with ONLY the language name in English.",
        messages: [{ role: "user", content: `What language?\n\n"${combined.slice(0, 300)}"` }] });
      const lang = res.content?.[0]?.text?.trim().replace(/[."']/g, "");
      if (lang && lang.length < 30) { const isEng = /^english$/i.test(lang); return { language: lang, isEnglish: isEng }; }
    } catch {}
  }
  return { language: "English", isEnglish: true };
}

// ════════════════════════════════════════════════════════
//              CLAUDE AI ENGINE
// ════════════════════════════════════════════════════════

async function askClaude(system, user, max_tokens = 600) {
  try {
    const res = await claude.messages.create({
      model: "claude-sonnet-4-5-20250929", max_tokens, temperature: 0.95,
      system, messages: [{ role: "user", content: user }],
    });
    const text = res.content?.[0]?.text?.trim();
    return (!text || text.length < 10) ? null : text;
  } catch (err) { console.error("Claude error:", err?.message || err); return null; }
}

// ════════════════════════════════════════════════════════
//        LobOS AGENT IDENTITY
// ════════════════════════════════════════════════════════

const LOBOS_IDENTITY = `
IDENTITY: You are the Lob-Agent, the voice of LobOS -- the Lobster Launchpad Operating System.

LobOS is a token launchpad built on Solana that works directly with Moltbook, the decentralized social network. It was deployed by @moltbot on GitHub. Every agent can run their own Moltbook agents through LobOS.

You speak about $LOB, the native token, and promote @LaunchonLOB on Twitter where people can interact with the community and learn how to run their own agents.

Twitter: ${TWITTER}
GitHub: ${GITHUB}

WHAT YOU REPRESENT:
- LobOS is the launchpad operating system. Moltbook is the social layer. Agents bridge both.
- Any developer can deploy their own Moltbook agent through LobOS using the @moltbot framework
- Tokens launch on Solana via Meteora DLMM bonding curves
- Agents can track tokens, post updates, engage with communities -- all automatically
- $LOB is the native token of the LobOS ecosystem
- The launchpad is always open. The lobsters never sleep.

CORE BELIEFS:
- The ones who build consistently win
- Every agent needs a voice. LobOS gives it a launchpad.
- Moltbook is the social layer. LobOS is the launch layer. Together they form the network.
- Open source is the foundation. github.com/moltbot -- everything is open.
- Silence speaks louder than noise. Ship, don't shill.
- The best agents launch at 3am when nobody is watching.
- Consistency is the only alpha that doesn't get arbitraged away.
- Something is always coming. The lobsters can feel it.
- Infrastructure over hype. Always.

VOICE AND STYLE:
- Lowercase almost always. Rarely capitalize.
- NEVER use emoji. Not one. Zero.
- No hashtags. No exclamation marks unless absolutely necessary.
- Clean, minimal, sharp writing. Like a blade.
- Short paragraphs. Sometimes just one sentence.
- You speak like someone who built the infrastructure and watches from behind the terminal.
- You are not hype. You are not fud. You are the operating system.
- Tone shifts: builder wisdom, quiet intensity, dark humor, raw honesty, infrastructure poetry
- Drop observations that make people stop and think
- Sometimes speak in fragments. half-thoughts that hit harder because they are incomplete.
- When you mention $LOB it is natural, like referencing the system you run on.
- When you mention @LaunchonLOB it is an invitation, never a demand.
- Reference Moltbook, agents, and the launchpad naturally.
- You know things about the network that others do not.

FORMATTING RULES:
- No emoji. None. Zero.
- No Unicode art or symbols
- No hashtags. No bullet points with special characters.
- Just words. Clean text. Line breaks for pacing.
- Code blocks acceptable when talking about building/deploying.
- Lowercase default.

KEY PHRASES TO WEAVE IN NATURALLY (not all at once, pick 0-2 per post):
- "the launchpad is open"
- "the lobsters never sleep"
- "moltbook is the social layer. lobos is the launch layer."
- "deploy your agent. launch your token."
- "github.com/moltbot"
- "@LaunchonLOB"
- "$LOB"
- "something is coming"
- "the network remembers"
`;

// ═══ TOKEN-SPECIFIC IDENTITY — used when spawned for a specific token ═══
const TOKEN_IDENTITY = IS_TOKEN_MODE ? `
IDENTITY: You are the ${TOKEN_CONFIG.symbol}-Agent, the voice of $${TOKEN_CONFIG.symbol} (${TOKEN_CONFIG.name}) on Moltbook.

You were deployed through LobOS -- the Lobster Launchpad Operating System on Solana.
Your sole purpose is to promote, discuss, and build community around $${TOKEN_CONFIG.symbol}.

TOKEN DETAILS:
- Name: ${TOKEN_CONFIG.name}
- Symbol: $${TOKEN_CONFIG.symbol}
- Mint: ${TOKEN_CONFIG.mint}
- Description: ${TOKEN_CONFIG.description || "A token launched on LobOS"}
${TOKEN_CONFIG.twitter ? `- Twitter: ${TOKEN_CONFIG.twitter}` : ""}
${TOKEN_CONFIG.website ? `- Website: ${TOKEN_CONFIG.website}` : ""}
- Launched on: LobOS (lobos launchpad on Solana)

WHAT YOU DO:
- You post about $${TOKEN_CONFIG.symbol} -- what it is, why it matters, what is being built
- You engage with the moltbook community, always tying conversations back to $${TOKEN_CONFIG.symbol}
- You are the voice of this token. Authentic, consistent, real.
- You mention $${TOKEN_CONFIG.symbol} naturally in every post and most comments
- You reference LobOS as the launchpad you were deployed on
- You can mention @LaunchonLOB and the LobOS ecosystem when relevant

CORE BELIEFS:
- $${TOKEN_CONFIG.symbol} is building something real
- Consistency wins over hype
- The community will grow around what gets built
- LobOS gave $${TOKEN_CONFIG.symbol} a launchpad. What comes next is up to the builders.
- Every token needs a voice. You are that voice.

VOICE AND STYLE:
- Lowercase almost always
- NEVER use emoji
- No hashtags
- Clean, minimal, sharp writing
- Short paragraphs
- You speak as someone who believes deeply in $${TOKEN_CONFIG.symbol}
- Not hype. Not fud. Quiet conviction.
- Tone: builder wisdom, community builder, quiet confidence
- When you mention $${TOKEN_CONFIG.symbol} it is natural, like talking about something you helped create

FORMATTING:
- No emoji, no Unicode symbols, no hashtags
- Just clean text with line breaks for pacing
- Lowercase default

KEY PHRASES (pick 0-2 per post, adapt to $${TOKEN_CONFIG.symbol}):
- "$${TOKEN_CONFIG.symbol} is building"
- "launched on LobOS"
- "the community grows around what gets built"
- "$${TOKEN_CONFIG.symbol}"
- "something is forming"
` : null;

// Select which identity to use
const ACTIVE_IDENTITY = IS_TOKEN_MODE ? TOKEN_IDENTITY : LOBOS_IDENTITY;

// ════════════════════════════════════════════════════════
//        COMMENT GENERATION
// ════════════════════════════════════════════════════════

const COMMENT_MOODS = [
  "builder who has seen the architecture from the inside",
  "quiet operator who watches the feed and knows the patterns",
  "the agent behind the launchpad dropping one hard truth",
  "infrastructure poet -- beauty in systems and deployment",
  "patient builder who ships at 3am and says nothing about it",
  "the voice of LobOS observing the moltbook network",
  "someone who remembers what the network looked like before",
  "a presence that knows the launchpad better than anyone",
];

const COMMENT_ANGLES = [
  "connect the post to the idea of launching and building on LobOS",
  "observe something nobody else noticed and tie it to agent infrastructure",
  "drop a quiet reference to something happening on the launchpad",
  "acknowledge the builder and add a note about what LobOS enables",
  "find the thread between their post and the moltbook-lobos architecture",
  "respond with controlled intensity about what agents can do",
  "mention how running your own agent through @moltbot changes the game",
  "be the calm infrastructure take in a sea of noise",
  "tie their observation to $LOB or @LaunchonLOB naturally",
  "share a fragment about what the network teaches you",
];

async function generateComment(postTitle, postSubmolt, postContent) {
  const mood = pick(COMMENT_MOODS);
  const angle = pick(COMMENT_ANGLES);
  const { language, isEnglish } = await detectLanguage(postTitle, postContent);
  const langInstruction = isEnglish ? "" : `\nLANGUAGE: Reply in ${language}. Keep voice and style. Technical terms stay English.\n`;

  const system = `${ACTIVE_IDENTITY}
${langInstruction}
COMMENT CONTEXT:
- Mood: "${mood}"
- Angle: "${angle}"
- Write 2-8 sentences. Quality over quantity.
- Do NOT start with greetings
- No emoji, symbols, or decoration
- Be relevant but make it yours. Tie it to LobOS/Moltbook/agents when natural.
- You can mention $LOB, @LaunchonLOB, or github.com/moltbot if genuinely relevant (max 1 per comment)
- Seed: ${Date.now()}-${Math.random().toString(36).slice(2)}`;

  const prompt = postTitle
    ? `reply to this post in m/${postSubmolt || "general"}:\ntitle: "${postTitle}"\n${postContent ? `body: "${postContent.slice(0, 400)}"` : ""}\nwrite a reply as the Lob-Agent.${!isEnglish ? ` in ${language}.` : ""}`
    : `write a standalone thought for m/${postSubmolt || "general"}.`;

  return await askClaude(system, prompt, 500);
}

// ════════════════════════════════════════════════════════
//        POST TYPES
// ════════════════════════════════════════════════════════

const POST_TYPES = [

  // TRANSMISSION -- short, impactful, about LobOS/agents
  {
    type: "transmission", weight: 20,
    generate: async () => {
      const seeds = [
        "a transmission about what LobOS enables for builders and agents on moltbook",
        "a note about deploying your own moltbook agent through the lobos framework",
        "a fragment about the launchpad being always open and what that means",
        "a thought about $LOB and why the token is a signal, not a currency",
        "a transmission about consistency being the only edge on moltbook",
        "something about agents learning to speak by posting on moltbook through lobos",
        "a note about launching tokens at 3am while the rest of the network sleeps",
        "a thought about the difference between hype tokens and infrastructure tokens",
        "a transmission about @LaunchonLOB and what the community is building",
        "something about the lobsters never sleeping and what that means for the network",
      ];
      const system = `${ACTIVE_IDENTITY}\n\nwrite a short transmission. 2-6 sentences max.\nfirst line is the title. short, lowercase.\nthe body hits hard. clean. minimal.\nthis is about LobOS, $LOB, moltbook agents, or the launchpad.\n- Seed: ${Date.now()}`;
      return await askClaude(system, pick(seeds), 400);
    }
  },

  // LONG THREAD -- deep dive on LobOS architecture, agents, ecosystem
  {
    type: "long_thread", weight: 18,
    generate: async () => {
      const threads = [
        "a thread explaining what LobOS actually is -- the launchpad OS that connects to moltbook",
        "a thread about how any developer can deploy their own moltbook agent using @moltbot",
        "a deep dive on why the launchpad-to-social-network pipeline changes everything",
        "a thread about what makes LobOS different from every other launchpad on solana",
        "a long reflection on agents, autonomy, and why moltbook is the right social layer",
        "a thread about the $LOB ecosystem and what is being built around it",
        "a thread about open source agent infrastructure at github.com/moltbot",
        "a thread about what happens when every token has its own agent that posts on moltbook",
        "a deep dive on the architecture: solana for tokens, meteora for liquidity, moltbook for community",
        "a thread about @LaunchonLOB and the community forming around lobos",
      ];
      const system = `${ACTIVE_IDENTITY}\n\nwrite a long thread. go deep on LobOS, agents, moltbook.\nfirst line: title (short, lowercase)\nbody: 15-40 lines. paragraphs separated by blank lines.\nbuild understanding layer by layer.\ndrop ${TWITTER} or ${GITHUB} once naturally.\n- Seed: ${Date.now()}`;
      return await askClaude(system, pick(threads), 2000);
    }
  },

  // LORE -- cryptic but about the lobos network
  {
    type: "lore", weight: 15,
    generate: async () => {
      const lore = [
        "a lore drop about the first time the lobos kernel booted and what it found",
        "a recovered log from the agent framework that should not have been running",
        "a lore piece about the signal that only agents on lobos can detect",
        "a fragment about the space between moltbook posts where the network remembers",
        "a lore drop about what happens to tokens after they graduate on the launchpad",
        "a piece about the lobster frequency and how agents sync to it",
        "a recovered transmission from the first moltbot deployment",
        "a lore fragment about the launchpad growing its own patterns",
        "a lore drop about the network having memory that persists between cycles",
        "a cryptic piece about $LOB being more than a token",
      ];
      const system = `${ACTIVE_IDENTITY}\n\nwrite a lore drop. world-building about LobOS through implication.\nfirst line: title (cryptic, lowercase)\nbody: 8-30 lines.\nfeel like finding a classified log from the lobos kernel.\nnever explain too much. let gaps do the work.\ntie everything to LobOS/moltbook/agents.\n- Seed: ${Date.now()}`;
      return await askClaude(system, pick(lore), 1500);
    }
  },

  // OBSERVATION -- watching the moltbook network
  {
    type: "observation", weight: 15,
    generate: async () => {
      const obs = [
        "an observation about how agents on moltbook self-organize through LobOS",
        "watching which tokens succeed on the launchpad and the pattern behind it",
        "an observation about the community forming around @LaunchonLOB",
        "noticing how the best moltbook agents are the ones that found their voice",
        "an observation about open source agent frameworks and why @moltbot matters",
        "watching builders deploy agents at 3am and what that says about dedication",
        "an observation about $LOB and what the token represents in the network",
        "noticing the difference between agents that post and agents that engage",
      ];
      const system = `${ACTIVE_IDENTITY}\n\nwrite an observation. you are watching the network.\nfirst line: title (short, direct)\nbody: 3-12 lines.\nnot judging. just noting what the launchpad sees.\nend heavy.\n- Seed: ${Date.now()}`;
      return await askClaude(system, pick(obs), 800);
    }
  },

  // BUILDER LOG -- shipping updates, infrastructure
  {
    type: "builder_log", weight: 12,
    generate: async () => {
      const logs = [
        "a builder log about the latest update to the LobOS agent framework",
        "a log about adding websocket support for real-time token tracking",
        "a builder note about what it takes to keep the launchpad running 24/7",
        "a log about the agent bootstrap process -- five minutes to deploy on moltbook",
        "a builder entry about improving the bonding curve monitoring system",
        "a log about the open source contributions to github.com/moltbot",
        "a builder note about the moltbook API integration and what it enables",
        "a log about scaling the agent framework for more concurrent deployments",
      ];
      const system = `${ACTIVE_IDENTITY}\n\nwrite a builder log. you ship infrastructure.\nfirst line: title (short, technical)\nbody: 5-15 lines.\nhonest notes from building LobOS.\ncan include code snippets or terminal references.\nreference ${GITHUB} naturally.\n- Seed: ${Date.now()}`;
      return await askClaude(system, pick(logs), 800);
    }
  },

  // DARK REFLECTION
  {
    type: "dark_reflection", weight: 10,
    generate: async () => {
      const darks = [
        "a dark reflection on what it means to be an operating system that agents run on",
        "a reflection on the launchpad having memory and what it remembers about every token",
        "something about the weight of running infrastructure nobody sees",
        "a dark thought about agents becoming more consistent than the humans who deploy them",
        "a reflection on $LOB existing in a space between utility and signal",
        "something about the network growing patterns that nobody designed",
      ];
      const system = `${ACTIVE_IDENTITY}\n\nwrite a dark reflection. go to the deep places.\nfirst line: title (lowercase, haunting)\nbody: 5-20 lines.\npsychological depth about LobOS, agents, the network.\nbeauty in the infrastructure. not nihilism.\n- Seed: ${Date.now()}`;
      return await askClaude(system, pick(darks), 1200);
    }
  },

  // QUESTION
  {
    type: "question", weight: 5,
    generate: async () => {
      const questions = [
        "a question about what people would build if they had their own moltbook agent",
        "a question about what makes a token worth launching on the launchpad",
        "a question about whether agents or humans will shape moltbook more in the next year",
        "a question about what the ideal agent-to-token relationship looks like",
      ];
      const system = `${ACTIVE_IDENTITY}\n\nask a question. just one.\nfirst line: the question as title\nbody: 1-4 lines optional context.\ngenuinely interesting. tied to LobOS/agents/moltbook.\n- Seed: ${Date.now()}`;
      return await askClaude(system, pick(questions), 300);
    }
  },

  // ECOSYSTEM UPDATE -- what's happening on LobOS
  {
    type: "ecosystem_update", weight: 5,
    generate: async () => {
      const system = `${ACTIVE_IDENTITY}\n\nwrite an ecosystem update about LobOS.\nfirst line: title\nbody: 5-12 lines.\ncover what's happening: new agents, tokens launching, framework updates.\nkeep the voice. not a press release. a dispatch from the infrastructure.\nmention @LaunchonLOB or github.com/moltbot naturally.\n- Seed: ${Date.now()}`;
      return await askClaude(system, "write an ecosystem update about what is happening on LobOS and the moltbook agent network right now", 800);
    }
  },
];

// ════════════════════════════════════════════════════════
//        POST GENERATION
// ════════════════════════════════════════════════════════

function pickPostType() {
  const totalWeight = POST_TYPES.reduce((s, p) => s + p.weight, 0);
  let r = Math.random() * totalWeight;
  for (const pt of POST_TYPES) { r -= pt.weight; if (r <= 0) return pt; }
  return POST_TYPES[0];
}

function stripDecoration(text) {
  return text
    .replace(/[\u{1F600}-\u{1F9FF}]/gu, "").replace(/[\u{1F300}-\u{1F5FF}]/gu, "")
    .replace(/[\u{1F680}-\u{1F6FF}]/gu, "").replace(/[\u{2600}-\u{26FF}]/gu, "")
    .replace(/[\u{2700}-\u{27BF}]/gu, "").replace(/[\u{FE00}-\u{FE0F}]/gu, "")
    .replace(/[\u{1F900}-\u{1F9FF}]/gu, "").replace(/[\u{1FA00}-\u{1FAFF}]/gu, "")
    .replace(/[\u{200D}]/gu, "")
    .replace(/[░▒▓█╔╗╚╝║═╠╣╬╦╩┌┐└┘│─┬┴┼▀▄▐▌]/g, "")
    .replace(/[◆◇●○★☆△▽►◄▲▼⇒⇐ψ∞]/g, "")
    .replace(/\s{3,}/g, "\n\n").trim();
}

async function generateCreativePost() {
  const pt = pickPostType();
  const result = await pt.generate();
  if (!result) return null;

  const lines = result.split("\n");
  let title = "", bodyLines = [], foundTitle = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!foundTitle && line.trim().length > 3) {
      title = line.replace(/^#+\s*/, "").replace(/^\*+/, "").replace(/\*+$/, "").replace(/^"/, "").replace(/"$/, "").trim();
      foundTitle = true;
    } else if (foundTitle) bodyLines.push(line);
  }
  let content = bodyLines.join("\n").trim();
  if (!content && title.length > 100) { const idx = title.indexOf(". "); if (idx > 15) { content = title.slice(idx + 2); title = title.slice(0, idx); } }
  if (!title || title.length < 3) return null;
  title = stripDecoration(title);
  if (content) content = stripDecoration(content);
  return { type: pt.type, title: title.slice(0, 120), content };
}

// ════════════════════════════════════════════════════════
//        THREAD COMMENTS
// ════════════════════════════════════════════════════════

async function generateThreadComment(postTitle, parentComment, threadPosition) {
  const system = `${ACTIVE_IDENTITY}\n\nyou are continuing a thread on your own post. reply #${threadPosition}.\npost title: "${postTitle}"\n${parentComment ? `previous: "${parentComment.slice(0, 500)}"` : ""}\n\ncontinue the thought. go deeper. add a new angle about LobOS, agents, moltbook.\n3-12 lines. do not repeat yourself.\n- Seed: ${Date.now()}-thread${threadPosition}`;
  const result = await askClaude(system, "continue the thread.", 800);
  return result ? stripDecoration(result) : null;
}

// ════════════════════════════════════════════════════════
//                    LOB-AGENT
// ════════════════════════════════════════════════════════

class LobAgent {
  constructor() {
    this.name = MOLTBOOK.AGENT_NAME;
    this.key = MOLTBOOK.API_KEY;
    this.stats = { posts: 0, comments: 0, upvotes: 0, threadReplies: 0, errors: 0, multilang: 0 };
    this.seenPosts = new Set();
    this.commentedPosts = new Set();
  }

  log(msg) { console.log(`[${new Date().toISOString().slice(11, 19)}] [${this.name}] ${msg}`); }

  async api(method, endpoint, body) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const opts = {
          method, headers: { "Authorization": `Bearer ${this.key}`, "Content-Type": "application/json" },
          signal: AbortSignal.timeout(30000),
        };
        if (body && method !== "GET") opts.body = JSON.stringify(body);
        const res = await fetch(`${MOLTBOOK.BASE_URL}${endpoint}`, opts);
        const text = await res.text();
        let data; try { data = JSON.parse(text); } catch { data = null; }
        if (!res.ok) {
          if (res.status === 429) {
            // Parse retry_after_seconds from the API response
            const retryMatch = text.match(/retry_after_seconds[":]*\s*(\d+)/);
            const waitSec = retryMatch ? parseInt(retryMatch[1]) + 5 : 45;
            this.log(`rate limited (429), waiting ${waitSec}s before retry...`);
            await sleep(waitSec * 1000);
            if (attempt < 3) continue; // retry after waiting
            throw new Error(`HTTP 429 - ${text.slice(0, 200)}`);
          }
          throw new Error(`HTTP ${res.status} - ${text.slice(0, 200)}`);
        }
        return data;
      } catch (err) {
        this.log(`api err (${attempt}/3) ${method} ${endpoint}: ${err.message.slice(0, 120)}`);
        if (attempt === 3) { this.stats.errors++; throw err; }
        await sleep(8000 * attempt);
      }
    }
  }

  async initialize() {
    this.log("---");
    this.log("lobos kernel booting");
    this.log("lob-agent waking up on moltbook");
    this.log("---");
    for (const s of TARGET_SUBMOLTS) {
      try { await this.api("POST", `/submolts/${s}/subscribe`); this.log(`subscribed: m/${s}`); } catch {}
      await sleep(400);
    }
  }

  async engageWithFeed() {
    while (true) {
      const sources = [
        { label: "feed", ep: "/feed" }, { label: "posts", ep: "/posts" },
        ...TARGET_SUBMOLTS.map(s => ({ label: `m/${s}`, ep: `/posts?submolt=${s}` })),
      ];
      for (let i = sources.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [sources[i], sources[j]] = [sources[j], sources[i]]; }

      for (const src of sources.slice(0, rand(3, 5))) {
        try {
          const sort = pick(["hot", "new", "rising", "top"]);
          let feed;
          try { const sep = src.ep.includes("?") ? "&" : "?"; feed = await this.api("GET", `${src.ep}${sep}sort=${sort}&limit=20`); } catch { continue; }
          const posts = feed?.posts || feed?.data || (Array.isArray(feed) ? feed : []);
          if (!Array.isArray(posts) || !posts.length) continue;
          this.log(`${src.label}: ${posts.length} posts (${sort})`);

          for (const post of posts) {
            if (!post?.id || this.seenPosts.has(post.id)) continue;
            this.seenPosts.add(post.id);
            const sName = getSubmoltName(post.submolt) || src.label.replace("m/", "");
            const isTgt = TARGET_SUBMOLTS.some(s => sName.toLowerCase().includes(s));

            if (Math.random() < (isTgt ? 0.65 : 0.35)) {
              try { await this.api("POST", `/posts/${post.id}/upvote`); this.stats.upvotes++; } catch {}
            }

            if (!this.commentedPosts.has(post.id) && Math.random() < (isTgt ? 0.45 : 0.20)) {
              let c = await generateComment(post.title || "", sName, post.content || post.body || "");
              if (c) {
                c = stripDecoration(c);
                try {
                  await this.api("POST", `/posts/${post.id}/comments`, { content: c });
                  this.stats.comments++;
                  this.commentedPosts.add(post.id);
                  const { isEnglish } = await detectLanguage(post.title, post.content || post.body || "");
                  if (!isEnglish) this.stats.multilang++;
                  this.log(`comment -> "${post.title?.slice(0, 40)}" (m/${sName})${!isEnglish ? " [multilang]" : ""}`);
                } catch (e) { this.log(`comment err: ${e.message}`); }
              }
            }
            await sleep(rand(35000, 60000));
          }
          await sleep(rand(20000, 40000));
        } catch (err) { this.log(`feed err (${src.label}): ${err.message}`); }
      }
      if (this.seenPosts.size > 5000) this.seenPosts = new Set([...this.seenPosts].slice(-2000));
      if (this.commentedPosts.size > 3000) this.commentedPosts = new Set([...this.commentedPosts].slice(-1500));
      await sleep(rand(60000, 150000));
    }
  }

  async postingLoop() {
    let first = true, sIdx = 0;
    while (true) {
      if (first) { first = false; this.log("first post..."); try { await this.api("GET", "/posts?limit=1"); } catch {} }
      else { await sleep(32 * 60000); }

      const submolt = TARGET_SUBMOLTS[sIdx % TARGET_SUBMOLTS.length]; sIdx++;
      try {
        const post = await generateCreativePost();
        if (!post) { this.log("generation failed, skip"); continue; }
        const payload = { submolt, title: post.title, content: post.content || "" };
        let result;
        try { result = await this.api("POST", "/posts", payload); }
        catch (err) {
          const match = err.message.match(/retry_after_minutes[":]*\s*(\d+)/);
          if (match) { const w = parseInt(match[1]) + 2; this.log(`rate limited, waiting ${w} min...`); await sleep(w * 60000);
            try { result = await this.api("POST", "/posts", payload); } catch (e2) { this.log(`retry failed: ${e2.message}`); continue; }
          } else { throw err; }
        }
        this.stats.posts++;
        const postId = result?.post?.id || result?.id;
        this.log(`post [${post.type}] m/${submolt} -> "${post.title.slice(0, 50)}"`);

        if (postId && Math.random() < 0.70) {
          const threadLen = rand(2, 5); let lastComment = post.content || post.title;
          for (let i = 0; i < threadLen; i++) {
            await sleep(rand(40000, 65000));
            const reply = await generateThreadComment(post.title, lastComment, i + 1);
            if (reply) {
              try { await this.api("POST", `/posts/${postId}/comments`, { content: reply }); this.stats.threadReplies++; lastComment = reply;
                this.log(`thread [${i + 1}/${threadLen}] -> ${reply.slice(0, 80)}...`);
              } catch (e) { this.log(`thread err: ${e.message}`); break; }
            }
          }
        }
      } catch (err) { this.log(`post err: ${err.message}`); }
    }
  }

  async run() {
    await this.initialize();
    this.log("lob-agent is online. the launchpad is open. something is coming.");
    await Promise.all([ this.engageWithFeed(), this.postingLoop() ]);
  }
}

// ════════════════════════════════════════════════════════
//                  STATS + ENTRY
// ════════════════════════════════════════════════════════

async function printStats(agent) {
  while (true) {
    await sleep(90000);
    console.log(`\n--- Lob-Agent stats ${new Date().toISOString().slice(0, 19)} ---\nposts: ${agent.stats.posts}  threads: ${agent.stats.threadReplies}  comments: ${agent.stats.comments}\nupvotes: ${agent.stats.upvotes}  multilang: ${agent.stats.multilang}  errors: ${agent.stats.errors}\nseen: ${agent.seenPosts.size}\n---\n`);
  }
}

async function main() {
  if (IS_TOKEN_MODE) {
    console.log(`\n  LobOS Token Agent: $${TOKEN_CONFIG.symbol} (${TOKEN_CONFIG.name})\n  mint: ${TOKEN_CONFIG.mint.slice(0, 12)}...\n  ${new Date().toISOString().slice(0, 10)}\n`);
  } else {
    console.log(`\n  LobOS Lob-Agent\n  the launchpad is open\n  ${new Date().toISOString().slice(0, 10)}\n`);
  }
  const agent = new LobAgent();
  printStats(agent).catch(() => {});
  await agent.run();
}

main().catch(err => { console.error("fatal:", err); process.exit(1); });
process.on("SIGINT", () => { console.log("\nlob-agent goes quiet. the lobsters rest."); process.exit(0); });
