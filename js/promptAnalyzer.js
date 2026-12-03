/**
 * Prompt Analysis Engine
 * Automatically classifies released prompts across Zero-Shot, One-Shot, Few-Shot,
 * Chain-of-Thought, Role-Guided, Structured Output, and Context-Grounded patterns.
 */
(function () {
  function estimateTokens(text) {
    if (!text) return 0;
    const trimmed = text.trim();
    if (!trimmed) return 0;
    return Math.max(1, Math.ceil(trimmed.length / 3.8));
  }

  function countInlineExamples(text) {
    if (!text) return 0;

    // 1. Input / Output pairs (count completed Output: blocks, or paired Input+Output)
    const ioMatches = text.match(/(?:^|\n)\s*(?:input|text|sentence|query|prompt|tweet|review)\s*:/gi) || [];
    const outMatches = text.match(/(?:^|\n)\s*(?:output|label|category|answer|result|response|sentiment|classification)\s*:/gi) || [];
    if (outMatches.length > 0 && ioMatches.length > 0) {
      // If last Input: has empty Output: trailing as the target to complete, exclude the incomplete target
      const endsWithEmptyTarget = /(?:output|label|category|answer|result|response|sentiment|classification)\s*:\s*$/i.test(text.trim());
      const completedOutputs = endsWithEmptyTarget ? Math.max(0, outMatches.length - 1) : outMatches.length;
      if (completedOutputs > 0) return completedOutputs;
    }

    // 2. Q: / A: pairs
    const qMatches = text.match(/(?:^|\n)\s*(?:q|question)\s*\d*\s*:/gi) || [];
    const aMatches = text.match(/(?:^|\n)\s*(?:a|answer)\s*\d*\s*:/gi) || [];
    if (qMatches.length > 0 && aMatches.length > 0) {
      const endsWithOpenA = /(?:a|answer)\s*\d*\s*:\s*$/i.test(text.trim());
      const completedA = endsWithOpenA ? Math.max(0, aMatches.length - 1) : aMatches.length;
      if (completedA > 0) return completedA;
    }

    // 3. Explicit "Example 1", "Example 2" or "<example>" tags
    const explicitExamples = text.match(/(?:^|\n)\s*(?:example\s*\d+|#\s*example|<example>)/gi) || [];
    if (explicitExamples.length > 0) {
      return explicitExamples.length;
    }

    // 4. Arrow mapping demonstrations: "foo" -> "bar" or foo => bar
    const arrowLines = text.split('\n').filter((line) => {
      const l = line.trim();
      if (!l) return false;
      const hasArrow = /\s(?:->|=>|→)\s/.test(l);
      // Exclude trailing unfinished target line like `"foo" ->`
      const incompleteArrow = /(?:->|=>|→)\s*$/.test(l);
      return hasArrow && !incompleteArrow;
    });
    if (arrowLines.length >= 1) {
      return arrowLines.length;
    }

    return 0;
  }

  function analyzePrompt({ prompt, systemPrompt = '', history = [], jsonMode = false, modelContextWindow = 131072 }) {
    const cleanPrompt = (prompt || '').trim();
    const cleanSystem = (systemPrompt || '').trim();

    const inlineExamples = countInlineExamples(cleanPrompt);
    // Count prior user+assistant pairs if prompt looks like continuing a demonstration pattern
    const priorPairs = Math.floor(history.filter((m) => m.role === 'user' || m.role === 'assistant').length / 2);
    const isShortFollowUp = priorPairs > 0 && cleanPrompt.length < 180 && !/explain|summarize|write|create|build/i.test(cleanPrompt);
    const effectiveExamples = inlineExamples > 0 ? inlineExamples : (isShortFollowUp ? priorPairs : 0);

    // Signal Detection
    const hasCoT = /\b(step[- ]by[- ]step|think\s+(?:this\s+)?through|reason(?:ing)?|chain\s+of\s+thought|explain\s+your\s+(?:steps|logic|thought)|show\s+your\s+work|break\s+(?:it|this)\s+down|first[, ].*then)\b/i.test(cleanPrompt + ' ' + cleanSystem);

    const hasCustomSystem = cleanSystem.length > 0 && cleanSystem.toLowerCase() !== 'you are a helpful assistant.';
    const hasUserPersona = /\b(act\s+as|you\s+are\s+(?:a|an)\s+|pretend\s+(?:you\s+are|to\s+be)|as\s+a\s+senior|role\s*:)\b/i.test(cleanPrompt);
    const hasPersona = hasCustomSystem || hasUserPersona;

    const hasStructuredOutput = jsonMode || /\b(json|yaml|xml|csv|markdown\s+table|schema|bullet\s+points|numbered\s+list|key[- ]value|format\s+as|respond\s+(?:only\s+)?in)\b/i.test(cleanPrompt + ' ' + cleanSystem);

    const hasDelimiters = /("""|---|```|<[a-zA-Z_][a-zA-Z0-9_-]*>[\s\S]*<\/[a-zA-Z_][a-zA-Z0-9_-]*>|\[text\]|\b(?:from|in|based\s+on)\s+the\s+(?:text|context|passage|code|snippet)\s+below\b)/i.test(cleanPrompt);

    const hasConstraints = /\b(only|strictly|must\s+not|do\s+not|never|avoid|exactly|at\s+most|under\s+\d+\s+(?:words|lines|sentences|chars)|in\s+\d+\s+(?:words|lines|sentences))\b/i.test(cleanPrompt + ' ' + cleanSystem);

    const isMultiTurn = priorPairs > 0 && inlineExamples === 0;

    // Primary Classification
    let primaryTechnique = 'Zero-Shot';
    let techniqueClass = 'zeroshot';
    let confidence = 92;
    let explanation = '';

    if (effectiveExamples >= 2) {
      primaryTechnique = hasCoT ? 'Few-Shot CoT' : 'Few-Shot';
      techniqueClass = hasCoT ? 'cot' : 'fewshot';
      confidence = inlineExamples >= 2 ? 97 : 88;
      explanation = `Detected ${effectiveExamples} input/output demonstrations${hasCoT ? ' paired with step-by-step reasoning cues' : ''}, conditioning the model via in-context pattern matching.`;
    } else if (effectiveExamples === 1) {
      primaryTechnique = hasCoT ? 'One-Shot CoT' : 'One-Shot';
      techniqueClass = hasCoT ? 'cot' : 'oneshot';
      confidence = 91;
      explanation = `Detected 1 reference example${hasCoT ? ' with explicit reasoning instructions' : ''} guiding structure and tone before the target query.`;
    } else if (hasCoT) {
      primaryTechnique = 'Zero-Shot CoT';
      techniqueClass = 'cot';
      confidence = 94;
      explanation = 'No demonstration examples provided, but explicit step-by-step reasoning triggers activate structured intermediate thinking.';
    } else if (isMultiTurn && !hasDelimiters && cleanPrompt.split(/\s+/).length < 30) {
      primaryTechnique = 'Multi-Turn Iterative';
      techniqueClass = 'zeroshot';
      confidence = 87;
      explanation = `Follow-up turn #${priorPairs + 1} building iteratively on prior conversation context without new in-prompt examples.`;
    } else {
      primaryTechnique = 'Zero-Shot';
      techniqueClass = 'zeroshot';
      confidence = 95;
      explanation = 'Direct task instruction with 0 in-context examples — relies purely on the model’s pretrained instruction-following alignment.';
    }

    // Secondary tags
    const secondaryTags = [];
    if (hasPersona) secondaryTags.push('Role / Persona');
    if (hasStructuredOutput) secondaryTags.push(jsonMode ? 'JSON Mode Enforced' : 'Structured Output');
    if (hasDelimiters) secondaryTags.push('Delimited Context');
    if (hasConstraints) secondaryTags.push('Constraint-Guided');
    if (isMultiTurn) secondaryTags.push(`Turn ${priorPairs + 1}`);
    if (secondaryTags.length === 0) secondaryTags.push('Open-Ended');

    // Token & Text Metrics
    const charCount = cleanPrompt.length;
    const words = cleanPrompt ? cleanPrompt.split(/\s+/).filter(Boolean) : [];
    const wordCount = words.length;
    const sentenceCount = cleanPrompt ? Math.max(1, (cleanPrompt.match(/[.!?]+(?:\s|$)/g) || []).length || 1) : 0;
    const promptTokens = estimateTokens(cleanPrompt);
    const systemTokens = estimateTokens(cleanSystem);
    const totalInputTokens = promptTokens + systemTokens + history.reduce((acc, m) => acc + estimateTokens(m.content), 0);
    const contextPct = Math.min(100, ((totalInputTokens / modelContextWindow) * 100)).toFixed(2);

    // Clarity & Structure Score (0 - 100)
    let score = 45;
    if (wordCount >= 8) score += 10;
    if (wordCount >= 20) score += 6;
    if (hasPersona) score += 10;
    if (effectiveExamples >= 2) score += 14;
    else if (effectiveExamples === 1) score += 8;
    if (hasCoT) score += 10;
    if (hasStructuredOutput) score += 9;
    if (hasDelimiters) score += 8;
    if (hasConstraints) score += 8;
    if (wordCount <= 3 && !isMultiTurn) score -= 12;
    score = Math.max(15, Math.min(99, score));

    let scoreTier = 'Minimal';
    if (score >= 85) scoreTier = 'Production-Grade';
    else if (score >= 70) scoreTier = 'Strong';
    else if (score >= 52) scoreTier = 'Good';

    // Actionable Recommendations
    const recommendations = [];
    if (effectiveExamples === 0 && !hasCoT) {
      recommendations.push('Zero-shot prompt: for strict formatting or classification consistency, consider adding 2–3 Input/Output examples (Few-Shot).');
    }
    if (!hasPersona) {
      recommendations.push('Customize the System prompt with a domain role or persona to sharpen tone and expertise.');
    }
    if (!hasStructuredOutput && !jsonMode) {
      recommendations.push('Specify a target output format (e.g., JSON, Markdown table, or numbered steps) if downstream parsing is needed.');
    }
    if (!hasConstraints) {
      recommendations.push('Add explicit constraints (word limit, edge-case behavior, or exclusions) to reduce verbosity.');
    }
    if (wordCount > 45 && !hasDelimiters && effectiveExamples === 0) {
      recommendations.push('Separate instructions from raw data using delimiters like """ or XML tags (<context>...</context>).');
    }
    if (recommendations.length === 0) {
      recommendations.push('Well-structured prompt with clear framing, formatting rules, and constraints.');
    }

    return {
      primaryTechnique,
      techniqueClass,
      confidence,
      exampleCount: effectiveExamples,
      secondaryTags,
      explanation,
      score,
      scoreTier,
      anatomy: {
        persona: hasPersona,
        examples: effectiveExamples > 0,
        examplesCount: effectiveExamples,
        cot: hasCoT,
        structuredOutput: hasStructuredOutput,
        delimiters: hasDelimiters,
        constraints: hasConstraints
      },
      metrics: {
        promptTokens,
        systemTokens,
        totalInputTokens,
        contextPct,
        wordCount,
        charCount,
        sentenceCount
      },
      recommendations,
      timestamp: new Date().toISOString()
    };
  }

  window.PromptAnalyzer = {
    analyzePrompt,
    estimateTokens
  };
})();
