/**
 * Groq API Client (Real Chat Completions + SSE Streaming + Key Validation + Optional Demo Simulation)
 */
(function () {
  const STORAGE_KEY = 'groq_playground_api_key';
  const DEMO_MODE_KEY = 'groq_playground_demo_mode';
  const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';

  function getApiKey() {
    return (localStorage.getItem(STORAGE_KEY) || '').trim();
  }

  function setApiKey(key) {
    const cleaned = (key || '').trim();
    if (cleaned) {
      localStorage.setItem(STORAGE_KEY, cleaned);
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  }

  function isDemoMode() {
    return localStorage.getItem(DEMO_MODE_KEY) === 'true';
  }

  function setDemoMode(enabled) {
    localStorage.setItem(DEMO_MODE_KEY, enabled ? 'true' : 'false');
  }

  function hasExecutionAccess() {
    return Boolean(getApiKey()) || isDemoMode();
  }

  async function verifyApiKey(apiKey) {
    const cleaned = (apiKey || '').trim();
    if (!cleaned) {
      return { ok: false, error: 'Please enter a Groq API key (starts with gsk_).' };
    }
    if (!cleaned.startsWith('gsk_')) {
      return { ok: false, error: 'Groq API keys typically start with "gsk_". Please check your key.' };
    }

    try {
      const res = await fetch(`${GROQ_BASE_URL}/models`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${cleaned}`
        }
      });

      if (res.ok) {
        const data = await res.json();
        const count = Array.isArray(data.data) ? data.data.length : 0;
        return { ok: true, modelCount: count };
      }

      const errData = await res.json().catch(() => ({}));
      const msg = errData?.error?.message || `Verification failed (HTTP ${res.status}).`;
      return { ok: false, error: msg };
    } catch (err) {
      return {
        ok: false,
        error: `Network error verifying key: ${err.message}. Note: You can still save if offline or enable Demo Mode.`
      };
    }
  }

  function buildPayload(state) {
    const messages = [];
    const sys = (state.systemPrompt || '').trim();
    if (sys) {
      messages.push({ role: 'system', content: sys });
    }
    for (const msg of state.messages) {
      messages.push({ role: msg.role, content: msg.content });
    }

    const payload = {
      model: state.modelId,
      messages,
      temperature: Number(state.params.temperature),
      max_completion_tokens: Number(state.params.maxCompletionTokens),
      top_p: Number(state.params.topP),
      stream: Boolean(state.params.stream)
    };

    if (state.params.jsonMode) {
      payload.response_format = { type: 'json_object' };
    }
    if (state.params.stop && state.params.stop.length > 0) {
      payload.stop = state.params.stop;
    }
    if (state.params.seed !== '' && state.params.seed !== null && !Number.isNaN(Number(state.params.seed))) {
      payload.seed = parseInt(state.params.seed, 10);
    }

    const modelObj = window.GroqModels.find((m) => m.id === state.modelId);
    if (modelObj && modelObj.reasoning && state.params.reasoningFormat) {
      payload.reasoning_format = state.params.reasoningFormat;
    }

    return payload;
  }

  async function runCompletion({ state, signal, onToken, onComplete }) {
    const apiKey = getApiKey();

    if (!apiKey) {
      if (isDemoMode()) {
        return runSimulatedCompletion({ state, signal, onToken, onComplete });
      }
      const err = new Error('Groq API Key is required.');
      err.code = 'API_KEY_REQUIRED';
      throw err;
    }

    const payload = buildPayload(state);
    const startTime = performance.now();
    let firstTokenTime = null;
    let accumulated = '';
    let reasoningAccumulated = '';
    let usage = null;

    const response = await fetch(`${GROQ_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(payload),
      signal
    });

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}));
      const msg = errBody?.error?.message || `Groq API error (HTTP ${response.status})`;
      const err = new Error(msg);
      err.status = response.status;
      throw err;
    }

    if (!payload.stream) {
      const data = await response.json();
      const totalSec = Math.max(0.01, (performance.now() - startTime) / 1000);
      const choice = data.choices?.[0]?.message || {};
      const content = choice.content || '';
      const reasoning = choice.reasoning || '';
      const fullText = reasoning ? `<think>\n${reasoning}\n</think>\n\n${content}` : content;
      usage = data.usage || {
        prompt_tokens: window.PromptAnalyzer.estimateTokens(JSON.stringify(payload.messages)),
        completion_tokens: window.PromptAnalyzer.estimateTokens(fullText),
        total_tokens: 0
      };
      if (!usage.total_tokens) {
        usage.total_tokens = (usage.prompt_tokens || 0) + (usage.completion_tokens || 0);
      }

      const completionTime = usage.completion_time || totalSec;
      const tps = completionTime > 0 ? (usage.completion_tokens / completionTime) : 0;

      onToken(fullText);
      onComplete({
        content: fullText,
        metrics: {
          ttft: totalSec,
          totalTime: totalSec,
          tokensPerSec: tps,
          promptTokens: usage.prompt_tokens,
          completionTokens: usage.completion_tokens,
          totalTokens: usage.total_tokens,
          simulated: false
        }
      });
      return;
    }

    // Real SSE Streaming
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (dataStr === '[DONE]') continue;

        let parsed;
        try {
          parsed = JSON.parse(dataStr);
        } catch {
          continue;
        }

        const delta = parsed.choices?.[0]?.delta;
        if (delta) {
          if (delta.reasoning) {
            if (!firstTokenTime) firstTokenTime = performance.now();
            reasoningAccumulated += delta.reasoning;
          }
          if (delta.content) {
            if (!firstTokenTime) firstTokenTime = performance.now();
            accumulated += delta.content;
          }

          const combined = reasoningAccumulated
            ? `<think>\n${reasoningAccumulated}\n</think>\n\n${accumulated}`
            : accumulated;
          onToken(combined);
        }

        const xUsage = parsed.x_groq?.usage || parsed.usage;
        if (xUsage) {
          usage = xUsage;
        }
      }
    }

    const endTime = performance.now();
    const totalSec = Math.max(0.01, (endTime - startTime) / 1000);
    const ttftSec = firstTokenTime ? Math.max(0.01, (firstTokenTime - startTime) / 1000) : totalSec;

    const finalText = reasoningAccumulated
      ? `<think>\n${reasoningAccumulated}\n</think>\n\n${accumulated}`
      : accumulated;

    const promptTokens = usage?.prompt_tokens ?? window.PromptAnalyzer.estimateTokens(JSON.stringify(payload.messages));
    const completionTokens = usage?.completion_tokens ?? window.PromptAnalyzer.estimateTokens(finalText);
    const totalTokens = usage?.total_tokens ?? (promptTokens + completionTokens);
    const genSec = usage?.completion_time || Math.max(0.02, totalSec - ttftSec);
    const tps = completionTokens / genSec;

    onComplete({
      content: finalText,
      metrics: {
        ttft: ttftSec,
        totalTime: totalSec,
        tokensPerSec: tps,
        promptTokens,
        completionTokens,
        totalTokens,
        simulated: false
      }
    });
  }

  async function runSimulatedCompletion({ state, signal, onToken, onComplete }) {
    const model = window.GroqModels.find((m) => m.id === state.modelId) || window.GroqModels[0];
    const lastUser = [...state.messages].reverse().find((m) => m.role === 'user')?.content || '';
    const analysis = window.PromptAnalyzer.analyzePrompt({
      prompt: lastUser,
      systemPrompt: state.systemPrompt,
      history: state.messages.slice(0, -1),
      jsonMode: state.params.jsonMode,
      modelContextWindow: model.contextWindow
    });

    let simulatedText = '';
    if (state.params.jsonMode) {
      simulatedText = JSON.stringify(
        {
          mode: 'demo_simulation',
          model: state.modelId,
          detected_prompt_technique: analysis.primaryTechnique,
          example_count: analysis.exampleCount,
          result: {
            status: 'ok',
            summary: 'Simulated JSON Mode response. Add a live gsk_... Groq API key in API Keys to run real inference.'
          }
        },
        null,
        2
      );
    } else {
      const thinkPart = model.reasoning
        ? `<think>\nAnalyzing user prompt (${analysis.primaryTechnique}, ${analysis.metrics.promptTokens} est. tokens).\nDemo Simulation Mode is active because no live gsk_... API key was supplied.\n</think>\n\n`
        : '';

      simulatedText = `${thinkPart}**[Demo Simulation Mode — \`${state.modelId}\`]**

This is a simulated ultra-fast streaming preview because no live Groq API key is configured yet.

- **Detected Prompting Strategy:** \`${analysis.primaryTechnique}\` (${analysis.confidence}% confidence)
- **Secondary Signals:** ${analysis.secondaryTags.join(', ')}
- **Prompt Clarity Score:** ${analysis.score}/100 (${analysis.scoreTier})

\`\`\`json
{
  "next_step": "Click 'API Key' in the top right and paste your gsk_... key from console.groq.com/keys for real LPU inference."
}
\`\`\``;
    }

    const startTime = performance.now();
    await new Promise((r) => setTimeout(r, 110));
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const firstTokenTime = performance.now();
    const chunks = simulatedText.match(/.{1,10}/gs) || [simulatedText];
    let current = '';

    for (const chunk of chunks) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      current += chunk;
      onToken(current);
      if (state.params.stream) {
        await new Promise((r) => setTimeout(r, 14));
      }
    }

    const totalSec = Math.max(0.05, (performance.now() - startTime) / 1000);
    const ttftSec = (firstTokenTime - startTime) / 1000;
    const promptTokens = analysis.metrics.totalInputTokens;
    const completionTokens = window.PromptAnalyzer.estimateTokens(simulatedText);

    onComplete({
      content: simulatedText,
      metrics: {
        ttft: ttftSec,
        totalTime: totalSec,
        tokensPerSec: model.typicalSpeed,
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        simulated: true
      }
    });
  }

  window.GroqClient = {
    getApiKey,
    setApiKey,
    isDemoMode,
    setDemoMode,
    hasExecutionAccess,
    verifyApiKey,
    buildPayload,
    runCompletion
  };
})();
