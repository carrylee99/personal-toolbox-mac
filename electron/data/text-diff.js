const Diff = require("diff");

function normalizeTextDiffMode(value) {
  return value === "word" || value === "char" ? value : "line";
}

function normalizeTextDiffOptions(options) {
  const source = options && typeof options === "object" ? options : {};
  return {
    ignoreWhitespace: source.ignoreWhitespace !== false,
    ignoreCase: source.ignoreCase !== false,
    stripTrailingCr: source.stripTrailingCr !== false
  };
}

function normalizeTextForDiff(value, options) {
  const text = String(value || "");
  if (!options.stripTrailingCr) {
    return text;
  }
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function tokenizeTextForDiff(value, mode, options) {
  const text = normalizeTextForDiff(value, options);
  if (!text) {
    return [];
  }
  if (mode === "char") {
    return Array.from(text);
  }
  if (mode === "word") {
    if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
      return Array.from(new Intl.Segmenter("zh-CN", { granularity: "word" }).segment(text), (segment) => segment.segment);
    }
    return text.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]+/gu) || [];
  }
  return text.match(/[^\n]*\n|[^\n]+/g) || [];
}

function normalizeTextDiffToken(token, mode, options) {
  let value = String(token || "");
  if (options.ignoreWhitespace) {
    if (mode === "line") {
      value = value.replace(/\n$/g, "").trim();
    } else if (/^\s+$/u.test(value)) {
      value = "";
    }
  }
  if (options.ignoreCase) {
    value = value.toLocaleLowerCase("zh-CN");
  }
  return value;
}

function compactTextDiffParts(parts) {
  return parts.reduce((list, part) => {
    if (!part.value) {
      return list;
    }
    const previous = list[list.length - 1];
    if (previous && previous.type === part.type) {
      previous.value += part.value;
      return list;
    }
    list.push({ type: part.type, value: part.value });
    return list;
  }, []);
}

function countTextDiffStats(changes) {
  const stats = { added: 0, removed: 0, changed: 0 };
  for (let index = 0; index < changes.length; index += 1) {
    const change = changes[index];
    const next = changes[index + 1];
    if (change.removed && next && next.added) {
      stats.changed += 1;
      index += 1;
    } else if (change.removed) {
      stats.removed += 1;
    } else if (change.added) {
      stats.added += 1;
    }
  }
  return stats;
}

function getTextDiffChangeCount(change) {
  return change.count || (Array.isArray(change.value) ? change.value.length : 0);
}

function getTextDiffTokenValue(tokens, start, count) {
  return tokens.slice(start, start + count).join("");
}

function createTextDiffBlocks(changes, leftTokens, rightTokens) {
  const blocks = [];
  let leftIndex = 0;
  let rightIndex = 0;

  const addBlock = (type, leftParts, rightParts, unifiedParts) => {
    blocks.push({
      type,
      left: compactTextDiffParts(leftParts),
      right: compactTextDiffParts(rightParts),
      unified: compactTextDiffParts(unifiedParts)
    });
  };

  for (let index = 0; index < changes.length; index += 1) {
    const change = changes[index];
    const count = getTextDiffChangeCount(change);
    const next = changes[index + 1];

    if (change.removed && next && next.added) {
      const nextCount = getTextDiffChangeCount(next);
      const leftValue = getTextDiffTokenValue(leftTokens, leftIndex, count);
      const rightValue = getTextDiffTokenValue(rightTokens, rightIndex, nextCount);
      addBlock(
        "changed",
        [{ type: "removed", value: leftValue }],
        [{ type: "added", value: rightValue }],
        [
          { type: "removed", value: leftValue },
          { type: "added", value: rightValue }
        ]
      );
      leftIndex += count;
      rightIndex += nextCount;
      index += 1;
      continue;
    }

    if (change.removed) {
      const value = getTextDiffTokenValue(leftTokens, leftIndex, count);
      addBlock("removed", [{ type: "removed", value }], [], [{ type: "removed", value }]);
      leftIndex += count;
      continue;
    }

    if (change.added) {
      const value = getTextDiffTokenValue(rightTokens, rightIndex, count);
      addBlock("added", [], [{ type: "added", value }], [{ type: "added", value }]);
      rightIndex += count;
      continue;
    }

    const leftValue = getTextDiffTokenValue(leftTokens, leftIndex, count);
    const rightValue = getTextDiffTokenValue(rightTokens, rightIndex, count);
    addBlock(
      "equal",
      [{ type: "equal", value: leftValue }],
      [{ type: "equal", value: rightValue }],
      [{ type: "equal", value: rightValue || leftValue }]
    );
    leftIndex += count;
    rightIndex += count;
  }

  return blocks;
}

function flattenTextDiffBlocks(blocks, key) {
  return compactTextDiffParts((Array.isArray(blocks) ? blocks : []).flatMap((block) => block[key] || []));
}

function appendUnifiedDiffLines(lines, prefix, value) {
  const text = String(value || "");
  if (!text) {
    return;
  }
  const hasTrailingNewline = text.endsWith("\n");
  const parts = text.split("\n");
  if (hasTrailingNewline) {
    parts.pop();
  }
  parts.forEach((line) => {
    lines.push(prefix + line);
  });
  if (hasTrailingNewline && parts.length === 0) {
    lines.push(prefix);
  }
}

function createUnifiedTextDiff(parts) {
  const lines = ["--- 原文本", "+++ 新文本"];
  parts.forEach((part) => {
    const prefix = part.type === "added" ? "+" : part.type === "removed" ? "-" : " ";
    appendUnifiedDiffLines(lines, prefix, part.value);
  });
  return lines.join("\n");
}

function compareTextDiff(payload) {
  const source = payload && typeof payload === "object" ? payload : {};
  const mode = normalizeTextDiffMode(source.mode);
  const options = normalizeTextDiffOptions(source.options);
  const leftTokens = tokenizeTextForDiff(source.left, mode, options);
  const rightTokens = tokenizeTextForDiff(source.right, mode, options);
  const changes = Diff.diffArrays(leftTokens, rightTokens, {
    comparator: (left, right) => normalizeTextDiffToken(left, mode, options) === normalizeTextDiffToken(right, mode, options)
  });

  const stats = countTextDiffStats(changes);
  const blocks = createTextDiffBlocks(changes, leftTokens, rightTokens);
  let diffIndex = 0;
  const indexedBlocks = blocks.map((block) => {
    if (block.type === "equal") {
      return block;
    }
    diffIndex += 1;
    return Object.assign({ diffIndex }, block);
  });
  const compactUnifiedParts = flattenTextDiffBlocks(indexedBlocks, "unified");
  return {
    mode,
    options,
    stats,
    isEqual: stats.added === 0 && stats.removed === 0 && stats.changed === 0,
    parts: {
      left: flattenTextDiffBlocks(indexedBlocks, "left"),
      right: flattenTextDiffBlocks(indexedBlocks, "right"),
      unified: compactUnifiedParts
    },
    blocks: indexedBlocks,
    unifiedText: createUnifiedTextDiff(compactUnifiedParts)
  };
}

module.exports = { compareTextDiff };
