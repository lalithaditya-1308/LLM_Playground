/**
 * GroqCloud Model Catalog, System Prompt Templates, and Example Presets
 */
window.GroqModels = [
  {
    id: 'llama-3.3-70b-versatile',
    provider: 'META',
    developer: 'Meta',
    contextWindow: 131072,
    maxCompletion: 32768,
    typicalSpeed: 276,
    reasoning: false,
    description: 'Flagship Meta Llama 3.3 70B text model tuned for strong reasoning, coding, and multilingual instruction following.'
  },
  {
    id: 'llama-3.1-8b-instant',
    provider: 'META',
    developer: 'Meta',
    contextWindow: 131072,
    maxCompletion: 131072,
    typicalSpeed: 560,
    reasoning: false,
    description: 'Ultra-low-latency 8B instant model ideal for real-time chat, classification, and high-throughput workloads.'
  },
  {
    id: 'meta-llama/llama-4-scout-17b-16e-instruct',
    provider: 'META',
    developer: 'Meta',
    contextWindow: 131072,
    maxCompletion: 8192,
    typicalSpeed: 460,
    reasoning: false,
    description: 'Llama 4 Scout Mixture-of-Experts (16 experts) optimized for fast multimodal/text summarization and extraction.'
  },
  {
    id: 'meta-llama/llama-4-maverick-17b-128e-instruct',
    provider: 'META',
    developer: 'Meta',
    contextWindow: 131072,
    maxCompletion: 8192,
    typicalSpeed: 320,
    reasoning: false,
    description: 'Llama 4 Maverick 128-expert MoE built for nuanced creative writing, analysis, and assistant dialogue.'
  },
  {
    id: 'qwen/qwen3-32b',
    provider: 'QWEN',
    developer: 'Alibaba Cloud',
    contextWindow: 131072,
    maxCompletion: 40960,
    typicalSpeed: 400,
    reasoning: true,
    description: 'Qwen 3 32B dense model with switchable thinking traces for math, logic, and multi-step coding tasks.'
  },
  {
    id: 'deepseek-r1-distill-llama-70b',
    provider: 'DEEPSEEK',
    developer: 'DeepSeek',
    contextWindow: 131072,
    maxCompletion: 16384,
    typicalSpeed: 260,
    reasoning: true,
    description: 'DeepSeek-R1 distilled into Llama 70B architecture, producing explicit <think> reasoning chains before final answers.'
  },
  {
    id: 'openai/gpt-oss-120b',
    provider: 'OPENAI',
    developer: 'OpenAI OSS',
    contextWindow: 131072,
    maxCompletion: 32768,
    typicalSpeed: 500,
    reasoning: true,
    description: 'Open-weight 120B reasoning model on Groq LPU™ delivering high accuracy at rapid throughput.'
  },
  {
    id: 'openai/gpt-oss-20b',
    provider: 'OPENAI',
    developer: 'OpenAI OSS',
    contextWindow: 131072,
    maxCompletion: 32768,
    typicalSpeed: 1000,
    reasoning: true,
    description: 'Compact 20B open-weight reasoning model reaching ~1,000 tokens/sec on Groq hardware.'
  },
  {
    id: 'gemma2-9b-it',
    provider: 'GOOGLE',
    developer: 'Google',
    contextWindow: 8192,
    maxCompletion: 8192,
    typicalSpeed: 500,
    reasoning: false,
    description: 'Lightweight Google Gemma 2 9B instruction-tuned model for crisp, deterministic completions.'
  },
  {
    id: 'groq/compound',
    provider: 'GROQ',
    developer: 'Groq',
    contextWindow: 131072,
    maxCompletion: 8192,
    typicalSpeed: 450,
    reasoning: false,
    description: 'Groq Compound agentic system designed for fast synthesis and structured reasoning.'
  }
];

window.SystemTemplates = {
  helpful: 'You are a helpful assistant.',
  coder: 'You are a senior systems and software engineer. Provide clean, production-grade code, mention edge cases concisely, and avoid unnecessary filler.',
  json: 'You are a deterministic data extraction engine. Always return valid JSON matching the user schema without markdown fences or commentary.',
  tutor: 'You are a Socratic technical tutor. Think step by step, explain core principles clearly, and verify each assumption before concluding.',
  concise: 'You are an ultra-concise analyst. Answer in tight bullet points under 120 words unless asked for more detail.'
};

window.PromptPresets = [
  {
    id: 'zero-shot',
    tag: 'Zero-Shot',
    title: 'Zero-Shot Bug Diagnosis',
    desc: 'Direct instruction with zero examples',
    system: 'You are a senior backend engineer.',
    prompt: 'Explain why a JavaScript Promise.all() call fails fast if one promise rejects, and show how Promise.allSettled() fixes it in 10 lines.',
    jsonMode: false
  },
  {
    id: 'few-shot',
    tag: 'Few-Shot',
    title: 'Few-Shot Ticket Classifier',
    desc: '3 input/output examples guiding strict format',
    system: 'You classify support tickets into Billing, Bug, or Feature Request.',
    prompt: `Classify each customer message into exactly one category and urgency level.

Input: "I was charged twice for my Pro subscription on Tuesday."
Output: Category: Billing | Urgency: High

Input: "When exporting CSVs with more than 500 rows, the browser tab freezes."
Output: Category: Bug | Urgency: High

Input: "Could you add dark mode scheduling so it switches at sunset?"
Output: Category: Feature Request | Urgency: Low

Input: "My API key keeps returning 401 even though I regenerated it twice."
Output:`,
    jsonMode: false
  },
  {
    id: 'cot',
    tag: 'Chain-of-Thought',
    title: 'Zero-Shot CoT Logic Puzzle',
    desc: 'Explicit step-by-step reasoning cue',
    system: 'You are a careful analytical problem solver.',
    prompt: 'A server cluster processes 120 requests/sec across 4 nodes. One node goes offline and remaining nodes take a 20% latency penalty that reduces per-node throughput by 15%. Think step by step to calculate the new cluster throughput and whether it meets an SLA of 80 req/sec.',
    jsonMode: false
  },
  {
    id: 'json-structured',
    tag: 'Structured JSON',
    title: 'Context-Grounded JSON Extraction',
    desc: 'Delimiters + JSON Mode extraction',
    system: 'Extract structured entities from the provided text and respond strictly in JSON.',
    prompt: `Extract company, product, latency_ms, and price_usd as a JSON object from the text below:
"""
Acme AI launched PulseDB v2 yesterday with an average p95 query latency of 14ms, priced at $49 per seat monthly.
"""`,
    jsonMode: true
  }
];
